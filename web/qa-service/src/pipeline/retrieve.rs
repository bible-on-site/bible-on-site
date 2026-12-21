//! RETRIEVE: Filter by perek ids and rank by Phase 0 keyword matching.
//!
//! This is intentionally local and dependency-free: distinct meaningful
//! question terms are matched as substrings of each chunk. Semantic retrieval
//! is later-phase work and must not make the first slice depend on model files.

use std::collections::HashSet;

use crate::pipeline::ingest::Chunk;
use crate::pipeline::normalize::normalize_search_text;

/// High-frequency question/function words that otherwise dominate Hebrew
/// keyword retrieval without identifying the requested content.
const QUESTION_STOP_WORDS: &[&str] = &[
    "מה", "ממה", "איך", "כיצד", "מדוע", "למה", "האם", "מי", "איזה", "איזו", "אילו", "של", "על",
    "את", "אל", "כי", "הוא", "היא", "הם", "הן", "זה", "זאת", "גם", "אם", "או", "כן", "לא",
];

/// Split a Hebrew/mixed question into distinct searchable terms. Hebrew and
/// Latin letters and digits count as word characters; punctuation, cantillation
/// spacing, gershayim, and question marks are separators. Single-character
/// terms are usually Hebrew prefixes (ב, ה, ו) and are too noisy to search.
fn tokenize(question: &str) -> Vec<String> {
    // Hebrew niqqud/teamim are combining marks rather than alphanumeric
    // characters. Normalize exactly like the indexed chunk representation so
    // pointed and unpointed spellings compare in the same space.
    let normalized = normalize_search_text(question);
    let mut seen = HashSet::new();
    normalized
        .split(|c: char| !c.is_alphanumeric())
        .map(str::trim)
        .filter(|term| term.chars().count() > 1)
        .map(str::to_string)
        .filter(|term| !QUESTION_STOP_WORDS.contains(&term.as_str()))
        .filter(|term| seen.insert(term.clone()))
        .collect()
}

fn score_chunk(chunk: &Chunk, terms: &[String]) -> usize {
    terms
        .iter()
        .filter(|term| chunk.search_text.contains(term.as_str()))
        .count()
}

/// A chunk together with its keyword-match score (matched_terms / total_terms).
#[derive(Clone, Debug)]
pub struct ScoredChunk {
    pub chunk: Chunk,
    /// 0.0–1.0 ratio of distinct query terms found in this chunk's text.
    pub score: f64,
}

/// Retrieve chunks filtered by an optional set of perek ids, ranked by keyword
/// match. `None` searches the whole loaded corpus. Zero-score chunks and
/// questions with no meaningful search terms produce no answers rather than
/// arbitrary corpus prefixes.
pub fn retrieve(
    chunks: &[Chunk],
    perek_ids: Option<&[i32]>,
    question: &str,
    top_k: usize,
) -> Vec<ScoredChunk> {
    let terms = tokenize(question);
    if terms.is_empty() || top_k == 0 {
        return Vec::new();
    }

    let total = terms.len() as f64;
    let mut scored: Vec<(usize, &Chunk)> = chunks
        .iter()
        .filter(|chunk| match perek_ids {
            None => true,
            Some(ids) => ids.contains(&chunk.perek_id),
        })
        .map(|chunk| (score_chunk(chunk, &terms), chunk))
        .filter(|(score, _)| *score > 0)
        .collect();
    scored.sort_by_key(|(score, _)| std::cmp::Reverse(*score));
    scored
        .into_iter()
        .take(top_k)
        .map(|(raw, chunk)| ScoredChunk {
            chunk: chunk.clone(),
            score: raw as f64 / total,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chunk(perek_id: i32, text: &str) -> Chunk {
        Chunk {
            source_type: "perush".into(),
            perek_id,
            search_text: normalize_search_text(text),
            text: text.into(),
            author: "author".into(),
            perush_id: None,
            perush_name: None,
            pasuk: None,
            note_idx: None,
            article_id: None,
            article_name: None,
        }
    }

    #[test]
    fn tokenizes_hebrew_and_latin_terms_without_duplicates() {
        assert_eq!(
            tokenize("מה נאמר? נאמר, Alpha alpha; בראשית"),
            vec!["נאמר", "alpha", "בראשית"]
        );
    }

    #[test]
    fn drops_question_stop_words_and_single_character_prefixes() {
        assert!(tokenize("מה של ה ו ?").is_empty());
    }

    #[test]
    fn ranks_by_matched_distinct_term_ratio() {
        let chunks = vec![
            chunk(1, "אין התשובה כאן"),
            chunk(1, "משה דבר"),
            chunk(1, "משה דבר סיני"),
        ];
        let hits = retrieve(&chunks, None, "משה דבר סיני", 10);
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].score, 1.0);
        assert_eq!(hits[0].chunk.text, "משה דבר סיני");
        assert_eq!(hits[1].score, 2.0 / 3.0);
        assert_eq!(hits[1].chunk.text, "משה דבר");
    }

    #[test]
    fn excludes_zero_score_chunks() {
        let chunks = vec![chunk(1, "unrelated"), chunk(1, "משה כאן")];
        let hits = retrieve(&chunks, None, "משה", 10);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].chunk.text, "משה כאן");
    }

    #[test]
    fn filters_by_perek_ids() {
        let chunks = vec![chunk(1, "משה"), chunk(7, "משה"), chunk(3, "משה")];
        let hits = retrieve(&chunks, Some(&[7]), "משה", 10);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].chunk.perek_id, 7);
    }

    #[test]
    fn truncates_to_top_k_in_rank_order() {
        let chunks = vec![
            chunk(1, "אחת"),
            chunk(1, "אחת שתיים"),
            chunk(1, "אחת שתיים שלוש"),
        ];
        let hits = retrieve(&chunks, None, "אחת שתיים שלוש", 2);
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].score, 1.0);
        assert_eq!(hits[1].score, 2.0 / 3.0);
    }

    #[test]
    fn pointed_hebrew_terms_match_the_unpointed_corpus_form() {
        let chunks = vec![chunk(1, "משה דבר")];
        let hits = retrieve(&chunks, None, "מֹשֶׁה דָּבָר", 10);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].score, 1.0);
    }

    #[test]
    fn unpointed_and_pointed_questions_match_pointed_source_text() {
        let chunks = vec![chunk(1, "הנה וַיְעָצַנִי בלילה")];
        for question in ["ויעצני", "וַיְעָצַנִי"] {
            let hits = retrieve(&chunks, None, question, 10);
            assert_eq!(hits.len(), 1, "question {question} must match");
            assert_eq!(hits[0].score, 1.0);
            assert_eq!(hits[0].chunk.text, "הנה וַיְעָצַנִי בלילה");
        }
    }

    #[test]
    fn latin_query_case_matches_the_normalized_source_representation() {
        let chunks = vec![chunk(1, "The Alpha Text")];
        for question in ["alpha", "ALPHA", "Alpha"] {
            let hits = retrieve(&chunks, None, question, 10);
            assert_eq!(hits.len(), 1, "question {question} must match");
        }
    }

    #[test]
    fn maqaf_remains_a_word_boundary_instead_of_joining_false_matches() {
        let chunks = vec![chunk(1, "ויהי־כן")];
        assert!(retrieve(&chunks, None, "היכן", 10).is_empty());
        assert_eq!(retrieve(&chunks, None, "ויהי", 10).len(), 1);
    }

    #[test]
    fn returns_empty_for_stop_word_only_or_empty_questions() {
        let chunks = vec![chunk(1, "מה של")];
        assert!(retrieve(&chunks, None, "מה של", 10).is_empty());
        assert!(retrieve(&chunks, None, "   ", 10).is_empty());
    }
}
