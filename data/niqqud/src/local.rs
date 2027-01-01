//! Reading conventions for the local qri. Apply only to the displayed copy.
//! Never infer a second melody or move a stress based on sheva alone.
use crate::word::*;

pub(crate) fn marks(id: &str, mut word: String) -> String {
    // The two Decalogue melodies coexist in the base. A CGJ keeps the
    // silluq from reordering across its preceding accent under NFD.
    if id.starts_with("Exod.20.") || id.starts_with("Deut.5.") {
        if matches!(id, "Exod.20.10" | "Deut.5.14") && word == "וְי֙וֹם֙" {
            return word.replacen(PASHTA, "֨", 1);
        }
        if word.contains(METEG) {
            let mut prior_accent = false;
            let mut ordered = String::new();
            for c in word.chars() {
                if c == METEG && prior_accent {
                    ordered.push('\u{034f}');
                }
                ordered.push(c);
                prior_accent = accent(c);
            }
            word = ordered;
        }
    }
    // Keep the hataf and its stroke together without requesting a joined form.
    if word.contains('\u{200d}') {
        word = word.replace("\u{200d}ֽ", "ֽ");
    }
    // Complete the holam in both conventional name readings, including
    // forms with a prefix. The local vav's vowel selects the reading.
    if word.contains("הו") && bare(&word).ends_with("יהוה") {
        let group = letters(&word);
        let vav = group[group.len() - 2];
        if vav.marks.contains([QAMATS, '\u{05b4}']) {
            word = word.replace("הו", "הֹו");
        }
    }
    match (id, word.as_str()) {
        // Nazir 23a puts the extraordinary dot over the middle vav.
        ("Gen.19.33", "וּבְקׄוּמָֽהּ") => "וּבְקוּׄמָֽהּ".into(),
        // Minhat Shai on Ps.27.13, first account: above and below throughout.
        ("Ps.27.13", "לׅׄוּלֵׅׄ֗אׅׄ") => "לׅׄוּׅׄלֵׅ֗ׄאׅׄ".into(),
        // Qadma on the stressed syllable before the feminine plural ending.
        ("Ezek.13.19", "וַתְּחַלֶּלְ֨נָה") => "וַתְּחַלֶּ֨לְנָה".into(),
        // Medial mark on a stressed vowel, with no postpositive.
        ("Ezra.3.11", "תְרוּעָ֙ה") => "תְרוּעָ֨ה".into(),
        // The segolate retains its first-syllable stress before the echo.
        ("2Chr.27.7", "וְיֶתֶר֙") => "וְיֶ֙תֶר֙".into(),
        // A single etnahta already marks the disjunction. These two words
        // have an extraneous trailing stroke in the local transcription.
        ("Jer.15.18", "אֲנוּשָׁ֑ה֙") | ("Jer.27.13", "וּבַדָּ֑בֶר֙") => {
            word.pop();
            word
        }
        _ => word,
    }
}

#[cfg(test)]
mod tests {
    use super::marks;

    #[test]
    fn decalogue_meteg_ordering_leaves_unmarked_words_unchanged() {
        assert_eq!(marks("Exod.20.13", "תִּֿרְצָֽ֖ח".into()), "תִּֿרְצָ֖\u{034f}ֽח");
        for (id, word) in [("Exod.20.13", "תִּֿרְצָ֖ח"), ("Deut.5.6", "עֲבָדִ֑ים")]
        {
            assert_eq!(marks(id, word.into()), word);
        }
    }

    #[test]
    fn only_the_conventional_name_vowels_select_a_holam_reading() {
        assert_eq!(marks("Gen.1.1", "לַיהוָֽה".into()), "לַיהֹוָֽה");
        assert_eq!(marks("Gen.1.1", "יהוה".into()), "יהוה");
    }
}
