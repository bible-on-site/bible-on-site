"""Conservative Hebrew lecture corrections, never a free-form rewrite."""

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass

MODEL = "dicta-il/dictabert"
REVISION = "8884c6db002aba4002ee638fe4070c92e9ffbbf1"

# Attested words that can also be misheard in a halakhic discussion.
# Other suggestions must be close phonetic neighbours of a split ASR word.
_ALTERNATIVES = {
    "אווירה": "עבירה", "האווירה": "העבירה", "אווירות": "עבירות",
    "האווירות": "העבירות", "אריות": "עריות", "באריות": "בעריות",
    "חזר": 'חז"ל', 'חז"ן': 'חז"ל', "עונה": "אונאה",
}
_CANDIDATE = re.compile(r"""(?<!["'א-ת])\b(?:[א-ת]{4,}|חזר|חז"ן)\b(?!["'א-ת])""")
_SOUNDS = ("אהע", "טתד", "בופ", "סשזצ", "חכק", "גק", "לר", "מנ")
_LAZINESS = re.compile(r"\b([ובכלמהש]{0,3})אצלות\b")
_AUTHOR = re.compile(r"\bהוא מחבר\b")
_AUTHOR_CONTEXT = re.compile(r"^(?:גם\s+)?(?:בביאור|דן|מביא|אומר|מסביר|כותב|מפרש|מזכיר|פוסק|מציין)\b")
_TRANSGRESSION = re.compile(
    r"\b(?:[ומ]?גוף |גופי |ש?מצווה (?:ה?באה )?ב(?=אווירה(?:[.,?!]|$)))(ה?אוויר(?:ה|ות))\b"
)
Scorer = Callable[[str, str, str], str | None]


@dataclass(frozen=True)
class Correction:
    """Offsets are into the normalized, unedited text of one ASR segment."""

    index: int
    start: int
    before: str
    after: str
    method: str


def _variants(word: str, vocab: dict[str, int]) -> list[str]:
    """Allow a sound substitution, repeated letter or missing infinitive prefix."""
    if word in _ALTERNATIVES:
        target = _ALTERNATIVES[word]
        return [target] if target in vocab else []
    if word in vocab or len(word) > 16:
        return []
    candidates = set()
    if word.startswith("ל"):
        candidates.add("לה" + word[1:])
    for i, letter in enumerate(word):
        for group in _SOUNDS:
            if letter in group:
                candidates.update(word[:i] + other + word[i + 1:] for other in group)
        candidates.add(word[:i] + letter + word[i:])
        if i and letter == word[i - 1]:
            candidates.add(word[:i] + word[i + 1:])
    return sorted(candidate for candidate in candidates if candidate in vocab)


def load_scorer() -> Scorer:
    """Load only a previously cached CPU model. Never send lecture text elsewhere."""
    try:
        import torch
        from transformers import AutoModelForMaskedLM, AutoTokenizer
    except (ImportError, OSError) as error:
        raise RuntimeError("Install requirements-lesson.txt to use DictaBERT.") from error
    tokenizer = AutoTokenizer.from_pretrained(MODEL, revision=REVISION, local_files_only=True)
    model = AutoModelForMaskedLM.from_pretrained(
        MODEL, revision=REVISION, local_files_only=True, use_safetensors=True,
    ).eval()

    vocab = tokenizer.get_vocab()

    def suggest(left: str, original: str, right: str) -> str | None:
        """Score the designated mask only, even if the lecture quotes '[MASK]'."""
        candidates = _variants(original, vocab)
        if not candidates:
            return None
        before = tokenizer.encode(left, add_special_tokens=False)[-64:]
        after = tokenizer.encode(right, add_special_tokens=False)[:64]
        tokens = [tokenizer.cls_token_id, *before, tokenizer.mask_token_id,
                  *after, tokenizer.sep_token_id]
        with torch.inference_mode():
            logits = model(input_ids=torch.tensor([tokens])).logits[0, len(before) + 1]
            probabilities = logits.softmax(dim=-1)
        # Compare like-for-like single tokens. For a broken ASR word that
        # tokenizes into multiple pieces, require stronger absolute support.
        score, best = max((float(probabilities[vocab[word]]), word) for word in candidates)
        minimum = max(0.02, 30 * float(probabilities[vocab[original]])) if original in vocab else 0.03
        return best if score >= minimum else None

    return suggest


def proofread(texts: Sequence[str], scorer: Scorer | None = None) -> tuple[list[str], list[Correction]]:
    """Use adjacent ASR segments as context while keeping every source index."""
    changes = []
    revised = []
    for index, text in enumerate(texts):
        following = " ".join(texts[index + 1:index + 3])
        edits = []
        for match in _LAZINESS.finditer(text):
            edits.append(Correction(index, match.start(), match[0], match[1] + "עצלות", "spelling"))
        for match in _AUTHOR.finditer(text):
            context = (text[match.end():] + " " + following).strip()
            if _AUTHOR_CONTEXT.match(context):
                edits.append(Correction(index, match.start(), match[0], "המחבר", "author-context"))
        for match in _TRANSGRESSION.finditer(text):
            if "מצווה" in match[0] and match.end() == len(text) and following:
                continue
            edits.append(Correction(index, match.start(1), match[1], _ALTERNATIVES[match[1]], "legal-context"))
        if scorer is not None:
            preceding = " ".join(texts[max(0, index - 2):index])
            for match in _CANDIDATE.finditer(text):
                if any(match.start() < edit.start + len(edit.before) and match.end() > edit.start for edit in edits):
                    continue
                left = preceding + " " + text[:match.start()]
                right = text[match.end():] + " " + following
                candidate = scorer(left, match[0], right)
                if candidate:
                    edits.append(Correction(index, match.start(), match[0], candidate, "dictabert"))
        edits.sort(key=lambda edit: edit.start)
        for edit in reversed(edits):
            text = text[:edit.start] + edit.after + text[edit.start + len(edit.before):]
        changes.extend(edits)
        revised.append(text)
    return revised, changes
