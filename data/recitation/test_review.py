"""Manual timing review publication refuses a hidden archival rollback."""

from contextlib import closing
import hashlib
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from alignment import text_hash, words_for
from recite import export_database, write_json
from review import publish_review_export


class ReviewPublicationTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        self.database = self.root / "recitation.sqlite"
        self.manifests = self.root / "reviewed"
        chapter = {"pesukim": [{"segments": [{"type": "qri", "value": "אור"}]}]}
        self.text_sha = text_hash(words_for(chapter))
        self.archival_sha = hashlib.sha256(b"archival narration").hexdigest()
        self.corrected_sha = hashlib.sha256(b"corrected narration").hexdigest()
        self.archival_url = "https://example.com/recordings/1_record.mp3"
        self.corrected_url = f"https://example.com/recordings/corrected/{self.corrected_sha}/1_record.mp3"

    def track(self, url, sha, **provenance):
        return {"version": 1, "perekId": 1, "audioUrl": url, "audioSha256": sha,
                "textSha256": self.text_sha, "durationMs": 1000, "alignmentStatus": "ready",
                "words": [{"pasuk": 1, "segment": 1, "text": "אור", "startMs": 100, "endMs": 600}],
                **provenance}

    def seed_corrected_database(self):
        seed = self.root / "seed"
        write_json(seed / "1.json", self.track(self.corrected_url, self.corrected_sha,
                                               reviewMethod="trusted-process"))
        export_database(seed, self.database)

    def stored_source(self):
        with closing(sqlite3.connect(self.database)) as db:
            return db.execute("SELECT audio_url,audio_sha256 FROM recitation_track WHERE perek_id=1").fetchone()

    def unrelated_manifest(self):
        unrelated_sha = hashlib.sha256(b"unrelated narration").hexdigest()
        unrelated = self.track("https://example.com/recordings/2_record.mp3", unrelated_sha,
                               reviewMethod="manual")
        unrelated["perekId"] = 2
        write_json(self.manifests / "2.json", unrelated)

    def row_count(self):
        with closing(sqlite3.connect(self.database)) as db:
            return db.execute("SELECT count(*) FROM recitation_track").fetchone()[0]

    def test_archival_import_over_a_corrected_edition_fails_before_publish(self):
        self.seed_corrected_database()
        write_json(self.manifests / "1.json", self.track(self.archival_url, self.archival_sha,
                                                         reviewMethod="manual"))
        self.unrelated_manifest()
        before = self.database.read_bytes()
        with patch("review.publish") as publish_mock:
            with self.assertRaisesRegex(ValueError, "archival rollback requires the explicit per-perek override"):
                publish_review_export(self.manifests, self.database, 1)
            publish_mock.assert_not_called()
        self.assertEqual(self.stored_source(), (self.corrected_url, self.corrected_sha))
        self.assertEqual(self.database.read_bytes(), before)
        self.assertEqual(self.row_count(), 1)

    def test_validated_corrected_import_is_exported_before_publish(self):
        self.seed_corrected_database()
        replacement_sha = hashlib.sha256(b"replacement corrected narration").hexdigest()
        replacement_url = f"https://example.com/recordings/corrected/{replacement_sha}/1_record.mp3"
        write_json(self.manifests / "1.json", self.track(replacement_url, replacement_sha,
                                                         reviewMethod="manual",
                                                         correctedBaseline={"audioSha256": self.corrected_sha}))
        self.unrelated_manifest()
        with patch("review.publish") as publish_mock:
            publish_review_export(self.manifests, self.database, 1)
            publish_mock.assert_called_once_with(self.database)
        self.assertEqual(self.stored_source(), (replacement_url, replacement_sha))
        self.assertEqual(self.row_count(), 1)


if __name__ == "__main__":
    unittest.main()
