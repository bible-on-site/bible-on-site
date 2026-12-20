//! Shared search normalization for query terms and corpus chunks.

/// Strip Hebrew niqqud/taamim and lowercase the searchable text. Hebrew
/// punctuation such as maqaf, paseq, and sof pasuk stays in place so tokenization
/// still sees a word boundary instead of joining unrelated words. The original
/// chunk remains unchanged for display; this representation exists only for
/// retrieval equality between pointed and unpointed writing.
pub fn normalize_search_text(text: &str) -> String {
    text.chars()
        .filter(|c| {
            !matches!(
                *c,
                '\u{0591}'..='\u{05BD}'
                    | '\u{05BF}'
                    | '\u{05C1}'..='\u{05C2}'
                    | '\u{05C4}'..='\u{05C5}'
                    | '\u{05C7}'
            )
        })
        .collect::<String>()
        .to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_hebrew_marks_and_lowercases_latin() {
        assert_eq!(normalize_search_text("וַיְעָצַנִי AbC"), "ויעצני abc");
    }

    #[test]
    fn preserves_hebrew_punctuation_as_word_separators() {
        assert_eq!(normalize_search_text("ויהי־כן"), "ויהי־כן");
    }
}
