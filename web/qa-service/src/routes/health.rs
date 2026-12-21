//! GET /health/ready — readiness for local and ECS.

use actix_web::{HttpResponse, web::Data};

use crate::pipeline::ingest::Chunk;

pub async fn ready(chunks: Data<Vec<Chunk>>) -> HttpResponse {
    if chunks.is_empty() {
        HttpResponse::ServiceUnavailable().body("empty corpus")
    } else {
        HttpResponse::Ok().body("ok")
    }
}
