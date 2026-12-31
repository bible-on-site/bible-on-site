//! Decisions made from the pointed local qere before adding reader meteg.
//! The edition-specific projection and free-text analyzer never call this pass.
use super::aramaic;
use crate::word::*;

const HIRIQ: char = '\u{05b4}';
const PATAH: char = '\u{05b7}';

/// Keep all marks in their original order, changing only the vowel in question.
pub(crate) fn local_vowels(id: &str, word: String, linked: bool) -> String {
    if !word.contains([QAMATS, HIRIQ]) {
        return word;
    }
    let ls = letters(&word);
    let spelling = bare(&word);
    // The yod stands for the alef of the qere אֱלֹהִים. Do not supply a
    // missing vowel under the yod after a prefix (וְלֵיהוִה in Ps.68.21).
    let elohim = spelling == "יהוה" && ls[2].has(HIRIQ);
    let cymbals = id == "2Sam.6.5" && spelling == "ובצלצלים";
    let hebrew = !aramaic(id);
    let mut position = 0;
    word.chars()
        .map(|ch| {
            if consonant(ch) {
                position += 1;
            }
            match ch {
                SHEVA if elohim && position == 1 => HATAF_SEGOL,
                SEGOL if cymbals && position == 5 => SHEVA,
                QAMATS
                    if hebrew
                        && position > 0
                        && short_rule(&ls, position - 1, linked).is_some() =>
                {
                    QATAN
                }
                _ => ch,
            }
        })
        .collect()
}

// https://ykr.org.il/question/18748/ and https://ykr.org.il/question/5135/.
// Require evidence of an unstressed, closed syllable. A qamats followed
// by sheva alone cannot establish whether that same sheva is silent.
pub(super) fn short_rule(ls: &[Letter<'_>], i: usize, linked: bool) -> Option<&'static str> {
    let here = ls[i];
    let next = *ls.get(i + 1)?;
    if here.has(METEG)
        || here.sheva()
        || here.marks.contains(accent)
        || here
            .marks
            .chars()
            .filter(|m| ('\u{05b1}'..='\u{05bb}').contains(m) || *m == QATAN)
            .count()
            != 1
    {
        return None;
    }
    if next.has(SHEVA) && !next.has(NA) && !next.dot() && !next.vowel() {
        let third = *ls.get(i + 2)?;
        if third.sheva() || (third.begadkefat() && third.has(DOT)) {
            return Some("closed_by_silent_sheva");
        }
        if closed_stem(ls, i) {
            return Some("short_nominal_stem");
        }
    }
    // חָנֵּנִי and יְשָׁדֵּם are the geminated parallels cited in
    // https://ykr.org.il/question/11713/. A following dot by itself
    // is insufficient (e.g. בָּתִּים, or a shuruq).
    if next.dot()
        && matches!((here.base, next.base), ('ח', 'נ') | ('ש', 'ד') | ('ע', 'ז'))
        && i + 2 < ls.len()
    {
        return Some("short_geminated_stem");
    }
    if i + 2 != ls.len() || next.vowel() || next.sheva() || next.dot() || "אהוי".contains(next.base)
    {
        return None;
    }
    // https://ykr.org.il/question/18066/. Restrict this to כָּל־ and
    // its prepositions. A maqaf alone does not shorten e.g. הָעָם־.
    if linked && (here.base, next.base) == ('כ', 'ל') && kol_prefix(&ls[..i]) {
        return Some("kol_maqaf");
    }
    // וַיָּקָם and וַתָּשָׁב, with the stress on the first qamats.
    if i == 2
        && ls[0].base == 'ו'
        && ls[0].has(PATAH)
        && "יתנ".contains(ls[1].base)
        && ls[1].has(QAMATS)
        && ls[1].dot()
    {
        return Some("short_wayyiqtol");
    }
    None
}

fn kol_prefix(prefix: &[Letter<'_>]) -> bool {
    let prefix = match prefix {
        [vav, rest @ ..] if vav.base == 'ו' && (vav.sheva() || vav.shuruq()) => rest,
        _ => prefix,
    };
    match prefix {
        [] => true,
        [preposition] => {
            ("בכל".contains(preposition.base) && preposition.sheva())
                || (preposition.base == 'מ' && preposition.has(HIRIQ))
        }
        _ => false,
    }
}

// Closed noun stems and inflections. Exclude homographic verbs such as
// חָכְמוּ and קָדְשׁוּ with a final shuruq.
fn closed_stem(ls: &[Letter<'_>], i: usize) -> bool {
    // Jeroboam (Strong H3379) has a short second qamats. The first
    // syllable is part of his name rather than a separable prefix.
    if i > 0
        && ls[i - 1].base == 'י'
        && ls[i - 1].has(QAMATS)
        && ls[i..].iter().map(|l| l.base).eq("רבעם".chars())
    {
        return true;
    }
    // Allow noun prefixes but not a verbal prefix such as הִ in
    // בְּהִקָּדְשִׁי. The last four consonants alone spell קדשי.
    if !ls[..i]
        .iter()
        .all(|l| "ובכלמה".contains(l.base) && !(l.base == 'ה' && l.has(HIRIQ)))
    {
        return false;
    }
    let stem = &ls[i..];
    if stem.get(3).is_some_and(|l| l.shuruq()) {
        return false;
    }
    let spelling: String = stem.iter().map(|l| l.base).collect();
    match spelling.as_str() {
        // Distinguish the noun for food (Strong H402) from the verb
        // אָכְלָה and the suffixed infinitive מָלְכוֹ from מָלְכוּ.
        "אכלה" => i > 0 && ls[i - 1].base == 'ל' && ls[i - 1].sheva() && stem[2].has(QAMATS),
        "מלכו" => i > 0 && "בכל".contains(ls[i - 1].base) && stem[3].has('\u{05b9}'),
        "נכרי" | "נכריה" | "נכריות" | "חפשי" | "חפני" => stem[2].has(HIRIQ),
        "חכמה" | "חכמות" | "משזר" | "עמרי" | "קדקד" | "קדשו" => true,
        _ => ["אזנ", "מתנ", "חכמת", "קדשי", "קדשך", "קדשנ"]
            .iter()
            .any(|s| spelling.starts_with(s)),
    }
}
