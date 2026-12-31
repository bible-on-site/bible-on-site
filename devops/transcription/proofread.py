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
    "האווירות": "העבירות", 'חז"ן': 'חז"ל', "עונה": "אונאה",
}
_CANDIDATE = re.compile(
    r"""(?<![א-ת]["'״׳])\b(?:[א-ת]{1,6}["״][א-ת]|[א-ת]{3,})\b(?!["'״׳][א-ת])"""
)
_REFERENCE = re.compile(r"\b[ובכלמהש]{0,3}(?:פרק|סימן|סעיף|אות|עמוד|דף|הלכה|משנה|פסוק|שער|חלק)\s+$")
# Hebrew numerals, including the special forms for 15 and 16, are open-ended
# references. Their absence from a language model's vocabulary proves nothing.
_NUMERAL = re.compile(r"ת*[קרש]?(?:ט[וז]|[יכלמנסעפצ]?[אבגדהוזחט]?)")
_LETTER_NAMES = frozenset(
    "אלף בית גימל גמל דלת הא הי וו ואו ויו זין זיין חית טית יוד כף למד מם נון סמך עין פה פא צדי קוף ריש שין תו תיו".split()
)
# A voiceless consonant at the end of a word may stand for its voiced
# counterpart. Keep competing hypotheses, even ones with a different stem.
_VOICED = {"ף": "ב", "ט": "ד", "ת": "ד", "ק": "ג", "ס": "ז"}
_SOUNDS = ("אהע", "טתד", "בופ", "סשזצץ", "חכקך", "גק", "לר", "מנ")
_LAZINESS = re.compile(r"\b([ובכלמהש]{0,3})אצלות\b")
_AUTHOR = re.compile(r"\bהוא מחבר\b")
_AUTHOR_CONTEXT = re.compile(r"^(?:גם\s+)?(?:בביאור|דן|מביא|אומר|מסביר|כותב|מפרש|מזכיר|פוסק|מציין)\b")
_TRANSGRESSION = re.compile(
    r"\b(?:[ומ]?גוף |גופי |ש?מצווה (?:ה?באה )?ב(?=אווירה(?:[.,?!]|$)))(ה?אוויר(?:ה|ות))\b"
)
Scorer = Callable[[str, str, str], str | None]
Grade = Callable[[str, str, str], float]
Alternatives = Callable[[str], list[str]]
_REVIEW = re.compile(r'(?<=\w)(, )([א-ת]{4,})(?= [א-ת])|(?<= )([א-ת]{2,}ף)(?= [א-ת])')
_NEGATIONS = re.compile(r"\b[וש]?(?:לא|אין|אינ[והםן]|איננו|אל|בלי)\b")


@dataclass(frozen=True)
class ContextScorer:
    """Keep hypotheses requiring acoustic evidence separate from text-only edits."""

    suggest: Scorer
    propose: Scorer
    grade: Grade | None = None
    alternatives: Alternatives | None = None
    spelling: Scorer | None = None

    def __call__(self, left: str, original: str, right: str) -> str | None:
        return self.suggest(left, original, right)


@dataclass(frozen=True)
class Correction:
    """Offsets are into the normalized, unedited text of one ASR segment."""

    index: int
    start: int
    before: str
    after: str
    method: str


def _acronyms(word: str, vocab: dict[str, int]) -> list[str]:
    """Look for a missing acronym mark and a confusable final sound."""
    quoted = {word[:-1] + '"' + end for group in _SOUNDS if word[-1] in group
              for end in group if end != word[-1]}
    return sorted(w for w in quoted if w in vocab and not _NUMERAL.fullmatch(w.replace('"', '')))


def _homophones(word: str, vocab: dict[str, int]) -> list[str]:
    """Offer sound-alike alternatives even when the input is a real word."""
    if not 3 <= len(word) <= 10:
        return []
    candidates = _acronyms(word, vocab)
    # A common preposition or determiner may hide a known sound-alike pair.
    for size in range(1, min(4, len(word) - 2)):
        prefix = word[:size]
        if not re.fullmatch("[ובכלמהש]+", prefix):
            break
        alternative = _ALTERNATIVES.get(word[size:])
        if alternative and prefix + alternative in vocab:
            candidates.append(prefix + alternative)
    if len(word) >= 4:
        for i, letter in enumerate(word):
            if letter in "אע":
                other = word[:i] + ("ע" if letter == "א" else "א") + word[i + 1:]
                if other in vocab:
                    candidates.append(other)
                if len(word) >= 5 and 1 < i < len(word) - 1 and word not in vocab:
                    contracted = word[:i] + word[i + 1:]
                    if contracted in vocab:
                        candidates.append(contracted)
    return sorted(set(candidates))


def _variants(word: str, vocab: dict[str, int]) -> list[str]:
    """Allow a sound substitution, repeated letter or missing infinitive prefix."""
    if word in _ALTERNATIVES:
        target = _ALTERNATIVES[word]
        return [target] if target in vocab else []
    if not word or len(word) > 16:
        return []
    if word in vocab or len(word) < 4 and '"' not in word:
        return _acronyms(word, vocab) if word in vocab and '"' not in word else []
    candidates = set()
    quoted = '"' in word
    if word[-1] in _VOICED:
        candidates.add(word[:-1] + _VOICED[word[-1]])
    if not quoted and word.startswith("ל"):
        candidates.add("לה" + word[1:])
    for i, letter in enumerate(word):
        for group in _SOUNDS:
            if letter in group:
                candidates.update(word[:i] + other + word[i + 1:] for other in group)
        if quoted:
            continue
        candidates.add(word[:i] + letter + word[i:])
        if i and letter == word[i - 1]:
            candidates.add(word[:i] + word[i + 1:])
    return sorted(candidate for candidate in candidates if candidate in vocab)


def _choose(original: str, scores: dict[str, float], baseline: float | None) -> str | None:
    """Compare plausible alternatives without treating a split word as probability zero."""
    best = max(scores, key=scores.__getitem__)
    score = scores[best]
    if baseline is not None:
        return best if score >= max(0.02, 30 * baseline) else None
    reference = '"' in original and original not in _ALTERNATIVES
    if reference and best.replace('"', '') not in _LETTER_NAMES:
        return None
    # Only an actual change of the final sound earns the lower threshold.
    # Its mere presence among losing candidates says nothing about the stem.
    voiced = original[-1] in _VOICED and best == original[:-1] + _VOICED[original[-1]]
    if len(scores) == 1:
        # A lone hypothesis cannot earn a relative preference by default.
        minimum = 0.001 if voiced and not reference else 0.03
        return best if score >= minimum else None
    runner_up = max(value for word, value in scores.items() if word != best)
    if score < 5 * runner_up:
        return None
    if reference:
        return best if score >= 1e-6 else None
    if voiced:
        # Ranking a closed set is meaningful even when the mask alone
        # admits thousands of other, phonetically unrelated completions.
        return best if score >= 1e-5 else None
    return best if score >= max(0.001, 30 * runner_up) else None


def _spelling_scorer(vocab: dict[str, int], predict: Callable[[str, str], int]) -> Scorer:
    """Offer a single internal vowel letter only when the full vocabulary ranks it first."""
    longest_token = max(map(len, vocab))

    def spelling(left: str, original: str, right: str) -> str | None:
        if (len(original) >= longest_token or not re.fullmatch("[א-ת]{2,}", original)
                or _NEGATIONS.fullmatch(original)):
            return None
        candidates = {}
        for i in range(1, len(original)):
            for letter in "יו":
                word = original[:i] + letter + original[i:]
                if word.startswith(original) or word.endswith(original):
                    continue
                if word in vocab and not _NEGATIONS.fullmatch(word):
                    candidates[vocab[word]] = word
        if not candidates:
            return None
        return candidates.get(predict(left, right))

    return spelling


def _acoustic_scorer(vocab: dict[str, int], masked: Callable, tokenizer) -> Scorer:
    """Identify candidates that need a separate audio check."""
    def propose(left: str, original: str, right: str) -> str | None:
        """Reconsider even a dictionary word, but never authorize changing it here."""
        if original not in vocab:
            return None
        if left.endswith(", "):
            # Whisper may insert a comma in the middle of a grammatical unit.
            probabilities = masked(left.replace(",", ""), right.replace(",", ""))
            token = int(probabilities.argmax())
            best = tokenizer.convert_ids_to_tokens(token)
            if (float(probabilities[token]) >= 0.1 and float(probabilities[vocab[original]]) < 0.0001
                    and re.fullmatch("[א-ת]{3,}", best)):
                return best
        elif original.endswith("ף"):
            # Final /f/ and /v/ can both produce real words in Hebrew.
            candidates = [original[:-1] + end for end in "בו" if original[:-1] + end in vocab]
            if candidates:
                probabilities = masked(left, right)
                score, best = max((float(probabilities[vocab[word]]), word) for word in candidates)
                if score >= max(1e-5, 100 * float(probabilities[vocab[original]])):
                    return best
        return None

    return propose


def load_scorer() -> ContextScorer:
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

    def masked(left: str, right: str):
        """Score the designated mask only, even if the lecture quotes '[MASK]'."""
        before = tokenizer.encode(left, add_special_tokens=False)[-64:]
        after = tokenizer.encode(right, add_special_tokens=False)[:64]
        tokens = [tokenizer.cls_token_id, *before, tokenizer.mask_token_id,
                  *after, tokenizer.sep_token_id]
        with torch.inference_mode():
            # Project only the mask through the large Hebrew vocabulary.
            hidden = model.bert(input_ids=torch.tensor([tokens])).last_hidden_state
            return model.cls(hidden[0, len(before) + 1]).softmax(dim=-1)

    def suggest(left: str, original: str, right: str) -> str | None:
        original = original.replace("״", '"')
        if ('"' in original and original not in _ALTERNATIVES
                and (not _REFERENCE.search(left) or _NUMERAL.fullmatch(original.replace('"', '')))):
            return None
        candidates = _variants(original, vocab)
        if not candidates:
            return None
        probabilities = masked(left, right)
        scores = {word: float(probabilities[vocab[word]]) for word in candidates}
        baseline = float(probabilities[vocab[original]]) if original in vocab else None
        return _choose(original, scores, baseline)

    def pieces(word: str) -> list[int]:
        """Prefer a recognized stem over an arbitrary split through the stem."""
        if word in vocab:
            return [vocab[word]]
        if len(word) >= 5 and word[0] in "ובכלמהש" and word[0] in vocab and word[1:] in vocab:
            return [vocab[word[0]], vocab[word[1:]]]
        return tokenizer.encode(word, add_special_tokens=False)

    def grade(left: str, phrase: str, right: str) -> float:
        """Average log scores, hiding the rest of each split word to avoid spelling clues."""
        # The tokenizer may split even an abbreviation the model knows intact.
        ids = [token for word in phrase.split() for token in pieces(word)]
        if not ids or len(ids) > 12 or tokenizer.unk_token_id in ids:
            return float("-inf")
        before = tokenizer.encode(left, add_special_tokens=False)[-64:]
        after = tokenizer.encode(right, add_special_tokens=False)[:64]
        rows = [[tokenizer.cls_token_id, *before, *ids[:i], *([tokenizer.mask_token_id] * (len(ids) - i)),
                 *after, tokenizer.sep_token_id] for i in range(len(ids))]
        with torch.inference_mode():
            hidden = model.bert(input_ids=torch.tensor(rows)).last_hidden_state
            positions = [len(before) + 1 + i for i in range(len(ids))]
            logits = model.cls(hidden[range(len(ids)), positions])
            return float(logits.log_softmax(dim=-1)[range(len(ids)), ids].mean())

    propose = _acoustic_scorer(vocab, masked, tokenizer)
    spelling = _spelling_scorer(vocab, lambda left, right: int(masked(left, right).argmax()))
    return ContextScorer(suggest, propose, grade, lambda word: _homophones(word, vocab), spelling=spelling)


def acoustic_edits(texts: Sequence[str], index: int, propose: Scorer,
                   confirm: Callable[[int, int, str, str], bool],
                   existing: list[Correction]) -> list[Correction]:
    """Remove a suspected false pause only with independent speech evidence."""
    text = texts[index]
    result = []
    for match in _REVIEW.finditer(text):
        if any(match.start() < e.start + len(e.before) and match.end() > e.start for e in existing):
            continue
        pause = bool(match[1])
        position = match.start(2 if pause else 3)
        original = match[2] or match[3]
        radius = 1 if pause else 2
        left = " ".join([*texts[max(0, index - radius):index], text[:position]])
        right = " ".join([text[match.end():], *texts[index + 1:index + radius + 1]])
        candidate = propose(left, original, right)
        if candidate and confirm(index, position, original, candidate):
            after = " " + candidate if pause else candidate
            result.append(Correction(index, match.start(), match[0], after, "dictabert+audio"))
    return result


def _lexical_edits(index: int, text: str, following: str) -> list[Correction]:
    """Collect spelling and context rules before applying quotation precedence."""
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
    return edits


def proofread(texts: Sequence[str], scorer: Scorer | None = None, *,
              quotations: dict[int, list[Correction]] | None = None,
              confirm: Callable[[int, int, str, str], bool] | None = None) -> tuple[list[str], list[Correction]]:
    """Use adjacent ASR segments as context while keeping every source index."""
    changes = []
    revised = []
    for index, text in enumerate(texts):
        following = " ".join(texts[index + 1:index + 3])
        edits = _lexical_edits(index, text, following)
        references = (quotations or {}).get(index, [])
        if references:
            edits = [e for e in edits if not any(
                e.start < ref.start + len(ref.before) and e.start + len(e.before) > ref.start
                for ref in references)]
            edits.extend(references)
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
        if confirm is not None and isinstance(scorer, ContextScorer):
            edits.extend(acoustic_edits(texts, index, scorer.propose, confirm, edits))
        # Apply this to every source of edits, including multiword matches.
        # Only the audio consensus check can remove an unsupported negation.
        edits = [e for e in edits if e.method == "audio-consensus"
                 or _NEGATIONS.findall(e.before) == _NEGATIONS.findall(e.after)]
        edits.sort(key=lambda edit: edit.start)
        for edit in reversed(edits):
            text = text[:edit.start] + edit.after + text[edit.start + len(edit.before):]
        changes.extend(edits)
        revised.append(text)
    return revised, changes
