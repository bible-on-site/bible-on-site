import json
import re
import unittest
from hashlib import sha256
from pathlib import Path

from compile_reading import CLUSTER, DEFAULT, SOURCE, compile_reading, project, token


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

    def test_local_stream_includes_ktiv_offsets_and_rejects_edition_exports(self):
        original = "וְאָמַרְתָּ֣"
        segment = {"type": "qri", "value": original}
        verse = {"segments": [{"type": "ktiv", "value": "ואמרת"}, segment]}
        books = [{"perakim": [{"perekId": 1, "pesukim": [verse, verse]}]}]
        word = {"original": original, "segment": 2, "pointed": original, "findings": []}
        marked = {**word, "pointed": "וְאָֽמַרְתָּ֣"}
        rows = [{"perek": 1, "pasuk": 1, "words": [marked]},
                {"perek": 1, "pasuk": 2, "words": [word]}]
        digest = sha256(f"1:1:2:{original}\n1:2:2:{original}\n".encode()).hexdigest()
        source = {"method": "local-qri-v1", "qriSha256": digest, "geayot": {"positionsSha256": "pin"}}
        report = {"words": 2, "verses": 2, "counts": {"meteg_letteris": 1}}
        summary = {"source": source, "summary": report}

        edition, counts = compile_reading(books, [*rows, summary])
        self.assertEqual(edition["chapters"], [[".e3c1@Bָֽ", ""]])
        self.assertEqual(counts, {"changed": 1, "styled": 0, "geayot": 1, "words": 2, "verses": 2})
        self.assertEqual(segment["value"], original)
        invalid = [
            ([{**rows[0], "words": [{**word, "segment": 1}]}], "coordinate"),
            ([rows[1]], "order"),
            ([{"result": {"reading": {"words": [marked]}}}], "local qri"),
            ([{**rows[0], "reference": original}], "local qri"),
            (rows, "summary"),
            ([*rows, summary, summary], "summary"),
            ([*rows, {**summary, "source": {}}], "print evidence"),
            ([*rows, {**summary, "source": {**source, "qriSha256": "stale"}}], "Changed qri"),
            ([*rows, {**summary, "summary": {**report, "words": 1}}], "Inconsistent"),
            ([*rows, {**summary, "summary": {**report, "counts": {}}}], "meteg count"),
        ]
        for stream, message in invalid:
            with self.subTest(message=message), self.assertRaisesRegex(ValueError, message):
                compile_reading(books, stream)

    def test_packaged_reader_matches_every_canonical_coordinate(self):
        edition = json.loads(DEFAULT.read_bytes())
        books = json.loads(SOURCE.read_bytes())
        chapters = (c for b in books for v in b.get("additionals", [b]) for c in v["perakim"])
        digest = sha256()
        self.assertEqual(edition["version"], 1)
        self.assertEqual(len(edition["chapters"]), 929)
        self.assertEqual(edition["source"]["method"], "local-qri-v1")
        self.assertEqual(edition["source"]["qriSha256"], edition["qriSha256"])
        self.assertEqual(len(edition["source"]["geayot"]["copies"]), 2)
        table = Path(__file__).with_name("print-geayot.json").read_bytes()
        self.assertEqual(edition["source"]["geayot"]["positionsSha256"], sha256(table).hexdigest())
        self.assertNotRegex(json.dumps(edition["source"]).lower(), r"mam-simple|benemanuel|wikisource")
        additions = 0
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
                        mask, _, edits = code[4:].partition("@")
                        clusters = CLUSTER.findall(raw)
                        self.assertLessEqual(len(mask), len(clusters))
                        pieces = re.findall(r"([A-Z])([^A-Z]*)", edits)
                        self.assertEqual(edits, "".join(tag + marks for tag, marks in pieces))
                        last = -1
                        for tag, marks in pieces:
                            pos = ord(tag) - ord("A")
                            self.assertTrue(last < pos < len(clusters))
                            letter, original = clusters[pos]
                            self.assertTrue(CLUSTER.fullmatch(letter + marks))
                            self.assertLessEqual(original.count("ֽ"), marks.count("ֽ"))
                            additions += marks.count("ֽ") - original.count("ֽ")
                            clusters[pos] = letter, marks
                            last = pos
                        pair = []
                        for j, flag in enumerate(mask):
                            self.assertIn(flag, "01234567")
                            if int(flag) & 1:
                                self.assertIn("ְ", clusters[j][1])
                            if int(flag) & 2:
                                self.assertIn("ּ", clusters[j][1])
                            if int(flag) & 4:
                                pair.append(j)
                        if pair:
                            self.assertEqual(len(pair), 2)
                            self.assertIn("֨", clusters[pair[0]][1])
                            self.assertEqual(pair[1], len(clusters) - 1)
                            self.assertIn("֙", clusters[pair[1]][1])
        self.assertGreater(additions, 0)
        self.assertEqual(edition["qriSha256"], digest.hexdigest())


if __name__ == "__main__":
    unittest.main()
