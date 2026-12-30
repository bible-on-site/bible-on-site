"""Recheck possible spurious Hebrew negations across four audio windows."""

from collections.abc import Callable, Sequence
import re

from .proofread import Correction
from .text import comparison_text


# Look ahead so a second subject inside the first phrase is visible to the overlap check.
_NEGATION = re.compile(
    r"\b(?=(?P<subject>ו?(?:הוא|היא|אני|אתם|את|אתה|אתן|אנחנו|הם|הן|אנו))\s+"
    r"(?P<negative>לא\s+)(?P<tail>[א-ת]+(?:\s+[א-ת]+){2})(?=$|[\s.,!?:;…]))"
)


def _unique_tail(words: list[str], tail: list[str]) -> bool:
    """Count overlapping occurrences, including ones preceded by a negation."""
    return sum(words[i:i + 3] == tail for i in range(len(words) - 2)) == 1


def _supports(reading: str, subject: str, tail: list[str]) -> bool:
    """Require an intact affirmative phrase with no competing or repeated reading."""
    plain = comparison_text(reading)
    if not _unique_tail(plain.split(), tail) or f" {subject} לא {tail[0]} " in f" {plain} ":
        return False
    phrase = re.escape(" ".join([subject, *tail]))
    return re.search(rf"\b{phrase}\b", " ".join(reading.split())) is not None


def recheck_negations(texts: Sequence[str], hear: Callable[[int, int], str]) -> list[Correction]:
    """Delete only the unsupported negation and its trailing space at the original offset."""
    changes = []
    for index, text in enumerate(texts):
        matches = list(_NEGATION.finditer(text))
        if not matches:
            continue
        # Padding can bring a neighboring segment's affirmative phrase into the audio.
        nearby = comparison_text(" ".join(texts[max(0, index - 4):index + 5])).split()
        readings = {}
        for pos, match in enumerate(matches):
            if pos and matches[pos - 1].end("tail") > match.start():
                continue
            if pos + 1 < len(matches) and matches[pos + 1].start() < match.end("tail"):
                continue
            tail = match["tail"].split()
            if "לא" in tail or "ולא" in tail or not _unique_tail(nearby, tail):
                continue
            # Both extremes must agree. Collect both intermediate readings for
            # review even if the first one supplies the third affirmative vote.
            votes = 0
            for padding in (2, 7, 3, 4):
                if padding not in readings:
                    readings[padding] = hear(index, padding)
                if _supports(readings[padding], match["subject"], tail):
                    votes += 1
                elif padding in (2, 7):
                    break
            if votes >= 3:
                changes.append(Correction(index, match.start("negative"), match["negative"], "", "audio-consensus"))
    return changes
