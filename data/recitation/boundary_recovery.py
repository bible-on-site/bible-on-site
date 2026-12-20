"""Recover narrowly bounded verse edges with pinned acoustic forced alignment."""

import argparse
from copy import deepcopy
import json
from pathlib import Path

from alignment import load_chapters, reconcile, validate_timings, words_for
from model_versions import ALIGN_MODEL, ALIGN_REVISION
from recite import ROOT, cached_transcript, decode, duration, write_json
from trusted import (BOUNDARY_RECOVERY_METHOD, SOFT_WARNING, ACCEPTANCE_PIPELINE,
                     boundary_recovery_requirement, recording_for_manifest, verify_source)

BOUNDARY_WARNING = "verse boundary words lack reliable ASR anchors"


def verify_inputs(manifest, report, cached, words, recording, duration_ms):
    """Bind recovery to the same immutable source, diagnostics and ASR snapshot."""
    verify_source(manifest, words, recording, duration_ms)
    for key in ("perekId", "audioSha256", "textSha256", "pipeline", "words", "boundaryRecovery"):
        if report.get(key) != manifest.get(key):
            raise ValueError(f"Diagnostic report differs from alignment: {key}")
    if report.get("totalWords") != len(words) or not isinstance(report.get("review"), list):
        raise ValueError("Incomplete diagnostic report")
    if not cached_transcript(cached, manifest["audioSha256"],
                             ACCEPTANCE_PIPELINE["asrModel"], ACCEPTANCE_PIPELINE["asrRevision"]):
        raise ValueError("ASR evidence has a different source or model snapshot")


def load_cuda_aligner():
    """Load the unchanged pinned acoustic model in the recovery execution profile."""
    import torch
    from acoustic import HebrewAligner
    torch.set_num_threads(2)
    torch.backends.cuda.matmul.allow_tf32 = False
    torch.backends.cudnn.allow_tf32 = False
    aligner = HebrewAligner(ALIGN_MODEL, "cuda", ALIGN_REVISION)
    if not all(parameter.device.type == "cuda" and parameter.dtype == torch.float32
               for parameter in aligner.model.parameters()):
        raise ValueError("Boundary recovery requires actual CUDA full FP32")
    return aligner


def align_recovered_verse(audio, words, matches, pasuk, requirement, aligner, duration_ms):
    """Force-align the complete canonical verse twice inside its bounded window."""
    indices = [i for i, word in enumerate(words) if word.pasuk == pasuk]
    canonical = [words[i] for i in indices]
    window = requirement["window"]
    clip = audio[window["startMs"] * 16:window["endMs"] * 16]
    speech = [word.speech for word in canonical]
    aligned = aligner.align(clip, speech)
    if aligned != aligner.align(clip, speech):
        raise ValueError(f"Recovered pasuk {pasuk} did not replay twice exactly")
    start = window["startMs"]
    rows = []
    for word, (left, right, score), index in zip(canonical, aligned, indices, strict=True):
        rows.append({"pasuk": word.pasuk, "segment": word.segment, "text": word.text,
                     "startMs": round(start + left * 1000), "endMs": round(start + right * 1000),
                     "acousticScore": round(score, 4), "textScore": round(matches[index][1], 4)})
    validate_timings(canonical, rows, duration_ms, require_complete=True)
    for row in rows:
        if not 40 <= row["endMs"] - row["startMs"] <= 3000:
            raise ValueError(f"Recovered pasuk {pasuk} has an implausible word duration")
    for context in requirement["boundaries"]:
        row = rows[0] if context["boundary"] == "start" else rows[-1]
        if row["acousticScore"] < ACCEPTANCE_PIPELINE["minAcousticScore"]:
            raise ValueError(f"Recovered boundary in pasuk {pasuk} lacks acoustic confirmation")
    return indices, rows


def validate_merged_geometry(words, rows, duration_ms):
    """Keep recording order monotone across both recovered and untouched verses."""
    previous = None
    for row in rows:
        if row["startMs"] is None or row["endMs"] is None:
            continue
        if previous is not None and previous["endMs"] > row["startMs"]:
            raise ValueError("Recovered verse timings overlap surrounding verse context")
        previous = row
    if all(row["startMs"] is not None and row["endMs"] is not None for row in rows):
        validate_timings(words, rows, duration_ms, require_complete=True)


def replacement_reviews(reviews, recovered):
    """Replace only resolved boundary failures with the verse's current soft warning."""
    result = [warning for warning in reviews
              if not (warning.get("pasuk") in recovered
                      and warning.get("reason") in (BOUNDARY_WARNING, SOFT_WARNING))]
    for pasuk, (_, rows, coverage) in sorted(recovered.items()):
        suspect = [row for row in rows if row["acousticScore"] < ACCEPTANCE_PIPELINE["minAcousticScore"]
                   or row["endMs"] - row["startMs"] < 40 or row["endMs"] - row["startMs"] > 3000]
        if suspect:
            result.append({"pasuk": pasuk, "reason": SOFT_WARNING, "anchorCoverage": coverage,
                           "suspectWords": deepcopy(suspect), "candidateWords": deepcopy(rows)})
    return sorted(result, key=lambda warning: warning["pasuk"])


def recovery_evidence(existing, requirements):
    entries = deepcopy((existing or {}).get("pesukim", {}))
    entries.update({str(pasuk): deepcopy(requirement) for pasuk, requirement in requirements.items()})
    return {"version": 1, "method": BOUNDARY_RECOVERY_METHOD,
            "device": "cuda", "dtype": "float32", "threads": 2,
            "alignModel": ACCEPTANCE_PIPELINE["alignModel"],
            "alignRevision": ACCEPTANCE_PIPELINE["alignRevision"],
            "sameWindowReplayTwiceExactly": True, "pesukim": entries}


def recover_chapter(manifest, report, words, recognized, audio, aligner, duration_ms):
    """Recover every eligible held boundary verse; never edit a timestamp by hand."""
    matches = reconcile([word.speech for word in words], [row["text"] for row in recognized])
    targets = sorted({warning["pasuk"] for warning in report["review"]
                      if warning.get("reason") == BOUNDARY_WARNING})
    rows = deepcopy(manifest["words"])
    recovered = {}
    requirements = {}
    held = []
    for pasuk in targets:
        try:
            requirement = boundary_recovery_requirement(words, matches, recognized, pasuk, duration_ms)
            indices, verse_rows = align_recovered_verse(audio, words, matches, pasuk, requirement, aligner, duration_ms)
            candidate = deepcopy(rows)
            for index, row in zip(indices, verse_rows, strict=True):
                candidate[index] = row
            validate_merged_geometry(words, candidate, duration_ms)
            rows = candidate
            recovered[pasuk] = (indices, verse_rows, requirement["anchorCoverage"])
            requirements[pasuk] = requirement
        except ValueError as error:
            held.append({"pasuk": pasuk, "reason": str(error)})
    if not recovered:
        return deepcopy(manifest), deepcopy(report), {"recovered": [], "held": held}
    validate_merged_geometry(words, rows, duration_ms)
    updated_manifest = deepcopy(manifest)
    updated_report = deepcopy(report)
    reviews = replacement_reviews(report["review"], recovered)
    evidence = recovery_evidence(manifest.get("boundaryRecovery"), requirements)
    # Recovery never accepts its own output: even when no warning remains, the
    # versioned evidence must pass trusted acceptance before any timing publishes.
    updated_manifest.update(words=rows, boundaryRecovery=evidence,
                            alignmentStatus="needs_review")
    updated_report.update(words=deepcopy(rows), review=reviews, boundaryRecovery=deepcopy(evidence))
    summary = {"recovered": sorted(recovered), "held": held,
               "words": sum(len(item[1]) for item in recovered.values())}
    return updated_manifest, updated_report, summary


def recover_file(recordings, manifests, reports, text, perek):
    chapters = load_chapters(text)
    words = words_for(chapters[perek])
    manifest_path = manifests / f"{perek}.json"
    report_path = reports / f"{perek}.review.json"
    asr_path = reports / f"{perek}.asr.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    report = json.loads(report_path.read_text(encoding="utf-8"))
    cached = json.loads(asr_path.read_text(encoding="utf-8"))
    recording = recording_for_manifest(manifest, recordings)
    duration_ms = duration(recording)
    verify_inputs(manifest, report, cached, words, recording, duration_ms)
    if not any(warning.get("reason") == BOUNDARY_WARNING for warning in report["review"]):
        return {"recovered": [], "held": [], "unchanged": [perek]}
    audio = decode(recording)
    aligner = load_cuda_aligner()
    updated_manifest, updated_report, summary = recover_chapter(
        manifest, report, words, cached["words"], audio, aligner, duration_ms)
    if summary["recovered"]:
        write_json(report_path, updated_report)
        write_json(manifest_path, updated_manifest)
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--recordings", type=Path, required=True)
    parser.add_argument("--manifests", type=Path, default=Path(__file__).parent / ".outputs/alignments")
    parser.add_argument("--reports", type=Path, default=Path(__file__).parent / ".outputs")
    parser.add_argument("--text", type=Path,
                        default=ROOT / "web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json")
    parser.add_argument("--perek", type=int, required=True)
    args = parser.parse_args()
    print(json.dumps(recover_file(args.recordings, args.manifests, args.reports, args.text, args.perek),
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
