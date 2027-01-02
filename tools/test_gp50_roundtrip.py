"""Offline regression tests. Set GP50_110 to include the original ZIP or BIN."""
from hashlib import sha256
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zipfile

import gp50_roundtrip as replay
import htfw
import stock_control_emu
import stock_dsp_emu


class OfflineReplay(unittest.TestCase):
    def setUp(self):
        for call in ("RawMidi", "endpoints", "enter"):
            guard = patch.object(replay.flash, call, side_effect=AssertionError("hardware access"))
            guard.start()
            self.addCleanup(guard.stop)

    def test_unknown_bin_and_duplicate_zip_stop(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "stock.bin"
            path.write_bytes(bytes(1425393))
            with self.assertRaisesRegex(ValueError, "V1.1.0"):
                replay.roundtrip(path)
            with zipfile.ZipFile(path, "w") as z:
                z.writestr("one.bin", b"one")
                z.writestr("two.BIN", b"two")
            with self.assertRaisesRegex(ValueError, "one firmware"):
                replay.roundtrip(path)

    def test_unknown_images_stop_before_emulator(self):
        with self.assertRaisesRegex(ValueError, "unrecognized"):
            stock_control_emu.replay_stock(None, "GP-50", bytes(1427136), warm_handoff=True)
        with self.assertRaisesRegex(ValueError, "unrecognized"):
            stock_dsp_emu.trace("GP-50", bytes(48440))

    def test_nonprogram_sections_and_missing_acks(self):
        loader = replay.CapturedLoader()
        sections = ((0x63, b"dsp"), (0x62, b"controller"))
        with self.assertRaises(ValueError):
            replay.transfer(loader, sections + ((0x65, b"presets"),), replay.MODE_STOCK, "")
        self.assertFalse(loader.frames)
        loader.die_at = 1
        with self.assertRaisesRegex(replay.flash.Problem, "no acknowledgement"):
            replay.transfer(loader, sections, replay.MODE_STOCK, "")
        self.assertFalse(loader.ended)
        self.assertFalse(loader.written)

    def test_program_pair_and_transcript_digest_are_both_checked(self):
        loader = replay.CapturedLoader()
        loader.written[0x66] = b"models"
        pair = ((0x63, b"dsp"), (0x62, b"controller"))
        with self.assertRaisesRegex(ValueError, "transcript"):
            replay.transfer(loader, pair, replay.MODE_STOCK, "bad")
        digest = sha256(b"".join(loader.frames)).hexdigest()
        self.assertEqual(replay.transfer(loader, pair, replay.MODE_STOCK, digest)["frames"], 9)
        self.assertEqual(loader.written, {0x66: b"models", **dict(pair)})

    @unittest.skipUnless(os.getenv("GP50_110"), "needs an official GP-50 V1.1.0 ZIP or BIN")
    def test_stock_roundtrip(self):
        path = Path(os.environ["GP50_110"])
        with self.assertRaisesRegex(ValueError, "V1.0.5"):
            replay.flash.stock(path)  # An offline success must not enable the hardware writer.
        with self.assertRaises(ValueError):
            replay.flash.image_sections(htfw.read_blob(path))
        andes = os.getenv("GP50_ANDES_BIN")
        result = replay.roundtrip(path, Path(andes) if andes else None)
        self.assertEqual(result["forward"]["frames"], 5554)
        self.assertEqual(result["restore"]["frames"], 77670)
        self.assertEqual(result["matchedSections"], 5)
        self.assertFalse(result["physicalRestoreVerified"])
        self.assertFalse(result["hardwareWrite"])
        self.assertGreater(result["matchedDSP"]["audio_peak"], 0)
        self.assertEqual(result["matchedDSP"]["muted_peak"], 0)
        if andes:
            self.assertEqual(result["stockControlCheckpoints"][-1], "handoff")


if __name__ == "__main__":
    unittest.main()
