//! POST /ask — Phase 0 retrieval pipeline: Retrieve → Surface.

use actix_web::web::{Data, Json};
use serde::Deserialize;
use tracing::info;

use crate::pipeline::ingest::Chunk;
use crate::pipeline::{retrieve, surface};

#[derive(Debug, Deserialize)]
pub struct AskBody {
    pub question: String,
    #[serde(rename = "perekIds")]
    pub perek_ids: Option<Vec<i32>>,
}

const MAX_QUESTION_CHARS: usize = 500;
const MAX_PEREK_IDS: usize = 929;
const MAX_PEREK_ID: i32 = 929;
const MAX_ANSWERS: usize = 5;

pub async fn ask(chunks: Data<Vec<Chunk>>, body: Json<AskBody>) -> actix_web::HttpResponse {
    if chunks.is_empty() {
        return actix_web::HttpResponse::ServiceUnavailable()
            .json(serde_json::json!({"error": "empty corpus"}));
    }
    let question = body.question.trim();
    if question.is_empty() {
        return actix_web::HttpResponse::BadRequest()
            .json(serde_json::json!({"error": "empty question"}));
    }
    if question.chars().count() > MAX_QUESTION_CHARS {
        return actix_web::HttpResponse::BadRequest()
            .json(serde_json::json!({"error": "question too long"}));
    }
    let perek_id_count = body.perek_ids.as_ref().map_or(0, Vec::len);
    if perek_id_count > MAX_PEREK_IDS {
        return actix_web::HttpResponse::BadRequest()
            .json(serde_json::json!({"error": "too many perek ids"}));
    }
    if body
        .perek_ids
        .as_deref()
        .unwrap_or_default()
        .iter()
        .any(|id| *id <= 0 || *id > MAX_PEREK_ID)
    {
        return actix_web::HttpResponse::BadRequest()
            .json(serde_json::json!({"error": "invalid perek id"}));
    }
    // Never log the question itself: readers may type personal details, and
    // operators only need the shape of the request.
    info!(
        question_len = question.len(),
        perek_id_count,
        total_chunks = chunks.len(),
        "ASK"
    );

    let retrieved = retrieve::retrieve(
        chunks.get_ref(),
        body.perek_ids.as_deref(),
        question,
        MAX_ANSWERS,
    );
    if retrieved.is_empty() {
        info!("RETRIEVE: 0 results");
    } else {
        let scores: Vec<f64> = retrieved.iter().map(|hit| hit.score).collect();
        info!(count = retrieved.len(), ?scores, "RETRIEVE results");
    }

    let response = surface::surface(&retrieved);
    info!(
        answers = response.answers.len(),
        no_answer = response.no_answer,
        "ASK response"
    );
    actix_web::HttpResponse::Ok().json(response)
}

#[cfg(test)]
mod tests {
    use actix_web::http::StatusCode;

    use super::*;

    fn chunk(text: &str) -> Chunk {
        Chunk {
            source_type: "perush".into(),
            perek_id: 1,
            search_text: crate::pipeline::normalize::normalize_search_text(text),
            text: text.into(),
            author: "author".into(),
            perush_id: Some(1),
            perush_name: Some("perush".into()),
            pasuk: Some(1),
            note_idx: Some(0),
            article_id: None,
            article_name: None,
        }
    }

    fn body(question: &str) -> Json<AskBody> {
        Json(AskBody {
            question: question.into(),
            perek_ids: None,
        })
    }

    #[actix_web::test]
    async fn empty_corpus_is_service_unavailable() {
        let response = ask(Data::new(vec![]), body("משה")).await;
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    #[actix_web::test]
    async fn empty_question_is_bad_request() {
        let response = ask(Data::new(vec![chunk("משה")]), body("   ")).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[actix_web::test]
    async fn overlong_question_is_bad_request() {
        let response = ask(Data::new(vec![chunk("משה")]), body(&"א".repeat(501))).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[actix_web::test]
    async fn invalid_perek_id_is_bad_request() {
        let response = ask(
            Data::new(vec![chunk("משה דבר")]),
            Json(AskBody {
                question: "משה".into(),
                perek_ids: Some(vec![0]),
            }),
        )
        .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[actix_web::test]
    async fn meaningful_keyword_question_is_ok() {
        let response = ask(Data::new(vec![chunk("משה דבר")]), body("משה דבר")).await;
        assert_eq!(response.status(), StatusCode::OK);
    }
}
