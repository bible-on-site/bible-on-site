"""Hash-bound source identity for archival and corrected recitation editions."""

import hashlib
import re
from urllib.parse import urlsplit

HEX64 = re.compile(r"[0-9a-f]{64}\Z")


def file_sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def archival_key(perek_id):
    return f"{perek_id}_record.mp3"


def corrected_key(perek_id, audio_sha256):
    return f"corrected/{audio_sha256}/{perek_id}_record.mp3"


def corrected_base_sha(url):
    """Return the hash encoded by a corrected-object base URL, if present."""
    if not isinstance(url, str):
        return None
    try:
        path = urlsplit(url).path.rstrip("/")
    except ValueError:
        return None
    match = re.search(r"/recordings/corrected/([0-9a-f]{64})\Z", path)
    return match.group(1) if match else None


def corrected_object_url(base_url, perek_id, audio_sha256):
    return f"{base_url.rstrip('/')}/corrected/{audio_sha256}/{archival_key(perek_id)}"


def corrected_path_sha(recordings, path, perek_id):
    """Return the hash bound to an exact nested corrected source path, if present."""
    try:
        # Lexical identity is significant here: resolving symlinks would detach a
        # hash-directory member from the object key under which it was discovered.
        relative = path.absolute().relative_to(recordings.absolute())
    except (OSError, ValueError):
        return None
    parts = relative.parts
    if (len(parts) == 3 and parts[0] == "corrected" and HEX64.fullmatch(parts[1])
            and parts[2] == archival_key(perek_id)):
        return parts[1]
    return None


def corrected_url_sha(url, perek_id):
    """Return the hash encoded by an exact corrected-object URL, if present."""
    if not isinstance(url, str):
        return None
    try:
        path = urlsplit(url).path
    except ValueError:
        return None
    pattern = rf"/recordings/corrected/([0-9a-f]{{64}})/{re.escape(str(perek_id))}_record\.mp3\Z"
    match = re.search(pattern, path)
    return match.group(1) if match else None


def corrected_identity(track):
    """Return a track's explicit corrected-edition identity, or None."""
    if not isinstance(track, dict):
        return None
    try:
        perek_id = int(track.get("perekId"))
    except (TypeError, ValueError):
        return None
    audio_sha256 = track.get("audioSha256")
    if (not isinstance(audio_sha256, str) or not HEX64.fullmatch(audio_sha256)
            or corrected_url_sha(track.get("audioUrl"), perek_id) != audio_sha256):
        return None
    return {"perekId": perek_id, "audioSha256": audio_sha256,
            "audioUrl": track["audioUrl"], "key": corrected_key(perek_id, audio_sha256)}


def corrected_baseline_value(published):
    """Return the corrected-publication baseline to record for a new candidate."""
    identity = corrected_identity(published)
    return {"audioSha256": identity["audioSha256"] if identity else None}


def corrected_baseline(track):
    """Return whether a candidate records a baseline, and its corrected edition hash."""
    if not isinstance(track, dict) or "correctedBaseline" not in track:
        return False, None
    baseline = track["correctedBaseline"]
    if not isinstance(baseline, dict):
        return False, None
    audio_sha256 = baseline.get("audioSha256")
    if audio_sha256 is not None and not HEX64.fullmatch(audio_sha256):
        return False, None
    return True, audio_sha256


def corrected_baseline_matches(candidate, published):
    """Whether cached corrected work still belongs to the current published edition."""
    candidate_identity = corrected_identity(candidate)
    if candidate_identity is None:
        return True
    published_identity = corrected_identity(published)
    current = published_identity["audioSha256"] if published_identity else None
    if candidate_identity["audioSha256"] == current:
        return True
    present, baseline = corrected_baseline(candidate)
    return present and baseline == current


def local_corrected_source(recordings, identity):
    """Resolve corrected bytes locally without ever falling back to archival bytes."""
    nested = recordings / identity["key"]
    if nested.is_file():
        if file_sha256(nested) != identity["audioSha256"]:
            raise ValueError(f"{identity['perekId']}: corrected recording bytes differ from its object key")
        return nested
    flat = recordings / archival_key(identity["perekId"])
    if flat.is_file() and file_sha256(flat) == identity["audioSha256"]:
        return flat
    return None
