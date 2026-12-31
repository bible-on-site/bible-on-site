"""Recover short Hebrew quotations from an optional local reference corpus."""

import hashlib
import re
from collections import defaultdict
from dataclasses import dataclass
from difflib import SequenceMatcher
from itertools import pairwise
from pathlib import Path

from .proofread import Correction


@dataclass(frozen=True)
class _Clause:
    index: int
    offset: int
    text: str
    words: tuple[str, ...]


def _sounds(word: str) -> str:
    """Collapse common spelling variants for comparison only."""
    return word.replace("וו", "ב").replace("י", "").translate(_FOLD)


_FOLD = str.maketrans("עכטסג", "אקתשק")
_CLAUSE = re.compile(r'(?:^|[.,?!:;]\s+)([א-ת]+(?: [א-ת]+){2,9})(?=[.,?!:;]|$)')


def _similarity(left: str, right: str) -> float:
    return SequenceMatcher(None, left, right, autojunk=False).ratio()


def _score(clause: _Clause, words: tuple[str, ...]) -> float:
    """Reject substitutions that only look close due to unchanged surroundings."""
    different = [(a, b) for a, b in zip(clause.words, words, strict=True) if a != b]
    if not different:
        return 1.0
    if len(different) > 2 or any(len(a) < 3 or len(b) < 3 for a, b in different):
        return 0.0
    similarities = [_similarity(_sounds(a), _sounds(b)) for a, b in different]
    if min(similarities) < 0.58 or max(similarities) < 0.85:
        return 0.0
    target = " ".join(words)
    if _similarity(clause.text, target) < 0.7:
        return 0.0
    return _similarity(_sounds(clause.text), _sounds(target))


def _index_clauses(texts: list[str]) -> tuple[
    dict[str, list[_Clause]], dict[tuple[str, str], list[tuple[_Clause, int]]],
]:
    """Index transcript clauses by first word and adjacent word pairs."""
    starts = defaultdict(list)
    anchors = defaultdict(list)
    for index, text in enumerate(texts):
        for match in _CLAUSE.finditer(text):
            words = tuple(match[1].split())
            if len(match[1]) < 14:
                continue
            clause = _Clause(index, match.start(1), match[1], words)
            if len(words[0]) >= 3:
                starts[words[0]].append(clause)
            if len(words) >= 4:
                for position, pair in enumerate(pairwise(words)):
                    if len(pair[0]) + len(pair[1]) >= 6:
                        anchors[pair].append((clause, position))
    return starts, anchors


def match_references(texts: list[str], path: Path) -> tuple[dict[int, list[Correction]], str]:
    """Search once per lecture, indexing only phrases in the supplied transcript."""
    starts, anchors = _index_clauses(texts)
    scores = defaultdict(dict)
    digest = hashlib.sha256()

    def consider(clause: _Clause, window: tuple[str, ...], kind: str) -> None:
        if len(window) == len(clause.words) and window not in scores.get(clause, {}):
            score = _score(clause, window)
            if score >= 0.82:
                scores[clause][window] = (score, kind)

    with path.open("rb") as source:
        for line in source:
            digest.update(line)
            kind, text = line.decode("utf-8").split("\t", 1)
            words = tuple(text.split())
            if kind not in {"verse", "commentary"} or not words:
                raise ValueError("Invalid local Hebrew reference row")
            if kind == "verse":
                for clause in starts.get(words[0], ()):
                    consider(clause, words[:len(clause.words)], kind)
            for position, pair in enumerate(pairwise(words)):
                for clause, anchor in anchors.get(pair, ()):
                    start = position - anchor
                    if start >= 0:
                        consider(clause, words[start:start + len(clause.words)], kind)

    edits = defaultdict(list)
    for clause, choices in scores.items():
        ranked = sorted(choices, key=lambda phrase: choices[phrase][0], reverse=True)
        best = ranked[0]
        score, kind = choices[best]
        if score < 0.875 or best == clause.words:
            continue
        if len(ranked) > 1 and score - choices[ranked[1]][0] < 0.05:
            continue
        edits[clause.index].append(Correction(
            clause.index, clause.offset, clause.text, " ".join(best), kind,
        ))
    return dict(edits), digest.hexdigest()
