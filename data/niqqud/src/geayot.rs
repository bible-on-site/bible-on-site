//! Additional reading marks are applied after the stress, sheva and dot
//! decisions. A reader's meteg must not become evidence for those decisions.
use crate::{Finding, Kind, Reading, Word, word::*};

// A full holam can be written against the consonant or its following vav.
// Letteris also puts the stroke for a shuruq on the preceding consonant.
const HOLAM: char = '\u{05b9}';

fn vowel(at: usize, word: &[Letter<'_>]) -> Option<char> {
    let l = word[at];
    if let Some(v) = l
        .marks
        .chars()
        .find(|&c| matches!(c, '\u{05b0}'..='\u{05bb}' | QATAN))
    {
        return Some(v);
    }
    if l.shuruq() {
        return Some(DOT);
    }
    let next = word.get(at + 1)?;
    if next.base == 'ו' && next.has(HOLAM) {
        Some(HOLAM)
    } else {
        next.shuruq().then_some(DOT)
    }
}

fn compatible(i: usize, target: &[Letter<'_>], source: &[Letter<'_>]) -> bool {
    match (vowel(i, target), vowel(i, source)) {
        // In Letteris the dot of shin or sin can double as the holam,
        // e.g. יֽשְׁבֶיהָ against יֹשְׁבֶיהָ in Lev.25.10.
        (Some(HOLAM), None) => {
            source[i].has('\u{05c2}') || source.get(i + 1).is_some_and(|l| l.has('\u{05c1}'))
        }
        (Some(a), Some(b)) => a != QATAN && a == b,
        _ => false,
    }
}

fn competing_stroke(i: usize, target: &[Letter<'_>], source: &[Letter<'_>]) -> bool {
    // A following vowel letter can carry the accent of this syllable.
    let l = target[i];
    if !l.vowel()
        && !l.sheva()
        && !l.shuruq()
        && target.get(i + 1).is_some_and(|next| {
            next.base == 'ו'
                && (next.shuruq() || next.has(HOLAM))
                && (next.marks.contains(accent) || next.has(METEG))
        })
    {
        return true;
    }
    // Two editions putting a single stroke on neighboring letters are
    // evidence for alternate placements, not two successive stresses.
    (i.saturating_sub(1)..=(i + 1).min(target.len() - 1))
        .any(|j| target[j].has(METEG) && !source[j].has(METEG))
}

fn past_stress(earlier: &[Letter<'_>]) -> bool {
    // Initial telisha gedola, geresh muqdam and dehi are prepositive.
    earlier.iter().any(|l| {
        l.marks
            .chars()
            .any(|m| accent(m) && !matches!(m, '\u{05a0}' | '\u{059d}' | '\u{05ad}' | '\u{05af}'))
    })
}

fn supplement(word: &mut Word, witness: &str, last: bool) {
    if !witness.contains(METEG) {
        return;
    }
    let target = letters(&word.pointed);
    let source = letters(witness);
    // Meteg and silluq share U+05BD. In the final word require a shared
    // stress anchor. Reject even a trailing stroke after that anchor.
    let limit = if last {
        target
            .iter()
            .rposition(|l| l.has(METEG))
            .filter(|&i| source.iter().rposition(|l| l.has(METEG)) == Some(i))
            .unwrap_or(0)
    } else {
        source.len()
    };
    let has_name = bare(&word.pointed).ends_with("יהוה");
    let mut text = String::new();
    for (i, l) in target.iter().enumerate() {
        text.push(l.base);
        text.push_str(l.marks);
        if l.has(METEG) || l.marks.contains(accent) || (has_name && target.len() - i <= 4) {
            continue;
        }
        if i < limit
            && source[i].has(METEG)
            && !source[i].marks.contains(accent)
            && !past_stress(&target[..i])
            && !competing_stroke(i, &target, &source)
            && compatible(i, &target, &source)
            && (!l.sheva()
                || word
                    .findings
                    .iter()
                    .any(|f| f.letter == i + 1 && f.kind == Kind::ShevaNa))
        {
            text.push(METEG);
            word.findings
                .push(Finding::new(i + 1, Kind::MetegLetteris, "letteris"));
        }
    }
    if text != word.pointed {
        word.pointed = text;
        word.findings.sort_by_key(|f| f.letter);
    }
}

impl Reading {
    /// Enrich a complete verse using the secondary edition at the same
    /// coordinate. Never borrow letters, vowels or accents. A ketiv/qere
    /// discrepancy can leave a single unmatched word between two exact
    /// runs. Do not transfer across a change in word count or to that word.
    pub fn with_geayot(mut self, witness: &str) -> Self {
        let source: Vec<_> = parts(witness)
            .filter(|s| s.starts_with(consonant))
            .collect();
        let count = self.words.len();
        let matches = |s: &str, w: &Word| {
            s.chars()
                .filter(|&c| consonant(c))
                .eq(w.pointed.chars().filter(|&c| consonant(c)))
        };
        if source.len() != count
            || source
                .iter()
                .zip(&self.words)
                .filter(|(s, w)| !matches(s, w))
                .count()
                > 1
        {
            return self;
        }
        for (i, (w, text)) in self.words.iter_mut().zip(source).enumerate() {
            if matches(text, w) {
                supplement(w, text, i + 1 == count);
            }
        }
        let mut words = self.words.iter();
        self.pointed = parts(&self.pointed)
            .map(|part| {
                if part.starts_with(consonant) {
                    words.next().map_or(part, |w| w.pointed.as_str())
                } else {
                    part
                }
            })
            .collect();
        self
    }
}
