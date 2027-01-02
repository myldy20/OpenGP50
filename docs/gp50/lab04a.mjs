import {check04a} from './bench.mjs?direct=04a';
import {mountBench} from './bench-ui.mjs';

mountBench({
  action:'lab04a',phrase:'LAB 04A',report:'BRK50-Lab04A.json',automatic:true,
  initial:'Подождите, пока браузер проверит сборку.',
  checked:'04A · 105 452 байта · SHA-256 совпал',
  target:'Загрузчик сотрёт и заново запишет программы DSP и контроллера BRK50 04A.',
  button:'Стереть две программы и записать 04A',
  done:'Следите за дисплеем. После заставки проверьте байпас и Twin. Если что-то не так, не нажимайте SAVE.',
  async prepare(){
    const response=await fetch('./brk50.fixture.gz?v=16d87d54',{cache:'no-store'});
    if(!response.ok)throw new Error('Не удалось загрузить 04A. Запись не начата.');
    return check04a(new Uint8Array(await response.arrayBuffer()));
  }
});
