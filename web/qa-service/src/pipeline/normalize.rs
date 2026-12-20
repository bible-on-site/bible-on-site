//! Shared search normalization for query terms and corpus chunks.

/// Strip Hebrew niqqud/taamim and lowercase the searchable text. The original
/// chunk remains unchanged for display; this representation exists only for
/// retrieval equality between pointed and unpointed writing.
pub fn normalize_search_text(text: &str) -> String {
    text.chars()
        .filter(|c| !matches!(*c, '֑'..='ׇ'))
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
}
