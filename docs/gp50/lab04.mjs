import {V110,MAX_FILE,inspect} from './container.mjs';
import {rehearse} from './protocol.mjs';
import {bindLoader,loaderFilter} from './bench.mjs?restore=1';

const $=id=>document.getElementById(id);
const say=(id,s,cls='')=>{ $(id).textContent=s; $(id).className=cls; };
const fmt=n=>n.toLocaleString('ru-RU');
const action='restore',phrase='GP-50 1.1.0';
const phaseName={status:'Проверка режима',start:'Начало сеанса',erase:'Стирание',data:'Запись',finish:'Завершение секции',restart:'Перезапуск'};
const hint='Если загрузчик уже на экране и не перезапускается, выберите его ниже. Вторично входить в режим обновления не нужно. Если загрузчик нестабилен, остановитесь.';
let busy=false,started=false,ready=false,connected,image,report,expires;
const midi=()=>navigator.requestMIDIAccess({sysex:true});
const setBusy=value=>{
  busy=value;
  for (const id of ['stock','prepare','loader','ready','risk','confirm']) $(id).disabled=value||started;
  $('loader').disabled=value||!ready||!!connected||started;
  $('report').disabled=value || !report?.stage;
  arm();
};
function arm(){
  $('write').disabled=busy || started || !ready || !connected || !$('ready').checked ||
    !$('risk').checked || $('confirm').value!==phrase || performance.now()>=expires;
}
function reset(){
  if(busy || started)return;
  const previous=connected;
  connected=undefined;
  previous?.close();
  ready=false;image=undefined;
  report={lab:4,action,hardwareWriteAttempted:false,physicalRestoreVerified:false,identityVerified:false};
  $('danger').hidden=$('progress').hidden=true;
  $('confirm').value='';$('ready').checked=$('risk').checked=false;
  for(const id of ['files-msg','loader-msg','write-msg'])say(id,'');
  $('loader-hint').textContent='Сначала проверьте оригинальный файл 1.1.0.';
  $('phrase').textContent=phrase;
  $('step').textContent='БЕЗ ЗАПИСИ';
  setBusy(false);
}
async function run(id,fn){
  if(busy||started)return;
  setBusy(true);
  try {delete report.error; await fn();}
  catch(err){
    report.error=err.message;
    say(id,err.message,'error');
  } finally {setBusy(false);}
}
async function readFile(id,max){
  const f=$(id).files[0];
  if(!f || !f.size || f.size>max)throw new Error('Выберите исходный ZIP или BIN Valeton 1.1.0.');
  return new Uint8Array(await f.arrayBuffer());
}
async function prepare(){
  report.stage='files';
  const stock=await inspect(await readFile('stock',MAX_FILE));
  if(stock.hash!==V110)throw new Error('Нужна именно GP-50 версии 1.1.0.');
  const restore=await rehearse(stock);
  report.stock=stock.hash;report.restore=restore;
  const msg='Valeton 1.1.0 проверена. Для возврата подготовлено '+fmt(restore.frames)+' кадров.';
  image=stock;ready=true;
  $('loader-hint').textContent=hint;
  report.image=image.hash;report.stage='files-ok';
  say('files-msg',msg,'good');
}
async function connect(){
  if(!ready || !image || connected)return;
  report.stage='choose-loader';
  if(!navigator.usb || !navigator.requestMIDIAccess || !navigator.locks || window!==window.top)
    throw new Error('Откройте страницу отдельно в настольном Chrome с WebUSB и Web MIDI.');
  let device;
  try {device=await navigator.usb.requestDevice({filters:[loaderFilter]});}
  catch(err) {
    if(err.name!=='NotFoundError')throw err;
    throw new Error('Загрузчик не выбран. Если список пуст, сохраните JSON. Запись заблокирована.');
  }
  const locks=await navigator.locks.query();
  if (locks.held.some(lock=>lock.name==='opengp50-update'))throw new Error('Идёт запись в другой вкладке.');
  report.usb={vid:device.vendorId,pid:device.productId};
  connected=await bindLoader(navigator.usb,device,await midi());
  report.stage='loader-ok';
  say('loader-msg','USB 84ef:018b и режим загрузчика подтверждены. Запись ещё не начата. Браузер не доказывает, что выбранный USB и порт MIDI принадлежат одной педали.','good');
  $('danger').hidden=false;
  $('target').textContent='Будут восстановлены DSP и контроллер Valeton 1.1.0. Не отключайте USB и питание до завершения обновления.';
  $('write').textContent='Стереть программы и вернуть 1.1.0';
  $('confirm').value='';$('ready').checked=$('risk').checked=false;
  const session=connected;
  expires=performance.now()+180000;
  setTimeout(()=>{
    if(connected!==session||started)return;
    connected=undefined;session.close();$('danger').hidden=true;
    say('loader-msg','Прошло три минуты. Выберите загрузчик заново.');
    setBusy(false);
  },180000);
}
const leave=e=>{e.preventDefault();e.returnValue='';};
async function write(){
  if(!connected || performance.now()>=expires || !ready || !image ||
     $('confirm').value!==phrase || !$('risk').checked || !$('ready').checked)return;
  await navigator.locks.request('opengp50-update',{ifAvailable:true},async lock=>{
    if(!lock)throw new Error('Закройте другие вкладки прошиватора.');
    if(document.hidden || performance.now()>=expires)throw new Error('Выберите загрузчик в активном окне.');
    started=true;
    const session=connected;
    connected=undefined;
    window.addEventListener('beforeunload',leave);
    report.stage='transfer';report.start=new Date().toISOString();
    $('progress').hidden=false;
    $('step').textContent='СЕАНС';
    let wake;
    try {
      try {wake=await navigator.wakeLock?.request('screen');} catch { /* also require OS sleep disabled */ }
      const result=await session.write(image,action,state=>{
        const {phase,section,acked,total}=state;
        report.last=state;
        if(phase==='erase')report.hardwareWriteAttempted=true;
        if(phase!=='data'||acked%64===0) {
          $('progress').max=total;$('progress').value=acked;
          say('write-msg',phaseName[phase]+' '+section+' · '+fmt(acked)+' / '+fmt(total)+'. Не отключайте USB и питание.');
        }
      });
      $('progress').value=result.frames;
      report.stage='final-ack';report.confirmedFrames=result.frames;
      $('step').textContent='ПРОВЕРЬТЕ ЗАПУСК';
      say('write-msg','Загрузчик подтвердил передачу. Проверьте штатный запуск, версию 1.1.0, банк и звук.','good');
    } catch(err) {
      $('step').textContent='ПРОВЕРЬТЕ ПЕДАЛЬ';
      report.stage='stopped';
      const detail=report.last?.phase==='restart'?'Статус последней команды неизвестен. Педаль могла перезапуститься.':
        report.hardwareWriteAttempted?'Секции могут быть записаны частично.':'Подтверждения начала записи нет.';
      throw new Error(err.message+' '+detail+' Повтора нет. Не отключайте питание и USB при активном обновлении. Сохраните JSON.');
    } finally {
      report.end=new Date().toISOString();
      window.removeEventListener('beforeunload',leave);
      await wake?.release().catch(()=>{});
    }
  });
}
$('stock').onchange=()=>reset();
$('prepare').onclick=()=>{reset();run('files-msg',prepare);};
$('loader').onclick=()=>run('loader-msg',connect);
for(const id of ['ready','risk','confirm'])$(id).oninput=arm;
$('write').onclick=e=>{arm();if(e.isTrusted && !$('write').disabled)run('write-msg',write);};
$('report').onclick=()=>{
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
  a.download='BRK50-Lab04-'+action+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
reset();
