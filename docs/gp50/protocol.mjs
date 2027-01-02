// GP-50 framing (tools/gp5_proto.py). This module can only send whitelisted reads.
// The offline encoder below has no transport argument. Only the separate bench page
// imports the physical writer.
import {LAB, V105, V110, digest} from './container.mjs';

export function crc8(data) {
  let c = 0;
  for (const byte of data) {
    c ^= byte;
    for (let i=0; i<8; i++) c = ((c<<1) ^ (c & 128 ? 7 : 0)) & 255;
  }
  return c;
}

function frame(payload, type=1, index=0) {
  const raw = [0,type,index,payload.length,...payload];
  raw[0] = crc8(raw);
  const wire = new Uint8Array(2+raw.length*2);
  wire[0]=0xf0; wire[wire.length-1]=0xf7;
  for (let i=0; i<raw.length; i++) {
    wire[i*2+1] = raw[i] >> 4;
    wire[i*2+2] = raw[i] & 15;
  }
  return wire;
}

export function statusQuery() { return frame([0x12,0x30]); }

export function decodeFrame(raw) {
  if (raw.length < 12 || raw.length > 48 || raw.length % 2 ||
      raw[0] !== 0xf0 || raw[raw.length-1] !== 0xf7) return null;
  const body = new Uint8Array(raw.length/2-1);
  for (let i=0; i<body.length; i++) {
    const high=raw[i*2+1], low=raw[i*2+2];
    if (high>15 || low>15) return null;
    body[i] = (high<<4) | low;
  }
  const [crc,count,index,size]=body;
  body[0]=0;
  if (crc8(body)!==crc || index>=count || size!==body.length-4 ||
      (index<count-1 && size!==19)) return null;
  return {count,index,data:body.subarray(4)};
}

export function parseStatus(raw) {
  const f=decodeFrame(raw);
  if (!f || f.count!==1 || f.data.length!==4 ||
      f.data[0]!==0x11 || f.data[1]!==0x30 || f.data[2]!==1) return null;
  return f.data[3]===0 ? 'stock' : f.data[3]===1 ? 'loader' : null;
}

// Responses include two selector bytes. Globals contain variable-length TLV records.
const readSizes=new Map([[0x10,512],[0x20,342],[0x24,1362],[0x40,2002],
                         [0x43,4],[0x45,3],[0x4f,533]]);

function readRequest(selector,slot) {
  if (!readSizes.has(selector)) throw new Error('Неизвестный запрос чтения.');
  if (selector===0x4f) {
    if (!Number.isInteger(slot) || slot<0 || slot>=100) throw new Error('Неверный номер слота.');
    return frame([0x12,0x4f,slot,0,0,0]);
  }
  if (slot!==undefined) throw new Error('Лишний параметр запроса.');
  return frame([0x12,selector]);
}

function collectReply(selector) {
  const size=readSizes.get(selector);
  const bytes=new Uint8Array(size);
  let total, next=0;
  return raw=>{
    const f=decodeFrame(raw);
    if (!f) throw new Error('Повреждён MIDI-пакет. Проверьте кабель и повторите.');
    const {count,index,data}=f;
    if (index===0 && (data[0]!==0x12 || data[1]!==selector))
      throw new Error('Педаль прислала другой ответ. Закройте редактор и не трогайте органы управления.');
    if (index!==next || (total!==undefined && total!==count) || count>Math.ceil(size/19))
      throw new Error('Нарушена последовательность MIDI-пакетов.');
    total=count;
    const end=19*index+data.length;
    if (end>size || (index===count-1 && selector!==0x10 && end!==size))
      throw new Error('Неожиданный размер ответа GP-50.');
    bytes.set(data,19*index);
    if (++next===count) return bytes.slice(2,end);
    return null;
  };
}

// Keep the exact model token, not the GP-5 substring. USB identity cannot be verified with Web MIDI.
export function candidates(ports) {
  return Array.from(ports.values()).filter(p => p.state === 'connected' &&
    /(?:^|[ :(_-])GP-50(?=$|[ :)._-])/i.test(p.name) &&
    !/bluetooth|\bble\b/i.test(p.name));
}
export function probe(access,timeout=1600) {
  return withStockReader(access,undefined,undefined,timeout);
}

// Every session rechecks the device. Callers only get a bound read function,
// never the output port. No automatic retries: an export has no slot number.
export async function withStockReader(access,task,signal,timeout=2600) {
  const inputs=candidates(access.inputs), outputs=candidates(access.outputs);
  if (inputs.length !== 1 || outputs.length !== 1) {
    if (!inputs.length && !outputs.length) throw new Error('GP-50 не найдена. Проверьте USB-кабель и закройте Valeton Suite.');
    throw new Error('Нужна одна GP-50 с одной парой MIDI-портов. Отключите лишние устройства.');
  }
  const input=inputs[0], output=outputs[0];
  // A single valid frame can confirm an older Open FW trial. Do not probe it.
  if ([input,output].some(p=>/open|brk50/i.test(p.name) || /gp-50 open|brk50/i.test(p.manufacturer)))
    return {mode:'open-port'};
  const base=p=>p.name.split(':')[0].replace(/\s+(?:MIDI\s+)?(?:in|out)\s*\d*$/i,'').trim().toLowerCase();
  if (base(input) !== base(output) ||
      (input.manufacturer && output.manufacturer && input.manufacturer !== output.manufacturer))
    throw new Error('Имена входа и выхода не совпали. Запрос отменён.');
  const current=(ports,port)=>{
    const list=candidates(ports);
    return list.length===1 && list[0]===port;
  };
  let disconnected=false, cancel;
  function check() {
    signal?.throwIfAborted();
    if (disconnected || !current(access.inputs,input) || !current(access.outputs,output)) {
      disconnected=true;
      throw new Error('Набор портов изменился. Повторите проверку.');
    }
  }
  function onChange() {
    try { check(); } catch(err) { cancel?.(err); }
  }
  async function exchange(request,accept) {
    check();
    let timer, receive;
    try {
      return await new Promise((resolve,reject)=>{
        cancel=reject;
        receive=event=>{
          if (event.data[0]!==0xf0) return; // Ignore clocks and other non-SysEx events.
          try {
            check();
            const result=accept(event.data);
            if (result!==null) resolve(result);
          } catch(err) { reject(err); }
        };
        input.addEventListener('midimessage',receive);
        timer=setTimeout(()=>reject(new Error('Нет полного ответа GP-50. Закройте другие MIDI-приложения.')),timeout);
        output.send(request);
      });
    } finally {
      cancel=undefined;
      clearTimeout(timer);
      input.removeEventListener('midimessage',receive);
    }
  }
  try {
    access.addEventListener('statechange',onChange);
    signal?.addEventListener('abort',onChange);
    check();
    await input.open();
    check();
    await output.open();
    const mode=await exchange(statusQuery(),parseStatus);
    check();
    if (mode!=='stock' || !task) return {mode};
    let busy=false, closed=false;
    async function read(selector,slot) {
      if (busy || closed) throw new Error('Чтение уже выполняется или завершено.');
      busy=true;
      try {
        const request=readRequest(selector,slot);
        await new Promise(resolve=>setTimeout(resolve,120));
        if (closed) throw new Error('Сеанс завершён.');
        return await exchange(request,collectReply(selector));
      } catch(err) {
        closed=true;
        throw err;
      } finally { busy=false; }
    }
    try {
      const result=await task(read);
      check();
      return {mode,result};
    } finally { closed=true; }
  } finally {
    access.removeEventListener('statechange',onChange);
    signal?.removeEventListener('abort',onChange);
    await Promise.allSettled([input.close(),output.close()]);
  }
}

const word = n => [n&255,(n>>>8)&255,(n>>>16)&255,n>>>24];
// Golden transcripts include the status request and the single final restart frame.
// Computed with Python tools/gp50_flash.run_session, intercepted by a fake loader.
const expected = {
  [LAB]:'9e2154f9d71587c6164b5cbe8457f230e4261cc3fbe1eb4b091b1aaf096ed1cd',
  [V105]:'cc9e1ca500a09a56d9946daf10116331f8d30b2e207dca4db7ace4231e686203',
  [V110]:'172974e3ade465fdb950b39f4a3e2e6b96292330bea25d58c552e4b0d8dd4ef8'
};
export async function verifiedPackets(image) {
  if (!Object.hasOwn(expected,image.hash) || !Array.isArray(image.sections))
    throw new Error('Сначала проверьте файл прошивки.');
  const selected=image.sections.filter(s=>s.id===0x63 || s.id===0x62);
  if (selected.length!==2 || selected[0].id!==0x63 || selected[1].id!==0x62)
    throw new Error('Нужны DSP и контроллер в правильном порядке.');
  const wire = new Uint8Array(4*1024*1024);
  const packets=[];
  let offset=0;
  function record(bytes,phase,section='') {
    wire.set(bytes,offset);
    packets.push({raw:wire.subarray(offset,offset+bytes.length),phase,section});
    offset+=bytes.length;
  }
  record(statusQuery(),'status');
  record(frame([0x11,0x60]),'start');
  const plan=[];
  for (const {data,id,title} of selected) {
    const buf = new Uint8Array(2+data.length);
    buf.set([0x11,id]); buf.set(data,2);
    const count=Math.ceil(buf.length/19);
    record(frame([0x11,0x61,id,0,0,0,...word(count),...word(buf.length)]),'erase',title);
    for (let j=0;j<count;j++) record(frame(buf.subarray(j*19,(j+1)*19),255,j&255),'data',title);
    record(frame([0x11,0x6e,id,0]),'finish',title);
    plan.push({section:title,packets:count});
  }
  record(frame([0x11,0x6e,0x6e,0]),'restart');
  const hash=await digest(wire.subarray(0,offset));
  if (hash!==expected[image.hash]) throw new Error('Последовательность пакетов отличается от контрольной.');
  return {packets,summary:{frames:packets.length,bytes:offset,hash,plan}};
}
export async function rehearse(image) {
  return (await verifiedPackets(image)).summary;
}

// Compare the two streams independently. The simulated loader and PCM tests
// live in tools/gp50_roundtrip.py. Never put wire bytes into the report.
export async function rehearseReturn(stock,lab) {
  if (stock.hash!==V110 || lab.hash!==LAB) throw new Error('Нужны Valeton 1.1.0 и контрольная BRK50.');
  const forward=await rehearse(lab);
  const restore=await rehearse(stock);
  return {simulationOnly:true,hardwareWrite:false,physicalRestoreVerified:false,
          labBin:LAB,stockBin:V110,forward,restore};
}
