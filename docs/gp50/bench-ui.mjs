import {bindLoader,loaderFilter} from './bench.mjs?direct=04a';

const $=id=>document.getElementById(id);
const say=(id,s,cls='')=>{ $(id).textContent=s; $(id).className=cls; };
const fmt=n=>n.toLocaleString('ru-RU');
const phaseName={status:'Проверка режима',start:'Начало сеанса',erase:'Стирание',data:'Запись',finish:'Завершение секции',restart:'Перезапуск'};
const hint='Если загрузчик уже на экране и не перезапускается, выберите его ниже. Вторично входить в режим обновления не нужно. Если загрузчик нестабилен, остановитесь.';
// The entry module fixes the job. No URL, report or file field can switch modes.
export function mountBench(job) {
  const {action,phrase}=job;
  if (document.body.dataset.job!==action) throw new Error('Несовместимая страница. Запись заблокирована.');
  let busy=false,started=false,ready=false,connected,image,report,expires;
  const midi=()=>navigator.requestMIDIAccess({sysex:true});
  const setBusy=value=>{
    busy=value;
    for (const id of ['prepare','loader','ready','risk','confirm']) $(id).disabled=value||started;
    if($('stock'))$('stock').disabled=value||started;
    $('loader').disabled=value||!ready||!!connected||started;
    $('report').disabled=value || !report?.stage;
    arm();
  };
  function arm(){
    $('write').disabled=busy || started || !ready || !connected?.valid || !$('ready').checked ||
      !$('risk').checked || $('confirm').value!==phrase || performance.now()>=expires;
  }
  function reset(){
    if(busy || started)return;
    const previous=connected;
    connected=undefined;
    previous?.close();
    ready=false;image=undefined;
    if(job.automatic)$('prepare').hidden=true;
    report={lab:4,action,hardwareWriteAttempted:false,physicalRestoreVerified:false,identityVerified:false};
    $('danger').hidden=$('progress').hidden=true;
    $('confirm').value='';$('ready').checked=$('risk').checked=false;
    for(const id of ['files-msg','loader-msg','write-msg'])say(id,'');
    $('loader-hint').textContent=job.initial;
    $('phrase').textContent=phrase;
    $('step').textContent='БЕЗ ЗАПИСИ';
    setBusy(false);
  }
  async function run(id,fn){
    if(busy||started)return;
    setBusy(true);
    try {delete report.error; await fn();}
    catch(err){
      if(job.automatic && id==='files-msg')$('prepare').hidden=false;
      report.error=err.message;
      say(id,err.message,'error');
    } finally {setBusy(false);}
  }
  async function prepare(){
    report.stage='files';
    say('files-msg','Проверяем сборку и все пакеты…');
    const data=await job.prepare();
    image=data.image;
    ready=true;
    $('loader-hint').textContent=hint;
    if(action==='restore')report.stock=image.hash;
    report[action==='restore'?'restore':'forward']=data.summary;
    report.image=image.hash;report.stage='files-ok';
    say('files-msg',job.checked+' · '+fmt(data.summary.frames)+' кадров.','good');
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
    connected=await bindLoader(navigator.usb,device,await midi(),action);
    report.stage='loader-ok';
    say('loader-msg','GP-50 · USB 84ef:018b · Загрузчик ответил. Запись ещё не начата.','good');
    $('danger').hidden=false;
    $('target').textContent=job.target+' Не отключайте USB и питание до завершения обновления.';
    $('write').textContent=job.button;
    $('confirm').value='';$('ready').checked=$('risk').checked=false;
    const session=connected;
    expires=performance.now()+180000;
    const watch=setInterval(()=>{
      if(connected!==session||started){clearInterval(watch);return;}
      if(session.valid && performance.now()<expires)return;
      clearInterval(watch);
      const disconnected=!session.valid;
      connected=undefined;session.close();$('danger').hidden=true;
      report.stage=disconnected?'disconnected':'expired';
      say('loader-msg',disconnected?'Связь прервалась. Запись заблокирована.':'Прошло три минуты. Выберите загрузчик заново.','error');
      setBusy(false);
    },500);
  }
  const leave=e=>{e.preventDefault();e.returnValue='';};
  async function write(){
    if(!connected?.valid || performance.now()>=expires || !ready || !image ||
       $('confirm').value!==phrase || !$('risk').checked || !$('ready').checked)return;
    await navigator.locks.request('opengp50-update',{ifAvailable:true},async lock=>{
      if(!lock)throw new Error('Закройте другие вкладки прошиватора.');
      if(document.hidden || !connected?.valid || performance.now()>=expires)throw new Error('Выберите загрузчик в активном окне.');
      started=true;
      const session=connected;
      connected=undefined;
      window.addEventListener('beforeunload',leave);
      report.stage='transfer';report.start=new Date().toISOString();
      $('progress').hidden=false;
      say('write-msg','Повторная проверка загрузчика и потока…');
      $('step').textContent='СЕАНС';
      let wake;
      try {
        try {wake=await navigator.wakeLock?.request('screen');} catch { /* also require OS sleep disabled */ }
        const result=await session.write(image,action,state=>{
          const {phase,section,acked,total}=state;
          report.last=state;
          if(phase==='erase')report.hardwareWriteAttempted=true;
          if(phase==='restart')report.sectionsAcknowledged=true;
          if(phase!=='data'||acked%64===0) {
            $('progress').max=total;$('progress').value=acked;
            say('write-msg',phaseName[phase]+' '+section+' · '+fmt(acked)+' / '+fmt(total)+'. Не отключайте USB и питание.');
          }
        });
        $('progress').value=result.frames;
        report.stage='final-ack';report.confirmedFrames=result.frames;
        $('step').textContent='ПРОВЕРЬТЕ ЗАПУСК';
        say('write-msg','Загрузчик подтвердил передачу. '+job.done,'good');
      } catch(err) {
        $('step').textContent='ПРОВЕРЬТЕ ПЕДАЛЬ';
        report.stage='stopped';
        const detail=report.last?.phase==='restart'?'Обе секции подтверждены. Ответ на перезапуск не получен. Проверьте экран педали.':
          report.hardwareWriteAttempted?'Секции могут быть записаны частично.':'Подтверждения начала записи нет.';
        throw new Error(err.message+' '+detail+' Повтора нет. Не отключайте питание и USB при активном обновлении. Сохраните JSON.');
      } finally {
        report.end=new Date().toISOString();
        window.removeEventListener('beforeunload',leave);
        await wake?.release().catch(()=>{});
      }
    });
  }
  if($('stock'))$('stock').onchange=()=>reset();
  $('prepare').onclick=()=>{reset();run('files-msg',prepare);};
  $('loader').onclick=()=>run('loader-msg',connect);
  for(const id of ['ready','risk','confirm'])$(id).oninput=arm;
  $('write').onclick=e=>{arm();if(e.isTrusted && !$('write').disabled)run('write-msg',write);};
  $('report').onclick=()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    a.download=job.report;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  reset();
  if(job.automatic)run('files-msg',prepare);
}
