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
from recite import export_database, process_track, source_files, write_json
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

    def seed_corrected_database(self):
        database = self.root / "recitation.sqlite"
        seed = self.root / "seed"
        write_json(seed / "1.json", self.track(self.corrected_url, self.corrected_sha, "ready",
                                               reviewMethod="trusted-process",
                                               correctedEdition={"version": 1,
                                                                 "output": {"sha256": self.corrected_sha}}))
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
        export_database(self.output, database, allow_source_replacement=True)
        with closing(sqlite3.connect(database)) as connection:
            row = connection.execute("SELECT audio_sha256,alignment_status FROM recitation_track WHERE perek_id=1").fetchone()
        self.assertEqual(row, (self.archival_sha, "ready"))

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
