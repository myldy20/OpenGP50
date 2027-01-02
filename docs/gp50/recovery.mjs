// Manually restarted pedal. No update commands, port identifiers or raw catalogs in JSON.
import {withStockReader} from './protocol.mjs';
import {versionRecord} from './backup.mjs';

export function recoveryCheck() {
  const report={stage:'before',identityVerified:false,physicalRestoreVerified:false};
  let original, pending=false;

  async function snapshot(read) {
    const firmware=versionRecord(await read(0x10));
    if (firmware!=='1.1.0') return {firmware};
    const edits=await read(0x45);
    if (edits[0]>1) throw new Error('Не удалось проверить несохранённые изменения.');
    if (edits[0]) return {firmware,unsaved:true};
    // Only the catalogs are compared, not actual preset parameters, IR or model contents.
    const lists=[await read(0x40),await read(0x20),await read(0x24)];
    for (let slot=0;slot<100;slot++) {
      const pos=20*slot;
      if (lists[0][pos]!==slot || lists[0][pos+1] || lists[0][pos+2] || lists[0][pos+3])
        throw new Error('Ошибка нумерации пресетов.');
    }
    return {firmware,unsaved:false,lists};
  }

  async function check(access) {
    const stage=report.stage;
    if (pending || !['before','loader','after'].includes(stage))
      throw new Error('Проверка уже выполняется или завершена.');
    pending=true;
    delete report.last;
    try {
      // For the middle step even a stock response must not trigger any further requests.
      const {mode,result}=await withStockReader(access,stage==='loader' ? undefined : snapshot);
      const observation={time:new Date().toISOString(),mode};
      report.last=observation;
      if (mode==='open-port') throw new Error('Обнаружена Open FW. Запросы не отправлялись.');
      if (stage==='loader') {
        if (mode!=='loader') throw new Error('Ответила обычная программа. Вход в загрузчик не подтверждён.');
        report.stage='after';
      } else {
        if (mode!=='stock') throw new Error('Ответил загрузчик. Нужен обычный режим Valeton.');
        const {firmware,unsaved,lists}=result;
        Object.assign(observation,{firmware,unsaved});
        if (firmware!=='1.1.0') throw new Error('Получена версия '+firmware+'. Для этого теста нужна 1.1.0.');
        if (unsaved) throw new Error('Есть несохранённые правки. Сохраните их до выключения педали.');
        if (stage==='before') {
          original=lists;
          report.stage='loader';
        } else {
          const [presets,ir,snapTone]=lists.map((list,i)=>list.length===original[i].length &&
            list.every((byte,j)=>byte===original[i][j]));
          report.catalogMatch={presets,ir,snapTone};
          report.stage=presets && ir && snapTone ? 'done' : 'changed';
          original=undefined;
        }
      }
      report[stage]=observation;
      delete report.last;
      return observation;
    } finally { pending=false; }
  }
  return {report,check};
}
