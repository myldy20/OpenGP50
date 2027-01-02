import {V110,MAX_FILE,inspect} from './container.mjs';
import {rehearse} from './protocol.mjs';
import {mountBench} from './bench-ui.mjs';

mountBench({
  action:'restore',phrase:'GP-50 1.1.0',report:'BRK50-Lab04-restore.json',
  initial:'Сначала проверьте оригинальный файл 1.1.0.',
  checked:'Valeton 1.1.0 проверена',
  target:'Будут восстановлены DSP и контроллер Valeton 1.1.0.',
  button:'Стереть программы и вернуть 1.1.0',
  done:'Проверьте штатный запуск, версию 1.1.0, банк и звук.',
  async prepare(){
    const f=document.getElementById('stock').files[0];
    if(!f || !f.size || f.size>MAX_FILE)throw new Error('Выберите исходный ZIP или BIN Valeton 1.1.0.');
    const image=await inspect(new Uint8Array(await f.arrayBuffer()));
    if(image.hash!==V110)throw new Error('Нужна именно GP-50 версии 1.1.0.');
    return {image,summary:await rehearse(image)};
  }
});
