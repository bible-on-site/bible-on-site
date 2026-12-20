from copy import deepcopy
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

from alignment import Word, reconcile, text_hash
from boundary_recovery import BOUNDARY_WARNING, recover_chapter, recover_file
from recite import audio_hash, export_database, write_json
from source_identity import corrected_key
from trusted import (AUDIO_BASE, BOUNDARY_RECOVERY_METHOD, ACCEPTANCE_PIPELINE,
                     approve_alignment, boundary_recovery_requirement)


class FakeAligner:
    def __init__(self, boundary_score=.9):
        """Create deterministic acoustic evidence with one configurable boundary score."""
        self.boundary_score = boundary_score

    def align(self, clip, speech):
        return [(index * .35, index * .35 + .3,
                 self.boundary_score if index + 1 == len(speech) else .9)
                for index in range(len(speech))]


class BoundaryRecoveryTests(unittest.TestCase):
    def setUp(self):
        target = ["שלום", "בית", "ספר", "אחים", "מלך", "ארץ", "מים", "קומתה"]
        self.target = target
        self.words = [Word(1, 1, "פתח")]
        self.words.extend(Word(2, index, text) for index, text in enumerate(target, 1))
        self.words.append(Word(3, 1, "סוף"))
        recognized_text = ["פתח", *target[:-1], "כמתך", "סוף"]
        # Target spans are indices 1..8, its imperfect final token is index 8,
        # and the next-verse anchor is index 9.
        spans = [(0.1, 0.4), (0.8, 1.1), (1.1, 1.4), (1.4, 1.7), (1.7, 2.0),
                 (2.0, 2.3), (2.3, 2.6), (2.6, 2.9), (3.2, 3.7), (4.0, 4.4)]
        self.recognized = [{"text": text, "start": start, "end": end}
                           for text, (start, end) in zip(recognized_text, spans, strict=True)]
        self.matches = reconcile([word.speech for word in self.words],
                                 [row["text"] for row in self.recognized])
        self.requirement = boundary_recovery_requirement(
            self.words, self.matches, self.recognized, 2, 5000)

    def rows(self, boundary_score=.9):
        rows = [{"pasuk": 1, "segment": 1, "text": "פתח", "startMs": 100, "endMs": 400,
                 "acousticScore": .9, "textScore": 1.0}]
        starts = [800, 1100, 1400, 1700, 2000, 2300, 2600, 3200]
        ends = [1100, 1400, 1700, 2000, 2300, 2600, 2900, 3700]
        for index, word in enumerate(self.words[1:9]):
            rows.append({"pasuk": 2, "segment": word.segment, "text": word.text,
                         "startMs": starts[index], "endMs": ends[index],
                         "acousticScore": boundary_score if index == 7 else .9,
                         "textScore": round(self.matches[index + 1][1], 4)})
        rows.append({"pasuk": 3, "segment": 1, "text": "סוף", "startMs": 4050, "endMs": 4400,
                     "acousticScore": .9, "textScore": 1.0})
        return rows

    def evidence(self):
        return {"version": 1, "method": BOUNDARY_RECOVERY_METHOD,
                "device": "cuda", "dtype": "float32", "threads": 2,
                "alignModel": ACCEPTANCE_PIPELINE["alignModel"],
                "alignRevision": ACCEPTANCE_PIPELINE["alignRevision"],
                "sameWindowReplayTwiceExactly": True,
                "pesukim": {"2": deepcopy(self.requirement)}}

    def manifest(self, rows=None):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        audio = Path(temporary.name) / "1_record.mp3"
        audio.write_bytes(b"boundary recovery test recording")
        rows = self.rows() if rows is None else rows
        evidence = self.evidence()
        manifest = {"version": 1, "perekId": 1, "audioUrl": "https://bible-on-site-assets.s3.il-central-1.amazonaws.com/recordings/1_record.mp3",
                    "audioSha256": audio_hash(audio), "textSha256": text_hash(self.words),
                    "durationMs": 5000, "alignmentStatus": "needs_review", "pipeline": deepcopy(ACCEPTANCE_PIPELINE),
                    "words": rows, "boundaryRecovery": evidence}
        report = {key: deepcopy(manifest[key]) for key in
                  ("perekId", "audioSha256", "textSha256", "pipeline", "words", "boundaryRecovery")}
        report.update(totalWords=len(self.words), review=[])
        cached = {"audioSha256": manifest["audioSha256"], "model": ACCEPTANCE_PIPELINE["asrModel"],
                  "revision": ACCEPTANCE_PIPELINE["asrRevision"], "words": deepcopy(self.recognized)}
        return manifest, report, cached, audio

    def test_requirement_binds_imperfect_edge_between_interior_and_next_verse(self):
        self.assertEqual(self.requirement["anchorCoverage"], .875)
        self.assertEqual(self.requirement["window"], {"startMs": 450, "endMs": 4000})
        boundary = self.requirement["boundaries"][0]
        self.assertEqual(boundary["boundary"], "end")
        self.assertEqual(boundary["segment"], 8)
        self.assertEqual(boundary["recognizedText"], ["כמתך"])
        self.assertEqual(boundary["textScore"], .4)
        self.assertEqual((boundary["asrStart"], boundary["asrEnd"]), (3.2, 3.7))
        self.assertEqual((boundary["contextPasuk"], boundary["contextSegment"]), (3, 1))

    def test_trusted_accepts_only_bounded_acoustic_boundary_recovery(self):
        manifest, report, cached, audio = self.manifest()
        accepted = approve_alignment(manifest, report, cached, self.words, audio, 5000)
        self.assertEqual(accepted["alignmentStatus"], "ready")
        self.assertEqual(accepted["boundaryRecovery"], self.evidence())

    def test_trusted_rejects_missing_low_acoustic_escaping_or_stale_recovery(self):
        for mutate, message in (
                (lambda m, r: (m.pop("boundaryRecovery"), r.pop("boundaryRecovery")),
                 "Missing or mismatched boundary recovery"),
                (lambda m, r: m["words"][8].update(acousticScore=.49),
                 "lacks acoustic confirmation"),
                (lambda m, r: m["words"][8].update(endMs=4001),
                 "escapes its bounded acoustic window"),
                (lambda m, r: m["boundaryRecovery"]["pesukim"].update({"99": deepcopy(self.requirement)}),
                 "Stale boundary recovery evidence")):
            with self.subTest(message=message):
                manifest, report, cached, audio = self.manifest()
                mutate(manifest, report)
                report["words"] = deepcopy(manifest["words"])
                if "boundaryRecovery" in manifest:
                    report["boundaryRecovery"] = deepcopy(manifest["boundaryRecovery"])
                with self.assertRaisesRegex(ValueError, message):
                    approve_alignment(manifest, report, cached, self.words, audio, 5000)

    def test_nonmonotonic_context_and_low_coverage_cannot_define_a_recovery_window(self):
        shifted = deepcopy(self.recognized)
        shifted[-1]["start"] = 3.6
        matches = reconcile([word.speech for word in self.words], [row["text"] for row in shifted])
        with self.assertRaisesRegex(ValueError, "Insufficient ASR anchors"):
            boundary_recovery_requirement(self.words, matches, shifted, 2, 5000)
        low = deepcopy(self.recognized)
        low[1]["text"] = "שונה"
        matches = reconcile([word.speech for word in self.words], [row["text"] for row in low])
        with self.assertRaisesRegex(ValueError, "Insufficient ASR anchors"):
            boundary_recovery_requirement(self.words, matches, low, 2, 5000)

    def test_recover_file_uses_the_manifests_hash_bound_corrected_source(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            recordings = root / "recordings"
            recordings.mkdir()
            corrected = b"corrected boundary recovery source"
            corrected_digest = hashlib.sha256(corrected).hexdigest()
            (recordings / "1_record.mp3").write_bytes(b"defective archival source")
            nested = recordings / corrected_key(1, corrected_digest)
            nested.parent.mkdir(parents=True)
            nested.write_bytes(corrected)
            chapter = {"pesukim": [{"segments": [{"type": "qri", "value": "אור"}]}]}
            words = [Word(1, 1, "אור")]
            text = root / "text.json"
            text.write_text(json.dumps([{"perekFrom": 1, "perakim": [chapter]}], ensure_ascii=False),
                            encoding="utf-8")
            row = {"pasuk": 1, "segment": 1, "text": "אור", "startMs": 100, "endMs": 600,
                   "acousticScore": .9, "textScore": 1.0}
            manifest = {"version": 1, "perekId": 1,
                        "audioUrl": f"{AUDIO_BASE}/corrected/{corrected_digest}/1_record.mp3",
                        "audioSha256": corrected_digest, "textSha256": text_hash(words),
                        "durationMs": 1000, "alignmentStatus": "needs_review",
                        "pipeline": deepcopy(ACCEPTANCE_PIPELINE), "words": [row]}
            report = {key: deepcopy(manifest[key]) for key in
                      ("perekId", "audioSha256", "textSha256", "pipeline", "words")}
            report.update(totalWords=1, review=[])
            cached = {"audioSha256": corrected_digest, "model": ACCEPTANCE_PIPELINE["asrModel"],
                      "revision": ACCEPTANCE_PIPELINE["asrRevision"], "words": []}
            manifests = root / "manifests"
            reports = root / "reports"
            manifests.mkdir()
            reports.mkdir()
            write_json(manifests / "1.json", manifest)
            write_json(reports / "1.review.json", report)
            write_json(reports / "1.asr.json", cached)
            with patch("boundary_recovery.duration", return_value=1000):
                summary = recover_file(recordings, manifests, reports, text, 1)
            self.assertEqual(summary, {"recovered": [], "held": [], "unchanged": [1]})

    def pending_chapter(self):
        rows = [{"pasuk": word.pasuk, "segment": word.segment, "text": word.text,
                 "startMs": None, "endMs": None} for word in self.words]
        rows[0].update(startMs=100, endMs=400, acousticScore=.9, textScore=1.0)
        rows[-1].update(startMs=4050, endMs=4400, acousticScore=.9, textScore=1.0)
        manifest = {"words": rows}
        report = {"review": [{"pasuk": 2, "reason": BOUNDARY_WARNING, "anchorCoverage": .875}]}
        return manifest, report

    def test_recovery_aligns_the_complete_verse_and_replaces_only_the_boundary_failure(self):
        manifest, report = self.pending_chapter()
        updated_manifest, updated_report, summary = recover_chapter(
            manifest, report, self.words, self.recognized, np.zeros(5 * 16000, dtype=np.float32),
            FakeAligner(), 5000)
        self.assertEqual(summary, {"recovered": [2], "held": [], "words": 8})
        self.assertEqual(updated_report["review"], [])
        # Clearing the last warning never accepts the chapter by itself: trusted
        # acceptance must verify the versioned recovery evidence before publication.
        self.assertEqual(updated_manifest["alignmentStatus"], "needs_review")
        verse = [row for row in updated_manifest["words"] if row["pasuk"] == 2]
        self.assertEqual(len(verse), 8)
        self.assertEqual((verse[0]["startMs"], verse[-1]["endMs"]), (450, 3200))
        self.assertEqual(updated_manifest["boundaryRecovery"]["pesukim"]["2"], self.requirement)

    def test_fully_recovered_candidate_cannot_publish_through_cache_replay(self):
        manifest, report = self.pending_chapter()
        manifest.update(version=1, perekId=1, audioUrl=f"{AUDIO_BASE}/1_record.mp3",
                        audioSha256="a" * 64, textSha256=text_hash(self.words), durationMs=5000,
                        alignmentStatus="needs_review")
        updated_manifest, _, summary = recover_chapter(
            manifest, report, self.words, self.recognized, np.zeros(5 * 16000, dtype=np.float32),
            FakeAligner(), 5000)
        self.assertEqual(summary["recovered"], [2])
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "alignments"
            write_json(output / "1.json", updated_manifest)
            database = Path(temporary) / "recitation.sqlite"
            export_database(output, database)
            with closing(sqlite3.connect(database)) as db:
                self.assertEqual(db.execute("SELECT alignment_status FROM recitation_track WHERE perek_id=1").fetchone(),
                                 ("needs_review",))
                self.assertEqual(db.execute("SELECT count(*) FROM recitation_word WHERE perek_id=1").fetchone()[0], 0)

    def test_low_acoustic_boundary_remains_held_without_replacing_rows(self):
        manifest, report = self.pending_chapter()
        updated_manifest, updated_report, summary = recover_chapter(
            manifest, report, self.words, self.recognized, np.zeros(5 * 16000, dtype=np.float32),
            FakeAligner(boundary_score=.4), 5000)
        self.assertEqual(summary["recovered"], [])
        self.assertEqual(len(summary["held"]), 1)
        self.assertIn("lacks acoustic confirmation", summary["held"][0]["reason"])
        self.assertEqual(updated_manifest, manifest)
        self.assertEqual(updated_report, report)


if __name__ == "__main__":
    unittest.main()
