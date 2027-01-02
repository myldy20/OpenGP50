// Two separate workflows for one GP-50 already in its factory loader.
// Not imported by the checker or OpenGP50.html. No loader entry, automatic
// retries, arbitrary images, raw packet input, or boot confirmation.
import {V110,inflate,inspect} from './container.mjs';
import {candidates,decodeFrame,parseStatus,statusQuery,verifiedPackets} from './protocol.mjs';

const need=(ok,reason)=>{if (!ok) throw new Error(reason);};

// Never follow the simulator's current LAB alias into a future release.
// The two pages choose the job at session creation. A legacy call is restore-only.
export const LAB04A='16d87d54c784064827940a0630de0caa0b009550b5b945f635aa15513d46397f';
const wire04a='9e2154f9d71587c6164b5cbe8457f230e4261cc3fbe1eb4b091b1aaf096ed1cd';
const mismatch='Образ или поток 04A не совпал с проверенной сборкой. Запись запрещена.';

async function plan04a(image) {
  need(image.hash===LAB04A && image.sections.length===2,mismatch);
  const [dsp,app]=image.sections;
  need(dsp.id===0x63 && dsp.data.length===47220 && app.id===0x62 && app.data.length===58144,mismatch);
  // The linked .bootrec page at 0x18600 must be a new trial, never pre-confirmed.
  need(app.data.subarray(0x8600,0x8700).every(b=>b===255),mismatch);
  const result=await verifiedPackets({hash:LAB04A,sections:[dsp,app]});
  need(result.summary.hash===wire04a && result.summary.frames===5554,mismatch);
  return result;
}

export async function check04a(bytes) {
  // Some hosts decode the gzip response for us.
  const raw=bytes[0]===31 ? await inflate(bytes,'gzip',105452) : bytes;
  need(raw.length===105452,mismatch);
  const image=await inspect(raw);
  const {summary}=await plan04a(image);
  return {image,summary};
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
export async function bindLoader(usb,device,access,job='restore') {
  need(job==='restore' || job==='lab04a','Установка Lab 04 отключена.');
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
      need(action===job && image.hash===(job==='restore'?V110:LAB04A),
           'Установка Lab 04 отключена. Образ должен соответствовать выбранному режиму.');
      await verifyUSB();
      // Rebuild and hash the complete immutable-by-ownership transcript immediately before use.
      const {packets,summary}=job==='lab04a' ? await plan04a(image) :
        await verifiedPackets({hash:V110,sections:image.sections});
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
  return {write,close,get valid(){return !invalid && !used;}};
}
