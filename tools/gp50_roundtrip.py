#!/usr/bin/env python3
"""Offline GP-50 V1.1.0 -> BRK50 lab.4.1 -> V1.1.0 replay. No hardware endpoints."""
import argparse
from contextlib import redirect_stdout
import gzip
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch
import zipfile

import gp50_flash as flash
import htfw
import stock_control_emu
from stock_dsp_emu import trace
from test_gp50_flash import CapturedLoader, FakeLink
from test_gp5tool import MODE_LOADER, MODE_OPEN, MODE_STOCK


ROOT = Path(__file__).resolve().parents[1]
LAB_HASH = "16d87d54c784064827940a0630de0caa0b009550b5b945f635aa15513d46397f"
LAB_WIRE = "9e2154f9d71587c6164b5cbe8457f230e4261cc3fbe1eb4b091b1aaf096ed1cd"
STOCK_WIRE = "172974e3ade465fdb950b39f4a3e2e6b96292330bea25d58c552e4b0d8dd4ef8"


def transfer(loader, pair, mode, expected_digest):
    """The caller models entry into the loader. Validate payloads and exact frames."""
    before = dict(loader.written)
    loader.mode, loader.after, loader.ended = MODE_LOADER, mode, False
    loader.frames.clear()
    with patch.multiple(flash.Timing, settle=0, begin_settle=0):
        ack = flash.run_session(FakeLink(loader), pair, lambda _: None)
    if not ack or not loader.ended or loader.mode != mode or loader.written != {**before, **dict(pair)}:
        raise ValueError("simulated loader did not receive the expected program pair")
    wire = b"".join(loader.frames)
    digest = sha256(wire).hexdigest()
    if digest != expected_digest:
        raise ValueError("unexpected MIDI transcript")
    return dict(frames=len(loader.frames), bytes=len(wire), hash=digest)


def lab_audio(dsp, directory):
    path = directory / "lab.dsp"
    path.write_bytes(dsp)
    # Use the receiver's bytes, including the actual ARM instructions and audio code.
    args = [sys.executable, str(ROOT / "tools/dsp_emu_check.py"), str(path),
            "--gp50-raw", "--dma-every", "128", "--set", "0=1", "--set", "3=2", "--set", "9=2", "--capture"]
    check = subprocess.run(args, capture_output=True, text=True, timeout=90)
    if check.returncode or "ALL OK" not in check.stdout.splitlines():
        raise ValueError("BRK50 DSP check failed\n" + check.stdout + check.stderr)
    return check.stdout.splitlines()


def roundtrip(path, andes=None):
    if not __debug__:
        raise ValueError("run Python without -O for the simulated loader's checks")
    stock = htfw.gp50_110_sections(htfw.read_blob(path))
    lab = gzip.decompress((ROOT / "docs/gp50/brk50.fixture.gz").read_bytes())
    if sha256(lab).hexdigest() != LAB_HASH:
        raise ValueError("BRK50 lab.4.1 fixture mismatch")
    loader = CapturedLoader()
    loader.written.update(stock)
    before = trace("GP-50", stock[0x63], stock[0x67])
    with TemporaryDirectory() as tmp:
        directory = Path(tmp)
        candidate = directory / "lab.bin"
        candidate.write_bytes(lab)
        forward = transfer(loader, flash.candidate(candidate), MODE_OPEN, LAB_WIRE)
        lab_checks = lab_audio(loader.written[0x63], directory)
    restore = transfer(loader, tuple((k, stock[k]) for k in (0x63, 0x62)), MODE_STOCK, STOCK_WIRE)
    if loader.written != stock:
        raise ValueError("the five stock sections did not match after the return")
    after = trace("GP-50", loader.written[0x63], loader.written[0x67])
    if before != after:
        raise ValueError("stock DSP trace or PCM changed after the return")
    reached = []
    if andes is not None:
        with redirect_stdout(sys.stderr):
            reached = stock_control_emu.replay_stock(andes, "GP-50", loader.written[0x62], warm_handoff=True)
    return dict(simulationOnly=True, hardwareWrite=False, physicalRestoreVerified=False,
                loaderEntry="assumed", stockControlCheckpoints=reached, stockBin=htfw.GP50_110_BIN,
                labBin=LAB_HASH, forward=forward, restore=restore, labChecks=lab_checks,
                replaced=["63", "62"], retained=["67", "66", "65"], matchedSections=len(stock),
                matchedDSP={k: after[k] for k in ("version_reply", "audio_peak", "muted_peak",
                                                  "pcm_sha256", "muted_pcm_sha256")})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stock", type=Path, help="official GP-50 V1.1.0 ZIP or BIN")
    parser.add_argument("--andes-bin", type=Path, help="also run the restored stock controller up to the loader jump")
    try:
        args = parser.parse_args()
        print(json.dumps(roundtrip(args.stock, args.andes_bin), indent=2))
    except (OSError, ValueError, ImportError, zipfile.BadZipFile, flash.Problem, subprocess.SubprocessError) as exc:
        parser.exit(1, f"error: {exc}\n")
