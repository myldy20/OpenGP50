# BRK50 0.1.0-lab.4

Все команды выполняются из корня OpenGP50 без подключения педали. Для одних тестов хоста и страницы нужны Linux, cc с санитайзерами, Python 3.10+, Pillow и Node.js 22+. Для полной сборки нужны также совместимость с 32-битными исполняемыми файлами i386 (например, Linux x86-64 с libc6-i386), curl, git, xz-utils и инструменты из release/setup-toolchain.sh. Для Apple Silicon проще использовать Linux x86-64 или открыть [готовый стенд](https://myldy20.github.io/OpenGP50/gp50/lab04.html).

~~~sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install Pillow unicorn==2.1.4
bash firmwares/brk50/test/run.sh --host
bash release/setup-toolchain.sh
bash firmwares/brk50/build.sh
bash firmwares/brk50/test/run.sh
sha256sum build/brk50/BRK50-Lab04-untested.bin
gzip -dc docs/gp50/brk50.fixture.gz | cmp - build/brk50/BRK50-Lab04-untested.bin
~~~

Дистрибутивы Andes GCC 4.9.4 и Arm GNU 14.2.Rel1 проверяются по SHA-256. В каталоге build/brk50 появятся control.elf, audio.dsp и двухсекционный BIN. Контрольная сумма BIN для этой версии — `8e3edabed8ca0a875e0c0204b3dba43d62673dc24c51e828d5d12266ede520d4`. Используются GP50_BUILD_TAG и SOURCE_DATE_EPOCH. Без подстановки тега платформа сохраняет идентификатор коммита. После изменений обновляй версию и тег. Для эмуляции экрана запусти следующую команду.

~~~sh
python3 tools/gp50_control_screens.py build/brk50/control.elf build/brk50/panel 160
~~~

Перед публикацией веб-версии пересобери DSP через Zig 0.13.0 и сравни модуль с тем, который вошёл в HTML.

~~~sh
bash firmwares/brk50/web/build.sh
node firmwares/brk50/test/web.mjs docs/gp50/lab.html build/brk50/brk50.wasm
~~~

## Границы тестов

- Хост проверяет семь моделей, три варианта кабинета, нарезку, удержание B, Wet, эхо и 12 тысяч блоков со сменой параметров. На нём же можно обработать запись гитары, например WAV 44,1 кГц с 16-битным PCM.
- Эмуляторы NDS32 и ARM работают раздельно. USB, периферия и связь процессоров имитируются. В stock_control_emu.py ожидания приведены к текущей полноэкранной заставке и биту удержания питания. Для теста смены настроек при работающем эффекте используется `--dma-every 128`. Всегда готовый блок у исходного теста иногда мешал ответу UART уложиться в лимит инструкций. Параметр задаёт число опросов, по нему нельзя измерить время. Фактический бюджет блока составляет примерно 1,45 мс.
- Контрольный BIN Lab 04 должен побайтно совпасть с распакованным docs/gp50/brk50.fixture.gz. Стек DSP по оценке сборщика занимает 1792 из 4096 байт, стек NDS32 — 2288 из 4096. Большая область DSP занимает 106624 из 124928 байт. Замеров на педали пока нет.

~~~sh
printf '0.10 foot\n0.45 para click\n' > build/brk50/controls.txt
python3 tools/simulate.py brk50 --gp50 --in guitar.wav --out build/brk50/sound.wav --script build/brk50/controls.txt
~~~

## Исходники

[OpenGP50](https://github.com/jopdorp/OpenGP50/tree/ea8af132ae88cfd24f76480d00325b1cd2834b45) на базе OpenGP5 предоставляет платформу и драйверы. Из [Frost](https://github.com/freelender/frost-gp5/tree/ee5884019f3dcfc99ebdffe6351baea99e56df83) взяты семь моделей усилителей и общие функции. В vendor/frost сохранены лицензия и уведомления авторов. Константы частоты дискретизации в frost_dsp.h пересчитаны с 48 на 44,1 кГц. Заголовки engine адаптированы для статической сборки.

Звук BRK50 описан в dsp/firmware.h, панель в nds32/panel.c. Команды `node firmwares/brk50/tools/boot.mjs` и `python3 firmwares/brk50/tools/speaker.py` обновляют заголовки заставки и фильтров. Код BRK50 распространяется по MIT. Заводские прошивки и загрузчики отсутствуют в проекте BRK50.
