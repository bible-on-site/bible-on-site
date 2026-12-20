//! QA service: Phase 0 keyword retrieval over Tanah sources.
//!
//! The corpus covers every perush note in the generated static SQLite pack and
//! every public website article in the local MySQL database. Later semantic or
//! extractive phases can deepen retrieval after this thin vertical slice is correct.

use actix_web::{App, HttpServer, web};
use tracing::info;

mod config;
mod pipeline;
mod routes;

use config::{bind_address, db_url, perushim_catalog_path, perushim_notes_path};
use pipeline::ingest;

#[actix_web::main]
async fn main() -> anyhow::Result<()> {
    if dotenvy::from_filename(".dev.env").is_err() {
        dotenvy::dotenv().ok();
    }
    let log_filter = tracing_subscriber::EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info"));
    tracing_subscriber::fmt().with_env_filter(log_filter).init();

    let pool = sqlx::mysql::MySqlPoolOptions::new()
        .max_connections(8)
        .connect(&db_url())
        .await?;
    info!("Connected to MySQL");

    let notes_path = perushim_notes_path();
    let catalog_path = perushim_catalog_path();
    let (perushim, articles) = tokio::try_join!(
        ingest::load_perush_chunks(&notes_path, &catalog_path),
        ingest::load_article_chunks(&pool),
    )?;
    info!("Loaded {} perush chunks", perushim.len());
    info!("Loaded {} article chunks", articles.len());

    let mut chunks: Vec<ingest::Chunk> = perushim;
    chunks.extend(articles);
    info!("Total {} chunks", chunks.len());

    let chunks = web::Data::new(chunks);
    let bind = bind_address();
    info!("Listening on http://{bind}");

    HttpServer::new(move || {
        App::new()
            .app_data(chunks.clone())
            // A longest valid request (500 chars plus every perek id) is far
            // below this bound; larger bodies never reach request processing.
            .app_data(web::JsonConfig::default().limit(16 * 1024))
            .route("/health/ready", web::get().to(routes::health::ready))
            .route("/ask", web::post().to(routes::ask::ask))
            .route("/debug/stats", web::get().to(routes::debug::stats))
    })
    .bind(&bind)?
    .run()
    .await?;

    Ok(())
}
