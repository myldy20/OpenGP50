#!/usr/bin/env bash
# Both programs for offline testing. This script never opens a device.
set -euo pipefail
cd "$(dirname "$0")/../.."
export SOURCE_DATE_EPOCH=1798848000 GP50_BUILD_TAG=BRK50-lab04a LC_ALL=C
unset GP50_LOADER_PROBE GP50_USB_AUDIO GP50_SFI_STOCK GP50_DAC_OFF GP5_DEBUG_PEEK GP5_BT_TRACE GP5_USB_REC_RAMP GP5_USB_TRACE GP5_USB_DIAG GP5_DSP_OBJECTS GP5_SIM_DSP_OBJECTS
dest=build/brk50
image=$dest/BRK50-Lab04-untested.bin
mkdir -p "$dest"
bash platform/build_firmware.sh --gp50-emu brk50 "$dest"
python3 platform/nds32/pack.py --gp50 platform/nds32/out/gp50/app.bin "$dest/audio.dsp" "$image"
python3 tools/gp50_flash.py check "$image"
python3 platform/manifest.py --read "$image"
python3 tools/stock_control_emu.py --gp50-app "$dest/control.elf" --gp50-guard
echo "BRK50 lab only. Never tested on hardware."
