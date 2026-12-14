use std::{
    env, io,
    net::TcpListener,
    sync::{
        Arc, LazyLock,
        atomic::{AtomicBool, Ordering},
    },
};

use actix_web::guard;
use actix_web::middleware::Compress;
use actix_web::{App, HttpResponse, HttpServer, dev::Server, web};
use anyhow::Error;
use serde::Serialize;
use tracing_actix_web::TracingLogger;

use crate::providers::Database;
use crate::services::article_search::{self, ArticleSearchIndex};
use crate::services::dedications_service::ensure_expiry_snapshot_schema;

use super::access_gate::{AccessGate, gate_middleware};
use super::profile::Profile;
use super::schema_builder::{build_schema, graphql_playground, graphql_request};
use tokio::time::Duration;

/// `HOST`/`PORT` resolution for the listen socket — unset or unparseable
/// values fall back to the local defaults rather than failing startup.
fn bind_addr(get: impl Fn(&str) -> Option<String>) -> String {
    let host = get("HOST").unwrap_or_else(|| "127.0.0.1".to_string());
    let port = get("PORT")
        .unwrap_or_else(|| "3003".to_string())
        .parse::<u16>()
        .unwrap_or(3003);
    format!("{host}:{port}")
}

pub struct ActixApp {
    server: Server,
    shutdown_signal: Arc<AtomicBool>,
}

impl ActixApp {
    pub async fn new() -> Result<Self, Error> {
        // Resolve the environment once: env-file selection and the dev-tooling
        // route policy share one explicit profile so they cannot diverge.
        let profile = Profile::resolve();
        // Explicit launch configuration (CI, containers, local DB overrides) takes precedence.
        profile.load_env_file();

        let listener = TcpListener::bind(bind_addr(|name| env::var(name).ok()))?;
        let port = listener.local_addr().unwrap().port();
        let db: Database = Database::new().await?;
        // MySQL DDL implicitly commits; provision these tables outside any
        // dedication write transaction. The admin worker can also create them.
        if let Err(error) = ensure_expiry_snapshot_schema(db.get_connection()).await {
            tracing::error!(%error, "dedication expiry tracking tables unavailable");
        }
        // Derived article-search index: loads its persisted snapshot, then a
        // background worker keeps it in sync with tanah_article via the queue
        // table and periodic hash reconcile.
        let article_index = ArticleSearchIndex::new(db.clone());
        tokio::spawn(article_search::run_worker(article_index.clone()));
        // Access-gate configuration resolves once at startup: a bad
        // `API_REQUIRE_SIGNATURE=enforce` deployment fails here, not as a
        // silent lockout discovered through traffic.
        let access_gate = AccessGate::resolve()?;
        let shutdown_signal = Arc::new(AtomicBool::new(false));
        let server = HttpServer::new({
            let shutdown_signal = shutdown_signal.clone();
            let article_index = article_index.clone();
            move || {
                App::new()
                    .wrap(Compress::default())
                    .wrap(TracingLogger::default())
                    .configure(Self::build_app_config(
                        &db,
                        &article_index,
                        shutdown_signal.clone(),
                        &profile,
                        &access_gate,
                    ))
            }
        })
        .listen(listener)?
        .run();
        tracing::info!("Server running on port {}", port);
        Ok(Self {
            server,
            shutdown_signal,
        })
    }

    pub async fn start_server(self) -> Result<(), io::Error> {
        let shutdown_signal = self.shutdown_signal.clone();
        let handle = self.server.handle();
        // Poll the shutdown flag and stop the server when it's true.
        tokio::spawn(async move {
            loop {
                if shutdown_signal.load(Ordering::SeqCst) {
                    handle.stop(true).await;
                    break;
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        });
        self.server.await
    }

    /// `profile` is the single resolved environment: development tooling is
    /// registered only when it explicitly allows it, so production and any
    /// unrecognized configuration expose nothing extra.
    /// `access_gate` is the resolved #3066 access gate — one shared
    /// `web::Data` keeps the nonce cache coherent across workers.
    pub fn build_app_config(
        db: &Database,
        article_index: &ArticleSearchIndex,
        shutdown_signal: Arc<AtomicBool>,
        profile: &Profile,
        access_gate: &AccessGate,
    ) -> impl Fn(&mut web::ServiceConfig) {
        let db = db.clone();
        let article_index = article_index.clone();
        let dev_tools = profile.dev_tools_enabled();
        let access_gate = access_gate.clone();
        move |cfg: &mut web::ServiceConfig| {
            // Keep unmatched requests on a uniform non-disclosing 404:
            // actix-web's built-in default answers 405 + Allow when a path
            // matches but its method guard rejects, which would reveal that
            // a resource exists at the path (e.g. POST-only GraphQL root).
            cfg.default_service(web::to(|| async { HttpResponse::NotFound().finish() }))
                .app_data(web::Data::new(build_schema(&db, &article_index)))
                .app_data(web::Data::new(article_index.clone()))
                .app_data(web::Data::new(access_gate.clone()))
                // The gate wraps only the GraphQL POST endpoint — health,
                // readiness and (dev-profile) tooling stay reachable.
                .service(
                    web::resource("/")
                        .guard(guard::Post())
                        .wrap(actix_web::middleware::from_fn(gate_middleware))
                        .to(graphql_request),
                )
                .service(
                    web::resource("/health")
                        .guard(guard::Any(guard::Get()).or(guard::Head()))
                        .to(health_check),
                )
                .service(
                    web::resource("/health/ready")
                        .guard(guard::Any(guard::Get()).or(guard::Head()))
                        .to(readiness_check),
                );

            // Development tooling exists only for an explicit dev/test
            // profile. Without the GET "/" resource the root stays a POST-only
            // GraphQL endpoint, and the shutdown control route stays
            // unregistered — both yield the same non-disclosing 404.
            if dev_tools {
                cfg.service(
                    web::resource("/")
                        .guard(guard::Get())
                        .to(graphql_playground),
                )
                .service(web::resource("/api/shutdown").guard(guard::Post()).to({
                    let shutdown_signal = shutdown_signal.clone();
                    move || {
                        let shutdown_signal = shutdown_signal.clone();
                        async move {
                            tokio::spawn(async move {
                                // Optionally add a small timeout here if needed.
                                tokio::time::sleep(Duration::from_secs(1)).await;
                                shutdown_signal.store(true, Ordering::SeqCst);
                            });
                            "Shutting down..."
                        }
                    }
                }));
            }
        }
    }
}

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    version: &'static str,
}

// An opaque process marker lets deployment checks distinguish old and new
// instances of the same release without exposing AWS metadata or changing JSON.
const HEALTH_INSTANCE_HEADER: &str = "x-tanahpedia-instance";
static HEALTH_INSTANCE: LazyLock<String> = LazyLock::new(|| uuid::Uuid::new_v4().to_string());

/// GET/HEAD /health — returns API status and version (embedded at compile time).
/// Used by ECS health checks and for version introspection.
async fn health_check() -> HttpResponse {
    HttpResponse::Ok()
        .insert_header((HEALTH_INSTANCE_HEADER, HEALTH_INSTANCE.as_str()))
        .json(HealthResponse {
            status: "ok",
            version: env!("CARGO_PKG_VERSION"),
        })
}

/// Dependency readiness is separate from the stable liveness/version contract.
async fn readiness_check(index: web::Data<ArticleSearchIndex>) -> HttpResponse {
    let ready = index.is_ready().await;
    let mut response = if ready {
        HttpResponse::Ok()
    } else {
        HttpResponse::ServiceUnavailable()
    };
    response
        .insert_header((HEALTH_INSTANCE_HEADER, HEALTH_INSTANCE.as_str()))
        .json(HealthResponse {
            status: if ready { "ready" } else { "not_ready" },
            version: env!("CARGO_PKG_VERSION"),
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use actix_web::{
        App,
        body::to_bytes,
        http::{Method, StatusCode, header},
        test,
    };
    use sea_orm::{DatabaseBackend, MockDatabase};

    fn mock_database() -> Database {
        Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<entities::article::Model, Vec<entities::article::Model>, _>(
                    [vec![]],
                )
                .into_connection(),
        )
    }

    /// Explicit non-production profile — preserves the test-harness contract
    /// (dev tooling registered) without touching process env.
    fn test_profile() -> Profile {
        Profile::from_name(Some("test"))
    }

    /// Observe-mode gate with no keys — the access contract these tests
    /// exercise is "everything passes through", identical to a gateless app.
    fn test_gate() -> AccessGate {
        AccessGate::for_test(crate::startup::access_gate::GateMode::Observe, &[], 300)
    }

    #[actix_web::test]
    async fn bind_addr_prefers_env_and_falls_back_to_local_defaults() {
        let with = |pairs: &[(&str, &str)]| {
            bind_addr(|name| {
                pairs
                    .iter()
                    .find(|(key, _)| *key == name)
                    .map(|(_, value)| value.to_string())
            })
        };
        assert_eq!(with(&[]), "127.0.0.1:3003");
        assert_eq!(
            with(&[("HOST", "0.0.0.0"), ("PORT", "8080")]),
            "0.0.0.0:8080"
        );
        // An unparseable port keeps the default rather than panicking.
        assert_eq!(with(&[("PORT", "not-a-port")]), "127.0.0.1:3003");
    }

    #[actix_web::test]
    async fn readiness_route_requires_initialized_live_worker_and_preserves_liveness() {
        use crate::services::article_search::{lsa, store};
        use sea_orm::{MockExecResult, Value};
        use std::collections::BTreeMap;
        let model = lsa::LsaModel::train(Vec::new(), Vec::new(), &[]);
        let row = |pairs: Vec<(&str, Value)>| -> BTreeMap<String, Value> {
            pairs
                .into_iter()
                .map(|(key, value)| (key.to_owned(), value))
                .collect()
        };
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_exec_results(vec![
                    MockExecResult {
                        last_insert_id: 0,
                        rows_affected: 1
                    };
                    3
                ])
                .append_query_results([
                    vec![row(vec![
                        ("schema_version", store::SCHEMA_VERSION.into()),
                        ("model_epoch", 1_i32.into()),
                        ("doc_count", 0_i32.into()),
                        ("model", lsa::serialize_model(&model).into()),
                    ])],
                    vec![],
                    vec![row(vec![("ready", 1_i32.into())])],
                    vec![row(vec![("ready", 1_i32.into())])],
                ])
                .into_connection(),
        );
        let index = ArticleSearchIndex::new(db.clone());
        let app = test::init_service(App::new().configure(ActixApp::build_app_config(
            &db,
            &index,
            Arc::new(AtomicBool::new(false)),
            &test_profile(),
            &test_gate(),
        )))
        .await;
        let response = test::call_service(
            &app,
            test::TestRequest::get().uri("/health/ready").to_request(),
        )
        .await;
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let body = to_bytes(response.into_body())
            .await
            .expect("readiness body");
        assert_eq!(
            std::str::from_utf8(&body).expect("UTF8"),
            format!(
                r#"{{"status":"not_ready","version":"{}"}}"#,
                env!("CARGO_PKG_VERSION")
            )
        );
        let worker = tokio::spawn(article_search::run_worker(index));
        for _ in 0..8 {
            tokio::task::yield_now().await;
        }
        for method in [Method::GET, Method::HEAD] {
            let response = test::call_service(
                &app,
                test::TestRequest::default()
                    .method(method)
                    .uri("/health/ready")
                    .to_request(),
            )
            .await;
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(
                response.headers().get(HEALTH_INSTANCE_HEADER).unwrap(),
                HEALTH_INSTANCE.as_str()
            );
        }
        for method in [
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
            Method::TRACE,
            Method::CONNECT,
        ] {
            let response = test::call_service(
                &app,
                test::TestRequest::default()
                    .method(method)
                    .uri("/health/ready")
                    .to_request(),
            )
            .await;
            assert_eq!(response.status(), StatusCode::NOT_FOUND);
        }
        worker.abort();
        let _ = worker.await;
        let response = test::call_service(
            &app,
            test::TestRequest::get().uri("/health/ready").to_request(),
        )
        .await;
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let response =
            test::call_service(&app, test::TestRequest::get().uri("/health").to_request()).await;
        assert_eq!(response.status(), StatusCode::OK);
    }

    #[actix_web::test]
    async fn health_routes_identify_the_same_process_without_changing_json() {
        let db = mock_database();
        let article_index = ArticleSearchIndex::new(db.clone());
        let app = test::init_service(App::new().configure(ActixApp::build_app_config(
            &db,
            &article_index,
            Arc::new(AtomicBool::new(false)),
            &test_profile(),
            &test_gate(),
        )))
        .await;
        let mut instance = None;
        for (method, path, expected) in [
            (Method::GET, "/health", StatusCode::OK),
            (Method::HEAD, "/health", StatusCode::OK),
            (
                Method::GET,
                "/health/ready",
                StatusCode::SERVICE_UNAVAILABLE,
            ),
            (
                Method::HEAD,
                "/health/ready",
                StatusCode::SERVICE_UNAVAILABLE,
            ),
        ] {
            let response = test::call_service(
                &app,
                test::TestRequest::default()
                    .method(method.clone())
                    .uri(path)
                    .to_request(),
            )
            .await;
            assert_eq!(response.status(), expected);
            let value = response
                .headers()
                .get("x-tanahpedia-instance")
                .expect("health routing must identify the serving process")
                .to_str()
                .expect("instance identifier is ASCII")
                .to_owned();
            assert_eq!(uuid::Uuid::parse_str(&value).unwrap().get_version_num(), 4);
            assert_eq!(value.len(), 36);
            if let Some(ref previous) = instance {
                assert_eq!(&value, previous);
            } else {
                instance = Some(value);
            }
            if method == Method::GET {
                let body = to_bytes(response.into_body()).await.unwrap();
                let status = if path == "/health" { "ok" } else { "not_ready" };
                assert_eq!(
                    std::str::from_utf8(&body).unwrap(),
                    format!(
                        r#"{{"status":"{}","version":"{}"}}"#,
                        status,
                        env!("CARGO_PKG_VERSION")
                    )
                );
            }
        }
    }

    #[actix_web::test]
    async fn health_check_returns_status_and_version() {
        let response = health_check().await;

        assert_eq!(response.status(), StatusCode::OK);
        let body = to_bytes(response.into_body())
            .await
            .expect("health body should be readable");
        let body = std::str::from_utf8(&body).expect("health body should be utf8");
        assert!(body.contains(r#""status":"ok""#));
        assert!(body.contains(env!("CARGO_PKG_VERSION")));
    }

    #[actix_web::test]
    async fn health_route_accepts_head_and_rejects_other_methods() {
        let db = mock_database();
        let article_index = ArticleSearchIndex::new(db.clone());
        let app = test::init_service(App::new().configure(ActixApp::build_app_config(
            &db,
            &article_index,
            Arc::new(AtomicBool::new(false)),
            &test_profile(),
            &test_gate(),
        )))
        .await;

        let response = test::call_service(
            &app,
            test::TestRequest::default()
                .method(Method::HEAD)
                .uri("/health")
                .to_request(),
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers().get(header::CONTENT_TYPE).unwrap(),
            "application/json"
        );

        for method in [
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
            Method::TRACE,
            Method::CONNECT,
        ] {
            let response = test::call_service(
                &app,
                test::TestRequest::default()
                    .method(method.clone())
                    .uri("/health")
                    .to_request(),
            )
            .await;
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{method}");
        }
    }

    #[actix_web::test]
    async fn health_head_has_no_body_over_http() {
        let db = mock_database();
        let article_index = ArticleSearchIndex::new(db.clone());
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind health test listener");
        let address = listener.local_addr().expect("health test address");
        let server = HttpServer::new(move || {
            App::new().configure(ActixApp::build_app_config(
                &db,
                &article_index,
                Arc::new(AtomicBool::new(false)),
                &test_profile(),
                &test_gate(),
            ))
        })
        .workers(1)
        .disable_signals()
        .listen(listener)
        .expect("listen for health test")
        .run();
        let handle = server.handle();
        let server_task = actix_web::rt::spawn(server);
        let response = tokio::task::spawn_blocking(move || {
            use std::io::{Read, Write};

            let timeout = Duration::from_secs(5);
            let mut stream = std::net::TcpStream::connect_timeout(&address, timeout)?;
            stream.set_read_timeout(Some(timeout))?;
            stream.set_write_timeout(Some(timeout))?;
            stream.write_all(
                b"HEAD /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
            )?;
            let mut response = String::new();
            stream.read_to_string(&mut response)?;
            Ok::<_, io::Error>(response)
        })
        .await;
        handle.stop(true).await;
        server_task
            .await
            .expect("health server task")
            .expect("health server");
        let response = response
            .expect("health client task")
            .expect("health request");
        let (headers, body) = response.split_once("\r\n\r\n").expect("HTTP response");
        assert!(headers.starts_with("HTTP/1.1 200 OK"));
        assert!(
            headers
                .to_ascii_lowercase()
                .contains("content-type: application/json")
        );
        assert!(body.is_empty(), "HEAD must not send the GET response body");
    }

    /// The access gate in `enforce` rejects unsigned GraphQL calls with 401
    /// while a valid app signature reaches the real GraphQL handler — proof
    /// the middleware's body re-injection preserves the extractor contract.
    /// Health routes deliberately stay unsigned in every mode (#3066).
    #[actix_web::test]
    async fn enforce_mode_gates_only_the_graphql_post_route() {
        use crate::common::signing;
        use crate::startup::access_gate::GateMode;
        use hmac::{Hmac, KeyInit, Mac};

        let db = mock_database();
        let article_index = ArticleSearchIndex::new(db.clone());
        let gate = AccessGate::for_test(GateMode::Enforce, &[("k1", "test-secret")], 300);
        let app = test::init_service(App::new().configure(ActixApp::build_app_config(
            &db,
            &article_index,
            Arc::new(AtomicBool::new(false)),
            &test_profile(),
            &gate,
        )))
        .await;

        let body = r#"{"query":"{ __typename }"}"#;
        let unsigned = test::call_service(
            &app,
            test::TestRequest::post()
                .uri("/")
                .insert_header(("content-type", "application/json"))
                .set_payload(body)
                .to_request(),
        )
        .await;
        assert_eq!(unsigned.status(), StatusCode::UNAUTHORIZED);

        let timestamp = chrono::Utc::now().timestamp();
        let nonce = "e2e-nonce";
        let canonical = signing::canonical_v1(
            "k1",
            "POST",
            "/",
            timestamp,
            nonce,
            &signing::body_sha256_hex(body.as_bytes()),
        );
        let mut mac = <Hmac<sha2::Sha256> as KeyInit>::new_from_slice(b"test-secret").unwrap();
        mac.update(canonical.as_bytes());
        let signature = hex::encode(mac.finalize().into_bytes());
        let signed = test::call_service(
            &app,
            test::TestRequest::post()
                .uri("/")
                .insert_header(("content-type", "application/json"))
                .insert_header(("x-api-key-id", "k1"))
                .insert_header(("x-api-timestamp", timestamp.to_string()))
                .insert_header(("x-api-nonce", nonce))
                .insert_header(("x-api-signature", signature))
                .set_payload(body)
                .to_request(),
        )
        .await;
        assert_eq!(signed.status(), StatusCode::OK);
        let json = to_bytes(signed.into_body()).await.unwrap();
        assert_eq!(
            std::str::from_utf8(&json).unwrap(),
            r#"{"data":{"__typename":"QueryRoot"}}"#
        );

        // Liveness/readiness are health-check lanes: unsigned in every mode.
        for path in ["/health", "/health/ready"] {
            let response =
                test::call_service(&app, test::TestRequest::get().uri(path).to_request()).await;
            assert_ne!(response.status(), StatusCode::UNAUTHORIZED, "{path}");
        }
    }

    /// Explicit prod, missing, blank and unrecognized configuration all take
    /// the production posture: no IDE at the root GET route (or through a
    /// query string, Accept header, HEAD request or alias) and no shutdown
    /// control route — while the public POST read and health checks stay up.
    #[actix_web::test]
    async fn production_posture_hides_dev_tooling_but_keeps_public_routes() {
        for profile_name in [
            None,
            Some(""),
            Some("   "),
            Some("prod"),
            Some("production"),
            Some("staging"),
            Some("PROD"),
        ] {
            let db = mock_database();
            let article_index = ArticleSearchIndex::new(db.clone());
            let app = test::init_service(App::new().configure(ActixApp::build_app_config(
                &db,
                &article_index,
                Arc::new(AtomicBool::new(false)),
                &Profile::from_name(profile_name),
                &test_gate(),
            )))
            .await;

            for method in [Method::GET, Method::HEAD] {
                let response = test::call_service(
                    &app,
                    test::TestRequest::default()
                        .method(method.clone())
                        .uri("/")
                        .to_request(),
                )
                .await;
                assert_eq!(
                    response.status(),
                    StatusCode::NOT_FOUND,
                    "{method} / for PROFILE={profile_name:?}"
                );
            }
            for uri in ["/?playground", "/playground", "/graphql"] {
                let response = test::call_service(
                    &app,
                    test::TestRequest::get()
                        .uri(uri)
                        .insert_header((header::ACCEPT, "text/html"))
                        .to_request(),
                )
                .await;
                assert_eq!(
                    response.status(),
                    StatusCode::NOT_FOUND,
                    "GET {uri} for PROFILE={profile_name:?}"
                );
            }
            let response = test::call_service(
                &app,
                test::TestRequest::post().uri("/api/shutdown").to_request(),
            )
            .await;
            assert_eq!(
                response.status(),
                StatusCode::NOT_FOUND,
                "POST /api/shutdown for PROFILE={profile_name:?}"
            );

            let graphql_response = test::call_service(
                &app,
                test::TestRequest::post()
                    .uri("/")
                    .insert_header((header::CONTENT_TYPE, "application/json"))
                    .set_payload(r#"{"query":"{ __typename }"}"#)
                    .to_request(),
            )
            .await;
            assert_eq!(
                graphql_response.status(),
                StatusCode::OK,
                "POST / for PROFILE={profile_name:?}"
            );
            for method in [Method::GET, Method::HEAD] {
                let response = test::call_service(
                    &app,
                    test::TestRequest::default()
                        .method(method.clone())
                        .uri("/health")
                        .to_request(),
                )
                .await;
                assert_eq!(
                    response.status(),
                    StatusCode::OK,
                    "{method} /health for PROFILE={profile_name:?}"
                );
            }
        }
    }

    /// Explicit dev/test profiles keep the local tooling: the Playground at
    /// GET / and the shutdown control route used by the e2e harness (posted
    /// to a signal flag not wired to a running server — no live shutdown).
    #[actix_web::test]
    async fn dev_profiles_serve_playground_and_shutdown_route() {
        for profile_name in ["dev", "test"] {
            let db = mock_database();
            let article_index = ArticleSearchIndex::new(db.clone());
            let app = test::init_service(App::new().configure(ActixApp::build_app_config(
                &db,
                &article_index,
                Arc::new(AtomicBool::new(false)),
                &Profile::from_name(Some(profile_name)),
                &test_gate(),
            )))
            .await;

            let playground_response =
                test::call_service(&app, test::TestRequest::get().uri("/").to_request()).await;
            assert_eq!(
                playground_response.status(),
                StatusCode::OK,
                "GET / for PROFILE={profile_name}"
            );
            assert_eq!(
                playground_response
                    .headers()
                    .get(header::CONTENT_TYPE)
                    .and_then(|value| value.to_str().ok()),
                Some("text/html; charset=utf-8")
            );
            let body = to_bytes(playground_response.into_body())
                .await
                .expect("playground body");
            assert!(
                String::from_utf8_lossy(&body)
                    .to_lowercase()
                    .contains("graphql"),
                "playground HTML must be served for PROFILE={profile_name}"
            );

            let response = test::call_service(
                &app,
                test::TestRequest::post().uri("/api/shutdown").to_request(),
            )
            .await;
            assert_eq!(
                response.status(),
                StatusCode::OK,
                "POST /api/shutdown for PROFILE={profile_name}"
            );

            let graphql_response = test::call_service(
                &app,
                test::TestRequest::post()
                    .uri("/")
                    .insert_header((header::CONTENT_TYPE, "application/json"))
                    .set_payload(r#"{"query":"{ __typename }"}"#)
                    .to_request(),
            )
            .await;
            assert_eq!(
                graphql_response.status(),
                StatusCode::OK,
                "POST / for PROFILE={profile_name}"
            );
            let health_response =
                test::call_service(&app, test::TestRequest::get().uri("/health").to_request())
                    .await;
            assert_eq!(health_response.status(), StatusCode::OK);
        }
    }
}
