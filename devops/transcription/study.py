"""Align interrupted reading with a local study text, retaining all spoken digressions."""

import hashlib
import re
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass
from difflib import SequenceMatcher
from itertools import pairwise
from pathlib import Path

from .proofread import Correction
from .text import comparison_text

_WORD = re.compile("[א-ת]+")
_NEGATION = {"לא", "אין", "אינו", "אינה", "איננו", "אל", "ולא", "שלא", "בלי", "אלא"}
_FOLD = str.maketrans("עכטסגדהפוךףםןץ", "אחתשקתאבבחבמנצ")


def _ratio(a: str, b: str) -> float:
    return SequenceMatcher(None, a, b, autojunk=False).ratio()


def _sound(a: str, b: str) -> float:
    return _ratio(a.translate(_FOLD), b.translate(_FOLD))


def _alternative(heard: str, before: str, after: str, raw: str, printed: str) -> str | None:
    """Prefer a spoken inflection when it agrees with both neighboring words."""
    words = comparison_text(heard).split()
    choices = {word for left, word, right in zip(words, words[1:], words[2:])
               if (left, right) == (before, after)}
    if len(choices) == 1:
        candidate = choices.pop()
        if candidate == raw or (_sound(candidate, printed) >= 0.6 and _sound(candidate, raw) >= 0.6):
            return candidate
    return None


def _single_word(words: list[str], position: int, printed: str, index: int,
                 hear: Callable[[int, int], str] | None) -> str | None:
    """Check a single mismatch against its sound and optional audio evidence."""
    raw = words[position]
    if len(printed) < 3 or len(raw) < 3:
        return None
    similarity = _sound(raw, printed)
    if similarity < 0.6 and (similarity < 0.5 or min(len(raw), len(printed)) < 5
                             or raw[0] != printed[0] or raw[-1] != printed[-1]):
        return None
    if hear and len(raw) >= len(printed) + 2 and similarity >= 0.6:
        alt = _alternative(hear(index, 2), words[position - 1], words[position + 1], raw, printed)
        if alt in _NEGATION:
            return None
        if alt:
            return alt
    return printed


@dataclass(frozen=True)
class StudyText:
    """A single operator-selected book in reading order."""

    words: tuple[str, ...]
    ends: frozenset[int]
    digest: str

    @classmethod
    def read(cls, path: Path) -> "StudyText":
        """Keep sentence ends so an interruption never absorbs surrounding exposition."""
        data = path.read_bytes()
        text = data.decode("utf-8-sig")
        matches = list(_WORD.finditer(text))
        if not matches:
            raise ValueError("The study text must contain Hebrew words")
        ends = frozenset(i for i, m in enumerate(matches) if re.match(r"[.!?\n]", text[m.end():m.end()+1]))
        return cls(tuple(m[0] for m in matches), ends, hashlib.sha256(data).hexdigest())

    def _supported_gaps(self, words: list[str], slots: list[tuple[int, re.Match[str]]]) -> Iterator[
        tuple[int, int, list[str], bool]
    ]:
        """Yield the spoken span, corresponding printed words and sentence-tail flag."""
        blocks = SequenceMatcher(None, words, self.words, autojunk=False).get_matching_blocks()
        anchors = {block.a + k: block.b + k for block in blocks for k in range(block.size)}
        for left, right in pairwise(blocks):
            i, j = left.a + left.size, left.b + left.size
            count, size = right.a - i, right.b - j
            # A gap on just one side can be a skipped word or an aside.
            if not count or not 1 <= size <= 4 or not right.size:
                continue
            tail = count > 4 and size == 1 and j in self.ends
            if tail:
                count = 1
            if count > 4 or slots[i][0] != slots[i + count - 1][0]:
                continue
            # At the end of a sentence the right-hand context can be a long
            # spoken digression. Require stronger evidence to the left.
            radius = 12 if tail else 9
            support = sum(1 for p in range(i - radius, i + count + 9)
                          if p in anchors and abs((anchors[p] - p) - (j - i)) <= 4)
            if support < (8 if tail else 7):
                continue
            yield i, count, list(self.words[j:j + size]), tail

    def align(self, texts: Sequence[str], hear: Callable[[int, int], str] | None = None) -> list[Correction]:
        """Fill small mismatches between clusters of exact, ordered word matches."""
        slots = [(i, m) for i, text in enumerate(texts) for m in _WORD.finditer(text)]
        words = [m[0] for _, m in slots]
        edits = []
        for i, count, printed, tail in self._supported_gaps(words, slots):
            index, first = slots[i]
            start, end = first.start(), slots[i + count - 1][1].end()
            before = texts[index][start:end]
            original, size = words[i:i + count], len(printed)
            if before != " ".join(original) or _NEGATION.intersection(original + printed):
                continue
            if size > count and (_sound("".join(original), "".join(printed)) < 0.9
                                 or {"את", "גם", "כן"}.intersection(printed).difference(original)):
                continue
            if tail:
                if (texts[index][end:end + 1] not in {".", ",", "?", "!"}
                        or len(before) != 2 or before[1:] != printed[0][1:]):
                    continue
            elif size == count == 1:
                word = _single_word(words, i, printed[0], index, hear)
                if word is None:
                    continue
                printed[0] = word
            elif ("את" == original[-1] and count > size
                  or max(_sound("".join(original), "".join(printed)), _ratio(before, " ".join(printed))) < 0.72):
                continue
            if count == size:
                for k, (raw, target) in enumerate(zip(original, printed, strict=True)):
                    # Keep full spelling and differences in spoken infinitive forms.
                    if ((len(raw) >= len(target) and re.sub("[יו]", "", raw) == re.sub("[יו]", "", target))
                            or (raw.startswith("ל") and target.startswith("ל") and raw.endswith("ות")
                                and target.endswith("ות") and _sound(raw, target) < 0.8)):
                        printed[k] = raw
            replacement = " ".join(printed)
            if before != replacement:
                edits.append(Correction(index, start, before, replacement, "study-text"))
        return edits
