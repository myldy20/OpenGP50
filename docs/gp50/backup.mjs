// GP-50 saved slots 00–99. Only the local ZIP contains names, settings or preset data.
import {crc32, digest} from './container.mjs';
import {crc8, withStockReader} from './protocol.mjs';

const sameBytes=(a,b)=>a.length===b.length && a.every((v,i)=>v===b[i]);
const numberLabel=i=>String(i).padStart(2,'0');
const slotName=(buf,offset)=>String.fromCharCode(...buf.subarray(offset,offset+16)).split('\0')[0];

export function versionRecord(buf) {
  let found;
  for (let pos=0; pos<buf.length;) {
    if (pos+4>buf.length) throw new Error('Оборван заголовок настроек.');
    const len=buf[pos+2]+256*buf[pos+3];
    if (pos+4+len>buf.length) throw new Error('Оборвана запись настроек.');
    if (buf[pos]===1 && buf[pos+1]===1) {
      if (found || len!==4) throw new Error('Неоднозначная версия прошивки.');
      found=[buf[pos+6],buf[pos+5],buf[pos+4]].join('.');
    }
    pos+=4+len;
  }
  if (!found) throw new Error('В ответе нет версии прошивки.');
  return found;
}

function assetList(bytes,count) {
  return Array.from({length:count},(_,i)=>({
    index:i, name:slotName(bytes,count+16*i), flag:bytes[i]
  }));
}

function presetFile(body) {
  const file=new Uint8Array(552);
  file.set([71,80,45,53,48]); // GP-50
  file[18]=1;
  file[20]=crc8(body);
  file.set(body,21);
  return file;
}

// A bounded, uncompressed ZIP with UTF-8 paths. No third-party scripts or network.
export function storeZip(entries) {
  const encoder=new TextEncoder();
  const names=entries.map(([name])=>encoder.encode(name));
  const bytes=new Uint8Array(22+entries.reduce((n,[,data],i)=>n+76+2*names[i].length+data.length,0));
  const view=new DataView(bytes.buffer);
  let pos=0;
  function put16(v) { view.setUint16(pos,v,true); pos+=2; }
  function put32(v) { view.setUint32(pos,v,true); pos+=4; }
  function put(data) { bytes.set(data,pos); pos+=data.length; }
  const offsets=[];
  const checks=entries.map(([,data])=>crc32(data));
  function header(i,central) {
    const n=entries[i][1].length;
    put32(central ? 0x02014b50 : 0x04034b50);
    if (central) put16(20);
    put16(20); put16(0x800); put16(0); put16(0); put16(33);
    put32(checks[i]); put32(n); put32(n); put16(names[i].length); put16(0);
    if (central) {
      put16(0); put16(0); put16(0); put32(0); put32(offsets[i]);
    }
    put(names[i]);
  }
  entries.forEach(([,data],i)=>{ offsets.push(pos); header(i,false); put(data); });
  const start=pos;
  entries.forEach((_,i)=>header(i,true));
  const length=pos-start;
  put32(0x06054b50); put32(0); put16(entries.length); put16(entries.length);
  put32(length); put32(start); put16(0);
  if (pos!==bytes.length) throw new Error('Ошибка упаковки ZIP.');
  return bytes;
}

export async function backupPresets(access,{signal,progress=()=>{}}={}) {
  const state={stage:'status',read:0,verified:0};
  const notify=(stage,extra={})=>{
    Object.assign(state,{stage},extra);
    progress({...state});
  };
  notify('status');
  const session=await withStockReader(access,async read=>{
    notify('version',{mode:'stock'});
    const globals=await read(0x10);
    const firmware=versionRecord(globals);
    notify('inventory',{firmware});
    if (!['1.0.5','1.1.0'].includes(firmware))
      throw new Error('Для этой версии GP-50 формат копии не проверен.');
    const active=await read(0x43);
    const modified=await read(0x45);
    if (active[0]>=100 || active[1]!==0 || modified[0]>1)
      throw new Error('Не удалось определить активный пресет.');
    const names=await read(0x40);
    for (let i=0;i<100;i++) {
      const pos=i*20;
      if (names[pos]!==i || names[pos+1] || names[pos+2] || names[pos+3])
        throw new Error('Не совпадают номера в списке пресетов.');
    }
    notify('assets',{unsaved:!!modified[0]});
    const irs=await read(0x20);
    const tones=await read(0x24);
    const patches=[];
    // A 4F response carries no slot ID. Match it to the catalog, then check
    // all bytes again in the opposite order (names may be duplicated).
    for (let pass=0;pass<2;pass++) {
      for (let n=0;n<100;n++) {
        const slot=pass ? 99-n : n;
        notify(pass?'verify':'read',{slot});
        const body=await read(0x4f,slot);
        if (body.length!==531 || !body.subarray(0,4).every(b=>b===255) ||
            slotName(body,4)!==slotName(names,20*slot+4))
          throw new Error('Содержимое слота '+numberLabel(slot)+' не совпало со списком.');
        if (pass) {
          if (!sameBytes(body,patches[slot]))
            throw new Error('Две копии слота '+numberLabel(slot)+' различаются. Повторите чтение.');
          state.verified++;
        } else {
          patches.push(body);
          state.read++;
        }
      }
    }
    delete state.slot;
    notify('check');
    for (const [selector,initial] of [[0x40,names],[0x43,active],[0x45,modified],[0x20,irs],[0x24,tones],[0x10,globals]]) {
      if (!sameBytes(await read(selector),initial))
        throw new Error('Состояние GP-50 изменилось. Повторите чтение, не трогая педаль.');
    }
    return {globals,irs,tones,patches,active};
  },signal);
  if (session.mode!=='stock') {
    notify('blocked',{mode:session.mode});
    throw new Error('Для копии нужна штатная программа GP-50 в обычном режиме.');
  }
  notify('zip');
  const {globals,irs,tones,patches,active}=session.result;
  const files=[];
  const meta={model:'GP-50',firmware:state.firmware,created:new Date().toISOString(),
    activeSlot:active[0],unsavedEditsExcluded:state.unsaved,slotBase:0,
    assetAudioIncluded:false,irSlots:assetList(irs,20),snapToneSlots:assetList(tones,80),
    presets:[]};
  for (const [slot,body] of patches.entries()) {
    signal?.throwIfAborted();
    const name=slotName(body,4);
    const safe=name.replace(/[^a-zA-Z0-9 _-]/g,'_').trim();
    const file='Presets/'+numberLabel(slot)+'_'+(safe||'GP-50')+'.prst';
    const prst=presetFile(body);
    files.push([file,prst]);
    meta.presets.push({slot,name,file,sha256:await digest(prst)});
  }
  files.push(['globals.bin',new Uint8Array([0x12,0x10,...globals])]);
  files.push(['Backup.json',new TextEncoder().encode(JSON.stringify(meta,null,2)+'\n')]);
  const archive=storeZip(files);
  signal?.throwIfAborted();
  notify('ready',{archiveBytes:archive.length,assetAudioIncluded:false});
  return archive;
}
