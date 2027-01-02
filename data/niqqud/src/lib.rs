//! Offline, reviewable Hebrew pointing. Text and display projections never
//! write back to the source corpus or change its segment coordinates.
pub mod corpus;
mod geayot;
pub mod letteris;
mod local;
pub mod mam;
mod rules;
mod word;

use rules::{Context, mazuz};
pub use rules::{Finding, Kind};
use serde::Serialize;
use word::*;

#[derive(Debug, Serialize)]
pub struct Word {
    /// One-based within the input, counting maqaf-separated atoms separately.
    pub index: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub segment: Option<usize>,
    pub original: String,
    pub pointed: String,
    pub findings: Vec<Finding>,
}

#[derive(Debug, Serialize)]
pub struct Reading {
    pub pointed: String,
    pub words: Vec<Word>,
}

/// Older shaping engines need ss04/ss05 per annotated base and its marks.
/// Unicode18 replaces the two points directly. Both projections move the
/// medial stress mark to U+05A8. Al Heperek uses the final U+0599 to
/// distinguish this from standalone qadma within a shaping run.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Display {
    Legacy,
    Unicode18,
}

impl Finding {
    /// Per-letter OpenType switch for a continuous legacy shaping run.
    /// Al Heperek handles a pashta pair contextually when it can see both.
    pub fn feature(&self) -> Option<&'static str> {
        self.legacy_split_feature.filter(|tag| *tag != "ss06")
    }
}

impl Reading {
    pub fn display(&self, mode: Display) -> String {
        let mut index = 0;
        let mut result = String::new();
        for part in parts(&self.pointed) {
            if part.starts_with(consonant) {
                result.push_str(&self.words[index].display(mode));
                index += 1;
            } else {
                result.push_str(part);
            }
        }
        result
    }
}

impl Word {
    pub fn display(&self, mode: Display) -> String {
        let mut letter = 0;
        self.pointed
            .chars()
            .map(|c| {
                if consonant(c) {
                    letter += 1;
                }
                let is = |kind| {
                    self.findings
                        .iter()
                        .any(|f| f.letter == letter && f.kind == kind)
                };
                match c {
                    PASHTA if is(Kind::PashtaMilel) => QADMA,
                    SHEVA if mode == Display::Unicode18 && is(Kind::ShevaNa) => NA,
                    DOT if mode == Display::Unicode18 && is(Kind::DageshHazak) => HAZAK,
                    NA if mode == Display::Legacy => SHEVA,
                    HAZAK if mode == Display::Legacy => DOT,
                    _ => c,
                }
            })
            .collect()
    }
}

/// Analyze already pointed text, including punctuation and maqaf compounds.
pub fn analyze(text: &str) -> Reading {
    process("", text, None, &[]).expect("no reference to mismatch")
}

/// Point an exact verse from an independent reading. Refuse the whole
/// transfer on a different consonant, added word or changed word boundary.
pub fn point(id: &str, text: &str, reference: &str) -> anyhow::Result<Reading> {
    process(id, text, Some(reference), &[])
}

/// Retain the canonical raw segment numbers even when ktiv or breaks intervene.
pub fn audit(verse: &corpus::Verse, reference: Option<&str>) -> anyhow::Result<Reading> {
    let mut text = String::new();
    let mut indices = vec![];
    for (segment, value) in &verse.segments {
        if !text.is_empty() && !text.ends_with('־') {
            text.push(' ');
        }
        text.push_str(value);
        indices.extend(
            parts(value)
                .filter(|p| p.starts_with(consonant))
                .map(|_| *segment),
        );
    }
    process(&verse.id, &text, reference, &indices)
}

struct Boundaries<'a> {
    before: &'a str,
    after: &'a str,
}

// A maqaf can place the zaqef qatan in a later atom, as in Gen.41.12.
fn metiga(words: &[Word], boundaries: &[Boundaries<'_>]) -> bool {
    if !words[0].pointed.contains(QADMA) {
        return false;
    }
    let joined = boundaries.iter().take_while(|b| b.after == "־").count();
    words
        .iter()
        .take(1 + joined)
        .flat_map(|word| word.pointed.chars())
        .filter(|&c| accent(c))
        .eq([QADMA, '\u{0594}'])
}

fn process(
    id: &str,
    text: &str,
    reference: Option<&str>,
    segments: &[usize],
) -> anyhow::Result<Reading> {
    let targets: Vec<_> = parts(text).collect();
    let source_parts: Vec<_> = parts(reference.unwrap_or_default()).collect();
    let sources: Vec<_> = source_parts
        .iter()
        .enumerate()
        .filter(|(_, p)| p.starts_with(consonant))
        .collect();
    if reference.is_some() {
        anyhow::ensure!(
            !sources.is_empty()
                && targets
                    .iter()
                    .filter(|p| p.starts_with(consonant))
                    .map(|p| bare(p))
                    .eq(sources.iter().map(|(_, p)| bare(p))),
            "{id}: mismatched Hebrew spelling or word boundaries"
        );
    }
    let mut boundaries = Vec::new();
    let mut words: Vec<Word> = Vec::new();
    let mut result = String::new();
    for (i, &original) in targets.iter().enumerate() {
        if !original.starts_with(consonant) {
            result.push_str(original);
            continue;
        }
        let index = words.len();
        let source = sources.get(index);
        // A plain transcription can omit maqaf and sof pasuq. Consult the
        // reading for stress context while keeping the input punctuation.
        let (context, pos) = match source {
            Some((j, _)) if original.chars().all(consonant) => (&source_parts, *j),
            _ => (&targets, i),
        };
        let after = context.get(pos + 1).copied().unwrap_or("");
        boundaries.push(Boundaries {
            before: if pos > 0 { context[pos - 1] } else { "" },
            after,
        });
        let linked =
            after == "־" || source.is_some_and(|(j, _)| source_parts.get(j + 1) == Some(&"־"));
        let pointed = reader_vowels(project(
            id,
            original,
            source.map(|(_, word)| **word),
            linked,
        ));
        let pointed = if reference.is_none() && !id.is_empty() {
            rules::local_vowels(id, local::marks(id, pointed), linked)
        } else {
            pointed
        };
        result.push_str(&pointed);
        words.push(Word {
            index: index + 1,
            segment: segments.get(index).copied(),
            original: original.to_owned(),
            pointed,
            findings: Vec::new(),
        });
    }
    // In a partly pointed compound the next word may receive its accents
    // from either edition. Inspect the actual reading after projection.
    for (i, boundary) in boundaries.iter().enumerate() {
        let ctx = Context {
            id,
            previous: if i > 0 { &words[i - 1].pointed } else { "" },
            separator: boundary.before,
            ending: boundary.after,
            metiga: metiga(&words[i..], &boundaries[i..]),
            referenced: reference.is_some(),
        };
        let vowels = sources
            .get(i)
            .map_or(words[i].original.as_str(), |(_, w)| **w);
        words[i].findings = rules::analyze(&ctx, &words[i].pointed, vowels);
    }
    Ok(Reading {
        pointed: result,
        words,
    })
}

fn points(marks: &str, select: impl Fn(char) -> bool) -> Vec<char> {
    let mut v: Vec<_> = marks.chars().filter(|&c| select(c)).collect();
    v.sort_unstable();
    v
}

fn project(id: &str, word: &str, source: Option<&str>, linked: bool) -> String {
    let spelling = bare(word);
    let short = mazuz(id, &spelling).filter(|(_, kind)| *kind == Kind::ShevaNah);
    // A bare word takes the reference accents too. For existing readings
    // retain non-vowel marks (including meteg, masoretic dots and joiners).
    let bare_input = spelling == word;
    let reference = source.unwrap_or(word);
    // Jer.15.18 and Jer.27.13 have a stray postpositive after etnahta.
    // Remove it only when the rest of the word matches the reading exactly.
    let extra_pashta = word.strip_suffix(PASHTA) == Some(reference)
        && reference.chars().filter(|&c| accent(c)).eq(['\u{0591}']);
    if (word == reference || extra_pashta) && short.is_none() {
        return reference.to_owned();
    }
    // Restore a missing stress copy, or correct a non-final pashta
    // to qadma (Ezra.3.11). Never splice two different melodies.
    let simple = |s: &str| s.chars().all(|c| !accent(c) || matches!(c, PASHTA | QADMA));
    let pashta = (word.contains(PASHTA) || reference.contains(PASHTA))
        && reference.contains([PASHTA, QADMA])
        && simple(word)
        && simple(reference);
    let input = letters(word);
    let target = letters(reference);
    // 2Chr.6.16 and Ezek.13.19. Move only a sole qadma stranded on
    // a projected sheva, to the vowel explicitly marked by the reference.
    let lone_qadma = |s: &str| s.chars().filter(|&c| accent(c)).eq([QADMA]);
    let move_qadma = !linked
        && lone_qadma(word)
        && lone_qadma(reference)
        && input
            .iter()
            .zip(&target)
            .any(|(l, r)| l.has(QADMA) && r.sheva())
        && target
            .iter()
            .any(|r| r.has(QADMA) && !r.sheva() && (r.vowel() || r.shuruq()));
    let select =
        |c| word::point(c) || (pashta && matches!(c, PASHTA | QADMA)) || (move_qadma && c == QADMA);
    let mut projected = String::new();
    for (i, (l, r)) in input.into_iter().zip(target).enumerate() {
        projected.push(l.base);
        let mut marks = if bare_input {
            r.marks.to_owned()
        } else if points(l.marks, select) == points(r.marks, select) {
            l.marks.to_owned()
        } else {
            r.marks
                .chars()
                .filter(|&c| select(c))
                .chain(l.marks.chars().filter(|&c| !select(c)))
                .collect()
        };
        if short.is_some_and(|(at, _)| i + 1 == at) {
            marks = marks.replace(QAMATS, &QATAN.to_string());
        }
        projected.push_str(&marks);
    }
    projected
}
