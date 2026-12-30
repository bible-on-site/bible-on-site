//! Project Letteris's tab-separated letteris.utf8_txt to Sefaria OSIS keys.
//! Book numbers follow benemanuel/letteris's booksnames.txt, not Tanakh order.

use std::collections::BTreeMap;

use anyhow::{Context, Result, ensure};

use crate::word::consonant;

const BOOKS: [&str; 39] = [
    "Gen", "Exod", "Lev", "Num", "Deut", "Josh", "Judg", "Ruth", "1Sam", "2Sam", "1Kgs", "2Kgs",
    "1Chr", "2Chr", "Ezra", "Neh", "Esth", "Job", "Ps", "Prov", "Eccl", "Song", "Isa", "Jer",
    "Lam", "Ezek", "Dan", "Hos", "Joel", "Amos", "Obad", "Jonah", "Mic", "Nah", "Hab", "Zeph",
    "Hag", "Zech", "Mal",
];

fn reading(text: &str) -> Result<String> {
    let (body, _) = text.split_once('׃').context("missing sof pasuq")?;
    // Masorah circles and bidi controls are not accents. A section marker
    // between words is a boundary, including the older Yiddish ligatures.
    let body = body.replace(['\u{05af}', '\u{200e}', '\u{200f}'], "");
    let text = body
        .split(|c: char| c.is_whitespace() || ('\u{05f0}'..='\u{05f2}').contains(&c))
        .filter(|part| !matches!(*part, "" | "פ" | "ס"))
        .collect::<Vec<_>>()
        .join(" ");
    ensure!(text.chars().any(consonant), "empty Hebrew reading");
    Ok(format!("{text}׃"))
}

/// Parse the pinned Letteris edition. Keep the original order of combining
/// marks and let the calling reader decide which points may be transferred.
pub fn parse(input: &str) -> Result<BTreeMap<String, String>> {
    let mut readings = BTreeMap::new();
    let mut insert = |key: String, value: String| -> Result<()> {
        ensure!(
            readings.insert(key.clone(), value).is_none(),
            "duplicate {key}"
        );
        Ok(())
    };
    for (i, line) in input.trim_start_matches('\u{feff}').lines().enumerate() {
        if line.is_empty() || line.starts_with('#') || line.starts_with("\"Edited updated ") {
            continue;
        }
        let row = i + 1;
        let fields: Vec<_> = line.split('\t').collect();
        ensure!(
            fields.len() == 6 && fields[3].is_empty(),
            "bad Letteris row {row}"
        );
        let book = fields[0]
            .strip_suffix('O')
            .and_then(|n| n.parse::<usize>().ok())
            .and_then(|n| n.checked_sub(1))
            .and_then(|n| BOOKS.get(n).copied())
            .with_context(|| format!("bad book at row {row}"))?;
        let chapter = fields[1].parse::<u16>()?;
        let verse = fields[2].parse::<u16>()?;
        ensure!(
            (1..=150).contains(&chapter) && (1..=176).contains(&verse),
            "bad reference at row {row}"
        );
        let (chapter, verse) = match (book, chapter, verse) {
            // Multiple cantillation systems and an extra verse in Nehemiah.
            ("Exod", 20, 13..=16) | ("Deut", 5, 17) | ("Neh", 7, 68) => continue,
            ("Exod", 20, 17..) => (20, verse - 3),
            ("Josh", 21, 36..) => (21, verse + 2),
            ("1Sam", 23, 29) => (24, 1),
            ("Jer", 30, 25) => (31, 1),
            ("1Sam", 24, _) | ("Jer", 31, _) | ("1Chr", 12, 5..) => (chapter, verse + 1),
            ("Neh", 7, 69..) => (7, verse - 1),
            _ => (chapter, verse),
        };
        let id = format!("{book}.{chapter}.{verse}");
        let text = reading(fields[5]).with_context(|| format!("reading {id}"))?;
        if id == "1Chr.12.4" {
            // וְעַל־הַשְּׁלשִׁ֑ים is the fifth space-delimited unit.
            let (offset, _) = text.match_indices(' ').nth(4).context("short 1Chr.12.4")?;
            insert(id, text[..offset].to_owned())?;
            insert("1Chr.12.5".into(), text[offset + 1..].to_owned())?;
        } else {
            insert(id, text)?;
        }
    }
    if let Some(prefix) = readings.remove("Num.25.19") {
        let rest = readings.get_mut("Num.26.1").context("missing Num.26.1")?;
        *rest = format!("{} {rest}", prefix.trim_end_matches('׃'));
    }
    ensure!(!readings.is_empty(), "empty Letteris input");
    Ok(readings)
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn keeps_geayot_and_word_boundaries_without_section_labels() {
        let text = "#columns\n\"Edited updated  28-Dec-2025 \" \n\
            03O\t25\t3\t\t34730\tוְאָֽסַפְתָּ֖ אֶת־תְּבֽוּאָתָֽהּ׃֯ פ\n\
            02O\t20\t17\t\t10\tרֵעֶ֑ךָ ס לֹֽא־תַחְמֹ֞ד׃\n\
            20O\t13\t20\t\t20\tוְרֹעֶ֖הױכְסִילִ֣ים יֵרֹֽועַ׃";
        let verses = parse(text).unwrap();
        assert_eq!(verses["Lev.25.3"], "וְאָֽסַפְתָּ֖ אֶת־תְּבֽוּאָתָֽהּ׃");
        assert_eq!(verses["Exod.20.14"], "רֵעֶ֑ךָ לֹֽא־תַחְמֹ֞ד׃");
        assert_eq!(verses["Prov.13.20"], "וְרֹעֶ֖ה כְסִילִ֣ים יֵרֹֽועַ׃");
    }

    #[test]
    fn handles_combined_and_split_verses_without_inventing_silluq() {
        let verses = parse(
            "04O\t25\t19\t\t10\tוַיְהִ֖י אַֽחֲרֵ֣י הַמַּגֵּפָ֑ה׃֯ פ\n\
            04O\t26\t1\t\t20\tוַיֹּ֤אמֶר לֵאמֹֽר׃\n\
            13O\t12\t4\t\t30\tוְיִשְׁמַעְיָ֧ה הַגִּבְעֹונִ֛י גִּבֹּ֥ור בַּשְּׁלשִׁ֖ים וְעַל־הַשְּׁלשִׁ֑ים וְיִרְמְיָ֤ה הַגְּדֵֽרָתִֽי׃\n\
            13O\t12\t5\t\t40\tאלעוזי׃",
        )
        .unwrap();
        assert_eq!(verses.len(), 4);
        assert_eq!(verses["Num.26.1"], "וַיְהִ֖י אַֽחֲרֵ֣י הַמַּגֵּפָ֑ה וַיֹּ֤אמֶר לֵאמֹֽר׃");
        assert!(verses["1Chr.12.4"].ends_with("וְעַל־הַשְּׁלשִׁ֑ים"));
        assert_eq!(verses["1Chr.12.5"], "וְיִרְמְיָ֤ה הַגְּדֵֽרָתִֽי׃");
        assert_eq!(verses["1Chr.12.6"], "אלעוזי׃");
    }

    #[test]
    fn follows_site_numbering_and_skips_unmatched_readings() {
        let verses = parse(
            "02O\t20\t13\t\t10\tלֹ֥א תִּרְצָֽח׃\n\
            05O\t5\t17\t\t20\tלֹא תִּרְצָח׃ ס וְלֹא תִּנְאָף׃\n\
            06O\t21\t36\t\t30\tוממטה גד׃\n\
            09O\t23\t29\t\t40\tוַיַּ֥עַל דָּוִ֖ד׃\n\
            09O\t24\t1\t\t50\tויהי׃\n\
            16O\t7\t68\t\t60\tסוסיהם׃\n\
            16O\t7\t69\t\t70\tגמלים׃\n\
            24O\t30\t25\t\t80\t֯בָּעֵ֤ת הַהִיא֙׃\n\
            24O\t31\t1\t\t90\tכה אמר׃",
        )
        .unwrap();
        assert_eq!(verses.len(), 6);
        assert_eq!(verses["Josh.21.38"], "וממטה גד׃");
        assert_eq!(verses["1Sam.24.1"], "וַיַּ֥עַל דָּוִ֖ד׃");
        assert_eq!(verses["1Sam.24.2"], "ויהי׃");
        assert_eq!(verses["Neh.7.68"], "גמלים׃");
        assert_eq!(verses["Jer.31.1"], "בָּעֵ֤ת הַהִיא֙׃");
        assert_eq!(verses["Jer.31.2"], "כה אמר׃");
    }

    #[test]
    fn rejects_malformed_rows_and_duplicates() {
        let row = "01O\t1\t1\t\t10\tבְּרֵאשִׁ֖ית׃";
        assert!(parse(&format!("{row}\n{row}")).is_err());
        for invalid in ["", "01O", "00O\t1\t1\t\t10\tא׃", "01O\t1\t1\t\t10\t׃"] {
            assert!(parse(invalid).is_err());
        }
    }
}
