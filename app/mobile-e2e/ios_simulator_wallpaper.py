"""Keep wallpaper generation off the disposable CI simulator during UI tests."""

import os
import plistlib
import sys
import tempfile
from pathlib import Path
from uuid import UUID


def prepare(root: Path, udid: str) -> None:
    if str(UUID(udid)) != udid.lower():
        raise ValueError("Expected a canonical simulator UDID")
    store = root / f"com.apple.CoreSimulator.SimDevice.{udid.upper()}"
    store.mkdir(mode=0o700, exist_ok=True)
    target = store / "disabled.plist"
    if store.is_symlink() or target.is_symlink():
        raise ValueError("Unexpected symlink in the simulator job store")
    overrides = plistlib.loads(target.read_bytes()) if target.exists() else {}
    if not isinstance(overrides, dict):
        raise ValueError("Expected a dictionary of launchd job overrides")
    overrides["com.apple.PosterBoard"] = True
    data = plistlib.dumps(overrides, fmt=plistlib.FMT_BINARY)
    with tempfile.TemporaryDirectory(dir=store) as directory:
        path = Path(directory) / target.name
        path.write_bytes(data)
        path.replace(target)


if __name__ == "__main__":
    if (
        sys.platform != "darwin"
        or os.environ.get("GITHUB_ACTIONS") != "true"
        or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
    ):
        sys.exit("Expected a disposable GitHub-hosted macOS runner")
    prepare(Path("/private/var/tmp"), sys.argv[1])
