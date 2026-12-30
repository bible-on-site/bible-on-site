"""Test offline source retrieval independently from model scoring."""

import hashlib
from importlib.util import find_spec
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from devops.transcription import passages, retrieval


class SourceWindowsTests(unittest.TestCase):
    """Check source coverage even without the optional search engine."""

    def test_word_windows_cover_the_full_line_including_the_last_few_words(self):
        self.assertEqual(list(retrieval.windows("", 28)), [])
        for count in (1, 5, 28, 29, 48, 49, 120):
            words = [str(i) for i in range(count)]
            chunks = [part.split() for part in retrieval.windows(" ".join(words), 28)]
            self.assertEqual(chunks[0][0], "0")
            self.assertEqual(chunks[-1][-1], str(count - 1))
            self.assertEqual({word for chunk in chunks for word in chunk}, set(words))
            for chunk in chunks:
                self.assertEqual(len(chunk), min(count, 28))
            for i in range(count - 7):
                self.assertTrue(any(set(words[i:i + 8]) <= set(chunk) for chunk in chunks))

    def test_missing_tantivy_names_the_lesson_requirements(self):
        with patch.dict(sys.modules, {"tantivy": None}), self.assertRaisesRegex(RuntimeError, "requirements-lesson"):
            retrieval.Index([])


@unittest.skipUnless(find_spec("tantivy") and find_spec("rapidfuzz"), "requires Tantivy and RapidFuzz")
class SourceRetrievalTests(unittest.TestCase):
    """Use the real in-memory index and short excerpts from different collections."""

    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.book = self.root / "book.txt"
        self.mishnah = self.root / "mishnah.tsv"
        self.tanakh = self.root / "tanakh.tsv"
        self.bavli = self.root / "bavli.tsv"
        self.book.write_text("הסיטון מקנח מדותיו אחת לשלשים יום.", encoding="utf-8")
        self.mishnah.write_text("אבות 1:1\tמשה קבל תורה מסיני. ומסרה ליהושע.\n", encoding="utf-8")
        self.tanakh.write_text("בראשית 1:1\tבראשית ברא אלהים את השמים ואת הארץ\n"
                               "שמות 20:13\tלא תרצח\n", encoding="utf-8")
        self.bavli.write_text("בבא בתרא 165a:2\tאמר רב יהודה אמר רב רוב בגזל ומיעוט בעריות והכל בלשון הרע "
                              "בלשון הרע סלקא דעתך אלא אבק לשון הרע\n", encoding="utf-8")

    def test_context_retrieves_bavli_and_each_source_including_short_and_non_bavli_readings(self):
        library = passages.Library(self.book, self.mishnah)
        for query, reference in [
            ("רובן בגזל מירותן באריות וכולן באבק דשון הרע", "bavli:בבא בתרא 165a:2"),
            ("משה קיבל תורה מסיני", "אבות 1:1"),
            ("ברא אלוקים את השמיים", "tanakh:בראשית 1:1"),
            ("לא תרצח", "tanakh:שמות 20:13"),
            ("הקטון מקנך מידותיו אחת לשלושים יום", "study:1"),
        ]:
            self.assertIn(reference, [row[1] for row in library.candidates(query)])
        self.assertIsNone(library.match("לא תרצח"))
        self.assertEqual(list(library.candidates('?! "')), [])
        for source in (self.mishnah, self.tanakh, self.bavli):
            self.assertEqual(library.provenance[f"{source.stem}_sha256"], hashlib.sha256(source.read_bytes()).hexdigest())

    def test_shared_trigrams_retrieve_a_reading_even_without_an_identical_word(self):
        index = retrieval.Index([("בעריות", "א")])
        self.assertEqual(list(index.search("באריות")), [("בעריות", "א")])
        self.assertEqual(list(index.search("דבש")), [])

    def test_many_competing_results_cannot_exclude_the_study_text(self):
        wrong = "הקטון מקנך מידותיו אחת לשלושים יום"
        self.bavli.write_text("".join(f"דוגמה 2a:{i}\t{wrong} והדבר ידוע לכולם\n" for i in range(40)), encoding="utf-8")
        library = passages.Library(self.book, self.mishnah)
        hits = list(library.candidates(wrong))
        self.assertEqual(sum(ref.startswith("bavli:") for _, ref, _ in hits), 32)
        self.assertEqual(library.match(wrong).reference, "study:1")

    def test_full_passage_changes_have_correct_provenance_and_require_a_better_score(self):
        library = passages.Library(None, self.mishnah)
        draft = ["בראשית ברא אלהים את השמים ואת הערץ"]
        checked, corrections, metadata = passages.Reviewer(library, lambda _: [-4, -1]).review(
            draft, draft, [], set(), None,
        )
        self.assertEqual(checked, ["בראשית ברא אלהים את השמים ואת הארץ"])
        self.assertEqual([e.before for e in corrections], ["הערץ"])
        self.assertEqual(metadata["quotation_evidence"][0]["reference"], "tanakh:בראשית 1:1")
        self.assertEqual(passages.Reviewer(library, lambda _: [-1, -4]).review(draft, draft, [], set(), None)[0], draft)

    def test_bad_source_rows_fail_instead_of_silently_omitting_a_collection(self):
        for bad in ("ללא הפרדה\n", "\tטקסט\n", "מקום\t \n"):
            self.bavli.write_text(bad, encoding="utf-8")
            with self.subTest(row=bad), self.assertRaises(ValueError):
                passages.Library(None, self.mishnah)

    def test_optional_books_have_their_own_namespace_and_digest(self):
        folder = self.root / "sources"
        folder.mkdir()
        extra = folder / "tanakh.tsv"
        extra.write_text("פרק א\tכל ישראל יש להם חלק לעולם הבא\n", encoding="utf-8-sig")
        library = passages.Library(None, self.mishnah)
        self.assertIn("extra:tanakh:פרק א", [row[1] for row in library.candidates("ישראל יש להם")])
        self.assertEqual(library.provenance["extra:tanakh_sha256"], hashlib.sha256(extra.read_bytes()).hexdigest())
        self.assertNotEqual(library.provenance["tanakh_sha256"], library.provenance["extra:tanakh_sha256"])
