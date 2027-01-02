# OpenGP50 · BRK50

**[Скачать OpenGP50.html](https://github.com/myldy20/OpenGP50/raw/refs/heads/main/OpenGP50.html)** · [GitHub Pages](https://myldy20.github.io/OpenGP50/) · [Исходники и управление](firmwares/brk50/) · [Сборка и тесты](firmwares/brk50/BUILD.md) · [Как работает проверка](docs/platform/gp50-page.md)

Здесь разрабатывается BRK50 для Valeton GP-50 на базе [jopdorp/OpenGP50](https://github.com/jopdorp/OpenGP50). Внутри семь моделей усилителей из [Frost](https://github.com/freelender/frost-gp5), автоматическая нарезка в паузах, дилей и стереореверберация. Ветка для работы — `main`.

> [!WARNING]
> BRK50 0.1.0-lab.4 проверена только в эмуляторах. Основная страница и портативный HTML работают без записи. Отдельный стенд умеет перезаписывать DSP и контроллер. Установка и возврат на физической педали пока не проверены. Файл для GP-5 с этой педалью несовместим. Утилиты и ссылки из исходного проекта ниже относятся в основном к GP-5.

### [Стенд Lab 04](https://myldy20.github.io/OpenGP50/gp50/lab04.html)

Только для GP-50 с исходной 1.1.0. [Инструкция к первому запуску и возврату](docs/platform/lab04.md). Для установки нужны исходный ZIP Valeton и архив банка OpenGP50. До отдельной кнопки стирания доступны сверка 100 слотов и проверка загрузчика. В пробном режиме у вас 90 секунд на байпас, Twin и подтверждение кнопкой SAVE. Автосохранения нет. Возврат в загрузчик сам по себе заводские программы не восстанавливает.

### Без подключения педали

Для работы без сайта скачайте OpenGP50.html и откройте в Chrome. Проверка BIN и ZIP, симуляция, сохранение отчёта и звук с личной DI-записью работают без сети.

1. На странице выберите **Пример BRK50** или откройте оригинальный ZIP/BIN Valeton 1.0.5 либо 1.1.0.
2. Проверьте список секций. Для 1.1.0 страница автоматически сверит две последовательности пакетов, BRK50 и возврат на 1.1.0. Для BRK50 и 1.0.5 можно запустить отдельную проверку кнопкой.
3. В разделе **Звук BRK50** запустите тестовый щипок или выберите сухую запись гитары. Перед включением Cali убавьте громкость.

### Первое подключение

Оставьте педаль в обычном режиме, закройте Valeton Suite. В настольном Chrome или Edge нажмите **Проверить подключение** и разрешите MIDI с SysEx. Сохраните отчёт JSON. Версию на экране педали запишите отдельно. Эта проверка не переводит устройство в загрузчик.

Чтобы сохранить банк, откройте [Копию пресетов](https://myldy20.github.io/OpenGP50/gp50/#backup) и нажмите **Сохранить 100 пресетов**. Версия читается автоматически. Не переключайте пресеты до завершения двух проходов. Нажмите **Скачать ZIP**. Включены сохранённые .prst и списки IR и SnapTone. Храните исходные WAV и NAM отдельно. Экспорт и повторное чтение всех 100 слотов проверены на GP-50 с версией 1.1.0. [Состав копии и ограничения](docs/platform/gp50-page.md).

### Проверка возврата на 1.1.0

В [разделе проверки](https://myldy20.github.io/OpenGP50/gp50/#recovery) выберите заводскую прошивку Valeton 1.1.0. Для симуляции педаль не нужна. Отдельно можно проверить три ответа по USB при ручном перезапуске, от обычной программы к загрузчику и обратно. Хороший результат проверки режимов ещё не гарантирует восстановление после прошивки. Инструкция и ограничения приведены в [описании теста](docs/platform/gp50-page.md#проверка-возврата-на-110).

Офлайн-тест `tools/gp50_roundtrip.py` по очереди запускает программы DSP Valeton и BRK50 в эмуляторе Cortex-M4F, проверяет побайтовое совпадение пяти секций после виртуального возврата и сравнивает тестовый аудиосигнал. С параметром `--andes-bin` можно проверить запуск возвращённой программы контроллера до перехода к загрузчику. Реальный загрузчик в этот эксперимент не входит.

---

<details>
<summary>Upstream OpenGP50 and OpenGP5 README (English)</summary>

<p align="center">
  <img src="docs/assets/opengp5-banner.webp" alt="The OpenGP5 banner, from the project OpenGP50 was forked from" width="100%">
</p>

<p align="center"><b>OpenGP50: open firmware for the Valeton GP-50 and GP-5 guitar pedals, written from scratch, and a framework for writing your own.</b></p>

<p align="center">
  <img alt="Builds on macOS, Linux and Windows" src="https://img.shields.io/badge/builds%20on-macOS%20%7C%20Linux%20%7C%20Windows-5b6b7b?style=flat-square">
  <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-3ee8b5?style=flat-square"></a>
</p>

---

**OpenGP50** replaces the pedal's software on both of its processors with code written from scratch, and gives you
a small framework for writing your own: your sound, your screen, your controls, flashed over USB. Nothing in it
comes from Valeton or the chip vendor, and hardware recovery on a GP-50 must be verified separately.

OpenGP50 began as a fork of [OpenGP5](https://github.com/OpenGP5/OpenGP5), open firmware for the GP-5, and now goes
its own way. Thanks to the OpenGP5 authors: the platform, the GP-5 build and most of this page are theirs. The links
to opengp5.github.io below are their documentation and tools, written for the GP-5. The upstream fork has no releases of
its own yet, and is not affiliated with or endorsed by Valeton.

## GP-50

The GP-50 port is experimental and lives on `main`: board support in `platform/board/gp50.h` and
`platform/nds32/board_gp50.c`, the build with `platform/build_firmware.sh --gp50-package <firmware>`, and flashing
through the factory USB loader with `tools/gp50_flash.py` (Linux). On the GP-50 the firmware shows up as a USB-MIDI
device; USB audio is in bench builds only (`GP50_USB_AUDIO=1`). `tools/gp50_bench/` builds packages that play a
[LiveWDF](https://github.com/Yahiake/LiveWDF) model on the pedal. What is known about the hardware and what is
still unverified: [docs/platform/gp50-port.md](docs/platform/gp50-port.md).

Everything below is about the GP-5, as OpenGP5 wrote it.

> [!NOTE]
> **Before you flash.** OpenGP5 has run on several GP-5s. Some pedals have a fault in the DSP's updater that can stop a
> flash and needs a debug adapter to fix. Read [Before you flash](https://opengp5.github.io/docs/get-started/safety/)
> first.

## Try it

Pick a firmware built with OpenGP5 and put it on your pedal. Each turns the pedal into something new, and none
needs compilers:

| Firmware | What it is |
|---|---|
| [NAM Loader](https://github.com/OpenGP5/NAM-Loader) | Neural Amp Modeler captures: 30 of them, 12 cab IRs, a noise gate and EQ each |
| [Dreamcatcher](https://github.com/OpenGP5/Dreamcatcher) | Ambient textures: a micro-looper, a glitch delay that smears into reverb, grains |
| [Tremolo](firmwares/tremolo/) | The example firmware: small enough to read in one sitting |

<p align="center"><img src="docs/assets/readme-firmwares.webp" alt="The pedal's screen running NAM Loader (the capture Crunch), Dreamcatcher (the wet channel's TIME at 436 ms) and the tremolo (its RATE, DEPTH, SHAPE and PRESET menu)" width="820"></p>

Flash them with **[OpenGP5 Launchpad](https://github.com/OpenGP5/Launchpad)**, the desktop app (it also loads
captures, edits presets and backs up the pedal), or with the **[web flasher](https://opengp5.github.io/flasher/)**
in Chrome, Edge or Opera. Step by step: [Get started](https://opengp5.github.io/docs/get-started/).

<p align="center"><img src="docs/assets/readme-launchpad.webp" alt="OpenGP5 Launchpad's Tones page: NAM Loader's captures and IRs, one capture's input level, gate and EQ, and the pedal drawn with its screen" width="820"></p>

Firmwares with Bluetooth (Dreamcatcher, the tremolo) can be played from a phone, too: the
**[phone remote](https://opengp5.github.io/remote/)** is a web page that switches presets and turns every setting.
And every firmware built on 1.0 makes the pedal a [USB audio interface](https://opengp5.github.io/docs/get-started/usb-audio/).

<p align="center"><img src="docs/assets/readme-remote.webp" alt="The phone remote: Dreamcatcher's presets as pads and its settings as knobs, in dark and light, and the tremolo" width="640"></p>

## Write your own

The sound of a firmware is plain C. This is the whole sound of the tremolo:

```c
static void fw_process(const int32_t *in, int32_t *out_left, int32_t *out_right)
{
    for (uint32_t i = 0; i < GP5_BLOCK; i++) {                    /* 64 samples at a time */
        float wave = 0.5f + 0.5f * sinf(2.0f * GP5_PI * phase);
        float gain = 1.0f - depth * wave;
        phase += step; if (phase >= 1.0f) phase -= 1.0f;
        out_left[i] = out_right[i] = (int32_t)((float)in[i] * gain);
    }
}
```

Build it, try it on your computer, and flash it:

```bash
release/setup-toolchain.sh                    # once: both compilers, pinned and checksum-checked (~190 MB)
platform/build_firmware.sh tremolo            # -> build/GP-5_tremolo.bin
python3 tools/simulate.py tremolo             # the whole firmware on your computer: sound and screen
python3 tools/gp5tool.py flash build/GP-5_tremolo.bin --sections all
```

What each system needs: [Set up your computer](https://opengp5.github.io/docs/platform/setup/). To start a firmware
in its own repository, built and tested by GitHub on every push, use the
**[firmware template](https://github.com/OpenGP5/firmware-template)**.

### How a firmware fits together

```mermaid
---
config:
  look: classic
  layout: elk
  theme: "base"
  fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
  themeVariables:
    darkMode: true
    background: "#090705"
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "15px"
    primaryColor: "#17151b"
    primaryTextColor: "#fffbfd"
    primaryBorderColor: "#3cc0c1"
    secondaryColor: "#17151b"
    tertiaryColor: "#0f0f1a"
    mainBkg: "#17151b"
    nodeBorder: "#3cc0c1"
    lineColor: "#3cc0c1"
    textColor: "#fffbfd"
    titleColor: "#fffbfd"
    clusterBkg: "#0f0f1a"
    clusterBorder: "#2c3036"
    edgeLabelBackground: "#090705"
  themeCSS: ".nodeLabel em { color: #9fe6e6; font-style: normal; } .nodeLabel strong { color: #fff; } .edgeLabel p, .edgeLabel span { color: #9fe6e6; font-size: 14px; }"
  flowchart:
    curve: "basis"
    padding: 18
    nodeSpacing: 48
    rankSpacing: 64
    wrappingWidth: 300
    htmlLabels: true
---
%% Keep the original architecture and details; use orthogonal routing to separate links.
flowchart TB
    subgraph chart[" "]
        direction TB
        pc(["`**Computer**

Launchpad or gp5tool.py`"])
        guitar(["Guitar in"])

        subgraph pedal["<div style='width:360px;text-align:left'>Valeton GP-5</div>"]
            direction TB
            ctl["`**Control processor · BP1048**

_Your code:_ fw_draw, fw_foot_down, fw_para_turn

_The platform:_ drivers, USB-MIDI, screen, controls and storage`"]
            dsp["`**DSP · Cortex-M4F**

_Your code:_ fw_process, fw_param

_The platform:_ audio in and out, maths`"]

            ctl -- "Settings<br/>params.h" --> dsp
            ctl <-- "Audio link<br/>words each way<br/>per block" --> dsp
        end

        pc -- "USB-MIDI" --> ctl
        guitar --> dsp
        dsp --> out(["Out L / R"])
    end

    classDef default fill:#17151b,stroke:#3cc0c1,color:#fffbfd,stroke-width:1.5px,rx:10,ry:10;
    style chart fill:#090705,stroke:#2c3036,rx:14,ry:14;
    style pedal fill:#090705,stroke:#2c3036,color:#9fe6e6,rx:14,ry:14;
    linkStyle default stroke:#3cc0c1,stroke-width:1.5px;
```

You write a manifest (`firmware.json`), your settings (`params.h`), the sound (`dsp/firmware.h`) and the controls
and screen (`nds32/firmware.c`). The platform does everything else: it carries your settings to the DSP, saves
them, keeps presets, and gives Launchpad an editor for them. Walkthrough:
[Your first effect](https://opengp5.github.io/docs/platform/first-effect/).

## What's inside

| | |
|---|---|
| **Platform** (`platform/`) | Runs both processors. Control processor: start-up, drivers, USB-MIDI, the colour screen, foot switch, knobs, LEDs, storage (settings and files), the link to the DSP. DSP: start-up, audio in and out, floating-point maths, the link back |
| **Firmwares** (`firmwares/`) | `tremolo`, the example (settings, presets, the screen and controls), and `passthrough`, the smallest possible firmware |
| **Flasher** (`tools/gp5tool.py`) | Flashes your build, or Valeton's own firmware, over USB-MIDI on macOS, Linux and Windows |
| **Tools for the computer** | `simulate.py` runs a whole firmware (both processors, the screen, scripted controls); `run_effect.py` runs your sound on a WAV file; `dsp_emu_check.py` boots the built DSP firmware in an emulator; `make_font.py` turns a font into smooth screen text |
| **Web flasher** (`docs/flasher/`) | Flashing from the browser, served at [opengp5.github.io/flasher](https://opengp5.github.io/flasher/) |
| **Catalog** (`catalog/`) | The firmwares Launchpad and the web flasher offer. [List yours](catalog/README.md) |
| **Documentation** (`site/`, `docs/platform/`) | The website. The pages for firmware authors are in `docs/platform/`, readable here too |

None of it comes from the chip vendor or from Valeton: no vendor SDK code, headers or libraries, and no Valeton
code or data. It was written from what the hardware does. The same source builds byte-identical firmware on every
supported system.

## Documentation

Everything is on **[opengp5.github.io](https://opengp5.github.io/)**:

| Read | For |
|---|---|
| [Get started](https://opengp5.github.io/docs/get-started/) | Flash a firmware, recover from a failed flash, go back to Valeton's firmware |
| [Launchpad](https://opengp5.github.io/docs/launchpad/) | The desktop app, page by page |
| [Firmwares](https://opengp5.github.io/docs/firmwares/) | NAM Loader, Dreamcatcher and the tremolo: what they do, their controls |
| [Build a firmware](https://opengp5.github.io/docs/platform/) | Setting up, how a firmware works, your first effect, every guide and reference |
| [Help](https://opengp5.github.io/docs/help/) | Problems, beta testing, contributing, the changelog |

## Safety

> [!WARNING]
> Flashing your own firmware is at your own risk. The pedal's factory loader can't be overwritten over USB, so a
> bad flash can almost always be undone: unplug the pedal, hold the foot switch and press PARA in while you plug it
> back in, and flash again ([Recovery](https://opengp5.github.io/docs/get-started/recovery/)).
>
> **In rare cases, recovery needs an FT232H USB adapter wired to the pedal's internal debug pads, which takes some
> soldering experience.** Valeton's own updater (Valeton Suite) is not a reliable way back. Don't flash unless
> you're comfortable with that small risk.

## Licence

MIT (`LICENSE`). Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

Not affiliated with or endorsed by Valeton. "Valeton", "GP-50" and "GP-5" are Valeton's trademarks, used only to say
which pedals this runs on.

</details>
