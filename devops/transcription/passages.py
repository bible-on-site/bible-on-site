"""Find complete quotations with Tantivy and RapidFuzz, then score them with BEREL."""

from collections import defaultdict
from collections.abc import Callable, Iterator
from copy import copy
from dataclasses import dataclass
import hashlib
import math
from pathlib import Path
import re

from . import topics
from .contextual import _raw_start, apply_edits
from .proofread import Correction, Scorer, _NEGATIONS
from .retrieval import Index, windows
from .text import comparison_text

MODEL = "dicta-il/BEREL_3.0"
REVISION = "25dc07f2e622ba14eeea6c026eaa54f3586ceabf"
METRIC = "within_word_l2r"
Ranker = Callable[[list[str]], list[float]]
_WORD = re.compile(r"""[א-ת]+(?:["'״׳][א-ת]+)*""")
_SENTENCE = re.compile(r"[^.!?;:\n]+")
_MAX_WORDS = 28


def load_ranker() -> Ranker:
    """Use minicons' published word-level pseudo-log-likelihood implementation."""
    try:
        from minicons.scorer import MaskedLMScorer
        from transformers import AutoTokenizer, BertForMaskedLM
    except (ImportError, OSError) as error:
        raise RuntimeError("Install requirements-lesson.txt for quotation recovery.") from error
    tokenizer = AutoTokenizer.from_pretrained(MODEL, revision=REVISION, local_files_only=True)
    model = BertForMaskedLM.from_pretrained(
        MODEL, revision=REVISION, local_files_only=True, use_safetensors=True,
    ).eval()
    judge = MaskedLMScorer(model, tokenizer=tokenizer, device="cpu")
    return lambda texts: judge.sequence_score(texts, PLL_metric=METRIC)


def _readings(book: Path | None, mishnah: bytes) -> Iterator[tuple[str, str, int]]:
    """Search the lecturer's edition first, retaining alternative attributions."""
    if book:
        for line, text in enumerate(book.read_text(encoding="utf-8-sig").splitlines(), 1):
            for part in _SENTENCE.findall(re.sub(r"\([^()]*\)", " ", text)):
                yield comparison_text(part), f"study:{line}", 0
    for line in mishnah.decode("utf-8-sig").splitlines():
        label, text = line.split("\t", 1)
        # This edition often puts a full stop between clauses of a saying.
        parts = [comparison_text(part) for part in _SENTENCE.findall(text) if part.strip()]
        for start in range(len(parts)):
            for stop in range(start + 1, min(len(parts), start + 3) + 1):
                yield " ".join(parts[start:stop]), label, 1


def _segments(data: bytes, collection: str) -> Iterator[tuple[str, str, int]]:
    """Preserve the boundaries and coordinates supplied by the source edition."""
    for line in data.decode("utf-8-sig").splitlines():
        label, text = line.split("\t", 1)
        if not label.strip() or not text.strip():
            raise ValueError(f"Expected a reference and text for each row of {collection}")
        yield comparison_text(text), f"{collection}:{label}", 1


def _documents(rows: Iterator[tuple[str, str, int]]) -> Iterator[tuple[str, str]]:
    """Short phrases are searchable but never sufficient for an automatic edit."""
    for phrase, label, _ in rows:
        if re.fullmatch("[א-ת ]+", phrase):
            for part in windows(phrase, _MAX_WORDS):
                yield part, label


@dataclass(frozen=True)
class Match:
    """An exact window in the ASR draft, with its best matching source."""

    first: int
    stop: int
    phrase: str
    reference: str
    similarity: float


def _displaced(heard: str, phrase: str, start: int, stop: int) -> bool:
    """Do not absorb a prefix, a suffix, or a word outside the matched quotation."""
    words, printed = heard[start:stop].split(), phrase.split()
    for original, target in ((words[0], printed[0]), (words[-1], printed[-1])):
        if original != target and target in original:
            return True
    return ((start > 0 and words[0] != printed[0] and heard[:start].split()[-1] == printed[0])
            or (stop < len(heard) and words[-1] != printed[-1] and heard[stop:].split()[0] == printed[-1]))


def _unanchored(heard: str, phrase: str, left: int, right: int) -> bool:
    """Keep short embedded quotations from rewriting adjacent spoken explanations."""
    if left == 0 and right == len(heard):
        return False
    spoken, printed = heard[left:right].split(), phrase.split()
    return min(len(spoken), len(printed)) < 9 and (spoken[0] != printed[0] or spoken[-1] != printed[-1])


class Library:
    """Index local reference passages once per batch, never the user's speech."""

    def __init__(self, book: Path | None, mishnah: Path):
        """Keep the search index in memory and read only configured local files."""
        try:
            from rapidfuzz import fuzz, process
        except ImportError as error:
            raise RuntimeError("Install RapidFuzz from requirements-lesson.txt.") from error
        self.fuzz = fuzz
        self.process = process
        data = mishnah.read_bytes()
        self.digest = hashlib.sha256(data).hexdigest()
        self.provenance = {"quotation_search": "tantivy", "mishnah_sha256": self.digest}
        self.collections = []
        folder = mishnah.parent / "topics"
        self.topic_paths = {p.stem: p for p in folder.glob("*.tsv") if p.stem in topics.COLLECTIONS and p.is_file()}
        self._indexes: dict[str, tuple[Index, str]] = {}
        if book:
            self.collections.append(Index(_documents(_readings(book, b""))))
        self.collections.append(Index(_documents(_readings(None, data))))
        additional = sorted((mishnah.parent / "sources").glob("*.tsv"))
        for path in (mishnah.with_name("tanakh.tsv"), mishnah.with_name("bavli.tsv"), *additional):
            if path.is_file():
                name = path.stem if path.parent == mishnah.parent else f"extra:{path.stem}"
                self._include(path, name)

    def _include(self, path: Path, name: str) -> None:
        if name not in self._indexes:
            data = path.read_bytes()
            self._indexes[name] = Index(_documents(_segments(data, name))), hashlib.sha256(data).hexdigest()
        index, digest = self._indexes[name]
        self.collections.append(index)
        self.provenance[f"{name}_sha256"] = digest

    def for_lesson(self, labels: tuple[str, ...]) -> "Library":
        """Share the batch cache, but keep active indexes and evidence per recording."""
        requested = dict.fromkeys(name for label in labels for name in topics.SOURCES[label])
        selected = copy(self)
        selected.collections = self.collections.copy()
        selected.provenance = {
            **self.provenance, "lesson_topics": list(labels), "topic_prompt_sha256": topics.PROMPT_DIGEST,
            "topic_sources": [name for name in requested if name in self.topic_paths],
            "missing_topic_sources": [name for name in requested if name not in self.topic_paths],
        }
        for name in selected.provenance["topic_sources"]:
            selected._include(self.topic_paths[name], f"topic:{name}")
        return selected

    def candidates(self, heard: str) -> Iterator[tuple[str, str, int]]:
        """Retrieve independently so a large archive cannot hide the study book."""
        words = heard.split()
        for collection in self.collections:
            for phrase, label in collection.search(heard):
                yield phrase, label, int(not label.startswith("study:"))
                if label.startswith("topic:") and len(words) >= 9:
                    for excerpt in self._excerpts(heard, words, phrase):
                        yield excerpt, label, 1

    def _excerpts(self, heard: str, words: list[str], phrase: str) -> Iterator[str]:
        """A short reading within a long note needs two intact words at each end."""
        printed = phrase.split()
        size = len(words)
        if size >= len(printed):
            return
        for start in range(len(printed) - size + 1):
            stop = start + size
            if printed[start:start + 2] == words[:2] and printed[stop - 2:stop] == words[-2:]:
                excerpt = " ".join(printed[start:stop])
                if self.fuzz.ratio(heard, excerpt) >= 90:
                    yield excerpt

    def match(self, heard: str) -> Match | None:
        """Require a complete reference aligned to whole words in the recording."""
        rows = [row for row in self.candidates(heard) if len(row[0].split()) >= 6]
        hits = self.process.extract(heard, [row[0] for row in rows], scorer=self.fuzz.partial_ratio,
                                    limit=None, score_cutoff=80)
        matches = []
        for phrase, _, i in hits:
            whole = self.fuzz.ratio(phrase, heard)
            if whole >= 80 and len(phrase.split()) == len(heard.split()):
                left, right = 0, len(heard)
            else:
                aligned = self.fuzz.partial_ratio_alignment(phrase, heard, score_cutoff=80)
                if not aligned or aligned.src_start or aligned.src_end != len(phrase):
                    continue
                # Character alignment can stop inside a word. Rescore the full words.
                left = heard.rfind(" ", 0, aligned.dest_start) + 1
                right = (heard + " ").index(" ", aligned.dest_end)
            similarity = self.fuzz.ratio(phrase, heard[left:right])
            if (similarity < 80 or _displaced(heard, phrase, left, right)
                    or (rows[i][2] and _unanchored(heard, phrase, left, right))):
                continue
            if heard[left:right] == phrase:
                return None
            first = heard[:left].count(" ")
            match = Match(first, first + len(heard[left:right].split()), phrase, rows[i][1], similarity)
            matches.append((rows[i][2], -whole, match))
        return min(matches, key=lambda row: row[:2])[2] if matches else None


@dataclass(frozen=True)
class Word:
    index: int
    start: int
    end: int
    text: str


def sentences(draft: list[str], boundaries: set[int]) -> Iterator[list[Word]]:
    """Join speech across arbitrary segment cuts, respecting speaker boundaries."""
    words = []
    for i, line in enumerate(draft):
        if i in boundaries or not line:
            if words:
                yield words
            words = []
        for m in re.finditer(r"""[א-ת]+(?:["'״׳][א-ת]+)*|[.!?;:]""", line):
            if _WORD.fullmatch(m[0]):
                words.append(Word(i, m.start(), m.end(), m[0]))
            elif words:
                yield words
                words = []
        if len(words) > _MAX_WORDS:
            yield words
            words = []
    if words:
        yield words


def _recover(words: list[Word], match: Match, draft: list[str], prior: dict[int, list[Correction]],
             spelling: Scorer | None) -> Correction | None:
    """Map one aligned difference to source offsets without moving words across speakers."""
    from rapidfuzz.distance import Levenshtein

    heard = [w.text for w in words]
    proposed = match.phrase.split()
    if len(heard) == len(proposed):
        for i, original in enumerate(heard):
            if (len(original) > len(proposed[i])
                    and re.sub("[איו]", "", original) == re.sub("[איו]", "", proposed[i])):
                proposed[i] = original
    ops = [op for op in Levenshtein.opcodes(heard, proposed) if op.tag != "equal"]
    if not ops or (len(ops) > 1 and len(heard) != len(proposed)):
        return None
    left, right = ops[0].src_start, ops[-1].src_end
    begin, end = ops[0].dest_start, ops[-1].dest_end
    if left == right or begin == end:
        return None
    a, b = words[left], words[right-1]
    if a.index != b.index:
        return None
    before = draft[a.index][a.start:b.end]
    if before != " ".join(heard[left:right]) or not re.fullmatch("[א-ת ]+", before):
        return None
    start = _raw_start(a.start, b.end, prior.get(a.index, []))
    if start is None:
        return None
    if spelling:
        for i in range(begin, end):
            if proposed[i] not in heard:
                full = spelling(" ".join(proposed[:i]) + " ", proposed[i], " " + " ".join(proposed[i+1:]))
                proposed[i] = full or proposed[i]
    after = " ".join(proposed[begin:end])
    if before == after or _NEGATIONS.findall(before) != _NEGATIONS.findall(after):
        return None
    return Correction(a.index, start, before, after, "quotation")


class Reviewer:
    """Use independent evidence from an attested text and a rabbinic language model."""

    def __init__(self, library: Library, rank: Ranker):
        """Pair a source index with a batch scorer."""
        self.library = library
        self.rank = rank

    def review(self, source: list[str], draft: list[str], changes: list[Correction],
               boundaries: set[int], spelling: Scorer | None) -> tuple[list[str], list[Correction], dict]:
        prior = defaultdict(list)
        for e in changes:
            prior[e.index].append(e)
        evidence = []
        for words in sentences(draft, boundaries):
            if not 6 <= len(words) <= _MAX_WORDS + 8:
                continue
            match = self.library.match(" ".join(w.text for w in words))
            if match is None:
                continue
            window = words[match.first:match.stop]
            change = _recover(window, match, draft, prior, spelling)
            if not change:
                continue
            raw = " ".join(w.text for w in window)
            if raw.count(change.before) != 1:
                continue
            scores = self.rank([raw, raw.replace(change.before, change.after, 1)])
            if len(scores) != 2 or not all(math.isfinite(x) for x in scores):
                raise ValueError("Invalid quotation scores")
            if scores[1] - scores[0] >= 1.0:
                evidence.append((change, match, scores))

        for change, _, _ in evidence:
            prior[change.index].append(change)
        revised, ordered = apply_edits(source, prior)
        return revised, ordered, {
            **self.library.provenance, "quotation_model": MODEL, "quotation_revision": REVISION,
            "quotation_metric": METRIC, "quotation_evidence": [
                {"index": e.index, "start": e.start, "reference": m.reference,
                 "similarity": round(m.similarity, 2), "scores": [round(x, 4) for x in scores]}
                for e, m, scores in evidence
            ],
        }
