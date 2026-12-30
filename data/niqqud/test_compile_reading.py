import json
import unittest
from hashlib import sha256

from compile_reading import DEFAULT, SOURCE, compile_reading, project, token


class ReaderTest(unittest.TestCase):
    def test_coordinate_guard_includes_punctuation_and_preserves_empty_edits(self):
        self.assertEqual(token("וְאָמַרְתָּ֣", "וְאָמַרְתָּ֣", "וְאָֽמַרְתָּ֣", [1, 0, 0, 0, 0]), "e3c11@Bָֽ")
        original = "וּבּוֹ"
        flags = [0, 2, 0]
        bare = token(original, original, original, flags)
        self.assertNotEqual(bare[:4], token(original+"־", original, original, flags)[:4])
        self.assertTrue(token("אֵל", "אֵל", "אל", [0, 0]).endswith("@A"))
        self.assertEqual(token("אֵל", "אֵל", "אֵל", [0, 0]), "")
        for bad in ["אֵם", "אֵלִי", "א\u05c8ל", "א\u05c9ל", "אֵל־", "אֵל!"]:
            with self.assertRaises(ValueError):
                token("אֵל", "אֵל", bad, [0, 0])

    def test_stress_copy_and_combined_features(self):
        word = {"pointed": "תָבֹ֙אוּ֙", "findings": [
            {"kind": "pashta_milel", "letter": 2, "legacy_split_feature": "ss06"},
            {"kind": "pashta_echo", "letter": 4, "legacy_split_feature": "ss06"},
        ]}
        self.assertEqual(project(word), ("תָבֹ֨אוּ֙", [0, 4, 0, 4]))
        word = {"pointed": "הַשְּׁבִיעִ֗ת", "findings": [
            {"kind": "sheva_na", "letter": 2, "legacy_split_feature": "ss04"},
            {"kind": "dagesh_hazak", "letter": 2, "legacy_split_feature": "ss05"},
        ]}
        self.assertEqual(project(word), (word["pointed"], [0, 3, 0, 0, 0, 0]))

    def test_aligns_only_matching_verses_and_counts_ktiv(self):
        original = "וְאָמַרְתָּ֣"
        segment = {"type": "qri", "value": original}
        verse = {"segments": [{"type": "ktiv", "value": "ואמרת"}, segment]}
        books = [{"perakim": [{"perekId": 1, "pesukim": [verse, verse]}]}]
        word = {"original": original, "segment": 2, "pointed": original, "findings": []}
        source = {"letteris": {"revision": "pinned"}}
        summary = {"source": source, "summary": {"verses": 2}}

        def row(n, w):
            return {"perek": 1, "pasuk": n, "id": f"Gen.1.{n}",
                    "alignment": "aligned" if n == 1 else "mismatched",
                    "result": {"reading": {"words": [w]}}}

        marked = {**word, "pointed": "וְאָֽמַרְתָּ֣"}
        reference = [row(1, marked), row(2, marked), summary]
        audit = [row(1, word), row(2, word), summary]
        edition, counts = compile_reading(books, reference + audit)
        self.assertEqual(edition["chapters"], [[".e3c1@Bָֽ", ""]])
        self.assertEqual(counts["changed"], 1)
        self.assertEqual(segment["value"], original)
        with self.assertRaisesRegex(ValueError, "coordinate"):
            compile_reading(books, reference + [row(1, {**word, "segment": 1})])
        for truncated in (reference, reference + audit[:-1]):
            with self.assertRaisesRegex(ValueError, "Incomplete audit"):
                compile_reading(books, truncated)
        with self.assertRaisesRegex(ValueError, "Mismatched source"):
            compile_reading(books, reference + audit + [summary])

    def test_packaged_reader_matches_every_canonical_coordinate(self):
        edition = json.loads(DEFAULT.read_bytes())
        books = json.loads(SOURCE.read_bytes())
        chapters = (c for b in books for v in b.get("additionals", [b]) for c in v["perakim"])
        digest = sha256()
        self.assertEqual(edition["version"], 1)
        self.assertEqual(len(edition["chapters"]), 929)
        for chapter, verses in zip(chapters, edition["chapters"], strict=True):
            pid = chapter["perekId"]
            for n, (verse, row) in enumerate(zip(chapter["pesukim"], verses, strict=True), 1):
                self.assertNotRegex(row, r"[א-ת\u05c8\u05c9]")
                tokens = row.split(".")
                self.assertLessEqual(len(tokens), len(verse["segments"]))
                for i, segment in enumerate(verse["segments"], 1):
                    code = tokens[i-1] if i <= len(tokens) else ""
                    if segment["type"] != "qri":
                        self.assertFalse(code)
                        continue
                    raw = segment["value"]
                    digest.update(f"{pid}:{n}:{i}:{raw}\n".encode())
                    if code:
                        checksum = 0
                        for char in raw:
                            checksum = (31*checksum + ord(char)) & 65535
                        self.assertEqual(code[:4], f"{checksum:04x}")
        self.assertEqual(edition["qriSha256"], digest.hexdigest())


if __name__ == "__main__":
    unittest.main()
