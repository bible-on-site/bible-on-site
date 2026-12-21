//! SURFACE: Format retrieved source chunks with citation metadata.

use serde::Serialize;

use crate::pipeline::ingest::Chunk;
use crate::pipeline::retrieve::ScoredChunk;

#[derive(Debug, Serialize)]
pub struct AnswerSource {
    #[serde(rename = "type")]
    pub source_type: String,
    pub name: String,
    pub author: String,
    #[serde(rename = "perekId")]
    pub perek_id: i32,
    #[serde(rename = "articleId", skip_serializing_if = "Option::is_none")]
    pub article_id: Option<i32>,
    #[serde(rename = "perushSlug", skip_serializing_if = "Option::is_none")]
    pub perush_slug: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pasuk: Option<i16>,
    #[serde(rename = "noteIdx", skip_serializing_if = "Option::is_none")]
    pub note_idx: Option<i16>,
}

#[derive(Debug, Serialize)]
pub struct Answer {
    /// The matched source text. Phase 0 surfaces the source verbatim instead
    /// of pretending keyword retrieval can extract a narrower answer span.
    pub text: String,
    /// Retrieval confidence (matched distinct question terms / total terms).
    pub confidence: f64,
    pub source: AnswerSource,
    /// Full surrounding context. In Phase 0 this is the same note/article
    /// chunk as `text`; later extractive phases can make these diverge.
    pub context: String,
}

#[derive(Debug, Serialize)]
pub struct AskResponse {
    pub answers: Vec<Answer>,
    #[serde(rename = "noAnswer")]
    pub no_answer: bool,
}

fn source_from_chunk(c: &Chunk) -> AnswerSource {
    let name = c
        .article_name
        .clone()
        .or(c.perush_name.clone())
        .unwrap_or_default();
    AnswerSource {
        source_type: c.source_type.clone(),
        name,
        author: c.author.clone(),
        perek_id: c.perek_id,
        article_id: c.article_id,
        perush_slug: c.perush_name.clone(),
        pasuk: c.pasuk,
        note_idx: c.note_idx,
    }
}

pub fn surface(retrieved: &[ScoredChunk]) -> AskResponse {
    let answers: Vec<Answer> = retrieved
        .iter()
        .map(|hit| Answer {
            text: hit.chunk.text.clone(),
            confidence: hit.score,
            source: source_from_chunk(&hit.chunk),
            context: hit.chunk.text.clone(),
        })
        .collect();

    let no_answer = answers.is_empty();
    AskResponse { answers, no_answer }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn perush_chunk() -> Chunk {
        Chunk {
            source_type: "perush".into(),
            perek_id: 5,
            search_text: "context body".into(),
            text: "context body".into(),
            author: "רש\"י".into(),
            perush_id: Some(23),
            perush_name: Some("rashi".into()),
            pasuk: Some(3),
            note_idx: Some(1),
            article_id: None,
            article_name: None,
        }
    }

    fn article_chunk() -> Chunk {
        Chunk {
            source_type: "article".into(),
            perek_id: 9,
            search_text: "article body".into(),
            text: "article body".into(),
            author: "הרב כהן".into(),
            perush_id: None,
            perush_name: None,
            pasuk: None,
            note_idx: None,
            article_id: Some(77),
            article_name: Some("מאמר לדוגמא".into()),
        }
    }

    fn hit(chunk: Chunk, score: f64) -> ScoredChunk {
        ScoredChunk { chunk, score }
    }

    #[test]
    fn empty_input_marks_no_answer() {
        let res = surface(&[]);
        assert!(res.no_answer);
        assert!(res.answers.is_empty());
    }

    #[test]
    fn maps_source_text_retrieval_score_and_context() {
        let res = surface(&[hit(perush_chunk(), 0.7)]);
        assert!(!res.no_answer);
        assert_eq!(res.answers.len(), 1);
        let answer = &res.answers[0];
        assert_eq!(answer.text, "context body");
        assert_eq!(answer.confidence, 0.7);
        assert_eq!(answer.context, "context body");
    }

    #[test]
    fn perush_source_carries_pasuk_and_note_idx() {
        let res = surface(&[hit(perush_chunk(), 0.5)]);
        let src = &res.answers[0].source;
        assert_eq!(src.source_type, "perush");
        assert_eq!(src.name, "rashi");
        assert_eq!(src.author, "רש\"י");
        assert_eq!(src.pasuk, Some(3));
        assert_eq!(src.note_idx, Some(1));
        assert_eq!(src.perush_slug.as_deref(), Some("rashi"));
        assert_eq!(src.article_id, None);
    }

    #[test]
    fn article_source_prefers_article_name() {
        let res = surface(&[hit(article_chunk(), 0.5)]);
        let src = &res.answers[0].source;
        assert_eq!(src.source_type, "article");
        assert_eq!(src.name, "מאמר לדוגמא");
        assert_eq!(src.article_id, Some(77));
        assert_eq!(src.perush_slug, None);
        assert_eq!(src.pasuk, None);
    }

    #[test]
    fn serializes_camel_case_field_names() {
        let res = surface(&[hit(perush_chunk(), 0.5)]);
        let json = serde_json::to_value(&res).unwrap();
        let src = &json["answers"][0]["source"];
        assert!(src.get("perekId").is_some());
        assert!(src.get("perushSlug").is_some());
        assert!(src.get("noteIdx").is_some());
        assert_eq!(json["noAnswer"], false);
        assert!(src.get("articleId").is_none());
    }
}
