// Factory 1.1.0 recovery only for one GP-50 in its factory loader.
// Not imported by the checker or OpenGP50.html. No loader entry, automatic
// retries, arbitrary images, raw packet input, or boot confirmation.
import {V110,digest} from './container.mjs';
import {candidates,crc8,decodeFrame,parseStatus,statusQuery,verifiedPackets,withStockReader} from './protocol.mjs';
import {storeZip,versionRecord} from './backup.mjs';

const same=(a,b)=>a.length===b.length && a.every((v,i)=>v===b[i]);
const need=(ok,reason)=>{if (!ok) throw new Error(reason);};
const decode=new TextDecoder('utf-8',{fatal:true});
const LE=(bytes,i)=>new DataView(bytes.buffer,bytes.byteOffset,bytes.length).getUint32(i,true);
const invalidBank='Нужен исходный ZIP из раздела «Копия пресетов» для GP-50 1.1.0.';

// Only the exact storeZip format, including directory and CRC. Never extract paths to disk.
export async function checkBank(zip) {
  need(zip.length>=55200 && zip.length<=512*1024,invalidBank);
  let offset=0;
  const list=[];
  for (let i=0;i<102;i++) {
    need(offset+30<=zip.length && LE(zip,offset)===0x04034b50,invalidBank);
    const size=LE(zip,offset+18),base=offset+30,start=base+zip[offset+26]+256*zip[offset+27];
    need(start+size<=zip.length,invalidBank);
    list.push([decode.decode(zip.subarray(base,start)),zip.subarray(start,start+size)]);
    offset=start+size;
  }
  need(same(storeZip(list),zip) && list[100][0]==='globals.bin' && list[101][0]==='Backup.json',invalidBank);
  const meta=JSON.parse(decode.decode(list[101][1]));
  need(meta.model==='GP-50' && meta.firmware==='1.1.0' && meta.presets?.length===100 &&
       versionRecord(list[100][1].subarray(2))==='1.1.0',invalidBank);
  const bodies=[];
  for (let i=0;i<100;i++) {
    const [name,prst]=list[i],m=meta.presets[i];
    need(m?.slot===i && name===m.file && name.startsWith('Presets/'+String(i).padStart(2,'0')+'_') &&
         prst.length===552 && decode.decode(prst.subarray(0,5))==='GP-50' &&
         crc8(prst.subarray(21))===prst[20] && await digest(prst)===m.sha256,invalidBank);
    bodies.push(prst.slice(21));
  }
  return bodies;
}

export async function matchBank(access,bodies,progress) {
  need(bodies.length===100,invalidBank);
  const {mode,result}=await withStockReader(access,async read=>{
    const check=async()=>{
      need(versionRecord(await read(0x10))==='1.1.0','Педаль должна работать на Valeton 1.1.0.');
      need((await read(0x45))[0]===0,'Сохраните правки и обновите копию пресетов.');
    };
    await check();
    for(let i=0;i<100;i++) {
      need(same(await read(0x4f,i),bodies[i]),'Слот '+String(i).padStart(2,'0')+' отличается от копии. Сохраните новый ZIP.');
      progress(i+1);
    }
    await check();
    return true;
  });
  need(mode==='stock' && result,'Сначала подключите педаль со штатной программой 1.1.0.');
}

export const loaderFilter={vendorId:0x84ef,productId:0x018b};
const isLoader=d=>d.vendorId===loaderFilter.vendorId && d.productId===loaderFilter.productId;
const onePort=ports=>{
  const list=candidates(ports);
  need(list.length===1 && /^GP-50(?:[ :_-]+(?:(?:MIDI|Port|In|Out)\s*)*\d*)?$/i.test(list[0].name.trim()) &&
       !/open|brk50|virtual|loopback/i.test(list[0].manufacturer||''),
       'Оставьте только один проводной MIDI-порт GP-50 и закройте другие приложения.');
  return list[0];
};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// WebUSB is used only to inspect the selected USB descriptor. Web MIDI
// cannot establish a physical binding to that device. Use one pedal only.
export async function bindLoader(usb,device,access) {
  need(isLoader(device) && device.productName?.trim()==='GP-50','Ожидается загрузчик GP-50 с USB 84ef:018b.');
  const input=onePort(access.inputs),output=onePort(access.outputs);
  const name=p=>p.name.trim().toLowerCase().replace(/\b(in|out)\b/g,'');
  need(name(input)===name(output) && (input.manufacturer||'')===(output.manufacturer||''),
       'Вход и выход MIDI не совпадают.');
  let invalid=false,busy=false,used=false,cancel;
  const disconnect=()=>{invalid=true;cancel?.(new Error('Потеряна связь с GP-50. Повтора команд не будет.'));};
  const current=()=>{
    need(!invalid && onePort(access.inputs)===input && onePort(access.outputs)===output,
         'Изменились порты GP-50. Запись остановлена.');
  };
  const changed=()=>{try{current();}catch{disconnect();}};
  const usbChange=e=>{if (isLoader(e.device)) disconnect();};
  const verifyUSB=async()=>{
    const devices=(await usb.getDevices()).filter(isLoader);
    need(devices.length===1 && devices[0]===device,'Изменился USB-загрузчик GP-50.');
    current();
  };
  const close=async()=>{
    disconnect();
    usb.removeEventListener('disconnect',usbChange);
    usb.removeEventListener('connect',usbChange);
    access.removeEventListener('statechange',changed);
    await Promise.allSettled([input.close(),output.close()]);
  };
  const exchange=async({raw,phase})=>{
    const timeout=({status:2600,erase:30000,restart:8000})[phase]??5000;
    current();
    let timer,receive;
    try {
      await new Promise((resolve,reject)=>{
        cancel=reject;
        receive=e=>{
          if(e.data[0]!==0xf0)return;
          try {
            current();
            if(phase==='status') {
              need(parseStatus(e.data)==='loader','Устройство не подтвердило режим загрузчика.');
            } else {
              const f=decodeFrame(e.data);
              need(f?.count===1 && f.index===0 && f.data.length===3 && f.data[0]===0x14 && f.data[1]===8,
                   'Неожиданный ответ загрузчика.');
              need(f.data[2]===0,'Ошибка загрузчика, код '+f.data[2]+'.');
            }
            resolve();
          } catch(err) {reject(err);}
        };
        input.addEventListener('midimessage',receive);
        timer=setTimeout(()=>reject(new Error('Загрузчик не подтвердил команду вовремя.')),timeout);
        output.send(raw);
      });
    } finally {
      clearTimeout(timer);
      cancel=undefined;
      input.removeEventListener('midimessage',receive);
    }
  };
  usb.addEventListener('disconnect',usbChange);
  usb.addEventListener('connect',usbChange);
  access.addEventListener('statechange',changed);
  try {
    await verifyUSB();
    await input.open(); await output.open();
    await verifyUSB();
    await exchange({raw:statusQuery(),phase:'status'});
  } catch(err) {await close();throw err;}

  async function write(image,action,progress) {
    need(!used && !busy,'Сеанс уже использован.');
    used=busy=true;
    try {
      need(action==='restore' && image.hash===V110,
           'Установка Lab 04 отключена. Разрешён только возврат на Valeton 1.1.0.');
      // Rebuild and hash the complete immutable-by-ownership transcript immediately before use.
      const {packets,summary}=await verifiedPackets({hash:V110,sections:image.sections});
      await verifyUSB();
      for(let i=0;i<packets.length;i++) {
        const packet=packets[i];
        if(packet.phase==='erase') await verifyUSB();
        progress({phase:packet.phase,section:packet.section,acked:i,total:packets.length});
        await exchange(packet);
        if(packet.phase==='erase') await pause(10000);
        if(['start','finish'].includes(packet.phase)) await pause(1500);
      }
      return summary;
    } finally { busy=false;await close(); }
  }
  return {write,close};
}
