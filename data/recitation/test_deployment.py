import copy
import hashlib
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch

from deployment import audio_object_key, http_response, verify
from publish import extract


def recording_url(origin, record):
    """Reattach a delivery origin while preserving the canonical object key."""
    return f"{origin}/{audio_object_key(record['audioUrl'], record['perekId'], record['audioSha256'])}"


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.database = Path(self.folder.name) / "perakim.json"
        self.audio = b"original fixture recording"
        self.cors = "*"
        self.mime = "audio/mpeg"
        self.opus = b"OggS source-bound playback fixture"
        self.version = "0.2.433"
        self.chapter = {"pesukim": [{"segments": [{"type": "qri", "value": "ברא",
            "recordingTimeFrame": {"from": "00:00:00.101", "to": "00:00:00.599"}}]}],
            "recitation": {"version": 1, "alignmentStatus": "ready", "audioUrl": "https://example.com/recordings/1_record.mp3",
                "audioSha256": hashlib.sha256(self.audio).hexdigest(), "textSha256": "canonical", "durationMs": 1000}}
        pending = copy.deepcopy(self.chapter)
        pending["recitation"]["alignmentStatus"] = "pending"
        pending["recitation"]["audioUrl"] = "https://example.com/recordings/2_record.mp3"
        pending["pesukim"][0]["segments"][0]["recordingTimeFrame"] = {"from": "00:00:00", "to": "00:00:00"}
        self.database.write_text(json.dumps([{"perekFrom": 1, "perakim": [self.chapter, pending]}]), encoding="utf-8")
        self.records = {1: extract(1, self.chapter), 2: extract(2, pending)}
        self.extension_mutation = lambda package: package
        fixture = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                self.send_response(200)
                if self.path.startswith("/api/recitation?"):
                    self.send_header("X-Website-Version", fixture.version)
                    self.send_header("Content-Type", "application/json")
                    fields = ("perekId", "audioSha256", "textSha256", "durationMs", "alignmentStatus")
                    package = {"version": 1, "tracks": [{**{k: r[k] for k in fields},
                        "audioUrl": recording_url(fixture.origin, r),
                        "words": r["words"] if r["alignmentStatus"] == "ready" else []} for r in fixture.records.values()]}
                    body = json.dumps(fixture.extension_mutation(copy.deepcopy(package))).encode()
                elif self.path.startswith("/api/recitation/"):
                    pid = int(self.path.split("/")[-1].split("?")[0])
                    self.send_header("X-Website-Version", fixture.version)
                    self.send_header("Content-Type", "application/json")
                    data = {**fixture.records[pid], "audioUrl": recording_url(fixture.origin, fixture.records[pid])}
                    body = json.dumps(data).encode()
                else:
                    is_opus = "/opus-24k/" in self.path
                    self.send_header("Content-Type", "audio/ogg" if is_opus else fixture.mime)
                    if fixture.cors:
                        self.send_header("Access-Control-Allow-Origin", fixture.cors)
                    body = fixture.opus if is_opus else fixture.audio
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.origin = f"http://127.0.0.1:{self.server.server_port}"
        self.thread = Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.folder.cleanup()

    def test_real_http_verification_is_repeatable_without_mutating_data(self):
        before = self.database.read_bytes()
        for _ in range(2):
            verify(self.origin, "0.2.433", self.database, check_audio=True)
        self.assertEqual(self.database.read_bytes(), before)

    def test_source_bound_opus_is_required_for_pending_and_approved_chapters(self):
        sha = hashlib.sha256(self.opus).hexdigest()
        asset = {"sha256": sha, "sizeBytes": len(self.opus), "key": f"recordings/opus-24k/{sha}.ogg"}
        for record in self.records.values():
            record["playback"] = {"format": "ogg-opus", "bitrate": 24000, "audioSha256": sha,
                                  "audioUrl": f"{self.origin}/{asset['key']}"}
        with patch("deployment.load_playback", return_value=asset) as inventory:
            verify(self.origin, self.version, self.database, check_audio=True, check_playback=True)
            self.assertEqual(inventory.call_count, 2)
            del self.records[2]["playback"]
            with self.assertRaisesRegex(ValueError, "source-bound inventory"):
                verify(self.origin, self.version, self.database, check_playback=True)
        self.records[1]["playback"]["audioSha256"] = "0" * 64
        with patch("deployment.load_playback", return_value=asset):
            with self.assertRaisesRegex(ValueError, "source-bound inventory"):
                verify(self.origin, self.version, self.database)

    def test_replaced_opus_bytes_fail_even_when_original_mp3_is_correct(self):
        sha = hashlib.sha256(self.opus).hexdigest()
        asset = {"sha256": sha, "sizeBytes": len(self.opus), "key": f"recordings/opus-24k/{sha}.ogg"}
        self.records[1]["playback"] = {"format": "ogg-opus", "bitrate": 24000, "audioSha256": sha,
                                      "audioUrl": f"{self.origin}/{asset['key']}"}
        self.opus = b"OggS replaced playback fixture"
        with patch("deployment.load_playback", return_value=asset):
            with self.assertRaisesRegex(ValueError, "Opus bytes"):
                verify(self.origin, self.version, self.database, check_audio=True)

    def test_file_custom_and_credential_urls_cannot_read_files_or_connect(self):
        for url in (self.database.as_uri(), "ftp://127.0.0.1/recording.mp3", "http://user:password@127.0.0.1/"):
            with self.subTest(url=url), self.assertRaisesRegex(ValueError, "public HTTP"):
                with http_response(url):
                    self.fail("Forbidden scheme reached a response")

    def test_old_running_container_is_not_a_successful_deployment(self):
        self.version = "0.2.432"
        with self.assertRaisesRegex(ValueError, "not serving yet"):
            verify(self.origin, "0.2.433", self.database)

    def test_missing_changed_and_unapproved_word_timings_fail_deployment(self):
        original = copy.deepcopy(self.records)
        for record, change in ((1, "missing"), (1, "changed"), (2, "unapproved")):
            with self.subTest(change=change):
                self.records = copy.deepcopy(original)
                if change == "missing":
                    self.records[record]["words"] = []
                else:
                    self.records[record]["words"][0]["startMs"] = 102
                with self.assertRaisesRegex(ValueError, "intervals differ"):
                    verify(self.origin, "0.2.433", self.database)

    def test_browser_blocked_wrong_type_or_replaced_audio_fails_deployment(self):
        for attribute, value, message in (("cors", None, "CORS"), ("cors", "https://another.example", "CORS"),
                ("mime", "application/octet-stream", "audio/mpeg"), ("audio", b"different recording", "hash differs")):
            with self.subTest(attribute=attribute, value=value):
                original = getattr(self, attribute)
                setattr(self, attribute, value)
                with self.assertRaisesRegex(ValueError, message):
                    verify(self.origin, "0.2.433", self.database, check_audio=True)
                setattr(self, attribute, original)

    def test_bundler_rounding_reports_the_exact_changed_diagnostic(self):
        policy = {"diagnostics": [{"anchorCoverage": 0.9523809523809523}]}
        self.chapter["recitation"]["acceptancePolicy"] = policy
        self.database.write_text(json.dumps([{"perekFrom": 1, "perakim": [self.chapter]}]), encoding="utf-8")
        self.records[1] = extract(1, self.chapter)
        changed_policy = copy.deepcopy(policy)
        changed_policy["diagnostics"][0]["anchorCoverage"] = 0.9523809523809524
        self.records[1]["acceptancePolicy"] = changed_policy
        with self.assertRaisesRegex(ValueError, r"acceptancePolicy\.diagnostics\[0\]\.anchorCoverage"):
            verify(self.origin, "0.2.433", self.database)

    def test_app_extension_rejects_missing_changed_or_unapproved_intervals(self):
        def missing(package):
            package["tracks"].pop()
            return package

        def changed(package):
            package["tracks"][0]["words"][0]["startMs"] += 1
            return package

        def unapproved(package):
            package["tracks"][1]["words"] = package["tracks"][0]["words"]
            return package
        for mutation in (missing, changed, unapproved):
            with self.subTest(mutation=mutation.__name__):
                self.extension_mutation = mutation
                with self.assertRaisesRegex(ValueError, "extension differs"):
                    verify(self.origin, "0.2.433", self.database)

    def test_corrected_edition_recording_url_is_hash_bound(self):
        sha = self.records[1]["audioSha256"]
        corrected = f"https://example.com/recordings/corrected/{sha}/1_record.mp3"
        self.assertEqual(audio_object_key(corrected, 1, sha), f"recordings/corrected/{sha}/1_record.mp3")
        self.assertIsNone(audio_object_key(corrected, 2, sha))
        self.assertIsNone(audio_object_key(corrected, 1, "0" * 64))
        self.assertIsNone(audio_object_key(f"{corrected}?token=bad", 1, sha))
        self.assertEqual(audio_object_key("https://cdn.example.com/recordings/1_record.mp3", 1, sha),
                         "recordings/1_record.mp3")

    def test_extension_archival_key_for_a_corrected_perek_fails_deployment(self):
        sha = self.records[1]["audioSha256"]
        corrected = f"https://example.com/recordings/corrected/{sha}/1_record.mp3"
        self.chapter["recitation"]["audioUrl"] = corrected
        pending = copy.deepcopy(self.chapter)
        pending["recitation"].update(alignmentStatus="pending", audioUrl="https://example.com/recordings/2_record.mp3")
        pending["pesukim"][0]["segments"][0]["recordingTimeFrame"] = {"from": "00:00:00", "to": "00:00:00"}
        self.database.write_text(json.dumps([{"perekFrom": 1, "perakim": [self.chapter, pending]}]), encoding="utf-8")
        self.records[1] = extract(1, self.chapter)
        # The per-perek endpoint keeps the corrected object; only the extension
        # links the archival key while retaining the corrected hash and metadata.
        verify(self.origin, "0.2.433", self.database)

        def archival(package):
            package["tracks"][0]["audioUrl"] = f"{self.origin}/recordings/1_record.mp3"
            return package
        self.extension_mutation = archival
        with self.assertRaisesRegex(ValueError, "wrong recording object"):
            verify(self.origin, "0.2.433", self.database)

    def test_app_extension_requires_playable_public_recording_urls(self):
        for url in ("file:///recordings/1_record.mp3", "ftp://example.com/recordings/1_record.mp3",
                    "https://user:password@example.com/recordings/1_record.mp3",
                    "https://example.com/recordings/1_record.mp3?token=bad"):
            def mutate(package):
                package["tracks"][0]["audioUrl"] = url
                return package
            with self.subTest(url=url):
                self.extension_mutation = mutate
                with self.assertRaisesRegex(ValueError, "invalid recording URL"):
                    verify(self.origin, "0.2.433", self.database)


if __name__ == "__main__":
    unittest.main()
