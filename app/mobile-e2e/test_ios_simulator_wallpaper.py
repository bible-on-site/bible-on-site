"""Exercise the simulator job override in a temporary store only."""

import plistlib
import tempfile
import unittest
from pathlib import Path

from ios_simulator_wallpaper import prepare

UDID = "A0000000-B111-C222-D333-E44444444444"


class SimulatorWallpaperTests(unittest.TestCase):
    def test_updates_only_posterboard(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            prepare(root, UDID.lower())
            target = (
                root / f"com.apple.CoreSimulator.SimDevice.{UDID}" / "disabled.plist"
            )
            jobs = {"com.apple.PosterBoard": True}
            self.assertEqual(plistlib.loads(target.read_bytes()), jobs)
            jobs.update({"other": True, "keep": False})
            target.write_bytes(plistlib.dumps(jobs))
            prepare(root, UDID)
            prepare(root, UDID)
            self.assertEqual(plistlib.loads(target.read_bytes()), jobs)
            target.write_bytes(b"invalid plist")
            with self.assertRaises(plistlib.InvalidFileException):
                prepare(root, UDID)
            self.assertEqual(target.read_bytes(), b"invalid plist")

    def test_refuses_an_unscoped_store(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with self.assertRaises(ValueError):
                prepare(root, "../other")
            self.assertEqual(list(root.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
