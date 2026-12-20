"""Hash-bound corrected editions stay pinned through refresh, acceptance and playback inventory."""

from contextlib import closing, redirect_stdout
import hashlib
import io
import json
from pathlib import Path
import sqlite3
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from alignment import text_hash, words_for
import playback
from publish import publish
from recite import export_database, process_track, run_batch, source_files, write_json
from source_identity import corrected_key, local_corrected_source, corrected_identity
from trusted import recording_for_manifest


class CorrectedEditionTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        self.recordings = self.root / "recordings"
        self.recordings.mkdir()
        self.output = self.root / "alignments"
        self.cache = self.root / "cache"
        self.archival = b"defective archival narration"
        self.corrected = b"corrected edition narration"
        self.archival_sha = hashlib.sha256(self.archival).hexdigest()
        self.corrected_sha = hashlib.sha256(self.corrected).hexdigest()
        (self.recordings / "1_record.mp3").write_bytes(self.archival)
        self.nested = self.recordings / corrected_key(1, self.corrected_sha)
        self.nested.parent.mkdir(parents=True)
        self.nested.write_bytes(self.corrected)
        self.corrected_url = f"https://example.com/recordings/corrected/{self.corrected_sha}/1_record.mp3"
        self.archival_url = "https://example.com/recordings/1_record.mp3"
        self.chapter = {"pesukim": [{"segments": [{"type": "qri", "value": "אור",
            "recordingTimeFrame": {"from": "00:00:00.100", "to": "00:00:00.600"}}]}]}
        self.words = words_for(self.chapter)
        self.text_sha = text_hash(self.words)
        recitation = self.track(self.corrected_url, self.corrected_sha, "ready",
                                reviewMethod="trusted-process",
                                correctedEdition={"version": 1, "output": {"sha256": self.corrected_sha}})
        recitation.pop("perekId")
        recitation.pop("words")
        self.chapter["recitation"] = recitation
        self.chapters = {1: self.chapter}

    def track(self, url, sha, status, **provenance):
        rows = [{"pasuk": 1, "segment": 1, "text": "אור", "startMs": 100, "endMs": 600}]
        if status != "ready":
            rows = [{**row, "startMs": None, "endMs": None} for row in rows]
        return {"version": 1, "perekId": 1, "audioUrl": url, "audioSha256": sha,
                "textSha256": self.text_sha, "durationMs": 1000, "alignmentStatus": status,
                "words": rows, **provenance}

    def args(self, allow_replacement=False):
        return SimpleNamespace(recordings=self.recordings, output=self.output, cache=self.cache,
                               audio_base_url="https://example.com/recordings", prepare_only=True,
                               force=False, allow_archival_replacement=allow_replacement)

    def seed_corrected_database(self, end_ms=600):
        database = self.root / "recitation.sqlite"
        seed = self.root / "seed"
        track = self.track(self.corrected_url, self.corrected_sha, "ready",
                           reviewMethod="trusted-process",
                           correctedEdition={"version": 1,
                                             "output": {"sha256": self.corrected_sha}})
        track["words"][0]["endMs"] = end_ms
        write_json(seed / "1.json", track)
        export_database(seed, database)
        return database

    def test_local_resolution_prefers_nested_then_hash_matching_flat_but_never_archival(self):
        identity = corrected_identity({"perekId": 1, "audioUrl": self.corrected_url,
                                       "audioSha256": self.corrected_sha})
        self.assertEqual(local_corrected_source(self.recordings, identity), self.nested)
        self.nested.unlink()
        self.assertIsNone(local_corrected_source(self.recordings, identity))
        (self.recordings / "1_record.mp3").write_bytes(self.corrected)
        self.assertEqual(local_corrected_source(self.recordings, identity),
                         self.recordings / "1_record.mp3")

    def test_catalog_refresh_preserves_corrected_track_with_both_editions_or_archival_only(self):
        database = self.seed_corrected_database()
        output_log = io.StringIO()
        with patch("recite.duration", return_value=1000), redirect_stdout(output_log):
            self.assertIsNone(process_track(self.recordings / "1_record.mp3", self.chapters, {}, self.args()))
        self.assertIn("already processed", output_log.getvalue())
        self.assertFalse((self.output / "1.json").exists())

        self.nested.unlink()
        output_log = io.StringIO()
        with patch("recite.duration", return_value=1000), redirect_stdout(output_log):
            self.assertIsNone(process_track(self.recordings / "1_record.mp3", self.chapters, {}, self.args()))
        self.assertIn("preserving its pinned track", output_log.getvalue())
        self.assertFalse((self.output / "1.json").exists())
        export_database(self.output, database)
        canonical = self.root / "perakim.json"
        canonical.write_text(json.dumps([{"perekFrom": 1, "perakim": [self.chapter]}], ensure_ascii=False, indent=2) + "\n",
                             encoding="utf-8", newline="\n")
        before = json.loads(canonical.read_text(encoding="utf-8"))
        publish(database, canonical)
        self.assertEqual(json.loads(canonical.read_text(encoding="utf-8")), before)
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256,alignment_status FROM recitation_track WHERE perek_id=1").fetchone()
            words = connection.execute("SELECT start_ms,end_ms FROM recitation_word WHERE perek_id=1").fetchall()
        self.assertEqual(row, (self.corrected_sha, "ready"))
        self.assertEqual(words, [(100, 600)])

    def test_export_does_not_replace_a_corrected_ready_track_without_explicit_override(self):
        database = self.seed_corrected_database()
        for status in ("pending", "ready"):
            write_json(self.output / "1.json", self.track(self.archival_url, self.archival_sha, status))
            export_database(self.output, database)
            with closing(sqlite3.connect(database)) as connection:
                row = connection.execute("SELECT audio_sha256,alignment_status FROM recitation_track WHERE perek_id=1").fetchone()
                words = connection.execute("SELECT count(*) FROM recitation_word WHERE perek_id=1").fetchone()[0]
            self.assertEqual(row, (self.corrected_sha, "ready"))
            self.assertEqual(words, 1)
        export_database(self.output, database, allow_source_replacement={2: (self.archival_sha, self.archival_url)})
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256 FROM recitation_track WHERE perek_id=1").fetchone()
        self.assertEqual(row, (self.corrected_sha,))
        export_database(self.output, database, allow_source_replacement={1: ("0" * 64, self.archival_url)})
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256 FROM recitation_track WHERE perek_id=1").fetchone()
        self.assertEqual(row, (self.corrected_sha,))
        export_database(self.output, database, allow_source_replacement={1: (self.archival_sha, self.archival_url)})
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256,alignment_status FROM recitation_track WHERE perek_id=1").fetchone()
        self.assertEqual(row, (self.archival_sha, "ready"))

    def test_validated_acceptance_does_not_roll_back_a_corrected_edition_to_archival(self):
        database = self.seed_corrected_database()
        write_json(self.output / "1.json", self.track(self.archival_url, self.archival_sha, "ready",
                                                      reviewMethod="trusted-process"))
        export_database(self.output, database, allow_edition_transition={1})
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256,alignment_status FROM recitation_track WHERE perek_id=1").fetchone()
            words = connection.execute("SELECT count(*) FROM recitation_word WHERE perek_id=1").fetchone()[0]
        self.assertEqual(row, (self.corrected_sha, "ready"))
        self.assertEqual(words, 1)
        export_database(self.output, database, allow_edition_transition={1}, allow_source_replacement={1: (self.archival_sha, self.archival_url)})
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256,alignment_status FROM recitation_track WHERE perek_id=1").fetchone()
        self.assertEqual(row, (self.archival_sha, "ready"))

    def test_validated_acceptance_does_not_rekey_identical_corrected_bytes_as_archival(self):
        corrected_url = f"https://example.com/recordings/corrected/{self.archival_sha}/1_record.mp3"
        seed = self.root / "identical-seed"
        write_json(seed / "1.json", self.track(corrected_url, self.archival_sha, "ready",
                                               reviewMethod="trusted-process"))
        database = self.root / "identical.sqlite"
        export_database(seed, database)
        write_json(self.output / "1.json", self.track(self.archival_url, self.archival_sha, "ready",
                                                      reviewMethod="trusted-process"))
        export_database(self.output, database, allow_edition_transition={1})
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_url,audio_sha256,alignment_status FROM recitation_track WHERE perek_id=1").fetchone()
        self.assertEqual(row, (corrected_url, self.archival_sha, "ready"))

    def test_cache_replay_never_transitions_a_ready_track_to_another_corrected_edition(self):
        database = self.seed_corrected_database()
        replacement = hashlib.sha256(b"superseded corrected edition").hexdigest()
        replacement_url = f"https://example.com/recordings/corrected/{replacement}/1_record.mp3"
        for status in ("needs_review", "ready"):
            write_json(self.output / "1.json", self.track(replacement_url, replacement, status,
                                                          correctedBaseline={"audioSha256": self.corrected_sha}))
            export_database(self.output, database)
            with closing(sqlite3.connect(database)) as connection:
                row = connection.execute("SELECT audio_sha256,alignment_status FROM recitation_track WHERE perek_id=1").fetchone()
                words = connection.execute("SELECT count(*) FROM recitation_word WHERE perek_id=1").fetchone()[0]
            self.assertEqual(row, (self.corrected_sha, "ready"))
            self.assertEqual(words, 1)
        # The archival override never unlocks a corrected-to-corrected transition.
        export_database(self.output, database, allow_source_replacement={1: (self.archival_sha, self.archival_url)})
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256 FROM recitation_track WHERE perek_id=1").fetchone()
        self.assertEqual(row, (self.corrected_sha,))
        # Only the validated publication path may transition the approved edition.
        export_database(self.output, database, allow_edition_transition={1})
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256,alignment_status FROM recitation_track WHERE perek_id=1").fetchone()
        self.assertEqual(row, (replacement, "ready"))

    def test_cache_replay_preserves_approved_archival_timings_until_correction_acceptance(self):
        archival_track = self.track(self.archival_url, self.archival_sha, "ready", reviewMethod="trusted-process")
        seed = self.root / "archival-seed"
        write_json(seed / "1.json", archival_track)
        database = self.root / "archival.sqlite"
        export_database(seed, database)
        for status in ("needs_review", "ready"):
            write_json(self.output / "1.json", self.track(self.corrected_url, self.corrected_sha, status))
            export_database(self.output, database)
            with closing(sqlite3.connect(database)) as connection:
                row = connection.execute("SELECT audio_sha256,alignment_status FROM recitation_track WHERE perek_id=1").fetchone()
                words = connection.execute("SELECT count(*) FROM recitation_word WHERE perek_id=1").fetchone()[0]
            self.assertEqual(row, (self.archival_sha, "ready"))
            self.assertEqual(words, 1)
        # Acceptance through the validated publication path transitions atomically.
        export_database(self.output, database, allow_edition_transition={1})
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256,alignment_status FROM recitation_track WHERE perek_id=1").fetchone()
            words = connection.execute("SELECT count(*) FROM recitation_word WHERE perek_id=1").fetchone()[0]
        self.assertEqual(row, (self.corrected_sha, "ready"))
        self.assertEqual(words, 1)

    def test_catalog_refresh_preserves_an_in_progress_corrected_candidate(self):
        replacement = b"in-progress corrected edition narration"
        replacement_sha = hashlib.sha256(replacement).hexdigest()
        replacement_path = self.recordings / corrected_key(1, replacement_sha)
        replacement_path.parent.mkdir(parents=True)
        replacement_path.write_bytes(replacement)
        replacement_url = f"https://example.com/recordings/corrected/{replacement_sha}/1_record.mp3"
        candidate = self.track(replacement_url, replacement_sha, "needs_review",
                               pipeline={"version": 3}, review=[{"pasuk": 1, "reason": "evidence"}],
                               correctedBaseline={"audioSha256": self.corrected_sha})
        candidate["words"] = [{"pasuk": 1, "segment": 1, "text": "אור", "startMs": 100, "endMs": 600,
                               "acousticScore": .9, "textScore": 1.0}]
        write_json(self.output / "1.json", candidate)
        before = (self.output / "1.json").read_bytes()
        output_log = io.StringIO()
        with patch("recite.duration", return_value=1000), redirect_stdout(output_log):
            self.assertIsNone(process_track(self.recordings / "1_record.mp3", self.chapters, {}, self.args()))
        self.assertIn("already processed", output_log.getvalue())
        self.assertEqual((self.output / "1.json").read_bytes(), before)
        persisted = json.loads((self.output / "1.json").read_text(encoding="utf-8"))
        self.assertEqual(persisted["audioSha256"], replacement_sha)
        self.assertEqual(persisted["words"][0]["startMs"], 100)

    def stale_candidate(self, baseline):
        replacement_sha = hashlib.sha256(b"stale corrected edition narration").hexdigest()
        replacement_url = f"https://example.com/recordings/corrected/{replacement_sha}/1_record.mp3"
        candidate = self.track(replacement_url, replacement_sha, "needs_review",
                               pipeline={"version": 3}, review=[{"pasuk": 1, "reason": "evidence"}])
        if baseline != "missing":
            candidate["correctedBaseline"] = {"audioSha256": baseline}
        candidate["words"] = [{"pasuk": 1, "segment": 1, "text": "אור", "startMs": 100, "endMs": 600,
                               "acousticScore": .9, "textScore": 1.0}]
        return replacement_sha, replacement_url, candidate

    def test_stale_corrected_cache_does_not_outrank_the_current_publication(self):
        for baseline in ("missing", None):
            with self.subTest(baseline=baseline):
                replacement_sha, _, candidate = self.stale_candidate(baseline)
                replacement_path = self.recordings / corrected_key(1, replacement_sha)
                replacement_path.parent.mkdir(parents=True, exist_ok=True)
                replacement_path.write_bytes(b"stale corrected edition narration")
                write_json(self.output / "1.json", candidate)
                before = (self.output / "1.json").read_bytes()
                output_log = io.StringIO()
                with patch("recite.duration", return_value=1000), redirect_stdout(output_log):
                    self.assertIsNone(process_track(self.recordings / "1_record.mp3", self.chapters, {}, self.args()))
                self.assertIn("already processed", output_log.getvalue())
                # The publication is used only for the completion decision. The stale
                # cache remains byte-identical so it cannot later replace a newer
                # listening approval already present in the durable database.
                self.assertEqual((self.output / "1.json").read_bytes(), before)
                manifest = json.loads((self.output / "1.json").read_text(encoding="utf-8"))
                self.assertEqual(manifest["audioSha256"], replacement_sha)
                (self.output / "1.json").unlink()

    def test_full_refresh_uses_reviewed_publication_when_a_stale_cache_loses_its_pin(self):
        # Listening acceptance has advanced the approved SQLite timing beyond the
        # canonical 100..600 snapshot. A refresh must not let the older canonical
        # timing back into the durable database while deciding completion.
        database = self.seed_corrected_database(end_ms=650)
        canonical = self.root / "perakim.json"
        canonical.write_text(json.dumps([{"perekFrom": 1, "perakim": [self.chapter]}], ensure_ascii=False, indent=2) + "\n",
                             encoding="utf-8", newline="\n")
        before_canonical = json.loads(canonical.read_text(encoding="utf-8"))
        _, _, candidate = self.stale_candidate(None)
        write_json(self.output / "1.json", candidate)
        args = SimpleNamespace(recordings=self.recordings, text=canonical, output=self.output, cache=self.cache,
                               database=database, audio_base_url="https://example.com/recordings", prepare_only=True,
                               force=False, allow_archival_replacement=False, shortest_first=False, perek=[1],
                               asr_model="asr", asr_revision="a" * 40, align_model="ctc", align_revision="b" * 40,
                               min_text_score=.6, min_acoustic_score=.5, min_coverage=.85)

        def automatic_ready(path, words, fingerprint, manifest, report, config, batch_args):
            manifest["words"] = [{"pasuk": 1, "segment": 1, "text": "אור", "startMs": 200, "endMs": 700}]
            manifest["alignmentStatus"] = "ready"
            manifest["pipeline"] = config

        with (patch("recite.parse_arguments", return_value=(None, args)),
              patch("recite.duration", return_value=1000),
              patch("recite.align_manifest", side_effect=automatic_ready) as alignment,
              redirect_stdout(io.StringIO())):
            run_batch()
        alignment.assert_not_called()
        after_canonical = json.loads(canonical.read_text(encoding="utf-8"))
        self.assertNotEqual(after_canonical, before_canonical)
        segment = after_canonical[0]["perakim"][0]["pesukim"][0]["segments"][0]
        recitation = after_canonical[0]["perakim"][0]["recitation"]
        self.assertEqual(segment["recordingTimeFrame"], {"from": "00:00:00.100", "to": "00:00:00.650"})
        self.assertEqual(recitation["reviewMethod"], "trusted-process")
        self.assertNotIn("correctedBaseline", recitation)
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256,alignment_status,provenance_json FROM recitation_track WHERE perek_id=1").fetchone()
            words = connection.execute("SELECT start_ms,end_ms FROM recitation_word WHERE perek_id=1").fetchall()
        self.assertEqual(row[:2], (self.corrected_sha, "ready"))
        self.assertEqual(json.loads(row[2])["reviewMethod"], "trusted-process")
        self.assertEqual(words, [(100, 650)])

    def test_fresh_checkpoint_seeds_publication_before_replaying_a_stale_cache(self):
        database = self.root / "checkpoint" / "fresh.sqlite"
        canonical = self.root / "perakim.json"
        canonical.write_text(json.dumps([{"perekFrom": 1, "perakim": [self.chapter]}], ensure_ascii=False, indent=2) + "\n",
                             encoding="utf-8", newline="\n")
        before_canonical = json.loads(canonical.read_text(encoding="utf-8"))
        _, _, candidate = self.stale_candidate(None)
        write_json(self.output / "1.json", candidate)
        before_cache = (self.output / "1.json").read_bytes()
        args = SimpleNamespace(recordings=self.recordings, text=canonical, output=self.output, cache=self.cache,
                               database=database, audio_base_url="https://example.com/recordings", prepare_only=True,
                               force=False, allow_archival_replacement=False, shortest_first=False, perek=[1],
                               asr_model="asr", asr_revision="a" * 40, align_model="ctc", align_revision="b" * 40,
                               min_text_score=.6, min_acoustic_score=.5, min_coverage=.85)
        with (patch("recite.parse_arguments", return_value=(None, args)),
              patch("recite.duration", return_value=1000),
              patch("recite.align_manifest") as alignment,
              redirect_stdout(io.StringIO())):
            run_batch()
        alignment.assert_not_called()
        self.assertEqual(json.loads(canonical.read_text(encoding="utf-8")), before_canonical)
        self.assertEqual((self.output / "1.json").read_bytes(), before_cache)
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256,alignment_status,provenance_json FROM recitation_track WHERE perek_id=1").fetchone()
            words = connection.execute("SELECT start_ms,end_ms FROM recitation_word WHERE perek_id=1").fetchall()
        self.assertEqual(row[:2], (self.corrected_sha, "ready"))
        self.assertEqual(json.loads(row[2])["reviewMethod"], "trusted-process")
        self.assertEqual(words, [(100, 600)])

    def test_nested_publication_does_not_authorize_a_stale_archival_cache_replacement(self):
        database = self.seed_corrected_database()
        canonical = self.root / "perakim.json"
        canonical.write_text(json.dumps([{"perekFrom": 1, "perakim": [self.chapter]}], ensure_ascii=False, indent=2) + "\n",
                             encoding="utf-8", newline="\n")
        before_canonical = json.loads(canonical.read_text(encoding="utf-8"))
        write_json(self.output / "1.json", self.track(self.archival_url, self.archival_sha, "pending"))
        (self.recordings / "1_record.mp3").unlink()
        args = SimpleNamespace(recordings=self.recordings, text=canonical, output=self.output, cache=self.cache,
                               database=database, audio_base_url="https://example.com/recordings", prepare_only=True,
                               force=False, allow_archival_replacement=True, shortest_first=False, perek=[1],
                               asr_model="asr", asr_revision="a" * 40, align_model="ctc", align_revision="b" * 40,
                               min_text_score=.6, min_acoustic_score=.5, min_coverage=.85)
        with (patch("recite.parse_arguments", return_value=(None, args)),
              patch("recite.duration", return_value=1000), redirect_stdout(io.StringIO())):
            run_batch()
        self.assertEqual(json.loads(canonical.read_text(encoding="utf-8")), before_canonical)
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256,alignment_status FROM recitation_track WHERE perek_id=1").fetchone()
            words = connection.execute("SELECT start_ms,end_ms FROM recitation_word WHERE perek_id=1").fetchall()
        self.assertEqual(row, (self.corrected_sha, "ready"))
        self.assertEqual(words, [(100, 600)])

    def test_explicit_corrected_base_rebases_a_stale_cache_against_the_current_publication(self):
        replacement_sha, _, candidate = self.stale_candidate(None)
        replacement_path = self.recordings / corrected_key(1, replacement_sha)
        replacement_path.parent.mkdir(parents=True, exist_ok=True)
        replacement_path.write_bytes(b"stale corrected edition narration")
        write_json(self.output / "1.json", candidate)
        args = self.args()
        args.audio_base_url = f"https://example.com/recordings/corrected/{replacement_sha}"
        output_log = io.StringIO()
        with patch("recite.duration", return_value=1000), redirect_stdout(output_log):
            self.assertIsNone(process_track(replacement_path, self.chapters, {}, args))
        self.assertIn("already processed", output_log.getvalue())
        rebased = json.loads((self.output / "1.json").read_text(encoding="utf-8"))
        self.assertEqual(rebased["audioSha256"], replacement_sha)
        self.assertEqual(rebased["correctedBaseline"], {"audioSha256": self.corrected_sha})
        before = (self.output / "1.json").read_bytes()
        with patch("recite.duration", return_value=1000):
            self.assertIsNone(process_track(self.recordings / "1_record.mp3", self.chapters, {}, self.args()))
        self.assertEqual((self.output / "1.json").read_bytes(), before)

    def test_source_scan_uses_the_published_pin_when_a_cache_baseline_is_stale(self):
        replacement_sha, _, candidate = self.stale_candidate(None)
        replacement_path = self.recordings / corrected_key(1, replacement_sha)
        replacement_path.parent.mkdir(parents=True, exist_ok=True)
        replacement_path.write_bytes(b"stale corrected edition narration")
        write_json(self.output / "1.json", candidate)
        (self.recordings / "1_record.mp3").unlink()
        parser_error = AssertionError("parser.error called")
        parser = type("Parser", (), {"error": lambda self, message: (_ for _ in ()).throw(parser_error)})()
        args = self.args()
        args.perek = None
        args.shortest_first = False
        self.assertEqual(source_files(parser, args, self.chapters), [self.nested])

    def test_validated_acceptance_rejects_a_stale_corrected_baseline(self):
        database = self.seed_corrected_database()
        replacement_sha, replacement_url, _ = self.stale_candidate(None)
        write_json(self.output / "1.json", self.track(replacement_url, replacement_sha, "ready",
                                                      correctedBaseline={"audioSha256": None}))
        skipped = export_database(self.output, database, allow_edition_transition={1})
        self.assertEqual(skipped, {1: "stale corrected-edition baseline"})
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256,alignment_status FROM recitation_track WHERE perek_id=1").fetchone()
            words = connection.execute("SELECT count(*) FROM recitation_word WHERE perek_id=1").fetchone()[0]
        self.assertEqual(row, (self.corrected_sha, "ready"))
        self.assertEqual(words, 1)

    def test_batch_override_replaces_only_the_selected_verified_perek(self):
        # Both perakim hold approved corrected editions with published timings, and a
        # stale pending archival manifest for the unselected perek sits in the cache.
        database = self.root / "recitation.sqlite"
        canonical = self.root / "perakim.json"
        corrected_url2 = f"https://example.com/recordings/corrected/{self.corrected_sha}/2_record.mp3"
        archival_url2 = "https://example.com/recordings/2_record.mp3"
        other_chapter = json.loads(json.dumps(self.chapter))
        other_chapter["recitation"]["audioUrl"] = corrected_url2
        canonical.write_text(json.dumps([{"perekFrom": 1, "perakim": [self.chapter, other_chapter]}],
                                        ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
        (self.recordings / "2_record.mp3").write_bytes(self.archival)
        nested2 = self.recordings / corrected_key(2, self.corrected_sha)
        nested2.parent.mkdir(parents=True, exist_ok=True)
        nested2.write_bytes(self.corrected)
        seed = self.root / "seed"
        for pid, url in ((1, self.corrected_url), (2, corrected_url2)):
            write_json(seed / f"{pid}.json", {**self.track(url, self.corrected_sha, "ready",
                                                           reviewMethod="trusted-process"), "perekId": pid})
        export_database(seed, database)
        write_json(self.output / "2.json", {**self.track(archival_url2, self.archival_sha, "pending"), "perekId": 2})
        args = SimpleNamespace(recordings=self.recordings, text=canonical, output=self.output, cache=self.cache,
                               database=database, audio_base_url="https://example.com/recordings", prepare_only=True,
                               force=False, allow_archival_replacement=True, shortest_first=False, perek=[1],
                               asr_model="asr", asr_revision="a" * 40, align_model="ctc", align_revision="b" * 40,
                               min_text_score=.6, min_acoustic_score=.5, min_coverage=.85)
        with (patch("recite.parse_arguments", return_value=(None, args)),
              patch("recite.duration", return_value=1000), redirect_stdout(io.StringIO())):
            run_batch()
        with closing(sqlite3.connect(database)) as connection:
            rows = {pid: (audio, status) for pid, audio, status in
                    connection.execute("SELECT perek_id,audio_sha256,alignment_status FROM recitation_track")}
            words = dict(connection.execute("SELECT perek_id,count(*) FROM recitation_word GROUP BY perek_id"))
        # The selected perek's archival source was verified in this run, so the explicit
        # override replaces its corrected edition and drops the now-invalid timings.
        self.assertEqual(rows[1], (self.archival_sha, "pending"))
        self.assertIsNone(words.get(1))
        # The unselected perek keeps its approved corrected edition and timings even
        # though a stale archival manifest for it sat in the cache throughout the run.
        self.assertEqual(rows[2], (self.corrected_sha, "ready"))
        self.assertEqual(words[2], 1)

    def test_reprocessing_corrected_bytes_preserves_their_source_edition_provenance(self):
        args = self.args()
        args.prepare_only = False
        args.force = True
        with patch("recite.duration", return_value=1000), patch("recite.align_manifest"):
            self.assertIsNone(process_track(self.recordings / "1_record.mp3", self.chapters, {}, args))
        manifest = json.loads((self.output / "1.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["correctedEdition"]["output"]["sha256"], self.corrected_sha)
        self.assertEqual(manifest["audioSha256"], self.corrected_sha)

    def test_source_scan_includes_a_nested_only_corrected_recording(self):
        (self.recordings / "1_record.mp3").unlink()
        parser_error = AssertionError("parser.error called")
        parser = type("Parser", (), {"error": lambda self, message: (_ for _ in ()).throw(parser_error)})()
        args = self.args()
        args.perek = None
        args.shortest_first = False
        self.assertEqual(source_files(parser, args, self.chapters), [self.nested])

    def test_unpinned_nested_only_source_exports_its_hash_bound_corrected_identity(self):
        (self.recordings / "1_record.mp3").unlink()
        chapters = {1: {"pesukim": self.chapter["pesukim"]}}
        for allow_replacement in (False, True):
            with self.subTest(allow_replacement=allow_replacement):
                with patch("recite.duration", return_value=1000):
                    self.assertIsNone(process_track(self.nested, chapters, {}, self.args(allow_replacement)))
                manifest = json.loads((self.output / "1.json").read_text(encoding="utf-8"))
                self.assertEqual(manifest["audioSha256"], self.corrected_sha)
                self.assertEqual(manifest["audioUrl"], self.corrected_url)
                (self.output / "1.json").unlink()

    def test_nested_source_bytes_must_match_their_directory_hash(self):
        (self.recordings / "1_record.mp3").unlink()
        self.nested.write_bytes(b"corrupted corrected narration")
        chapters = {1: {"pesukim": self.chapter["pesukim"]}}
        with patch("recite.duration", return_value=1000):
            error = process_track(self.nested, chapters, {}, self.args())
        self.assertEqual(error, "corrected recording bytes differ from its hash-bound object key")
        self.assertFalse((self.output / "1.json").exists())

    def test_explicit_corrected_base_selects_the_requested_nested_edition_once(self):
        replacement = b"replacement corrected edition narration"
        replacement_sha = hashlib.sha256(replacement).hexdigest()
        replacement_path = self.recordings / corrected_key(1, replacement_sha)
        replacement_path.parent.mkdir(parents=True)
        replacement_path.write_bytes(replacement)
        parser_error = AssertionError("parser.error called")
        parser = type("Parser", (), {"error": lambda self, message: (_ for _ in ()).throw(parser_error)})()
        args = self.args()
        args.perek = None
        args.shortest_first = False
        args.audio_base_url = f"https://example.com/recordings/corrected/{replacement_sha}"
        self.assertEqual(source_files(parser, args, self.chapters), [replacement_path])
        (self.recordings / "1_record.mp3").unlink()
        self.assertEqual(source_files(parser, args, self.chapters), [replacement_path])
        with patch("recite.duration", return_value=1000):
            self.assertIsNone(process_track(replacement_path, self.chapters, {}, args))
        manifest = json.loads((self.output / "1.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["audioSha256"], replacement_sha)
        self.assertEqual(manifest["audioUrl"], f"{args.audio_base_url}/1_record.mp3")

    def test_path_style_corrected_base_selects_and_repins_one_object_url(self):
        replacement = b"replacement corrected edition narration"
        replacement_sha = hashlib.sha256(replacement).hexdigest()
        replacement_path = self.recordings / corrected_key(1, replacement_sha)
        replacement_path.parent.mkdir(parents=True)
        replacement_path.write_bytes(replacement)
        parser_error = AssertionError("parser.error called")
        parser = type("Parser", (), {"error": lambda self, message: (_ for _ in ()).throw(parser_error)})()
        args = self.args()
        args.perek = None
        args.shortest_first = False
        args.audio_base_url = ("http://localhost:4566/bible-on-site-assets-dev"
                               f"/recordings/corrected/{replacement_sha}")
        chapters = {1: {"pesukim": self.chapter["pesukim"]}}
        self.assertEqual(source_files(parser, args, chapters), [replacement_path])
        with patch("recite.duration", return_value=1000):
            self.assertIsNone(process_track(replacement_path, chapters, {}, args))
        manifest = json.loads((self.output / "1.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["audioSha256"], replacement_sha)
        self.assertEqual(manifest["audioUrl"], f"{args.audio_base_url}/1_record.mp3")
        self.assertEqual(manifest["audioUrl"].count("/corrected/"), 1)
        self.assertIsNotNone(corrected_identity(manifest))

        args.audio_base_url = "http://localhost:4566/bible-on-site-assets-dev/recordings"
        self.assertIsNone(process_track(self.recordings / "1_record.mp3", chapters, {}, args))
        refreshed = json.loads((self.output / "1.json").read_text(encoding="utf-8"))
        self.assertEqual(refreshed["audioSha256"], replacement_sha)
        self.assertEqual(refreshed["audioUrl"], manifest["audioUrl"])

    def test_a_pin_disambiguates_multiple_nested_editions(self):
        replacement = b"replacement corrected edition narration"
        replacement_sha = hashlib.sha256(replacement).hexdigest()
        replacement_path = self.recordings / corrected_key(1, replacement_sha)
        replacement_path.parent.mkdir(parents=True)
        replacement_path.write_bytes(replacement)
        (self.recordings / "1_record.mp3").unlink()
        parser_error = AssertionError("parser.error called")
        parser = type("Parser", (), {"error": lambda self, message: (_ for _ in ()).throw(parser_error)})()
        args = self.args()
        args.perek = None
        args.shortest_first = False
        self.assertEqual(source_files(parser, args, self.chapters), [self.nested])

    def test_multiple_unpinned_nested_editions_require_explicit_selection(self):
        replacement = b"replacement corrected edition narration"
        replacement_sha = hashlib.sha256(replacement).hexdigest()
        replacement_path = self.recordings / corrected_key(1, replacement_sha)
        replacement_path.parent.mkdir(parents=True)
        replacement_path.write_bytes(replacement)
        (self.recordings / "1_record.mp3").unlink()
        parser = type("Parser", (), {"error": lambda self, message: (_ for _ in ()).throw(ValueError(message))})()
        args = self.args()
        args.perek = None
        args.shortest_first = False
        chapters = {1: {"pesukim": self.chapter["pesukim"]}}
        with self.assertRaisesRegex(ValueError, "Multiple corrected recordings"):
            source_files(parser, args, chapters)

    def test_source_scan_ignores_a_malformed_nested_object_key(self):
        malformed_sha = hashlib.sha256(b"malformed corrected narration").hexdigest()
        malformed = self.recordings / "corrected" / malformed_sha / "01_record.mp3"
        malformed.parent.mkdir(parents=True)
        malformed.write_bytes(b"malformed corrected narration")
        (self.recordings / "1_record.mp3").unlink()
        parser_error = AssertionError("parser.error called")
        parser = type("Parser", (), {"error": lambda self, message: (_ for _ in ()).throw(parser_error)})()
        args = self.args()
        args.perek = None
        args.shortest_first = False
        chapters = {1: {"pesukim": self.chapter["pesukim"]}}
        self.assertEqual(source_files(parser, args, chapters), [self.nested])

    def test_explicit_archival_replacement_processes_the_flat_archival_source(self):
        self.seed_corrected_database()
        with patch("recite.duration", return_value=1000):
            self.assertIsNone(process_track(self.recordings / "1_record.mp3", self.chapters, {}, self.args(True)))
        manifest = json.loads((self.output / "1.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["audioSha256"], self.archival_sha)
        self.assertEqual(manifest["audioUrl"], self.archival_url)
        self.assertEqual(manifest["alignmentStatus"], "pending")

    def test_trusted_acceptance_resolves_corrected_source_and_rejects_archival_fallback(self):
        manifest = {"perekId": 1, "audioUrl": self.corrected_url, "audioSha256": self.corrected_sha}
        self.assertEqual(recording_for_manifest(manifest, self.recordings), self.nested)
        self.nested.unlink()
        with self.assertRaisesRegex(ValueError, "Corrected recording is unavailable"):
            recording_for_manifest(manifest, self.recordings)
        (self.recordings / "1_record.mp3").write_bytes(self.corrected)
        self.assertEqual(recording_for_manifest(manifest, self.recordings), self.recordings / "1_record.mp3")

    def test_opus_inventory_uses_the_same_corrected_identity_with_both_editions_present(self):
        database = self.seed_corrected_database()
        manifest = self.root / "opus.json"
        output = self.root / "opus"
        converted = []

        def fake_convert(source, directory, encoder):
            converted.append(source)
            sha = hashlib.sha256(b"opus" + source.read_bytes()).hexdigest()
            return {"profile": playback.PROFILE, "encoder": encoder, "sourceSha256": playback.digest(source),
                    "sha256": sha, "sizeBytes": 1, "sampleRate": 48000, "frames": 1, "channels": 1,
                    "bitrate": 24000, "key": f"recordings/opus-24k/{sha}.ogg"}

        with patch("playback.executable", return_value="ffmpeg"), \
                patch("playback.subprocess.check_output", return_value="ffmpeg test\n"), \
                patch("playback.convert", side_effect=fake_convert):
            playback.build(self.recordings, output, manifest, database)
        inventory = json.loads(manifest.read_text(encoding="utf-8"))
        self.assertEqual(converted, [self.nested])
        self.assertEqual(inventory["tracks"]["1"]["sourceSha256"], self.corrected_sha)

        (self.recordings / "1_record.mp3").unlink()
        nested_only = self.root / "opus-nested-only.json"
        with patch("playback.executable", return_value="ffmpeg"), \
                patch("playback.subprocess.check_output", return_value="ffmpeg test\n"), \
                patch("playback.convert", side_effect=fake_convert):
            playback.build(self.recordings, output, nested_only, database)
        self.assertEqual(json.loads(nested_only.read_text(encoding="utf-8"))["tracks"]["1"]["sourceSha256"],
                         self.corrected_sha)
        self.nested.unlink()
        with patch("playback.executable", return_value="ffmpeg"), \
                patch("playback.subprocess.check_output", return_value="ffmpeg test\n"), \
                patch("playback.convert", side_effect=fake_convert), \
                self.assertRaisesRegex(ValueError, "corrected recording is unavailable"):
            playback.build(self.recordings, output, self.root / "opus-missing.json", database)


if __name__ == "__main__":
    unittest.main()
