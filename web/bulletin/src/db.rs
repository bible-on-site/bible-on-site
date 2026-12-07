//! MySQL connection for PDF requests that include articles.
//!
//! RDS connections verify the certificate and endpoint in DB_URL. Normal RDS
//! server-certificate renewals keep the embedded regional trust bundle.
//! Changing the trust bundle requires a coordinated Bulletin package rollout
//! because the Lambda ZIP contains only the executable and fonts. A local
//! deployment can supply its own trust root through the `ssl-ca` URL option.

use std::env;
use std::future::Future;
use std::sync::Arc;

use anyhow::{Context, Result, anyhow, ensure};
use sea_orm::{
    ConnectOptions, DatabaseConnection,
    sqlx::mysql::{MySqlConnectOptions, MySqlSslMode},
};
use tokio::sync::OnceCell;
use url::Url;

// Rustls loads every root in the complete il-central-1 AWS trust-store
// bundle, so RSA2048, RSA4096 and ECC384 database certificates all verify.
const RDS_CA: &[u8] = include_bytes!("rds-il-central-1-bundle.pem");

fn explicit_ca_override(url: &Url) -> bool {
    url.query_pairs()
        .filter(|(key, _)| matches!(key.as_ref(), "ssl-ca" | "sslca"))
        .last()
        .is_some_and(|(_, value)| !value.is_empty())
}

fn configure_mysql_tls(mut options: MySqlConnectOptions, explicit_ca: bool) -> MySqlConnectOptions {
    let host = options
        .get_host()
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if host.ends_with(".rds.amazonaws.com") {
        options = options
            .ssl_mode(MySqlSslMode::VerifyIdentity)
            .tls_sni_servername(&host);
        if !explicit_ca && host.ends_with(".il-central-1.rds.amazonaws.com") {
            options = options.ssl_ca_from_pem(RDS_CA.to_vec());
        }
    }
    options
}

#[derive(Debug, Clone)]
pub struct Database {
    connection: Arc<DatabaseConnection>,
}

static SHARED_DATABASE: OnceCell<Database> = OnceCell::const_new();

impl Database {
    pub async fn new() -> Result<Self> {
        let database_url = env::var("DB_URL").context("DB_URL is required for article PDFs")?;
        Self::connect(&database_url).await
    }

    /// Reuse the process-wide SeaORM pool across warm Lambda invocations.
    /// Initialization errors are not cached, so a transient connection failure
    /// can be retried by a later request.
    pub async fn shared() -> Result<Self> {
        Ok(Self::connect_cached(&SHARED_DATABASE, Self::new)
            .await?
            .clone())
    }

    async fn connect_cached<F, Fut>(cell: &OnceCell<Self>, connect: F) -> Result<&Self>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<Self>>,
    {
        cell.get_or_try_init(connect).await
    }

    async fn connect(database_url: &str) -> Result<Self> {
        ensure!(
            database_url.starts_with("mysql://"),
            "DB_URL must use mysql://"
        );
        let url = Url::parse(database_url).map_err(|_| anyhow!("Invalid DB_URL"))?;
        let explicit_ca = explicit_ca_override(&url);
        let mut options = ConnectOptions::new(database_url);
        options.map_sqlx_mysql_opts(move |mysql| configure_mysql_tls(mysql, explicit_ca));
        let connection = sea_orm::Database::connect(options)
            .await
            .context("Could not connect to MySQL")?;
        Ok(Self {
            connection: Arc::new(connection),
        })
    }

    #[cfg(test)]
    pub fn from_connection(connection: DatabaseConnection) -> Self {
        Self {
            connection: Arc::new(connection),
        }
    }

    pub fn get_connection(&self) -> &DatabaseConnection {
        &self.connection
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sea_orm::sqlx::{self, ConnectOptions as _};
    use sea_orm::{DatabaseBackend, MockDatabase};
    use std::sync::atomic::{AtomicUsize, Ordering};

    const FIXTURE_RDS_HOST: &str = "bulletin-fixture.test.il-central-1.rds.amazonaws.com";

    fn mysql_options(database_url: &str) -> MySqlConnectOptions {
        configure_mysql_tls(
            database_url.parse().unwrap(),
            explicit_ca_override(&Url::parse(database_url).unwrap()),
        )
    }

    #[test]
    fn regional_bundle_contains_every_rds_root_family() {
        let text = std::str::from_utf8(RDS_CA).unwrap();
        assert_eq!(text.matches("BEGIN CERTIFICATE").count(), 3);
    }

    #[test]
    fn verifies_rds_hostname_even_if_url_disables_tls() {
        let options = mysql_options(
            "mysql://reader@tanah-mysql.test.il-central-1.rds.amazonaws.com/tanah?ssl-mode=DISABLED",
        );
        assert!(matches!(
            options.get_ssl_mode(),
            MySqlSslMode::VerifyIdentity
        ));
        assert_eq!(options.get_username(), "reader");
        assert_eq!(options.get_database(), Some("tanah"));
        assert_eq!(
            options.get_host(),
            "tanah-mysql.test.il-central-1.rds.amazonaws.com"
        );
        assert!(
            options
                .to_url_lossy()
                .query_pairs()
                .any(|(key, value)| key == "ssl-ca" && value.as_bytes() == RDS_CA)
        );
    }

    #[test]
    fn preserves_local_database_tls_configuration() {
        let default = mysql_options("mysql://root@localhost/tanah-dev");
        assert!(matches!(default.get_ssl_mode(), MySqlSslMode::Preferred));
        let disabled = mysql_options("mysql://root@127.0.0.1/tanah-dev?ssl-mode=DISABLED");
        assert!(matches!(disabled.get_ssl_mode(), MySqlSslMode::Disabled));
    }

    #[test]
    fn preserves_an_explicit_rds_root_certificate_file() {
        let options = mysql_options(
            "mysql://reader@db.test.il-central-1.rds.amazonaws.com/tanah?ssl-ca=%2Fvar%2Ftask%2Frds.pem",
        );
        let url = options.to_url_lossy();
        assert!(
            url.query_pairs()
                .any(|(key, value)| key == "ssl-ca" && value == "file: /var/task/rds.pem")
        );
        assert!(matches!(
            options.get_ssl_mode(),
            MySqlSslMode::VerifyIdentity
        ));
    }

    #[tokio::test]
    async fn connect_cached_reuses_the_first_pool_across_calls() {
        let cell = OnceCell::new();
        let attempts = Arc::new(AtomicUsize::new(0));
        let connect = |attempts: Arc<AtomicUsize>| {
            move || {
                let attempts = Arc::clone(&attempts);
                async move {
                    attempts.fetch_add(1, Ordering::SeqCst);
                    Ok(Database::from_connection(
                        MockDatabase::new(DatabaseBackend::MySql).into_connection(),
                    ))
                }
            }
        };

        let first = Database::connect_cached(&cell, connect(Arc::clone(&attempts)))
            .await
            .unwrap();
        let second = Database::connect_cached(&cell, connect(Arc::clone(&attempts)))
            .await
            .unwrap();

        assert_eq!(attempts.load(Ordering::SeqCst), 1);
        assert!(std::ptr::eq(
            first.get_connection(),
            second.get_connection()
        ));
    }

    #[tokio::test]
    async fn connect_cached_does_not_cache_connection_errors() {
        let cell = OnceCell::new();
        let attempts = Arc::new(AtomicUsize::new(0));

        for _ in 0..2 {
            let attempt_counter = Arc::clone(&attempts);
            let error = Database::connect_cached(&cell, move || {
                let attempt_counter = Arc::clone(&attempt_counter);
                async move {
                    attempt_counter.fetch_add(1, Ordering::SeqCst);
                    Err(anyhow!("fixture connection failure"))
                }
            })
            .await
            .unwrap_err();
            assert!(error.to_string().contains("fixture connection failure"));
        }

        assert_eq!(attempts.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn shared_pool_is_reused_by_a_warm_article_pdf_invocation() {
        let article = entities::article::Model {
            id: 7,
            perek_id: 1,
            author_id: 3,
            article_abstract: None,
            name: "Article".to_string(),
            priority: 1,
            content: Some("Article body".to_string()),
            coverage_verified: false,
        };
        let author = entities::author::Model {
            id: 3,
            name: "Author".to_string(),
            details: "Details".to_string(),
        };
        let connection = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entities::article::Model, Vec<_>, _>([vec![article]])
            .append_query_results::<entities::author::Model, Vec<_>, _>([vec![author]])
            .into_connection();
        let seeded = Database::connect_cached(&SHARED_DATABASE, || async move {
            Ok(Database::from_connection(connection))
        })
        .await
        .unwrap()
        .clone();

        let shared = Database::shared().await.unwrap();
        assert!(std::ptr::eq(
            seeded.get_connection(),
            shared.get_connection()
        ));

        let mut request = lambda_http::Request::new(lambda_http::Body::Text(
            r#"{"perakimIds":[1],"includeArticles":true}"#.to_string(),
        ));
        *request.uri_mut() = "/api/generate-pdf".parse().unwrap();
        let response = crate::handlers::lambda_handler(request).await.unwrap();

        assert_eq!(response.status().as_u16(), 200);
        match response.body() {
            lambda_http::Body::Binary(bytes) => assert!(bytes.starts_with(b"%PDF")),
            other => panic!("expected PDF binary body, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn reports_connection_errors_without_echoing_credentials() {
        for url in [
            "mysql://user:sensitive@[bad/tanah",
            "postgres://user:sensitive@localhost/tanah",
            "mysql:user:sensitive@localhost/tanah",
            "mysql://user:sensitive@localhost/tanah?ssl-mode=bad",
        ] {
            let error = Database::connect(url).await.unwrap_err().to_string();
            assert!(!error.contains("sensitive"));
            assert!(error.contains("DB_URL") || error.contains("MySQL"));
        }
    }

    #[tokio::test]
    #[ignore = "requires a loopback MySQL 9.7 TLS fixture with BULLETIN_MYSQL_TLS_TEST_DB_URL and the fixture RDS DNS SAN"]
    async fn verifies_identity_end_to_end_on_mysql_97() {
        let fixture_url = env::var("BULLETIN_MYSQL_TLS_TEST_DB_URL").expect("isolated fixture URL");
        let options: MySqlConnectOptions = fixture_url.parse().unwrap();
        assert!(matches!(options.get_host(), "localhost" | "127.0.0.1"));
        assert_eq!(options.get_database(), Some("bulletin_mysql_tls_test"));
        let mut url = Url::parse(&fixture_url).unwrap();
        assert!(explicit_ca_override(&url), "fixture needs its own CA file");
        url.query_pairs_mut()
            .append_pair("ssl-mode", "DISABLED")
            .append_pair("tls-sni-servername", "ignored.invalid");
        let database = connect_rds_fixture(&url, FIXTURE_RDS_HOST).await.unwrap();
        let pool = database.get_mysql_connection_pool();
        let version: String = sqlx::query_scalar("SELECT VERSION()")
            .fetch_one(pool)
            .await
            .unwrap();
        assert!(version.starts_with("9.7."), "{version}");
        let cipher: String = sqlx::query_scalar(
            "SELECT VARIABLE_VALUE FROM performance_schema.session_status WHERE VARIABLE_NAME = 'Ssl_cipher'",
        )
        .fetch_one(pool)
        .await
        .unwrap();
        assert!(!cipher.is_empty(), "expected a verified TLS connection");

        assert!(
            connect_rds_fixture(&url, "wrong.test.il-central-1.rds.amazonaws.com")
                .await
                .is_err(),
            "the hostname from the RDS policy must match the certificate"
        );
    }

    async fn connect_rds_fixture(
        url: &Url,
        logical_host: &'static str,
    ) -> Result<DatabaseConnection, sea_orm::DbErr> {
        let mut options = ConnectOptions::new(url.as_str());
        let explicit_ca = explicit_ca_override(url);
        options.map_sqlx_mysql_opts(move |mysql| {
            // Apply the production policy to the same logical hostname used
            // by TLS. Route only TCP to the disposable local fixture.
            let loopback = mysql.get_host().to_owned();
            configure_mysql_tls(mysql.host(logical_host), explicit_ca).host(&loopback)
        });
        sea_orm::Database::connect(options).await
    }
}
