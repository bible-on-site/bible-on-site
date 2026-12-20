//! Environment configuration for the QA service.

use std::path::PathBuf;

pub fn db_url() -> String {
    std::env::var("DB_URL")
        .unwrap_or_else(|_| "mysql://root:test_123@127.0.0.1:3306/tanah-dev".to_string())
}

pub fn bind_address() -> String {
    std::env::var("QA_BIND").unwrap_or_else(|_| "127.0.0.1:3004".to_string())
}

pub fn perushim_notes_path() -> PathBuf {
    env_path("QA_PERUSHIM_NOTES_SQLITE").unwrap_or_else(|| {
        repo_path(
            "app/BibleOnSite/Platforms/Android/AssetPacks/perushim_notes/sefaria-dump-5784-sivan-4.perushim_notes.sqlite",
        )
    })
}

pub fn perushim_catalog_path() -> PathBuf {
    env_path("QA_PERUSHIM_CATALOG_SQLITE").unwrap_or_else(|| {
        repo_path("app/BibleOnSite/Resources/Raw/sefaria-dump-5784-sivan-4.perushim_catalog.sqlite")
    })
}

fn env_path(name: &str) -> Option<PathBuf> {
    std::env::var_os(name)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

fn repo_path(relative: &str) -> PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(relative)
}
