#!/usr/bin/env bash
# Host, simulator, packaging and ARM checks. No USB access.
set -euo pipefail
cd "$(dirname "$0")/../../.."
src=firmwares/brk50
out=build/brk50
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export ASAN_OPTIONS=${ASAN_OPTIONS:-detect_leaks=0:halt_on_error=1} UBSAN_OPTIONS=halt_on_error=1
cc -O2 -std=gnu11 -Wall -Wno-unused-function -fsanitize=address,undefined,float-cast-overflow -fno-omit-frame-pointer \
   -Iplatform/dsp -I"$src" "$src/test/audio.c" -lm -o "$tmp/audio"
"$tmp/audio"
python3 tools/simulate.py brk50 --gp50 --script "$src/test/play.txt" --seconds 4.5 --shots "$out/screens" --out "$tmp/test.wav" --check
python3 -m unittest discover -s tools -p 'test_gp50_flash.py'
node "$src/test/web.mjs"
if [[ ${1:-} = --host ]]; then exit 0; fi
python3 tools/gp50_flash.py check "$out/BRK50-Lab04-untested.bin"
python3 tools/stock_control_emu.py --gp50-app "$out/control.elf" --gp50-guard
arm=(python3 tools/dsp_emu_check.py "$out/audio.dsp" --gp50-raw)
"${arm[@]}" --set 9=2 --set 3=2 --set 0=1
"${arm[@]}" --brk50-trial --dma-every 128
"${arm[@]}" --brk50-trial --codec-nack
"${arm[@]}" --brk50-trial --codec-26-nack
"${arm[@]}" --codec-26-ready 100
for h in 1 2 3 4 5 6 7; do
    "${arm[@]}" --dma-every 128 --set 0=1 --set 3="$h" --set 9=2
done
"${arm[@]}" --dma-every 128 --set 0=1 --set 3=2 --set 9=2 --capture
echo 'BRK50 host and Cortex-M4F tests passed.'
