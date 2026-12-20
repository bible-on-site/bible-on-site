"""Stage complete alignments after explicit approval of the pinned process."""

import argparse
from contextlib import closing
from copy import deepcopy
import json
import math
from pathlib import Path
import sqlite3
import tempfile

from alignment import load_chapters, reconcile, text_hash, validate_timings, words_for
from model_versions import ALIGN_MODEL, ALIGN_REVISION, ASR_MODEL, ASR_REVISION
from recite import ROOT, audio_hash, cached_transcript, duration, export_database, write_json
from source_identity import archival_key, corrected_identity, local_corrected_source

POLICY_VERSION = 2
ACCEPTANCE_PIPELINE = {
    "version": 3, "asrModel": ASR_MODEL, "asrRevision": ASR_REVISION,
    "alignModel": ALIGN_MODEL, "alignRevision": ALIGN_REVISION,
    "minTextScore": .6, "minAcousticScore": .5, "minCoverage": .85,
}
SOFT_WARNING = "low acoustic score or implausible word duration"
STANDARD_WORD_DURATION_MS = 3000
EXTENDED_WORD_DURATION_MS = 5000
MIN_EXTENDED_DURATION_ACOUSTIC_SCORE = .85
BOUNDARY_RECOVERY_METHOD = "monotonic-context-forced-alignment-v1"
AUDIO_BASE = "https://bible-on-site-assets.s3.il-central-1.amazonaws.com/recordings"


def valid_score(value):
    return (isinstance(value, (float, int)) and not isinstance(value, bool)
            and math.isfinite(value) and 0 <= value <= 1)


def verify_source(manifest, words, recording, duration_ms):
    if manifest.get("pipeline") != ACCEPTANCE_PIPELINE:
        raise ValueError("Alignment does not use the approved pinned process")
    if manifest.get("alignmentStatus") not in ("ready", "needs_review"):
        raise ValueError("Alignment has not completed")
    if manifest.get("textSha256") != text_hash(words):
        raise ValueError("Canonical words changed after alignment")
    if manifest.get("audioSha256") != audio_hash(recording):
        raise ValueError("Recording changed after alignment")
    urls = (f"{AUDIO_BASE}/{manifest['perekId']}_record.mp3",
            f"{AUDIO_BASE}/corrected/{manifest['audioSha256']}/{manifest['perekId']}_record.mp3")
    if manifest.get("audioUrl") not in urls:
        raise ValueError("Playback URL does not refer to the verified recording")
    if manifest.get("durationMs") != duration_ms:
        raise ValueError("Recording duration changed after alignment")


def extended_duration_allowed(row):
    """Long cantillation needs strong acoustic evidence; it is never silent padding."""
    duration = row["endMs"] - row["startMs"]
    return (STANDARD_WORD_DURATION_MS < duration <= EXTENDED_WORD_DURATION_MS
            and row["acousticScore"] >= MIN_EXTENDED_DURATION_ACOUSTIC_SCORE)


def implausible_duration(row):
    duration = row["endMs"] - row["startMs"]
    return duration < 40 or duration > STANDARD_WORD_DURATION_MS


def verify_evidence(manifest, report, cached, words, duration_ms):
    for key in ("perekId", "audioSha256", "textSha256", "pipeline", "words", "boundaryRecovery"):
        if report.get(key) != manifest.get(key):
            raise ValueError(f"Diagnostic report differs from alignment: {key}")
    if report.get("totalWords") != len(words) or not isinstance(report.get("review"), list):
        raise ValueError("Incomplete diagnostic report")
    if not cached_transcript(cached, manifest["audioSha256"], ASR_MODEL, ASR_REVISION):
        raise ValueError("ASR evidence has a different source or model snapshot")
    rows = manifest["words"]
    validate_timings(words, rows, duration_ms, require_complete=True)
    for row in rows:
        if not all(valid_score(row.get(key)) for key in ("acousticScore", "textScore")):
            raise ValueError("Missing or invalid alignment evidence")
        duration = row["endMs"] - row["startMs"]
        if duration < 40 or (implausible_duration(row) and not extended_duration_allowed(row)):
            raise ValueError(f"Implausible word duration: {(row['pasuk'], row['segment'])}")


def verse_landmarks(words, matches, min_text_score):
    """Group reliable ASR anchors by canonical pasuk without changing their order."""
    landmarks = {}
    for pasuk in sorted({word.pasuk for word in words}):
        indices = [i for i, word in enumerate(words) if word.pasuk == pasuk]
        anchors = [(i, matches[i][0], matches[i][1]) for i in indices
                   if matches[i][0] and matches[i][1] >= min_text_score]
        landmarks[pasuk] = (indices, anchors)
    return landmarks


def recognized_span(recognized, indices):
    return recognized[indices[0]]["start"], recognized[indices[-1]]["end"]


def imperfect_boundary_context(words, matches, recognized, pasuk, boundary, landmarks=None):
    """Bound one imperfect ASR edge token between interior and neighboring anchors."""
    if boundary not in ("start", "end"):
        raise ValueError(f"Unknown verse boundary: {boundary}")
    if landmarks is None:
        landmarks = verse_landmarks(words, matches, ACCEPTANCE_PIPELINE["minTextScore"])
    indices, anchors = landmarks[pasuk]
    if not anchors:
        return None
    boundary_index = indices[0] if boundary == "start" else indices[-1]
    if any(index == boundary_index for index, _, _ in anchors):
        return None
    boundary_indices = matches[boundary_index][0]
    neighbor_pasuk = pasuk - 1 if boundary == "start" else pasuk + 1
    if not boundary_indices or neighbor_pasuk not in landmarks:
        return None
    _, neighbor_anchors = landmarks[neighbor_pasuk]
    if not neighbor_anchors:
        return None
    inner = anchors[0] if boundary == "start" else anchors[-1]
    context = neighbor_anchors[-1] if boundary == "start" else neighbor_anchors[0]
    boundary_start, boundary_end = recognized_span(recognized, boundary_indices)
    inner_start, inner_end = recognized_span(recognized, inner[1])
    context_start, context_end = recognized_span(recognized, context[1])
    if boundary == "start":
        monotonic = context_end <= boundary_start <= boundary_end <= inner_start
    else:
        monotonic = inner_end <= boundary_start <= boundary_end <= context_start
    if not monotonic:
        return None
    return {
        "boundary": boundary,
        "segment": words[boundary_index].segment,
        "recognizedIndices": list(boundary_indices),
        "recognizedText": [recognized[index]["text"] for index in boundary_indices],
        "textScore": round(matches[boundary_index][1], 4),
        "asrStart": boundary_start, "asrEnd": boundary_end,
        "innerAnchor": {"segment": words[inner[0]].segment, "asrStart": inner_start, "asrEnd": inner_end},
        "contextPasuk": neighbor_pasuk, "contextSegment": words[context[0]].segment,
        "contextAsrStart": context_start, "contextAsrEnd": context_end,
    }


def boundary_recovery_requirement(words, matches, recognized, pasuk, duration_ms, landmarks=None):
    """Describe the only automatic evidence that may replace an edge ASR anchor."""
    # The imperfect edge token is never trusted as text. It may only bound an
    # analysis window when high-coverage interior anchors and the neighboring
    # verse anchor keep the complete ASR sequence monotonic. The pinned acoustic
    # aligner must then find the canonical edge word inside that bounded window.
    if landmarks is None:
        landmarks = verse_landmarks(words, matches, ACCEPTANCE_PIPELINE["minTextScore"])
    indices, anchors = landmarks[pasuk]
    coverage = len(anchors) / len(indices)
    if coverage < ACCEPTANCE_PIPELINE["minCoverage"]:
        raise ValueError(f"Insufficient ASR anchors in pasuk {pasuk}")
    missing = []
    for boundary, index in (("start", indices[0]), ("end", indices[-1])):
        if any(anchor[0] == index for anchor in anchors):
            continue
        context = imperfect_boundary_context(words, matches, recognized, pasuk, boundary, landmarks)
        if context is None:
            raise ValueError(f"Insufficient ASR anchors in pasuk {pasuk}")
        missing.append((boundary, index, context))
    if not missing:
        return None
    missing_edges = {boundary for boundary, _, _ in missing}
    first_indices = matches[indices[0]][0] if "start" in missing_edges else anchors[0][1]
    last_indices = matches[indices[-1]][0] if "end" in missing_edges else anchors[-1][1]
    start = max(0.0, recognized[first_indices[0]]["start"] - .35)
    end = min(duration_ms / 1000, recognized[last_indices[-1]]["end"] + .35)
    for boundary, _, context in missing:
        if boundary == "start":
            start = max(start, context["contextAsrEnd"])
        else:
            end = min(end, context["contextAsrStart"])
    if end - start > 45 or end <= start:
        raise ValueError(f"Recovered verse window outside supported 0-45 seconds in pasuk {pasuk}")
    return {"pasuk": pasuk, "anchorCoverage": coverage,
            "window": {"startMs": round(start * 1000), "endMs": round(end * 1000)},
            "boundaries": [context for _, _, context in missing]}


def boundary_recovery_entries(manifest):
    evidence = manifest.get("boundaryRecovery")
    if evidence is None:
        return {}
    expected = {"version": 1, "method": BOUNDARY_RECOVERY_METHOD,
                "device": "cuda", "dtype": "float32", "threads": 2,
                "alignModel": ACCEPTANCE_PIPELINE["alignModel"],
                "alignRevision": ACCEPTANCE_PIPELINE["alignRevision"],
                "sameWindowReplayTwiceExactly": True}
    if (set(evidence) != {*expected, "pesukim"}
            or any(evidence.get(key) != value for key, value in expected.items())
            or not isinstance(evidence["pesukim"], dict)):
        raise ValueError("Invalid boundary recovery provenance")
    return evidence["pesukim"]


def verify_anchors(rows, words, recognized, recovery, duration_ms):
    matches = reconcile([word.speech for word in words], [word["text"] for word in recognized])
    landmarks = verse_landmarks(words, matches, ACCEPTANCE_PIPELINE["minTextScore"])
    used_recovery = set()
    for pasuk in sorted({word.pasuk for word in words}):
        indices, anchors = landmarks[pasuk]
        if len(anchors) / len(indices) < ACCEPTANCE_PIPELINE["minCoverage"]:
            raise ValueError(f"Insufficient ASR anchors in pasuk {pasuk}")
        missing_boundaries = [boundary for boundary, index in (("start", indices[0]), ("end", indices[-1]))
                              if all(anchor[0] != index for anchor in anchors)]
        if missing_boundaries:
            requirement = boundary_recovery_requirement(words, matches, recognized, pasuk, duration_ms, landmarks)
            key = str(pasuk)
            if recovery.get(key) != requirement:
                raise ValueError(f"Missing or mismatched boundary recovery evidence in pasuk {pasuk}")
            used_recovery.add(key)
            window = requirement["window"]
            if (rows[indices[0]]["startMs"] < window["startMs"]
                    or rows[indices[-1]]["endMs"] > window["endMs"]):
                raise ValueError(f"Recovered pasuk {pasuk} escapes its bounded acoustic window")
            for boundary in missing_boundaries:
                index = indices[0] if boundary == "start" else indices[-1]
                if rows[index]["acousticScore"] < ACCEPTANCE_PIPELINE["minAcousticScore"]:
                    raise ValueError(f"Recovered boundary in pasuk {pasuk} lacks acoustic confirmation")
        for i in indices:
            if rows[i]["textScore"] != round(matches[i][1], 4):
                raise ValueError("Text evidence differs from the verified ASR result")
    if set(recovery) != used_recovery:
        raise ValueError("Stale boundary recovery evidence")


def verify_warnings(rows, warnings):
    for warning in warnings:
        if warning.get("reason") != SOFT_WARNING:
            raise ValueError(f"Unresolved alignment failure: {warning.get('reason')}")
        verse = [row for row in rows if row["pasuk"] == warning.get("pasuk")]
        suspect = [row for row in verse if row["acousticScore"] < ACCEPTANCE_PIPELINE["minAcousticScore"]
                   or implausible_duration(row)]
        if (not suspect or warning.get("candidateWords") != verse
                or warning.get("suspectWords") != suspect
                or any(implausible_duration(row) and not extended_duration_allowed(row) for row in suspect)
                or not valid_score(warning.get("anchorCoverage"))
                or warning["anchorCoverage"] < ACCEPTANCE_PIPELINE["minCoverage"]):
            raise ValueError("Diagnostic warning contains more than a low acoustic score or verified extended duration")


def approve_alignment(manifest, report, cached, words, recording, duration_ms):
    """Do not imply listening approval or modify a single acoustic boundary."""
    verify_source(manifest, words, recording, duration_ms)
    verify_evidence(manifest, report, cached, words, duration_ms)
    verify_anchors(manifest["words"], words, cached["words"],
                   boundary_recovery_entries(manifest), duration_ms)
    verify_warnings(manifest["words"], report["review"])
    accepted = deepcopy(manifest)
    accepted.update(alignmentStatus="ready", reviewMethod="trusted-process",
                    acceptancePolicy={"version": POLICY_VERSION, "diagnostics": deepcopy(report["review"])})
    return accepted


def recording_for_manifest(manifest, recordings):
    """Resolve the exact source accepted for a manifest; archival bytes are not a corrected fallback."""
    identity = corrected_identity(manifest)
    if identity is None:
        return recordings / archival_key(manifest["perekId"])
    recording = local_corrected_source(recordings, identity)
    if recording is None:
        raise ValueError("Corrected recording is unavailable locally")
    return recording


def stage_completed(manifests, reports, recordings, text, output, database):
    """Overlay only this run's validated chapters; never export stale staged files."""
    chapters = load_chapters(text)
    with closing(sqlite3.connect(f"{database.resolve().as_uri()}?mode=ro", uri=True)) as db:
        existing = {pid: (status, audio, canonical) for pid, status, audio, canonical in db.execute(
            "SELECT perek_id,alignment_status,audio_sha256,text_sha256 FROM recitation_track")}
    summary = {"accepted": [], "held": [], "alreadyPublished": [], "skippedTransitions": []}
    with tempfile.TemporaryDirectory() as folder:
        staged = Path(folder)
        for path in sorted(manifests.glob("[0-9]*.json"), key=lambda p: int(p.stem)):
            manifest = json.loads(path.read_text(encoding="utf-8"))
            pid = manifest["perekId"]
            if existing.get(pid) == ("ready", manifest["audioSha256"], manifest["textSha256"]):
                summary["alreadyPublished"].append(pid)
                continue
            if manifest.get("alignmentStatus") == "pending":
                continue
            try:
                recording = recording_for_manifest(manifest, recordings)
                report = json.loads((reports / f"{pid}.review.json").read_text(encoding="utf-8"))
                cached = json.loads((reports / f"{pid}.asr.json").read_text(encoding="utf-8"))
                accepted = approve_alignment(manifest, report, cached, words_for(chapters[pid]), recording, duration(recording))
            except (ValueError, KeyError, TypeError, OSError) as error:
                summary["held"].append({"perekId": pid, "reason": str(error)})
                continue
            write_json(staged / path.name, accepted)
            write_json(output / path.name, accepted)
            summary["accepted"].append(pid)
        if summary["accepted"]:
            # Only chapters validated in this run may perform an edition transition;
            # stale artifacts in the alignment cache never acquire that privilege.
            skipped = export_database(staged, database, allow_edition_transition=set(summary["accepted"]))
            for pid in skipped:
                if pid in summary["accepted"]:
                    summary["accepted"].remove(pid)
                    summary["skippedTransitions"].append({
                        "perekId": pid,
                        "reason": "archival rollback requires the explicit per-perek override",
                    })
    write_json(output / "summary.json", summary)
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--recordings", type=Path, required=True)
    parser.add_argument("--manifests", type=Path, default=Path(__file__).parent / ".outputs/alignments")
    parser.add_argument("--reports", type=Path, default=Path(__file__).parent / ".outputs")
    parser.add_argument("--output", type=Path, default=Path(__file__).parent / ".outputs/trusted-delivery")
    parser.add_argument("--text", type=Path, default=ROOT / "web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json")
    parser.add_argument("--database", type=Path, default=Path(__file__).parent / "recitation.sqlite")
    args = parser.parse_args()
    print(json.dumps(stage_completed(args.manifests, args.reports, args.recordings, args.text, args.output, args.database), indent=2))


if __name__ == "__main__":
    main()
