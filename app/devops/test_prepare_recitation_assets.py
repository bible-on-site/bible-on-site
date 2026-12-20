import hashlib
from http.client import IncompleteRead
from contextlib import closing
import io
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError
import zipfile

from prepare_recitation_assets import (
    DOWNLOAD_ATTEMPTS, asset_download_url, audio_cache_key, book_archive, default_cache_directory, main,
    playback_recording, prepare_assets, recording, replace_verified, temporary_cache_path,
)
from playback import PROFILE


class RecitationAssetsTests(unittest.TestCase):
    def audio_inventory(self):
        database = self.root / "cache-identity.sqlite"
        with closing(sqlite3.connect(database)) as connection:
            connection.executescript("CREATE TABLE recitation_track(perek_id,audio_sha256,alignment_status);")
            connection.executemany("INSERT INTO recitation_track VALUES (?,?,?)", [(1, self.sha, "pending"), (2, "a" * 64, "ready")])
            connection.commit()
        return database

    def test_audio_cache_survives_timing_edits_order_and_duplicate_recordings(self):
        database = self.audio_inventory()
        original = audio_cache_key("Windows", database)
        with closing(sqlite3.connect(database)) as connection:
            connection.execute("UPDATE recitation_track SET alignment_status='ready'")
            connection.execute("INSERT INTO recitation_track VALUES (3,?,'pending')", (self.sha,))
            connection.commit()
        self.assertEqual(audio_cache_key("Windows", database), original)
        with closing(sqlite3.connect(database)) as connection:
            connection.execute("UPDATE recitation_track SET audio_sha256=? WHERE perek_id=2", ("b" * 64,))
            connection.commit()
        self.assertNotEqual(audio_cache_key("Windows", database), original)

    def test_mobile_cache_identity_follows_derived_bytes_and_is_shared_between_mobile_platforms(self):
        class CountingManifest:
            def __init__(self, text):
                self.text = text
                self.calls = 0

            def read_text(self):
                self.calls += 1
                return self.text

        def manifest(first_derived, second_derived):
            def track(source_sha, derived_sha):
                return {"profile": PROFILE, "sourceSha256": source_sha, "sha256": derived_sha,
                        "sizeBytes": 100, "sampleRate": 48000, "frames": 96000, "channels": 1,
                        "bitrate": 24000, "key": f"recordings/opus-24k/{derived_sha}.ogg"}
            return CountingManifest(json.dumps({"version": 1, "profile": PROFILE, "tracks": {
                "1": track(self.sha, first_derived), "2": track("a" * 64, second_derived)}}))

        database = self.audio_inventory()
        original_manifest = manifest("c" * 64, "e" * 64)
        with patch("prepare_recitation_assets.MANIFEST", original_manifest):
            android = audio_cache_key("Android", database)
            self.assertEqual(original_manifest.calls, 1)
            self.assertEqual(audio_cache_key("iOS", database), android)
            self.assertEqual(original_manifest.calls, 2)
            self.assertNotEqual(audio_cache_key("Windows", database), android)
            self.assertEqual(original_manifest.calls, 2)
        changed_manifest = manifest("d" * 64, "e" * 64)
        with patch("prepare_recitation_assets.MANIFEST", changed_manifest):
            self.assertNotEqual(audio_cache_key("Android", database), android)
            self.assertEqual(changed_manifest.calls, 1)

    def test_invalid_or_absent_cache_inventory_fails_without_creating_a_database(self):
        missing = self.root / "missing.sqlite"
        with self.assertRaises(sqlite3.OperationalError):
            audio_cache_key("Windows", missing)
        self.assertFalse(missing.exists())
        database = self.audio_inventory()
        for statement in ["UPDATE recitation_track SET audio_sha256='invalid'", "DELETE FROM recitation_track"]:
            with closing(sqlite3.connect(database)) as connection:
                connection.execute(statement)
                connection.commit()
            with self.assertRaisesRegex(ValueError, "identity inventory"):
                audio_cache_key("Windows", database)

    def test_cache_key_cli_sets_only_the_action_output_without_preparing_or_downloading(self):
        output = self.root / "action-output"
        with patch("sys.argv", ["prepare_recitation_assets.py", "--platform", "Windows", "--cache-key"]), \
                patch.dict("os.environ", {"GITHUB_OUTPUT": str(output)}), \
                patch("prepare_recitation_assets.audio_cache_key", return_value="recitation-audio-v2-mp3-identity"), \
                patch("prepare_recitation_assets.prepare_assets", side_effect=AssertionError("Unexpected preparation")), \
                patch("sys.stdout", new_callable=io.StringIO) as stdout:
            main()
        self.assertEqual(output.read_text(), "key=recitation-audio-v2-mp3-identity\n")
        self.assertEqual(stdout.getvalue(), "recitation-audio-v2-mp3-identity\n")

    def test_default_cache_is_shared_outside_the_checkout(self):
        with patch("prepare_recitation_assets.Path.home", return_value=self.root), \
                patch.dict("os.environ", {}, clear=True):
            self.assertEqual(default_cache_directory(), self.root / ".cache/bible-on-site/recitation-assets")
        override = self.root / "configured-cache"
        with patch.dict("os.environ", {"RECITATION_ASSETS_CACHE": str(override)}):
            self.assertEqual(default_cache_directory(), override)

    def test_temporary_cache_paths_are_unique_neighbors(self):
        destination = self.cache / "audio.mp3"
        first = temporary_cache_path(destination)
        second = temporary_cache_path(destination)
        self.assertEqual(first.parent, self.cache)
        self.assertNotEqual(first, second)
        self.assertTrue(first.name.endswith(".download"))

    def test_replace_verified_accepts_an_identical_concurrent_publication(self):
        temporary = self.cache / "temporary"
        destination = self.cache / "destination"
        temporary.write_bytes(self.audio)
        destination.write_bytes(self.audio)
        with patch.object(type(temporary), "replace", side_effect=PermissionError("locked")):
            replace_verified(temporary, destination, self.sha)
        destination.write_bytes(b"corrupted")
        with patch.object(type(temporary), "replace", side_effect=PermissionError("locked")), \
                self.assertRaises(PermissionError):
            replace_verified(temporary, destination, self.sha)

    def test_cli_uses_the_shared_cache_unless_overridden(self):
        with patch("sys.argv", ["prepare_recitation_assets.py", "--platform", "Android"]), \
                patch("prepare_recitation_assets.default_cache_directory", return_value=self.cache), \
                patch("prepare_recitation_assets.prepare_assets") as prepare:
            main()
        self.assertEqual(prepare.call_args.args[2], self.cache)

        override = self.root / "override-cache"
        with patch("sys.argv", ["prepare_recitation_assets.py", "--platform", "Android", "--cache", str(override)]), \
                patch("prepare_recitation_assets.prepare_assets") as prepare:
            main()
        self.assertEqual(prepare.call_args.args[2], override)

    def test_opt_in_delivery_preserves_object_paths_and_original_fallback(self):
        source = "https://bucket.s3.il-central-1.amazonaws.com/recordings/1_record.mp3"
        self.assertEqual(asset_download_url(source), source)
        self.assertEqual(asset_download_url(source, ""), source)
        self.assertEqual(asset_download_url(source, "https://d123.cloudfront.net/"),
                         "https://d123.cloudfront.net/recordings/1_record.mp3")
        for origin in ["http://cdn.example", "https://user:pass@cdn.example", "https://cdn.example/path",
                       "https://cdn.example/?key=value", "https://cdn.example/#x", "https://cdn.example:8443"]:
            with self.subTest(origin=origin), self.assertRaisesRegex(ValueError, "bare HTTPS"):
                asset_download_url(source, origin)

    def test_cdn_fetch_keeps_checksum_and_canonical_descriptor(self):
        track = {**self.track, "audioUrl": "https://bucket.s3.il-central-1.amazonaws.com/recordings/1_record.mp3"}
        response = io.BytesIO(self.audio)
        response.status = 200
        with patch.dict("os.environ", {"RECITATION_ASSETS_ORIGIN": "https://d123.cloudfront.net"}), \
                patch("prepare_recitation_assets.open_https", return_value=response) as transport:
            self.assertEqual(recording(track, self.cache).read_bytes(), self.audio)
            transport.assert_called_once_with("https://d123.cloudfront.net/recordings/1_record.mp3")
        self.assertEqual(track["audioUrl"], "https://bucket.s3.il-central-1.amazonaws.com/recordings/1_record.mp3")
        self.assertEqual(track["audioSha256"], self.sha)
        with patch("prepare_recitation_assets.open_https", side_effect=AssertionError("cached byte download")):
            self.assertEqual(recording(track, self.cache).read_bytes(), self.audio)

    def test_cdn_corruption_still_fails_without_caching_or_direct_s3_fallback(self):
        track = {**self.track, "audioUrl": "https://bucket.s3.il-central-1.amazonaws.com/recordings/1_record.mp3"}
        response = io.BytesIO(b"corrupted")
        response.status = 200
        with patch.dict("os.environ", {"RECITATION_ASSETS_ORIGIN": "https://d123.cloudfront.net"}), \
                patch("prepare_recitation_assets.open_https", return_value=response) as transport:
            with self.assertRaisesRegex(ValueError, "checksum"):
                recording(track, self.cache)
            transport.assert_called_once()
        self.assertEqual(list(self.cache.iterdir()), [])

    def test_cdn_delivers_derived_playback_with_the_same_size_and_hash_checks(self):
        track = {**self.track, "audioUrl": "https://bucket.s3.il-central-1.amazonaws.com/recordings/1_record.mp3"}
        audio = b"OggS derived playback"
        sha = hashlib.sha256(audio).hexdigest()
        metadata = {"sha256": sha, "sizeBytes": len(audio), "key": f"recordings/opus-24k/{sha}.ogg"}
        with patch.dict("os.environ", {"RECITATION_ASSETS_ORIGIN": "https://d123.cloudfront.net"}), \
                patch("prepare_recitation_assets.load_playback", return_value=metadata), \
                patch("prepare_recitation_assets.open_https") as transport:
            response = io.BytesIO(b"bad playback")
            response.status = 200
            transport.return_value = response
            with self.assertRaisesRegex(ValueError, "Derived playback checksum"):
                playback_recording(track, self.cache)
            self.assertEqual(list(self.cache.iterdir()), [])
            response = io.BytesIO(audio)
            response.status = 200
            transport.return_value = response
            self.assertEqual(playback_recording(track, self.cache).read_bytes(), audio)
            self.assertEqual(transport.call_args.args, (f"https://d123.cloudfront.net/{metadata['key']}",))
            transport.reset_mock()
            playback_recording(track, self.cache)
            transport.assert_not_called()
        self.assertEqual(track["audioSha256"], self.sha)
        self.assertEqual(track["playback"]["sha256"], sha)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.cache = self.root / "cache"
        self.cache.mkdir()
        self.recordings = self.root / "recordings"
        self.recordings.mkdir()
        self.audio = b"original MP3 bytes"
        self.sha = hashlib.sha256(self.audio).hexdigest()
        self.track = {"perekId": 1, "audioSha256": self.sha,
                      "audioUrl": "https://example.com/recordings/1_record.mp3"}
        (self.recordings / "1_record.mp3").write_bytes(self.audio)

    def test_exact_bytes_deterministic_pack_and_cached_offline_rebuild(self):
        path = recording(self.track, self.cache, self.recordings)
        self.assertEqual(path.read_bytes(), self.audio)
        (self.recordings / "1_record.mp3").unlink()
        self.assertEqual(recording(self.track, self.cache).read_bytes(), self.audio)
        pack = self.root / "recitation_1.zip"
        book_archive(pack, [self.track], self.cache)
        original = pack.read_bytes()
        book_archive(pack, [self.track], self.cache)
        self.assertEqual(pack.read_bytes(), original)
        with zipfile.ZipFile(pack) as archive:
            self.assertEqual(archive.read(self.sha + ".mp3"), self.audio)
            self.assertEqual(archive.infolist()[0].compress_type, zipfile.ZIP_STORED)

    def test_corrected_edition_uses_nested_hash_bound_local_or_remote_object(self):
        local = self.recordings / "corrected" / self.sha / "1_record.mp3"
        local.parent.mkdir(parents=True)
        local.write_bytes(self.audio)
        (self.recordings / "1_record.mp3").write_bytes(b"defective archival MP3")
        track = {**self.track,
                 "audioUrl": f"https://example.com/recordings/corrected/{self.sha}/1_record.mp3"}
        self.assertEqual(recording(track, self.cache, self.recordings).read_bytes(), self.audio)
        (self.cache / (self.sha + ".mp3")).unlink()
        response = io.BytesIO(self.audio)
        response.status = 200
        with patch("prepare_recitation_assets.open_https", return_value=response) as transport:
            self.assertEqual(recording(track, self.cache).read_bytes(), self.audio)
            transport.assert_called_once_with(track["audioUrl"])
        bad = {**track, "audioUrl": f"https://example.com/recordings/corrected/{'0' * 64}/1_record.mp3"}
        (self.cache / (self.sha + ".mp3")).unlink()
        with self.assertRaisesRegex(ValueError, "chapter recording object"):
            recording(bad, self.cache)

    def test_offline_packaging_resolves_path_style_rustfs_corrected_urls(self):
        local = self.recordings / "corrected" / self.sha / "1_record.mp3"
        local.parent.mkdir(parents=True)
        local.write_bytes(self.audio)
        (self.recordings / "1_record.mp3").write_bytes(b"defective archival MP3")
        for base in (f"http://localhost:4566/bible-on-site-assets-dev/recordings/corrected/{self.sha}",
                     f"http://localhost:4566/recordings/corrected/{self.sha}"):
            with self.subTest(base=base):
                track = {**self.track, "audioUrl": f"{base}/1_record.mp3"}
                self.assertEqual(recording(track, self.cache, self.recordings).read_bytes(), self.audio)
                (self.cache / (self.sha + ".mp3")).unlink()
        # Remote transport still requires the exact HTTPS object URL.
        track = {**self.track,
                 "audioUrl": f"http://localhost:4566/bible-on-site-assets-dev/recordings/corrected/{self.sha}/1_record.mp3"}
        with self.assertRaisesRegex(ValueError, "HTTPS"):
            recording(track, self.cache)

    def test_corrected_edition_accepts_exact_flat_bytes_and_rejects_archival_flat_bytes(self):
        track = {**self.track,
                 "audioUrl": f"https://example.com/recordings/corrected/{self.sha}/1_record.mp3"}
        self.assertEqual(recording(track, self.cache, self.recordings).read_bytes(), self.audio)
        (self.cache / (self.sha + ".mp3")).unlink()
        (self.recordings / "1_record.mp3").write_bytes(b"defective archival MP3")
        with self.assertRaisesRegex(ValueError, "checksum"):
            recording(track, self.cache, self.recordings)
        self.assertEqual(list(self.cache.iterdir()), [])

    def test_corruption_is_never_cached(self):
        (self.recordings / "1_record.mp3").write_bytes(b"corrupt MP3")
        with self.assertRaisesRegex(ValueError, "checksum"):
            recording(self.track, self.cache, self.recordings)
        self.assertEqual(list(self.cache.iterdir()), [])

    def test_build_http_transport_checks_exact_original_bytes(self):
        response = io.BytesIO(self.audio)
        response.status = 200
        with patch("prepare_recitation_assets.open_https", return_value=response) as transport:
            track = {**self.track, "audioUrl": "https://example.com/recordings/1_record.mp3"}
            self.assertEqual(recording(track, self.cache).read_bytes(), self.audio)
            transport.assert_called_once_with("https://example.com/recordings/1_record.mp3")

    def test_cold_cache_connection_reset_then_exact_download(self):
        response = io.BytesIO(self.audio)
        response.status = 200
        track = {**self.track, "audioUrl": "https://example.com/recordings/1_record.mp3"}
        with patch("prepare_recitation_assets.open_https", side_effect=[ConnectionResetError(104, "reset"), response]) as transport, \
                patch("prepare_recitation_assets.time.sleep"):
            self.assertEqual(recording(track, self.cache).read_bytes(), self.audio)
            self.assertEqual(transport.call_count, 2)
        self.assertEqual(sorted(p.name for p in self.cache.iterdir()), [self.sha + ".mp3"])

    def test_partial_response_is_discarded_before_retry_and_hash_check(self):
        class InterruptedResponse(io.BytesIO):
            status = 200

            def read(self, size=-1):
                if self.tell():
                    raise IncompleteRead(b"", len(self.audio))
                return super().read(3)

        partial = InterruptedResponse(self.audio)
        partial.audio = self.audio
        complete = io.BytesIO(self.audio)
        complete.status = 200
        track = {**self.track, "audioUrl": "https://example.com/recordings/1_record.mp3"}
        with patch("prepare_recitation_assets.open_https", side_effect=[partial, complete]), \
                patch("prepare_recitation_assets.time.sleep"):
            self.assertEqual(recording(track, self.cache).read_bytes(), self.audio)
        self.assertFalse((self.cache / (self.sha + ".download")).exists())

    def test_transient_http_failure_retries_but_permanent_failure_does_not(self):
        track = {**self.track, "audioUrl": "https://example.com/recordings/1_record.mp3"}
        complete = io.BytesIO(self.audio)
        complete.status = 200
        with patch("prepare_recitation_assets.open_https", side_effect=[HTTPError(track['audioUrl'], 503, 'unavailable', {}, None), complete]) as transport, \
                patch("prepare_recitation_assets.time.sleep"):
            self.assertEqual(recording(track, self.cache).read_bytes(), self.audio)
            self.assertEqual(transport.call_count, 2)
        (self.cache / (self.sha + ".mp3")).unlink()
        for code in (403, 404):
            failure = HTTPError(track['audioUrl'], code, 'permanent', {}, None)
            with self.subTest(code=code), patch("prepare_recitation_assets.open_https", side_effect=failure) as transport, \
                    patch("prepare_recitation_assets.time.sleep") as sleep:
                with self.assertRaises(HTTPError):
                    recording(track, self.cache)
                self.assertEqual(transport.call_count, 1)
                sleep.assert_not_called()
        self.assertEqual(list(self.cache.iterdir()), [])

    def test_exhausted_network_retries_leave_no_partial_or_valid_cache(self):
        track = {**self.track, "audioUrl": "https://example.com/recordings/1_record.mp3"}
        with patch("prepare_recitation_assets.open_https", side_effect=URLError(TimeoutError("network timeout"))) as transport, \
                patch("prepare_recitation_assets.time.sleep") as sleep:
            with self.assertRaises(URLError):
                recording(track, self.cache)
            self.assertEqual(transport.call_count, DOWNLOAD_ATTEMPTS)
            self.assertEqual(sleep.call_count, DOWNLOAD_ATTEMPTS - 1)
        self.assertEqual(list(self.cache.iterdir()), [])

    def test_successful_http_response_with_wrong_bytes_is_never_retried_or_cached(self):
        response = io.BytesIO(b"different MP3 bytes")
        response.status = 200
        track = {**self.track, "audioUrl": "https://example.com/recordings/1_record.mp3"}
        with patch("prepare_recitation_assets.open_https", return_value=response) as transport, \
                patch("prepare_recitation_assets.time.sleep") as sleep:
            with self.assertRaisesRegex(ValueError, "checksum"):
                recording(track, self.cache)
            self.assertEqual(transport.call_count, 1)
            sleep.assert_not_called()
        self.assertEqual(list(self.cache.iterdir()), [])

    def test_build_rejects_non_https_and_non_chapter_urls(self):
        for url in ["file:///recordings/1_record.mp3", "http://example.com/recordings/1_record.mp3",
                    "https://user:password@example.com/recordings/1_record.mp3"]:
            with self.subTest(url=url), self.assertRaisesRegex(ValueError, "HTTPS"):
                recording({**self.track, "audioUrl": url}, self.cache)
        # HTTPS transport alone is insufficient: the object path must identify the chapter.
        with self.assertRaisesRegex(ValueError, "chapter recording object"):
            recording({**self.track, "audioUrl": "https://example.com/other.mp3"}, self.cache)
        self.assertEqual(list(self.cache.iterdir()), [])

    def test_end_to_end_packs_native_books_and_only_approved_exact_timings(self):
        words = [{"type": "qri", "value": "אור"}]
        text_sha = hashlib.sha256("1:1:אור".encode()).hexdigest()
        database = self.root / "perakim.json"
        database.write_text(json.dumps([{"perekFrom": 1, "perakim": [
            {"pesukim": [{"segments": words}]}, {"pesukim": [{"segments": words}]}]}]), encoding="utf-8")
        intermediate = self.root / "recitation.sqlite"
        with closing(sqlite3.connect(intermediate)) as connection:
            connection.executescript("""PRAGMA user_version=3;
                CREATE TABLE recitation_track(perek_id,audio_url,audio_sha256,text_sha256,duration_ms,alignment_status,provenance_json);
                CREATE TABLE recitation_word(perek_id,pasuk,segment,start_ms,end_ms);""")
            for pid, status in [(1, "ready"), (2, "pending")]:
                connection.execute("INSERT INTO recitation_track VALUES (?,?,?,?,?,?,?)", (
                    pid, f"https://example.com/recordings/{pid}_record.mp3", self.sha, text_sha, 1000, status, "{}"))
            connection.execute("INSERT INTO recitation_word VALUES (1,1,1,123,987)")
            connection.commit()
        native = self.root / "native.sqlite"
        with closing(sqlite3.connect(native)) as connection:
            connection.executescript("""CREATE TABLE tanah_sefer(id,perek_id_from,perek_id_to);
                INSERT INTO tanah_sefer VALUES (1,1,2);
                CREATE TABLE tanah_pasuk_segment(id,perek_id,pasuk_id,segment_type);
                CREATE TABLE tanah_pasuk_segment_value(id,value);
                INSERT INTO tanah_pasuk_segment VALUES (1,1,1,'qri'),(2,2,1,'qri');
                INSERT INTO tanah_pasuk_segment_value VALUES (1,'אור'),(2,'אור');""")
            connection.commit()
        (self.recordings / "2_record.mp3").write_bytes(self.audio)
        opus = b"OggS compressed playback"
        opus_sha = hashlib.sha256(opus).hexdigest()
        (self.recordings / (opus_sha + ".ogg")).write_bytes(opus)
        playback = {"sha256": opus_sha, "sizeBytes": len(opus), "key": f"recordings/opus-24k/{opus_sha}.ogg"}
        source_bytes = database.read_bytes()
        catalogs = []
        for platform in ["Android", "iOS", "Windows"]:
            app = self.root / platform
            if platform == "iOS":
                # A legacy underscore pack dir must not survive into the archive glob.
                stale = app / "Platforms/iOS/AssetPacks/recitation_9"
                stale.mkdir(parents=True)
                (stale / "Manifest.json").write_text("{}")
            with patch("prepare_recitation_assets.load_playback", return_value=playback):
                result = prepare_assets(app, platform, self.cache, self.recordings, intermediate, database, native)
            catalogs.append(result)
            self.assertEqual(result["books"][0]["perekIds"], [1, 2])
            self.assertEqual(result["package"]["tracks"][0]["words"][0]["startMs"], 123)
            self.assertEqual(result["package"]["tracks"][1]["words"], [])
            if platform == "iOS":
                self.assertFalse(stale.exists())
                pack_dir = app / "Platforms/iOS/AssetPacks/recitation-1"
                manifest = json.loads((pack_dir / "Manifest.json").read_text())
                self.assertEqual(manifest["assetPackID"], "recitation-1")
                self.assertEqual(manifest["downloadPolicy"], {"onDemand": {}})
                self.assertEqual(manifest["fileSelectors"], [{"file": "recitation-1.zip"}])
                self.assertEqual(manifest["platforms"], ["iOS"])
                self.assertTrue((pack_dir / "recitation-1.zip").is_file())
        android = catalogs[0]["package"]["tracks"][0]
        self.assertEqual(android["audioSha256"], self.sha)
        self.assertEqual(android["playback"]["sha256"], opus_sha)
        self.assertEqual(android["playback"]["sourceSha256"], self.sha)
        with zipfile.ZipFile(self.root / "Android/Platforms/Android/AssetPacks/recitation_1/recitation_1.zip") as packed:
            self.assertEqual(packed.namelist(), [opus_sha + ".ogg"])
            self.assertEqual(packed.read(opus_sha + ".ogg"), opus)
        # Apple asset packs carry the identical Opus bytes as the Android modules.
        self.assertEqual(catalogs[0], catalogs[1])
        with zipfile.ZipFile(self.root / "iOS/Platforms/iOS/AssetPacks/recitation-1/recitation-1.zip") as packed:
            self.assertEqual(packed.namelist(), [opus_sha + ".ogg"])
            self.assertEqual(packed.read(opus_sha + ".ogg"), opus)
        self.assertNotIn("playback", catalogs[2]["package"]["tracks"][0])
        # A cold local mobile build uses the configured original MP3s without
        # needing the store playback manifest, derived files or network access.
        for platform in ["Android", "iOS"]:
            app = self.root / (platform + "-local")
            cache = self.root / (platform + "-local-cache")
            with patch("prepare_recitation_assets.load_playback", side_effect=AssertionError("store manifest")), \
                    patch("prepare_recitation_assets.open_https", side_effect=AssertionError("network")):
                local = prepare_assets(app, platform, cache, self.recordings, intermediate, database, native,
                                       local_originals=True)
            self.assertNotIn("playback", local["package"]["tracks"][0])
            self.assertEqual(local["package"]["tracks"][0]["words"], catalogs[0]["package"]["tracks"][0]["words"])
            pack = "recitation-1" if platform == "iOS" else "recitation_1"
            with zipfile.ZipFile(app / f"Platforms/{platform}/AssetPacks/{pack}/{pack}.zip") as packed:
                self.assertEqual(packed.namelist(), [self.sha + ".mp3"])
                self.assertEqual(packed.read(self.sha + ".mp3"), self.audio)
            self.assertEqual(local["books"][0]["sha256"], hashlib.sha256(
                (app / f"Platforms/{platform}/AssetPacks/{pack}/{pack}.zip").read_bytes()).hexdigest())
        self.assertEqual(database.read_bytes(), source_bytes)
        self.assertFalse(list(self.cache.glob("*.zip")),
                         "the shared cache holds immutable audio only; branch-specific zips stay in their target pack")

    def test_local_originals_requires_source_directory(self):
        with self.assertRaisesRegex(ValueError, "recordings directory"):
            prepare_assets(self.root / "app", "Android", self.cache, local_originals=True)


if __name__ == "__main__":
    unittest.main()
