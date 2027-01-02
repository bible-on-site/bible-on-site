mod local;

use crate::word::*;
pub(crate) use local::local_vowels;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    ShevaNa,
    ShevaNah,
    ShevaUnresolved,
    DageshKal,
    DageshHazak,
    DotUnresolved,
    Shuruq,
    Mappiq,
    Qadma,
    QadmaUnresolved,
    Metiga,
    PashtaMilra,
    PashtaMilel,
    PashtaEcho,
    PashtaUnresolved,
    QamatsQatan,
    MetegLetteris,
}

use Kind::*;

/// One-based base-letter position within an atom (one side of a maqaf).
#[derive(Debug, Serialize)]
pub struct Finding {
    pub letter: usize,
    pub kind: Kind,
    pub rule: &'static str,
    /// Apply to the whole base and its marks in a separately shaped
    /// cluster of the legacy display string, never to stored Hebrew.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub legacy_split_feature: Option<&'static str>,
}

impl Finding {
    pub(crate) fn new(letter: usize, kind: Kind, rule: &'static str) -> Self {
        let legacy_split_feature = match kind {
            ShevaNa => Some("ss04"),
            DageshHazak => Some("ss05"),
            PashtaMilel | PashtaEcho => Some("ss06"),
            _ => None,
        };
        Self {
            letter,
            kind,
            rule,
            legacy_split_feature,
        }
    }
}

type Verdict = (Kind, &'static str);

pub const MAZUZ_SHORT: &str = "https://ykr.org.il/question/11713/";
const MAZUZ_MOBILE: &str = "https://ykr.org.il/question/1595/";

// Exact OSIS + spelling + zero-based position. These precede source defaults
// and the general rules, including the rule about repeated consonants.
pub fn mazuz(id: &str, word: &str) -> Option<(usize, Kind)> {
    match (id, word) {
        ("Song.7.3", "שררך") | ("Ps.9.14", "חננני") => Some((1, ShevaNah)),
        ("Jer.5.6", "ישדדם") | ("Jer.49.28", "ושדדו") => Some((2, ShevaNah)),
        ("Exod.18.20", "ילכו") | ("Exod.18.21", "שנאי") => Some((1, ShevaNa)),
        ("Num.1.18", "ויתילדו") => Some((4, ShevaNa)),
        _ => None,
    }
}

fn aramaic(id: &str) -> bool {
    // Include transition verses, which contain more than one language.
    let mut parts = id.split('.');
    let book = parts.next();
    let number = |s: Option<&str>| s.and_then(|s| s.parse::<usize>().ok()).unwrap_or(0);
    let coordinate = (number(parts.next()), number(parts.next()));
    match book {
        Some("Dan") => ((2, 4)..(8, 1)).contains(&coordinate),
        Some("Ezra") => {
            ((4, 8)..=(6, 18)).contains(&coordinate) || ((7, 12)..=(7, 26)).contains(&coordinate)
        }
        _ => matches!(id, "Jer.10.11" | "Gen.31.47"),
    }
}

pub struct Context<'a> {
    pub id: &'a str,
    pub previous: &'a str,
    pub separator: &'a str,
    pub ending: &'a str,
    pub metiga: bool,
    pub referenced: bool,
}

struct Atom<'a> {
    ctx: &'a Context<'a>,
    spelling: String,
    letters: Vec<Letter<'a>>,
    source: &'a str,
}

impl Atom<'_> {
    // The input and reference have identical consonants by construction.
    // Only segment the source when the mark occurs in the word.
    fn source_has(&self, i: usize, mark: char) -> bool {
        self.source.contains(mark) && letters(self.source)[i].has(mark)
    }

    fn initial_dot(&self) -> Verdict {
        let ctx = self.ctx;
        let prev = letters(ctx.previous);
        let Some(last) = prev.last() else {
            return (DageshKal, "initial_begadkefat");
        };
        // A preceding open syllable can give a strong initial dot even on
        // begadkefat. Restrict positive calls to established environments.
        let ends_open = last.base == 'ה' && !last.dot() && !last.vowel() && !last.sheva();
        if !ctx.separator.chars().all(|c| c == '־' || c.is_whitespace()) {
            return (DageshKal, "after_break");
        }
        let short_ending = prev.len() >= 2
            && ends_open
            && prev[prev.len() - 2]
                .marks
                .contains([QAMATS, '\u{05b7}', '\u{05b6}']);
        let open_qamats = last.has(QAMATS) && !last.marks.contains(accent);
        if short_ending && ctx.separator.contains('־') {
            return (DageshHazak, "dahiq");
        }
        if (short_ending || open_qamats)
            && ctx.previous.contains('\u{05a5}')
            && (open_qamats || !prev[prev.len() - 2].marks.contains(accent))
        {
            return (DageshHazak, "ati_merahiq");
        }
        if (short_ending || open_qamats)
            && ctx
                .previous
                .contains(['\u{05a3}', '\u{05a4}', '\u{05a7}', '\u{05a8}'])
        {
            return (DotUnresolved, "possible_conjunctive_gemination");
        }
        (DageshKal, "initial_begadkefat")
    }

    fn dot(&self, i: usize) -> Verdict {
        let l = self.letters[i];
        let next = self.letters.get(i + 1);
        if l.has(HAZAK) {
            return (DageshHazak, "explicit_hazak");
        }
        if l.shuruq() {
            if next.is_some_and(|n| n.shuruq() || (n.base == 'ו' && n.has('\u{05b9}'))) {
                return if i > 0 && self.letters[i - 1].has('\u{05b7}') {
                    (DageshHazak, "geminated_vav_before_mater")
                } else {
                    (DotUnresolved, "successive_vav_dots")
                };
            }
            return (Shuruq, "vav_vowel");
        }
        if l.base == 'ה' && next.is_none() {
            return (Mappiq, "final_he");
        }
        if "אהחע".contains(l.base) {
            return (DotUnresolved, "exceptional_guttural");
        }
        if !l.begadkefat() {
            return (DageshHazak, "outside_begadkefat");
        }
        if i == 0 {
            return self.initial_dot();
        }
        let prev = self.letters[i - 1];
        if prev.sheva() {
            // Use the same verdict as the displayed sheva, including
            // pausal שְׁתָּיִם and initial שְׁתֵּי.
            return match self.sheva(i - 1).0 {
                ShevaNah => (DageshKal, "after_silent_sheva"),
                ShevaNa => (DotUnresolved, "after_mobile_sheva"),
                _ => (DotUnresolved, "after_uncertain_sheva"),
            };
        }
        if next.is_none() && l.sheva() && matches!(self.spelling.as_str(), "את" | "ואת") {
            return (DageshKal, "https://ykr.org.il/question/5648/");
        }
        if prev.vowel() || prev.shuruq() {
            return (DageshHazak, "after_vowel");
        }
        (DotUnresolved, "unpointed_predecessor")
    }

    fn stressed(&self, i: usize) -> bool {
        let here = self.letters[i];
        if here.has(QADMA) && (self.ctx.metiga || here.sheva()) {
            return false;
        }
        // Meteg and silluq share a code point. Ambiguous multiple marks
        // should not be resolved simply by picking the last one.
        if here.has(METEG) && self.ctx.ending.contains('׃') {
            return self.letters.iter().filter(|l| l.has(METEG)).count() == 1;
        }
        let pashta_pair = here.marks.contains([PASHTA, QADMA])
            && self.letters.last().is_some_and(|l| l.has(PASHTA));
        if !pashta_pair
            && self.letters[i + 1..]
                .iter()
                .any(|l| l.marks.contains(accent))
        {
            return false;
        }
        here.marks.chars().any(|c| {
            accent(c)
                && !matches!(
                    c,
                    '\u{0592}'
                        | '\u{0598}'
                        | '\u{059a}'
                        | '\u{059d}'
                        | '\u{05af}'
                        | '\u{05a0}'
                        | '\u{05a9}'
                        | '\u{05ad}'
                        | '\u{05ae}'
                )
        })
    }

    // A small set of common forms whose first vowel is demonstrably long.
    // Compare the noun יָד and the perfect קָטְלוּ / קָטְלָה. The suffix
    // alone cannot distinguish such verbs from nouns with a short vowel.
    fn long_qamats(&self, i: usize) -> bool {
        let stem = &self.letters[i..];
        let spelling: String = stem.iter().map(|l| l.base).collect();
        match spelling.as_str() {
            "ידך" | "היתה" | "ילדה" | "יצאה" | "שבתה" | "אמרה" | "מלאה" | "נפלה" | "עשתה" => {
                stem[2].has(QAMATS)
            }
            "מלאו" | "ירדו" | "עמדו" | "עזבו" | "אמרו" | "ידעו" | "שמעו" | "נתנו" | "הלכו"
            | "יצאו" | "ישבו" | "נפלו" | "עברו" | "יכלו" | "לקחו" | "שמרו" | "אכלו" | "קראו"
            | "חטאו" => stem.last().is_some_and(|l| l.shuruq()),
            _ => false,
        }
    }

    fn sheva(&self, i: usize) -> Verdict {
        let l = self.letters[i];
        if let Some((at, kind)) = mazuz(self.ctx.id, &self.spelling)
            && i == at
        {
            return (
                kind,
                if kind == ShevaNa {
                    MAZUZ_MOBILE
                } else {
                    MAZUZ_SHORT
                },
            );
        }
        if l.has(NA) {
            return (ShevaNa, "explicit_na");
        }
        if l.vowel() || self.spelling.ends_with("יהוה") {
            return (ShevaUnresolved, "multiple_readings");
        }
        if self.source_has(i, HATAF_SEGOL) {
            return (ShevaNa, "non_guttural_hataf_segol");
        }
        let Some(next) = self.letters.get(i + 1) else {
            return (ShevaNah, "word_final");
        };
        if i == 0 {
            return (ShevaNa, "word_initial");
        }
        if next.base == 'א' && i + 2 == self.letters.len() && !next.vowel() && !next.sheva() {
            return (ShevaNah, "before_quiescent_alef");
        }
        if next.sheva() {
            return (ShevaNah, "first_of_pair");
        }
        if l.dot() {
            return (ShevaNa, "pointed_with_dagesh");
        }
        let prev = self.letters[i - 1];
        if prev.sheva() {
            return (ShevaNa, "second_medial");
        }
        if next.begadkefat() && next.has(DOT) {
            return (ShevaNah, "before_kal");
        }
        if self.stressed(i - 1) {
            return (ShevaNah, "after_stress");
        }
        // An initial shuruq gives the same silent reading whether its
        // vertical stroke is a meteg or a silluq. Keep the twin-letter rule.
        if i == 1 && prev.shuruq() && l.base != next.base {
            return (ShevaNah, "initial_shuruq");
        }
        if prev.has(METEG) && self.ctx.ending.contains('׃') {
            return (ShevaUnresolved, "ambiguous_silluq");
        }
        if l.base == next.base {
            return (ShevaNa, "repeated_consonant");
        }
        if prev
            .marks
            .contains(['\u{05b4}', '\u{05b6}', '\u{05b7}', '\u{05bb}', QATAN])
        {
            return (ShevaNah, "short_vowel");
        }
        let mater = i >= 2
            && !prev.vowel()
            && !prev.dot()
            && match prev.base {
                'י' => self.letters[i - 2].marks.contains(['\u{05b4}', '\u{05b5}']),
                'א' => self.letters[i - 2]
                    .marks
                    .contains(['\u{05b9}', '\u{05b5}', QAMATS]),
                _ => false,
            };
        if mater && self.stressed(i - 2) {
            return (ShevaNah, "after_stress");
        }
        if prev.has(QAMATS) && !self.ctx.referenced {
            if !self.ctx.id.is_empty() && !aramaic(self.ctx.id) {
                // A local hataf on a non-guttural is positive evidence of a
                // mobile reading after qamats, e.g. בָּרֲכוּ (Neh.9.5).
                if self.source_has(i, HATAF_PATAH) {
                    return (ShevaNa, "local_hataf_patah_after_qamats");
                }
                if prev.has(METEG)
                    && self.letters[i + 1..]
                        .iter()
                        .any(|l| l.marks.contains(accent))
                {
                    return (ShevaNa, "long_qamats_with_meteg");
                }
                if self.long_qamats(i - 1) {
                    return (ShevaNa, "long_qamats_stem");
                }
            }
            return (ShevaUnresolved, "ambiguous_qamats");
        }
        if !aramaic(self.ctx.id)
            && (mater
                || prev.shuruq()
                || prev
                    .marks
                    .contains(['\u{05b5}', QAMATS, '\u{05b9}', '\u{05ba}']))
        {
            return (ShevaNa, "long_vowel");
        }
        (ShevaUnresolved, "uncertain_vowel")
    }

    fn pashta(&self, out: &mut Vec<Finding>) {
        let positions = |mark| {
            self.letters
                .iter()
                .enumerate()
                .flat_map(move |(i, l)| l.marks.matches(mark).map(move |_| i + 1))
                .collect::<Vec<_>>()
        };
        let p = positions(PASHTA);
        let q = positions(QADMA);
        let mut add = |letter, kind, rule| out.push(Finding::new(letter, kind, rule));
        if p.is_empty() {
            for i in q {
                if self.ctx.metiga {
                    add(i, Metiga, "before_zaqef_qatan");
                } else if self.letters[i - 1].sheva() {
                    add(i, QadmaUnresolved, "qadma_on_sheva");
                } else {
                    add(i, Qadma, "qadma");
                }
            }
            return;
        }
        // In the combined Decalogue the two signs on ויום are two
        // alternative melodies, not two syllables in one melody.
        if matches!(self.ctx.id, "Exod.20.10" | "Deut.5.14")
            && self.spelling == "ויום"
            && !q.is_empty()
        {
            add(p[0], PashtaUnresolved, "combined_cantillation");
            return;
        }
        match (p.as_slice(), q.as_slice()) {
            ([end], []) if *end == self.letters.len() => add(*end, PashtaMilra, "postpositive"),
            ([first, end], []) | ([end], [first]) if *end == self.letters.len() && first < end => {
                add(*first, PashtaMilel, "stress");
                add(*end, PashtaEcho, "postpositive");
            }
            _ => {
                for i in p {
                    add(i, PashtaUnresolved, "irregular_pashta");
                }
            }
        }
    }
}

pub fn analyze(ctx: &Context<'_>, word: &str, source: &str) -> Vec<Finding> {
    let atom = Atom {
        ctx,
        spelling: bare(word),
        letters: letters(word),
        source,
    };
    let mut out = vec![];
    for (i, l) in atom.letters.iter().enumerate() {
        let mut add = |(kind, rule)| out.push(Finding::new(i + 1, kind, rule));
        if l.sheva() {
            add(atom.sheva(i));
        }
        if l.dot() {
            add(atom.dot(i));
        }
        if l.has(QATAN) {
            let ruled = mazuz(ctx.id, &atom.spelling) == Some((i + 1, ShevaNah));
            let rule = if ruled {
                MAZUZ_SHORT
            } else if atom.source_has(i, HATAF_QAMATS) {
                "non_guttural_hataf_qamats"
            } else if !ctx.referenced && atom.source_has(i, QAMATS) {
                local::short_rule(&atom.letters, i, ctx.ending == "־")
                    .unwrap_or("local_qamats_qatan")
            } else {
                "explicit_qatan"
            };
            add((QamatsQatan, rule));
        }
    }
    atom.pashta(&mut out);
    out.sort_by_key(|f| f.letter);
    out
}
