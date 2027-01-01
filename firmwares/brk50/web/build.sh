#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"/..
mkdir -p ../../build/brk50
"${ZIG:-zig}" cc -target wasm32-freestanding -fno-builtin -ffreestanding -nostdlib -O3 -Iweb/include -I../../platform/dsp -I. web/bridge.c -Wl,--no-entry -Wl,--export=area -Wl,--export=reset_audio -Wl,--export=set_param -Wl,--export=process64 -Wl,--export-memory -o ../../build/brk50/brk50.wasm
python3 web/page.py
