"""Build release-coupled playback packs; original MP3 identities stay canonical."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import errno
import hashlib
from http.client import HTTPException, IncompleteRead, RemoteDisconnected
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import ssl
import sys
import tempfile
import time
import uuid
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPSHandler, HTTPDefaultErrorHandler, HTTPErrorProcessor, OpenerDirector
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "data/recitation"))
from audit import audit
from audit_native import audit_native, NATIVE
from publish import DATABASE, chapters_in, extract, publish
from playback import MANIFEST, load_playback, validate_playback

CATALOG = "recitation-catalog.json"
DOWNLOAD_ATTEMPTS = 4


def default_cache_directory():
    """Keep immutable downloads outside checkouts so worktrees reuse unchanged bytes."""
    override = os.environ.get("RECITATION_ASSETS_CACHE")
    if override:
        return Path(override)
    return Path.home() / ".cache" / "bible-on-site" / "recitation-assets"


def open_https(url):
    # Only HTTPS is installed: file://, plaintext HTTP and redirects have no handler.
    opener = OpenerDirector()
    opener.add_handler(HTTPSHandler(context=ssl.create_default_context()))
    opener.add_handler(HTTPDefaultErrorHandler())
    opener.add_handler(HTTPErrorProcessor())
    return opener.open(url, timeout=120)


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def temporary_cache_path(destination):
    """Use a process-unique sibling so concurrent worktrees never share one partial download."""
    return destination.with_name(f"{destination.name}.{os.getpid()}.{uuid.uuid4().hex}.download")


def replace_verified(temporary, destination, sha256):
    """Accept another worktree's identical atomic publication when replacing races on Windows."""
    try:
        temporary.replace(destination)
    except OSError:
        if not destination.is_file() or digest(destination) != sha256:
            raise


def transient_download_error(error):
    if isinstance(error, HTTPError):
        return error.code in (408, 429, 500, 502, 503, 504)
    if isinstance(error, URLError):
        error = error.reason
    if isinstance(error, ssl.SSLCertVerificationError):
        return False
    return (isinstance(error, (TimeoutError, ConnectionError, IncompleteRead, RemoteDisconnected, ssl.SSLEOFError))
            or (isinstance(error, OSError) and error.errno in (
                errno.ECONNRESET, errno.ECONNABORTED, errno.ETIMEDOUT,
                errno.ENETRESET, errno.EHOSTUNREACH, errno.ENETUNREACH, errno.EPIPE)))


def download_original(url, temporary, perek_id):
    """Restart an interrupted GET; never append partial bytes or retry bad content."""
    url = asset_download_url(url, os.environ.get("RECITATION_ASSETS_ORIGIN"))
    for attempt in range(DOWNLOAD_ATTEMPTS):
        try:
            with open_https(url) as source, temporary.open("wb") as target:
                if source.status != 200:
                    raise ValueError(f'{perek_id}: recording download returned HTTP {source.status}')
                shutil.copyfileobj(source, target)
            return
        except (OSError, HTTPException, URLError) as error:
            temporary.unlink(missing_ok=True)
            if not transient_download_error(error) or attempt + 1 == DOWNLOAD_ATTEMPTS:
                raise
            delay = 2 ** attempt
            print(f'{perek_id}: transient recording download failure; retry {attempt + 2}/{DOWNLOAD_ATTEMPTS} in {delay}s',
                  file=sys.stderr, flush=True)
            time.sleep(delay)


def asset_download_url(url, origin=None):
    """Optionally change build delivery origin without changing canonical URLs or hashes."""
    if not origin:
        return url
    target = urlsplit(origin)
    if (target.scheme != "https" or not target.hostname or target.username or target.password
            or target.path not in ("", "/") or target.query or target.fragment or target.port not in (None, 443)):
        raise ValueError("RECITATION_ASSETS_ORIGIN must be a bare HTTPS delivery origin")
    return f"{target.scheme}://{target.netloc}{urlsplit(url).path}"


def load_playback_manifest():
    return json.loads(MANIFEST.read_text())


def audio_cache_key(platform, intermediate=None):
    """Reuse audio across timing/catalog edits; invalidate only changed byte inventories."""
    database = intermediate or ROOT / "data/recitation/recitation.sqlite"
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as connection:
        tracks = connection.execute("SELECT perek_id,audio_sha256 FROM recitation_track").fetchall()
    if not tracks or any(not isinstance(sha, str) or len(sha) != 64
                         or any(c not in "0123456789abcdef" for c in sha) for _, sha in tracks):
        raise ValueError("Invalid audio identity inventory")
    use_opus = platform in ("Android", "iOS")
    if use_opus:
        manifest = load_playback_manifest()
        hashes = {validate_playback(manifest, pid, sha)["sha256"] for pid, sha in tracks}
    else:
        hashes = {sha for _, sha in tracks}
    identity = hashlib.sha256("\n".join(sorted(hashes)).encode("ascii")).hexdigest()
    return f"recitation-audio-v2-{'opus' if use_opus else 'mp3'}-{identity}"


def recording_key(track):
    """Flat/nested object key for an archival or corrected edition, at any delivery origin."""
    perek_id = track["perekId"]
    try:
        path = urlsplit(track["audioUrl"]).path
    except ValueError as error:
        raise ValueError("Build recording URLs must identify a chapter recording object") from error
    corrected = re.search(rf"/recordings/corrected/([0-9a-f]{{64}})/{re.escape(str(perek_id))}_record\.mp3\Z", path)
    if corrected:
        if corrected.group(1) == track["audioSha256"]:
            return f'corrected/{track["audioSha256"]}/{perek_id}_record.mp3'
    elif re.search(rf"/recordings/{re.escape(str(perek_id))}_record\.mp3\Z", path):
        return f"{perek_id}_record.mp3"
    raise ValueError("Build recording URLs must identify a chapter recording object")


def download_recording_url(track):
    """Exact HTTPS object URL for an actual build download; never used for offline input."""
    url = track["audioUrl"]
    parts = urlsplit(url)
    if (parts.scheme != "https" or not parts.hostname or parts.username or parts.password
            or parts.query or parts.fragment or parts.path != f"/recordings/{recording_key(track)}"):
        raise ValueError("Build recording URLs must be HTTPS chapter assets")
    return url


def local_recording_source(track, recordings, local_key):
    """Prefer the nested object layout, while allowing hash-equivalent flat offline checkouts."""
    nested = recordings / local_key
    flat_name = f'{track["perekId"]}_record.mp3'
    if local_key == flat_name or nested.is_file():
        return nested
    flat = recordings / flat_name
    if flat.is_file():
        if digest(flat) != track["audioSha256"]:
            raise ValueError(f'{track["perekId"]}: flat corrected recording checksum mismatch')
        return flat
    return nested


def recording(track, cache, recordings=None):
    """Only the build fetches S3; immutable byte hashes are checked before packaging."""
    destination = cache / (track["audioSha256"] + ".mp3")
    if destination.is_file() and digest(destination) == track["audioSha256"]:
        return destination
    temporary = temporary_cache_path(destination)
    try:
        if recordings is not None:
            # Offline input never uses remote transport: derive the local key from
            # the source identity alone and keep the byte hash check below.
            local_key = recording_key(track)
            shutil.copyfile(local_recording_source(track, recordings, local_key), temporary)
        else:
            download_original(download_recording_url(track), temporary, track['perekId'])
        if digest(temporary) != track["audioSha256"]:
            raise ValueError(f'{track["perekId"]}: recording checksum mismatch')
        replace_verified(temporary, destination, track["audioSha256"])
        return destination
    finally:
        temporary.unlink(missing_ok=True)


def playback_recording(track, cache, recordings=None):
    """Store playback comes from immutable derived S3 assets, never runtime HTTP."""
    metadata = load_playback(track["perekId"], track["audioSha256"])
    destination = cache / (metadata["sha256"] + ".ogg")
    if not destination.exists() or digest(destination) != metadata["sha256"]:
        temporary = temporary_cache_path(destination)
        try:
            local = recordings / destination.name if recordings is not None else None
            if local is not None and local.exists():
                shutil.copyfile(local, temporary)
            else:
                origin = urlsplit(track["audioUrl"])
                if origin.scheme != "https" or origin.username or origin.password:
                    raise ValueError("Build recording URLs must be HTTPS chapter assets")
                download_original(f"{origin.scheme}://{origin.netloc}/{metadata['key']}", temporary, track["perekId"])
            if temporary.stat().st_size != metadata["sizeBytes"] or digest(temporary) != metadata["sha256"]:
                raise ValueError("Derived playback checksum mismatch")
            replace_verified(temporary, destination, metadata["sha256"])
        finally:
            temporary.unlink(missing_ok=True)
    select_playback(track, metadata)
    return destination


def select_playback(track, metadata):
    track["playback"] = {"format": "ogg-opus", "sha256": metadata["sha256"],
                         "sizeBytes": metadata["sizeBytes"], "bitrate": 24000,
                         "sourceSha256": track["audioSha256"]}


def audio_filename(track):
    playback = track.get("playback")
    return (playback["sha256"] + ".ogg") if playback else (track["audioSha256"] + ".mp3")


def book_archive(destination, tracks, cache):
    temporary = destination.with_suffix(".download")
    try:
        with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_STORED) as archive:
            for filename in sorted({audio_filename(track) for track in tracks}):
                # Archives are reproducible; CI never re-encodes playback assets.
                entry = zipfile.ZipInfo(filename, (1980, 1, 1, 0, 0, 0))
                entry.external_attr = 0o100644 << 16
                with archive.open(entry, "w") as target, (cache / filename).open("rb") as source:
                    shutil.copyfileobj(source, target)
        if temporary.stat().st_size > 512_000_000:
            raise ValueError(f"{destination.name}: book exceeds the supported asset-pack size limit")
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)


def prepare_assets(app, platform, cache, recordings=None, intermediate=None, database=DATABASE, native=NATIVE,
                   local_originals=False):
    if local_originals and recordings is None:
        raise ValueError("Local original playback requires a recordings directory")
    cache.mkdir(parents=True, exist_ok=True)
    # Never mutate the canonical file or a live GPU checkpoint to make app assets.
    with tempfile.TemporaryDirectory() as temporary:
        snapshot = Path(temporary) / "perakim.json"
        shutil.copyfile(database, snapshot)
        publish(intermediate or ROOT / "data/recitation/recitation.sqlite", snapshot)
        audit(intermediate or ROOT / "data/recitation/recitation.sqlite", snapshot)
        audit_native(snapshot, native)
        chapters = chapters_in(json.loads(snapshot.read_text(encoding="utf-8")))
        tracks = [extract(pid, chapter) for pid, chapter in sorted(chapters.items()) if "recitation" in chapter]
    for track in tracks:
        if track["alignmentStatus"] != "ready":
            track["words"] = []  # Held candidates stay in the alignment work cache.
    with closing(sqlite3.connect(native.resolve().as_uri() + "?mode=ro", uri=True)) as connection:
        mapping = {pid: sid for sid, first, last in connection.execute("SELECT id,perek_id_from,perek_id_to FROM tanah_sefer")
                   for pid in range(first, last + 1)}
    if not tracks or any(t["perekId"] not in mapping for t in tracks):
        raise ValueError("Recitation inventory does not match the native books")
    use_opus = platform in ("Android", "iOS") and not local_originals
    if use_opus:
        for track in tracks:
            select_playback(track, load_playback(track["perekId"], track["audioSha256"]))
    # Duplicate audio identities share a cache file; never race its temporary
    # write. Every chapter still carries its own source-bound descriptor.
    recordings_by_name = {audio_filename(track): track for track in tracks}
    with ThreadPoolExecutor(max_workers=4) as pool:
        try:
            # Local development can use its original MP3 checkout entirely offline.
            # Store mobile packages retain the immutable derived playback format.
            fetch = playback_recording if use_opus else recording
            list(pool.map(lambda track: fetch(track, cache, recordings), recordings_by_name.values()))
        except BaseException:
            pool.shutdown(wait=True, cancel_futures=True)
            raise
    if platform == "iOS":
        # Regenerate cleanly: leftover recitation pack dirs (e.g. the legacy
        # underscore IDs) carry manifests PackageIosAssetPacks would archive.
        for stale in list((app / "Platforms/iOS/AssetPacks").glob("recitation*")):
            if stale.is_dir():
                shutil.rmtree(stale)
    books = []
    for sid in sorted({mapping[t["perekId"]] for t in tracks}):
        selected = [t for t in tracks if mapping[t["perekId"]] == sid]
        # App Store Connect accepts only alphanumerics and hyphens in asset-pack
        # IDs; Play asset-pack names take underscores (hyphens are rejected).
        pack = f"recitation-{sid}" if platform == "iOS" else f"recitation_{sid}"
        if platform == "Android":
            directory = app / "Platforms/Android/AssetPacks" / pack
        elif platform == "iOS":
            directory = app / "Platforms/iOS/AssetPacks" / pack
        else:
            # Per-pack directories mirror the mobile AssetPacks layout; the
            # packaging target turns each into an MSIX optional package.
            directory = app / "Platforms/Windows/ExtensionPacks" / pack
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / (pack + ".zip")
        book_archive(path, selected, cache)
        books.append({"seferId": sid, "sha256": digest(path), "sizeBytes": path.stat().st_size,
                      "perekIds": [t["perekId"] for t in selected]})
        if platform == "iOS":
            # xcrun ba-package turns each folder + manifest into an Apple-hosted .aar.
            # App Store Connect supports iOS only — declaring macOS trips
            # ITMS-91139 (invalid manifest) at delivery (#2578).
            manifest = {"assetPackID": pack, "downloadPolicy": {"onDemand": {}},
                        "fileSelectors": [{"file": path.name}], "platforms": ["iOS"]}
            (directory / "Manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    raw = app / "Resources/Raw"
    raw.mkdir(parents=True, exist_ok=True)
    catalog = {"version": 1, "package": {"version": 1, "tracks": tracks}, "books": books}
    (raw / CATALOG).write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Prepared {len(tracks)} playback recordings in {len(books)} {platform} book packs")
    return catalog


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app-directory", type=Path, default=ROOT / "app/BibleOnSite")
    parser.add_argument("--platform", choices=["Android", "iOS", "Windows"], required=True)
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--recordings", type=Path)
    parser.add_argument("--local-originals", action="store_true",
                        help="Use verified original MP3s from --recordings for local development")
    parser.add_argument("--cache-key", action="store_true",
                        help="Print the audio-only cache key and set the GitHub Actions key output; no downloads")
    args = parser.parse_args()
    if args.cache_key:
        key = audio_cache_key(args.platform)
        if output := os.environ.get("GITHUB_OUTPUT"):
            with Path(output).open("a", encoding="utf-8") as target:
                target.write(f"key={key}\n")
        print(key)
        return
    prepare_assets(args.app_directory, args.platform, args.cache or default_cache_directory(), args.recordings,
                   local_originals=args.local_originals)


if __name__ == "__main__":
    main()
