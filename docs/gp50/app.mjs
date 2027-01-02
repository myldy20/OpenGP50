import {inspect, LAB, V110, MAX_FILE, inflate} from './container.mjs';
import {probe, rehearse, rehearseReturn} from './protocol.mjs';
import {backupPresets,checkBank,matchBank} from './backup.mjs';
import {recoveryCheck} from './recovery.mjs';

const $ = id => document.getElementById(id);
const fmt = n => n.toLocaleString('ru-RU');
const hex = n => n.toString(16).padStart(4,'0').toUpperCase();
let current, generation=0, running=false;
const report={version:4, hardwareWrite:false};

function message(id,text,style='') {
  $(id).textContent=text;
  $(id).className=style;
}
function updateSave() {
  $('save').disabled = !(report.file || report.usb || report.backup || report.comparison || report.recovery) || running || simulating;
}

async function readLab() {
  let bytes;
  if ($('embedded-example')) {
    const fixture=Uint8Array.from(atob($('embedded-example').textContent),c=>c.charCodeAt(0));
    bytes=await inflate(fixture,'gzip',105452);
  } else {
    const response=await fetch('./brk50.fixture.gz',{cache:'no-store'});
    if (!response.ok) throw new Error('Пример не загрузился. Обновите страницу.');
    const data=new Uint8Array(await response.arrayBuffer());
    // Some static site hosts apply Content-Encoding: gzip to .gz resources.
    bytes=data[0]===0x1f ? await inflate(data,'gzip',105452) : data;
  }
  const image=await inspect(bytes);
  if (image.hash!==LAB) throw new Error('Файл примера не совпадает со сборкой BRK50.');
  return image;
}

let simulating=false;
async function loadFile(file) {
  const version=++generation;
  current=null;
  simulating=false;
  delete report.file;
  delete report.simulation;
  updateSave();
  $('details').hidden=true;
  $('drop').classList.toggle('compact', true);
  $('file-label').textContent = file ? file.name : 'BRK50 · пример из проекта';
  message('feedback','Проверка файла…');
  message('stream','');
  message('recovery-sim',file?'Проверка файла…':'');
  try {
    if (file && file.size>MAX_FILE) throw new Error('Файл больше 8 МиБ.');
    const image=file ? await inspect(new Uint8Array(await file.arrayBuffer())) : await readLab();
    if (generation!==version) return;
    current=image;
    const {name,compressed,hash,size,bytes:binBytes,sections}=image;
    report.file={name,compressed,sha256:hash,uncompressedPayload:size,binBytes,
      sections:sections.map(({id,title,address,crc,len})=>({id,title,address,crc16:hex(crc),bytes:len}))};
    $('sections').replaceChildren();
    for (const {title,len,crc} of sections) {
      const row=$('sections').insertRow();
      for(const cell of [title,fmt(len),hex(crc)]) row.insertCell().textContent=cell;
    }
    message('feedback','Совпали SHA-256 файла и CRC всех секций.','good');
    $('image').textContent=name;
    $('sha').textContent=hash;
    $('format').textContent=compressed?'HTFW · LZO':'HTFW';
    $('note').textContent=hash===V110
      ? 'Симуляция сравнивает пакеты BRK50 и возврата на 1.1.0. Меняются только программы DSP и контроллера в виртуальном устройстве.'
      : hash===LAB ? 'Лабораторная сборка. Можно сверить пакетную передачу с эталоном без подключения педали.'
      : 'Симуляция восстановления 1.0.5 охватывает только программы DSP и контроллера. Три секции данных остаются без изменений.';
    $('simulate').textContent=hash===V110?'Повторить симуляцию':'Проверить пакеты без педали';
    $('simulate').disabled=false;
    $('details').hidden=false;
    if (hash===V110) await simulate();
    else if (file) message('recovery-sim','Выбран другой образ. Для проверки возврата нужна заводская 1.1.0.','error');
  } catch (err) {
    if (generation!==version) return;
    current=null;
    report.file={error:err.message};
    message('feedback',err.message,'error');
    message('recovery-sim',err.message,'error');
  }
  updateSave();
}
$('choose').onclick=()=>$('file').click();
$('recovery-file').onclick=$('choose').onclick;
$('valeton-110').href=document.querySelector('footer a[href*="gp-50-firmware-v1-1-0"]').href;
$('file').onchange=e=>{
  const file=e.target.files[0]; e.target.value='';
  if (file) loadFile(file);
};
$('sample').onclick=()=>loadFile(null);
for (const type of ['dragover','drop']) window.addEventListener(type,e=>e.preventDefault());
for (const type of ['dragover','dragleave','drop']) $('drop').addEventListener(type,e=>{
  e.preventDefault();
  $('drop').classList.toggle('drag',type==='dragover');
  if (type==='drop' && e.dataTransfer.files.length===1) loadFile(e.dataTransfer.files[0]);
  else if(type==='drop') {
    ++generation; current=null; simulating=false; delete report.file; delete report.simulation;
    message('recovery-sim','');
    $('details').hidden=true; $('file-label').textContent='Перетащите файл сюда';
    $('drop').classList.remove('compact');
    message('feedback','Выберите один файл.','error'); updateSave();
  }
});
async function simulate() {
  const image=current;
  if (!image || simulating) return;
  simulating=true;
  delete report.simulation;
  updateSave();
  $('simulate').disabled=true;
  const pair=image.hash===V110;
  if (pair) message('recovery-sim','Сверяем оба потока данных…');
  message('stream','Сравнение пакетов…');
  try {
    const result=pair ? await rehearseReturn(image,await readLab()) : await rehearse(image);
    if (current!==image) return;
    report.simulation=result;
    if (pair) {
      const note='Оба потока совпали с эталонами. BRK50 — '+fmt(result.forward.frames)+
        ' кадров, возврат на 1.1.0 — '+fmt(result.restore.frames)+'. Записи на педаль не было.';
      message('stream',note,'good');
      message('recovery-sim',note,'good');
    } else message('stream','Совпадение с эталоном — '+fmt(result.frames)+' из '+fmt(result.frames)+'. В педаль отправлено 0 байт.','good');
  } catch(err) {
    if (current===image) {
      message('stream',err.message,'error');
      if (pair) message('recovery-sim',err.message,'error');
    }
  } finally {
    if (current===image) {
      simulating=false;
      $('simulate').disabled=false;
      updateSave();
    }
  }
}
$('simulate').onclick=simulate;

function setBusy(value) {
  running=value;
  $('probe').disabled=value;
  $('backup-start').disabled=value;
  $('bank-compare').disabled=value;
  $('route-next').disabled=value;
  $('route-reset').disabled=value;
  updateSave();
}
function midiAccess() {
  if (!navigator.requestMIDIAccess) throw new Error('Web MIDI недоступен. Откройте сайт по HTTPS в Chrome или Edge на компьютере.');
  return navigator.requestMIDIAccess({sysex:true});
}
function problem(err) {
  return ['SecurityError','NotAllowedError'].includes(err.name)
    ? 'Нет разрешения MIDI с SysEx. Проверьте настройки сайта в браузере.' : err.message;
}
function recordMode(mode) {
  report.usb={mode,time:new Date().toISOString()};
  $('usb-state').textContent={stock:'VALETON',loader:'ЗАГРУЗЧИК','open-port':'OPEN FW'}[mode];
  message('usb',{
    stock:'Получен ответ штатной программы. Можно сохранить копию пресетов.',
    loader:'Ответил загрузчик GP-50. Команды обновления не отправлялись.',
    'open-port':'Обнаружен порт Open FW. Запрос отключён из-за автоподтверждения в старых сборках.'
  }[mode],'good');
}

const firstHint=$('route-hint').textContent;
let route=recoveryCheck();
function showRoute() {
  const stage=route.report.stage;
  const actions={
    before:['Считать версию',firstHint],
    loader:['Проверить загрузчик','Убавьте громкость. Отключите USB и внешний блок питания, выключите GP-50. Зажмите оба футсвитча A и B и нажмите ручку PARA. Удерживая все три, подключите штатный адаптер 9 В. Когда появится Firmware Update/Restore, отпустите кнопки и подключите USB. Обновление не запускайте.'],
    after:['Проверить возврат','Если обновление не запускалось и экран предлагает перезапуск, следуйте подсказке на нём. Включите GP-50 без зажатых кнопок и проверьте обычный режим по USB. Если идёт запись, не прерывайте её. При проблемах сохраните отчёт.'],
    done:['','Скачайте отчёт JSON. Он подтверждает смену режимов. Восстановление прошивки на устройстве не проверялось.'],
    changed:['','Скачайте отчёт JSON и сохраните старую копию банка. Проверьте, что подключена та же GP-50.']
  };
  const [label,hint]=actions[stage];
  const step=['before','loader','after','done','changed'].indexOf(stage);
  document.querySelectorAll('#route li').forEach((li,i)=>{
    li.className=i===2 && stage==='changed'?'error':i<step?'good':'';
    if (i===step) li.setAttribute('aria-current','step');
    else li.removeAttribute('aria-current');
  });
  $('route-next').textContent=label;
  $('route-next').hidden=!label;
  $('route-reset').hidden=stage==='before';
  $('route-hint').textContent=hint;
}
$('route-reset').onclick=()=>{
  if (running) return;
  route=recoveryCheck();
  delete report.recovery;
  message('route-status','');
  showRoute();
  updateSave();
};
$('route-next').onclick=async()=>{
  if (running) return;
  setBusy(true);
  report.recovery=route.report;
  delete route.report.error;
  delete route.report.last;
  message('route-status','Ждём ответ GP-50…');
  try {
    const seen=await route.check(await midiAccess());
    recordMode(seen.mode);
    report.usb={...seen};
    const notes={
      loader:'По USB прочитана Valeton 1.1.0. Несохранённых правок нет.',
      after:'Загрузчик ответил. Страница отправила только запрос режима.',
      done:'Снова 1.1.0. Списки пресетов, IR и SnapTone совпали.',
      changed:'Снова 1.1.0, но списки слотов отличаются.'
    };
    showRoute();
    message('route-status',notes[route.report.stage],route.report.stage==='changed'?'error':'good');
  } catch(err) {
    const reason=problem(err);
    route.report.error=reason;
    report.usb=route.report.last || {time:new Date().toISOString(),error:reason};
    $('usb-state').textContent='ПРОВЕРЬТЕ';
    message('usb',reason,'error');
    message('route-status',reason+' Шаг не засчитан. Можно сохранить отчёт JSON.','error');
  } finally { setBusy(false); }
};

$('probe').onclick=async()=>{
  if (running) return;
  setBusy(true);
  $('usb-state').textContent='ПРОВЕРКА';
  message('usb','Разрешите доступ к MIDI и SysEx, если браузер спросит.');
  try {
    const {mode}=await probe(await midiAccess());
    recordMode(mode);
  } catch (err) {
    const reason=problem(err);
    report.usb={error:reason,time:new Date().toISOString()};
    $('usb-state').textContent='НЕТ СВЯЗИ';
    message('usb',reason,'error');
  } finally { setBusy(false); }
};

let cancelBackup, archive;
const bar=$('backup-progress');
function bankProgress(data) {
  if (data.mode && data.mode!==report.usb?.mode) recordMode(data.mode);
  if (data.firmware && data.stage==='inventory') {
    report.usb.firmware=data.firmware;
    message('usb','Штатная прошивка Valeton '+data.firmware+'. Версия прочитана по USB.','good');
  }
  // Diagnostic report never contains preset names, raw MIDI or global settings.
  delete report.backup.slot;
  Object.assign(report.backup,data);
  bar.value=data.read+data.verified;
  const version=data.firmware ? 'GP-50 '+data.firmware+' · ' : '';
  const notes={
    status:'Проверяем подключение…', version:'Читаем версию…',
    inventory:'Читаем список пресетов…', assets:'Проверяем слоты IR и SnapTone…',
    read:'Первое чтение, '+data.read+' из 100. Не трогайте педаль.',
    verify:'Повторная сверка, '+data.verified+' из 100. Не трогайте педаль.',
    check:'Сверяем настройки и списки слотов…', zip:'Собираем ZIP…',
    ready:'Все 100 пресетов совпали при повторном чтении. Скачайте ZIP.'+
      (data.unsaved ? ' Несохранённые правки активного пресета в копию не вошли.' : '')
  };
  if (notes[data.stage]) message('backup-state',version+notes[data.stage],data.stage==='ready'?'good':'');
}
$('backup-cancel').onclick=()=>cancelBackup?.abort();
$('bank-compare').onclick=()=>{if(!running)$('bank-file').click();};
$('bank-file').onchange=async event=>{
  const file=event.target.files[0];
  event.target.value='';
  if(!file || running)return;
  setBusy(true);
  const state=report.comparison={time:new Date().toISOString(),checked:0,hardwareWrite:false};
  cancelBackup=new AbortController();
  const signal=cancelBackup.signal;
  $('backup-cancel').hidden=false;
  message('compare-state','Проверяем ZIP…');
  try {
    if (file.size>524288)throw new Error('Выберите исходный ZIP пресетов OpenGP50 для версии 1.1.0.');
    const bank=await checkBank(new Uint8Array(await file.arrayBuffer()));
    signal.throwIfAborted();
    message('compare-state','Читаем педаль…');
    const changes=await matchBank(await midiAccess(),bank,n=>{
      state.checked=n;
      message('compare-state','Сверено '+n+' из 100. Не трогайте педаль.');
    },signal);
    recordMode('stock');
    report.usb.firmware='1.1.0';
    state.changed=changes;
    const diff=Object.values(changes).some(slots=>slots.length);
    const slots=changes.presets.map(i=>String(i).padStart(2,'0')).join(', ');
    const note=diff ? 'Отличия от ZIP. Пресеты '+(slots||'совпали')+
      '. Изменённых слотов IR — '+changes.ir.length+', SnapTone — '+changes.snapTone.length+'. Сохраните старый ZIP.' :
      'Valeton 1.1.0. Совпали все 100 пресетов и списки IR и SnapTone. Аудиофайлы не проверялись.';
    message('compare-state',note,diff?'error':'good');
  } catch(err) {
    // Report only the step, never archive contents or parser diagnostics.
    state.stopped=true;
    const errText=err instanceof SyntaxError || err instanceof TypeError ? 'Не удалось проверить формат ZIP или подключение.' : problem(err);
    message('compare-state',signal.aborted?'Сверка отменена.':errText,'error');
  } finally {
    cancelBackup=undefined;
    $('backup-cancel').hidden=true;
    setBusy(false);
  }
};
$('backup-start').onclick=async()=>{
  if (running) return;
  setBusy(true);
  archive=null;
  delete report.usb;
  report.backup={time:new Date().toISOString(),stage:'access'};
  cancelBackup=new AbortController();
  $('backup-start').hidden=true;
  $('backup-download').hidden=true;
  $('backup-cancel').hidden=false;
  bar.value=0; bar.hidden=false;
  $('usb-state').textContent='ПРОВЕРКА';
  message('usb','Разрешите доступ к MIDI и SysEx, если браузер спросит.');
  message('backup-state','Подключение к GP-50…');
  try {
    archive=await backupPresets(await midiAccess(),{progress:bankProgress,signal:cancelBackup.signal});
    $('backup-download').hidden=false;
    $('backup-start').textContent='Прочитать заново';
  } catch(err) {
    const reason=cancelBackup.signal.aborted ? 'Чтение отменено.' : problem(err);
    report.backup.error=reason;
    if (!report.usb) {
      report.usb={error:reason,time:new Date().toISOString()};
      $('usb-state').textContent='USB MIDI';
      message('usb',reason);
    }
    message('backup-state',reason+' Архив не создан. Сохраните отчёт JSON для диагностики.','error');
  } finally {
    cancelBackup=undefined;
    bar.hidden=true;
    $('backup-cancel').hidden=true;
    $('backup-start').hidden=false;
    setBusy(false);
  }
};

function download(name,body,type) {
  const a=document.createElement('a');
  const url=URL.createObjectURL(new Blob([body],{type}));
  a.href=url; a.download=name; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),10000);
}
$('backup-download').onclick=()=>{
  if (archive) download('GP-50-'+report.backup.firmware+'-presets.zip',archive,'application/zip');
};
$('save').onclick=()=>download('OpenGP50-report.json',JSON.stringify(report,null,2)+'\n','application/json');
