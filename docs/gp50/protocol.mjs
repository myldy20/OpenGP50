// GP-50 framing (tools/gp5_proto.py). Only the fixed status request reaches a MIDI port.
// The offline encoder below has no transport argument and never touches navigator.
import {LAB, V105, digest} from './container.mjs';

function crc8(data) {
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

function statusQuery() { return frame([0x12,0x30]); }

export function parseStatus(raw) {
  if (raw.length !== 18 || raw[0] !== 0xf0 || raw[17] !== 0xf7) return null;
  const body = new Uint8Array(8);
  for (let i=0; i<8; i++) {
    const high=raw[i*2+1], low=raw[i*2+2];
    if (high>15 || low>15) return null;
    body[i] = (high<<4) | low;
  }
  const crc=body[0]; body[0]=0;
  if (crc8(body) !== crc || ![0,1,0,4,0x11,0x30,1].every((v,i)=>v===body[i])) return null;
  return body[7] === 0 ? 'stock' : body[7] === 1 ? 'loader' : null;
}

// Keep the exact model token, not the GP-5 substring. USB identity cannot be verified with Web MIDI.
function candidates(ports) {
  return Array.from(ports.values()).filter(p => p.state === 'connected' &&
    /(?:^|[ :(_-])GP-50(?=$|[ :)._-])/i.test(p.name) &&
    !/bluetooth|\bble\b/i.test(p.name));
}
export async function probe(access, timeout=1600) {
  const inputs=candidates(access.inputs), outputs=candidates(access.outputs);
  if (inputs.length !== 1 || outputs.length !== 1) {
    if (!inputs.length && !outputs.length) throw new Error('GP-50 не найдена. Проверьте USB-кабель и закройте Valeton Suite.');
    throw new Error('Нужна одна GP-50 с одной парой MIDI-портов. Отключите лишние устройства.');
  }
  const input=inputs[0], output=outputs[0];
  // Any valid frame can confirm an Open FW trial in main.c. Do not send even a status query.
  if ([input,output].some(p=>/open|brk50/i.test(p.name))) return {mode:'open-port'};
  const base=p=>p.name.split(':')[0].replace(/\s+(?:MIDI\s+)?(?:in|out)\s*\d*$/i,'').trim().toLowerCase();
  if (base(input) !== base(output) ||
      (input.manufacturer && output.manufacturer && input.manufacturer !== output.manufacturer))
    throw new Error('Имена входа и выхода не совпали. Запрос отменён.');
  let onMessage, onChange, timer;
  try {
    await input.open();
    await output.open();
    const current = (ports,port) => {
      const list=candidates(ports); return list.length === 1 && list[0] === port;
    };
    const changed=()=> !current(access.inputs,input) || !current(access.outputs,output);
    return await new Promise((resolve,reject)=>{
      const failure=()=>reject(new Error('Набор портов изменился. Повторите проверку.'));
      onMessage=event=>{
        if (changed()) return failure();
        const mode=parseStatus(event.data);
        if (mode) resolve({mode});
      };
      onChange=()=>{ if(changed()) failure(); };
      input.addEventListener('midimessage',onMessage);
      access.addEventListener('statechange',onChange);
      if (changed()) return failure();
      timer=setTimeout(()=>reject(new Error('Порт найден, но ответа GP-50 нет. Закройте другие MIDI-приложения.')),timeout);
      output.send(statusQuery());
    });
  } finally {
    clearTimeout(timer);
    if (onMessage) input.removeEventListener('midimessage',onMessage);
    if (onChange) access.removeEventListener('statechange',onChange);
    await Promise.allSettled([input.close(),output.close()]);
  }
}

const word = n => [n&255,(n>>>8)&255,(n>>>16)&255,n>>>24];
// Golden transcripts include the status request and the single final restart frame.
// Computed with Python tools/gp50_flash.run_session, intercepted by a fake loader.
const expected = {
  [LAB]:'b99c39d7c2238f5b07e2ecf840e33b85715a0803cb1e08beef98d2f2820ec6e4',
  [V105]:'cc9e1ca500a09a56d9946daf10116331f8d30b2e207dca4db7ace4231e686203'
};
export async function rehearse(image) {
  if (!Object.hasOwn(expected,image.hash)) throw new Error('Для 1.1.0 доступна только проверка файла.');
  const selected=image.sections.filter(s=>s.id===0x63 || s.id===0x62);
  if (selected.length!==2 || selected[0].id!==0x63 || selected[1].id!==0x62)
    throw new Error('Нужны DSP и контроллер в правильном порядке.');
  const wire = new Uint8Array(4*1024*1024);
  let offset=0, frames=0;
  function record(bytes) {wire.set(bytes,offset); offset+=bytes.length; frames++;}
  record(statusQuery());
  record(frame([0x11,0x60]));
  const plan=[];
  for (const {data,id,title} of selected) {
    const buf = new Uint8Array(2+data.length);
    buf.set([0x11,id]); buf.set(data,2);
    const count=Math.ceil(buf.length/19);
    record(frame([0x11,0x61,id,0,0,0,...word(count),...word(buf.length)]));
    for (let j=0;j<count;j++) record(frame(buf.subarray(j*19,(j+1)*19),255,j&255));
    record(frame([0x11,0x6e,id,0]));
    plan.push({section:title,packets:count});
  }
  record(frame([0x11,0x6e,0x6e,0]));
  const hash=await digest(wire.subarray(0,offset));
  if (hash!==expected[image.hash]) throw new Error('Последовательность пакетов отличается от контрольной.');
  return {frames,bytes:offset,hash,plan};
}
