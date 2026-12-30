//! Hebrew base letters are the addressable units. Combining order is never
//! used as an index, nor is the entire string normalized for storage.
pub const SHEVA: char = '\u{05b0}';
pub const HATAF_PATAH: char = '\u{05b2}';
pub const HATAF_QAMATS: char = '\u{05b3}';
pub const DOT: char = '\u{05bc}';
pub const NA: char = '\u{05c8}';
pub const HAZAK: char = '\u{05c9}';
pub const PASHTA: char = '\u{0599}';
pub const QADMA: char = '\u{05a8}';
pub const METEG: char = '\u{05bd}';
pub const QAMATS: char = '\u{05b8}';
pub const QATAN: char = '\u{05c7}';

pub fn consonant(c: char) -> bool {
    ('א'..='ת').contains(&c)
}

pub fn point(c: char) -> bool {
    matches!(
        c,
        '\u{05b0}'..=DOT | '\u{05c1}' | '\u{05c2}' | QATAN | NA | HAZAK
    )
}

pub fn accent(c: char) -> bool {
    ('\u{0591}'..='\u{05af}').contains(&c)
}

fn in_word(c: char) -> bool {
    consonant(c)
        || point(c)
        || accent(c)
        || matches!(
            c,
            METEG | '\u{05bf}' | '\u{05c4}' | '\u{05c5}' | '\u{034f}' | '\u{200d}' | '\u{200c}'
        )
}

/// Include separators as separate slices so the caller can round-trip text.
pub fn parts(text: &str) -> impl Iterator<Item = &str> {
    let mut rest = text;
    std::iter::from_fn(move || {
        let first = rest.chars().next()?;
        let end = rest
            .find(|c| in_word(c) != in_word(first))
            .unwrap_or(rest.len());
        let (part, tail) = rest.split_at(end);
        rest = tail;
        Some(part)
    })
}

pub fn bare(word: &str) -> String {
    word.chars().filter(|&c| consonant(c)).collect()
}

/// Reader spelling. Keep the original signs in the input and reference.
pub fn reader_vowels(word: String) -> String {
    if !word.contains([HATAF_PATAH, HATAF_QAMATS]) {
        return word;
    }
    let mut guttural = true;
    word.chars()
        .map(|c| {
            if consonant(c) {
                guttural = "אהחע".contains(c);
            }
            match c {
                HATAF_QAMATS if !guttural => QATAN,
                HATAF_PATAH if !guttural => SHEVA,
                _ => c,
            }
        })
        .collect()
}

#[derive(Clone, Copy)]
pub struct Letter<'a> {
    pub base: char,
    pub marks: &'a str,
}

impl Letter<'_> {
    pub fn has(self, mark: char) -> bool {
        self.marks.contains(mark)
    }

    pub fn sheva(self) -> bool {
        self.has(SHEVA) || self.has(NA)
    }

    pub fn dot(self) -> bool {
        self.has(DOT) || self.has(HAZAK)
    }

    pub fn vowel(self) -> bool {
        self.marks.contains([
            '\u{05b1}', '\u{05b2}', '\u{05b3}', '\u{05b4}', '\u{05b5}', '\u{05b6}', '\u{05b7}',
            QAMATS, '\u{05b9}', '\u{05ba}', '\u{05bb}', QATAN,
        ])
    }

    pub fn shuruq(self) -> bool {
        self.base == 'ו' && self.has(DOT) && !self.vowel() && !self.sheva()
    }

    pub fn begadkefat(self) -> bool {
        "בגדכפתךף".contains(self.base)
    }
}

pub fn letters(word: &str) -> Vec<Letter<'_>> {
    let mut starts = word.match_indices(consonant).peekable();
    let mut out = Vec::new();
    while let Some((start, base)) = starts.next() {
        let end = starts.peek().map_or(word.len(), |(i, _)| *i);
        out.push(Letter {
            base: base.chars().next().unwrap(),
            marks: &word[start + base.len()..end],
        });
    }
    out
}
