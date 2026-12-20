"""Verify a built/deployed website exposes approved timings and playable source audio."""
import argparse
from contextlib import contextmanager
from http.client import HTTPConnection, HTTPSConnection, HTTPException
import hashlib
import json
from pathlib import Path
import time
from urllib.parse import urlsplit

from alignment import load_chapters
from publish import DATABASE, extract
from playback import load_playback



@contextmanager
def http_response(url, headers=None, timeout=20):
    # Use protocol-specific clients: file/custom schemes and redirects cannot
    # become local file reads, including URLs returned by a broken deployment.
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.password:
        raise ValueError("Deployment verification only supports public HTTP(S) URLs")
    client = (HTTPSConnection if parts.scheme == "https" else HTTPConnection)(
        parts.hostname, parts.port, timeout=timeout)
    try:
        client.request("GET", (parts.path or "/") + (f"?{parts.query}" if parts.query else ""), headers=headers or {})
        response = client.getresponse()
        if response.status != 200:
            raise ValueError(f"Deployment HTTP request returned {response.status}")
        yield response
    finally:
        client.close()


def verify(origin, version, database=DATABASE, check_audio=False, check_playback=False):
    records = [extract(pid, chapter) for pid, chapter in load_chapters(database).items()
               if "recitation" in chapter]
    approved = [r for r in records if r["alignmentStatus"] == "ready"]
    unapproved = next((r for r in records if r["alignmentStatus"] != "ready"), None)
    if not approved:
        raise ValueError("No approved recitation available for deployment verification")
    # Check every approved chapter plus a chapter that must remain chapter-only.
    for expected in records if check_playback else approved + ([unapproved] if unapproved else []):
        pid = expected["perekId"]
        url = f"{origin.rstrip('/')}/api/recitation/{pid}?deployment={version}"
        with http_response(url, {"Cache-Control": "no-cache"}) as response:
            if response.headers.get("X-Website-Version") != version:
                raise ValueError(f"{pid}: expected website {version} is not serving yet")
            actual = json.load(response)
        audio_url = actual.pop("audioUrl", None)
        playback = actual.pop("playback", None)
        reference = {k: v for k, v in expected.items() if k != "audioUrl"}
        if actual != reference:
            raise ValueError(f"{pid}: deployed metadata or canonical word intervals differ at "
                             f"{difference_path(reference, actual)}")
        verify_audio_key(audio_url, expected, pid)
        if playback is not None or check_playback:
            verify_playback(pid, expected["audioSha256"], playback, origin, check_audio)
        if check_audio and expected["alignmentStatus"] == "ready":
            verify_original_audio(pid, audio_url, expected["audioSha256"], origin)
    with http_response(f"{origin.rstrip('/')}/api/recitation?deployment={version}", {"Cache-Control": "no-cache"}) as response:
        if response.headers.get("X-Website-Version") != version:
            raise ValueError("App recitation extension is not serving the deployed website version")
        extension = json.load(response)
    fields = ("perekId", "audioSha256", "textSha256", "durationMs", "alignmentStatus")
    expected_tracks = [{**{key: record[key] for key in fields},
                       "words": record["words"] if record["alignmentStatus"] == "ready" else []}
                       for record in records]
    if extension.get("version") != 1 or not isinstance(extension.get("tracks"), list):
        raise ValueError("App recitation extension is invalid")
    actual_tracks = []
    actual_keys = []
    for track in extension["tracks"]:
        audio_url = track.get("audioUrl")
        key = audio_object_key(audio_url, track.get("perekId"), track.get("audioSha256"))
        if key is None:
            raise ValueError("App recitation extension contains an invalid recording URL")
        actual_keys.append((track.get("perekId"), key))
        actual_tracks.append({k: v for k, v in track.items() if k != "audioUrl"})
    if expected_tracks != actual_tracks:
        raise ValueError("App recitation extension differs from the canonical DB at " +
                         difference_path(expected_tracks, actual_tracks))
    # Track equality fixes each position, so compare every delivered object key
    # with its own canonical record independently of the delivery origin.
    for record, (pid, key) in zip(records, actual_keys, strict=True):
        if key != audio_object_key(record["audioUrl"], pid, record["audioSha256"]):
            raise ValueError(f"{pid}: app recitation extension links the wrong recording object")
    print(f"Website {version}: {len(approved)} approved chapters have exact deployed word timings; "
          f"app extension has {len(records)} recordings")


def verify_playback(pid, source_sha, playback, origin, check_audio):
    asset = load_playback(pid, source_sha)
    reference = {"format": "ogg-opus", "bitrate": 24000, "audioSha256": asset["sha256"]}
    if (not isinstance(playback, dict)
            or {k: v for k, v in playback.items() if k != "audioUrl"} != reference
            or not valid_playback_url(playback.get("audioUrl"), asset["key"])):
        raise ValueError(f"{pid}: deployed playback differs from its source-bound inventory")
    if check_audio:
        with http_response(playback["audioUrl"], {"Origin": origin}, timeout=60) as response:
            content = response.read()
            if (response.headers.get("Access-Control-Allow-Origin") not in ("*", origin)
                    or response.headers.get_content_type() != "audio/ogg"
                    or len(content) != asset["sizeBytes"] or not content.startswith(b"OggS")
                    or hashlib.sha256(content).hexdigest() != asset["sha256"]):
                raise ValueError(f"{pid}: deployed Opus bytes, MIME or CORS differ")


def verify_original_audio(pid, audio_url, source_sha, origin):
    # Verify the retained original recording independently of the playback copy.
    with http_response(audio_url, {"Origin": origin}, timeout=30) as response:
        if response.headers.get("Access-Control-Allow-Origin") not in ("*", origin):
            raise ValueError(f"{pid}: MP3 download CORS does not permit this website")
        if response.headers.get_content_type() != "audio/mpeg":
            raise ValueError(f"{pid}: recording is not served as audio/mpeg")
        digest = hashlib.file_digest(response, "sha256").hexdigest()
        if digest != source_sha:
            raise ValueError(f"{pid}: deployed recording hash differs from approved audio")


def audio_object_key(url, perek_id, audio_sha256):
    """Canonical object key of a structurally valid public recording URL, or None."""
    if not isinstance(url, str) or not isinstance(audio_sha256, str):
        return None
    parts = urlsplit(url)
    if (parts.scheme not in ("http", "https") or not parts.hostname
            or parts.username or parts.password or parts.query or parts.fragment):
        return None
    corrected = f"recordings/corrected/{audio_sha256}/{perek_id}_record.mp3"
    archival = f"recordings/{perek_id}_record.mp3"
    if parts.path.endswith("/" + corrected):
        return corrected
    if parts.path.endswith("/" + archival):
        return archival
    return None


def verify_audio_key(url, expected, perek_id):
    """The delivered object key must be the canonical record's key, at any origin."""
    key = audio_object_key(url, perek_id, expected["audioSha256"])
    if key is None:
        raise ValueError(f"{perek_id}: invalid recording URL")
    if key != audio_object_key(expected["audioUrl"], perek_id, expected["audioSha256"]):
        raise ValueError(f"{perek_id}: deployed recording object differs from the approved edition")


def valid_playback_url(url, key):
    if not isinstance(url, str):
        return False
    parts = urlsplit(url)
    return (parts.scheme in ("http", "https") and bool(parts.hostname)
            and not (parts.username or parts.password or parts.query or parts.fragment)
            and parts.path.endswith("/" + key))


def difference_path(expected, actual, path="manifest"):
    """Identify the first changed field without dumping the entire timing map."""
    if isinstance(expected, dict) and isinstance(actual, dict):
        for key in sorted(expected.keys() | actual.keys()):
            if key not in expected or key not in actual:
                return f"{path}.{key} (missing field)"
            if expected[key] != actual[key]:
                return difference_path(expected[key], actual[key], f"{path}.{key}")
    elif isinstance(expected, list) and isinstance(actual, list):
        if len(expected) != len(actual):
            return f"{path}.length ({len(expected)} != {len(actual)})"
        for index, (left, right) in enumerate(zip(expected, actual)):
            if left != right:
                return difference_path(left, right, f"{path}[{index}]")
    return f"{path} ({expected!r} != {actual!r})"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--database", type=Path, default=DATABASE)
    parser.add_argument("--check-audio", action="store_true")
    parser.add_argument("--check-playback", action="store_true",
                        help="Require every chapter to select its verified Opus copy")
    parser.add_argument("--attempts", type=int, default=1)
    parser.add_argument("--interval", type=float, default=20)
    args = parser.parse_args()
    url = urlsplit(args.origin)
    if url.scheme not in ("http", "https") or not url.netloc or url.path not in ("", "/"):
        parser.error("Origin must be an HTTP(S) origin without a path")
    if args.attempts < 1 or args.interval < 0:
        parser.error("Attempts must be positive and interval nonnegative")
    for attempt in range(args.attempts):
        try:
            verify(args.origin.rstrip('/'), args.version, args.database, args.check_audio, args.check_playback)
            return
        except (ValueError, OSError, HTTPException) as error:
            if attempt + 1 == args.attempts:
                raise SystemExit(str(error)) from error
            print(f"Waiting for deployment ({attempt+1}/{args.attempts}): {error}", flush=True)
            time.sleep(args.interval)


if __name__ == "__main__":
    main()
