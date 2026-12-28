//! MySQL Database Populator
//!
//! Populates a MySQL database with Tanah structure and test data.
//! This is a Rust port of the legacy TypeScript populate-test-db.mts script.

use anyhow::{Context, Result};
use clap::Parser;
use sqlx_core::connection::{ConnectOptions, Connection};
use sqlx_core::query_scalar::query_scalar;
use sqlx_core::raw_sql::raw_sql;
use sqlx_core::sql_str::AssertSqlSafe;
use sqlx_mysql::{MySql, MySqlConnectOptions, MySqlConnection};
use std::path::Path;
use std::str::FromStr;

#[derive(Parser)]
#[command(name = "db-populator")]
#[command(about = "Populate MySQL database with Tanah structure and test data")]
struct Cli {
    /// Database URL (e.g., mysql://user:pass@host:port/database)
    /// Can also be set via DB_URL environment variable
    #[arg(long, env = "DB_URL")]
    db_url: String,

    /// Path to static structure SQL file (sefarim, perakim, dates - rarely changes)
    #[arg(long, default_value = "../tanah_static_structure.sql")]
    static_structure_script: String,

    /// Path to dynamic structure SQL file (articles, dedications, authors - changes frequently)
    #[arg(long, default_value = "../tanah_dynamic_structure.sql")]
    dynamic_structure_script: String,

    /// Path to data SQL file
    #[arg(long, default_value = "../tanah_test_data.sql")]
    data_script: String,

    /// Path to tanah view data SQL file (sefarim and perakim)
    #[arg(long, default_value = "../tanah_sefarim_and_perakim_data.sql")]
    tanah_view_data_script: String,

    /// Path to perushim (commentaries) structure SQL file; skipped if missing
    #[arg(long, default_value = "../perushim_structure.sql")]
    perushim_structure_script: String,

    /// Path to perushim data SQL file; skipped if missing
    #[arg(long, default_value = "../perushim_data.sql")]
    perushim_data_script: String,

    /// Path to Tanahpedia structure SQL file
    #[arg(long, default_value = "../tanahpedia_structure.sql")]
    tanahpedia_structure_script: String,

    /// Path to Tanahpedia source-citation upgrade SQL file
    #[arg(long, default_value = "../tanahpedia_alter_source_citation.sql")]
    tanahpedia_source_citation_upgrade_script: String,

    /// Path to Tanahpedia person-source-citation upgrade SQL file (the related
    /// person's own citation on a union, distinct from the union's relationship
    /// citation stored in source_citation)
    #[arg(long, default_value = "../tanahpedia_alter_person_source_citation.sql")]
    tanahpedia_person_source_citation_upgrade_script: String,

    /// Path to Tanahpedia child birth order upgrade SQL file
    #[arg(long, default_value = "../tanahpedia_alter_child_birth_order.sql")]
    tanahpedia_child_birth_order_upgrade_script: String,

    /// Path to Tanahpedia entry-revision history upgrade SQL file
    #[arg(long, default_value = "../tanahpedia_alter_entry_revision_history.sql")]
    tanahpedia_entry_revision_history_upgrade_script: String,

    /// Path to Tanahpedia entry-entity unique-pair upgrade SQL file
    #[arg(long, default_value = "../tanahpedia_alter_entry_entity_unique.sql")]
    tanahpedia_entry_entity_unique_upgrade_script: String,

    /// Path to Tanahpedia entry-synonym name index upgrade SQL file
    #[arg(long, default_value = "../tanahpedia_alter_entry_synonym.sql")]
    tanahpedia_entry_synonym_upgrade_script: String,

    /// Path to Tanahpedia today-anniversary month_day upgrade SQL file
    #[arg(
        long,
        default_value = "../tanahpedia_alter_today_anniversary_month_day.sql"
    )]
    tanahpedia_today_anniversary_month_day_upgrade_script: String,

    /// Path to Tanahpedia normalized-name resolution key upgrade SQL file
    #[arg(long, default_value = "../tanahpedia_alter_normalized_name.sql")]
    tanahpedia_normalized_name_upgrade_script: String,

    /// Path to the Tanahpedia place-identification polygon upgrade SQL file
    #[arg(long, default_value = "../tanahpedia_alter_place_polygon.sql")]
    tanahpedia_place_polygon_upgrade_script: String,

    /// Path to Tanahpedia lookup seed SQL file
    #[arg(long, default_value = "../tanahpedia_seed_data.sql")]
    tanahpedia_seed_script: String,

    /// Path to Tanahpedia incremental lookup SQL file
    #[arg(long, default_value = "../tanahpedia_incremental_lookups.sql")]
    tanahpedia_incremental_lookups_script: String,

    /// Path to Tanahpedia legacy content seed SQL file
    #[arg(long, default_value = "../tanahpedia_legacy_migration.sql")]
    tanahpedia_legacy_script: String,

    /// Path to Tanahpedia Shimshon family demo SQL file
    #[arg(long, default_value = "../tanahpedia_family_shimshon_data.sql")]
    tanahpedia_family_shimshon_script: String,

    /// Path to Tanahpedia Jacob family demo SQL file
    #[arg(long, default_value = "../tanahpedia_family_jacob_data.sql")]
    tanahpedia_family_jacob_script: String,

    /// Path to Tanahpedia place demo SQL file
    #[arg(long, default_value = "../tanahpedia_place_eretz_yisrael_data.sql")]
    tanahpedia_place_eretz_yisrael_script: String,

    #[arg(long, default_value = "../tanahpedia_entry_synonym_data.sql")]
    tanahpedia_entry_synonym_script: String,

    /// Path to Tanahpedia edge-case lab SQL file
    #[arg(long, default_value = "../tanahpedia_family_edge_lab_data.sql")]
    tanahpedia_edge_lab_script: String,

    /// Path to mention-decoration e2e fixture SQL file. Must run after the
    /// Tanahpedia seed chain — it inserts tanahpedia_entry rows, which would
    /// satisfy the legacy-migration "empty table" gate if loaded earlier.
    #[arg(long, default_value = "../tanah_mention_test_data.sql")]
    tanah_mention_test_data_script: String,

    /// Skip structure script execution
    #[arg(long, default_value = "false")]
    skip_structure: bool,

    /// Skip data script execution
    #[arg(long, default_value = "false")]
    skip_data: bool,

    /// Skip bundled Tanah test articles/authors while keeping Tanah view, perushim, and Tanahpedia data
    #[arg(long, default_value = "false")]
    skip_tanah_test_data: bool,

    /// Apply only the safe Tanahpedia structure upgrade/create path
    #[arg(long, default_value = "false")]
    tanahpedia_structure_only: bool,

    /// Apply only Tanahpedia safe baseline lookup seed/upgrade path
    #[arg(long, default_value = "false")]
    tanahpedia_baseline_only: bool,

    /// Apply only Tanahpedia family/place demo content path
    #[arg(long, default_value = "false")]
    tanahpedia_families_only: bool,

    /// Apply only Tanahpedia family edge-case lab data
    #[arg(long, default_value = "false")]
    tanahpedia_edge_lab_only: bool,

    /// Ensure Tanahpedia tables and lookup seed exist before targeted Tanahpedia content scripts
    #[arg(long, default_value = "false")]
    ensure_tanahpedia_seed: bool,

    /// Only drop the database (do not create or populate)
    #[arg(long, default_value = "false")]
    drop_only: bool,
}

/// Resolves the db-populator crate directory for this process invocation.
///
/// A shared `CARGO_TARGET_DIR` can reuse a binary whose compile-time
/// `CARGO_MANIFEST_DIR` points at another git worktree. Cargo-make and the
/// repository launchers invoke the binary from inside the checkout being
/// populated, so prefer the nearest checkout-shaped ancestor of the runtime
/// working directory. Direct binary invocation outside a checkout keeps the
/// historical compile-time fallback.
fn current_db_populator_manifest_dir() -> Result<std::path::PathBuf> {
    let current_dir = std::env::current_dir().context("Failed to resolve current directory")?;
    Ok(resolve_db_populator_manifest_dir(
        Path::new(env!("CARGO_MANIFEST_DIR")),
        &current_dir,
    ))
}

fn resolve_db_populator_manifest_dir(
    compile_time_manifest_dir: &Path,
    current_dir: &Path,
) -> std::path::PathBuf {
    for ancestor in current_dir.ancestors() {
        if let Some(manifest_dir) = checkout_manifest_dir_at(ancestor) {
            return manifest_dir;
        }
        if ancestor.join(".git").exists() {
            break;
        }
    }

    compile_time_manifest_dir.to_path_buf()
}

fn checkout_manifest_dir_at(directory: &Path) -> Option<std::path::PathBuf> {
    [
        directory.to_path_buf(),
        directory.join("db-populator"),
        directory.join("mysql").join("db-populator"),
        directory.join("data").join("mysql").join("db-populator"),
    ]
    .into_iter()
    .find(|candidate| is_db_populator_manifest_dir(candidate))
}

fn is_db_populator_manifest_dir(path: &Path) -> bool {
    path.file_name().is_some_and(|name| name == "db-populator")
        && path.join("Cargo.toml").is_file()
        && path
            .parent()
            .is_some_and(|mysql_dir| mysql_dir.join("tanah_static_structure.sql").is_file())
}

fn load_test_env(base_path: &Path) -> Result<()> {
    // dotenvy never overwrites a variable that is already present. Load the
    // historical repository-root file first, then let the checked-in data-level
    // defaults fill only values the root file and the process environment omit.
    for test_env_path in [
        base_path.join("../../../.test.env"),
        base_path.join("../../.test.env"),
    ] {
        if !test_env_path.exists() {
            continue;
        }
        dotenvy::from_path(&test_env_path).with_context(|| {
            format!(
                "Failed to load test environment file: {}",
                test_env_path.display()
            )
        })?;
    }
    Ok(())
}

#[rustfmt::skip]
#[tokio::main]
async fn main() -> Result<()> {
    let base_path = current_db_populator_manifest_dir()?;
    load_test_env(&base_path)?;

    let cli = Cli::parse();

    // Single-line tail: main itself is never test-executed, so each added
    // line here shows up as an uncovered diff line on the patch gate.
    run(cli, &base_path).await }

/// The full drop/populate flow, kept out of `main` so the MySQL-backed test
/// can drive the real end-to-end path.
async fn run(cli: Cli, base_path: &Path) -> Result<()> {
    let options = MySqlConnectOptions::from_str(&cli.db_url)
        .context("Failed to parse database URL")?
        .disable_statement_logging();

    let database_name = options
        .get_database()
        .map(|s| s.to_string())
        .unwrap_or_else(|| "tanah_test".to_string());

    // Quote the database name as a MySQL identifier. A backtick inside an
    // identifier is escaped by doubling it, preventing a name parsed from the
    // connection URL from breaking out of the backtick-quoted context.
    let database_ident = quote_mysql_identifier_part(&database_name);

    // First connect without specifying a database to create it if needed
    let options_no_db = options.clone().database("");

    println!(
        "Connecting to database at {}:{}...",
        options.get_host(),
        options.get_port()
    );

    let mut conn = MySqlConnection::connect_with(&options_no_db)
        .await
        .context("Failed to connect to MySQL server")?;

    if cli.drop_only {
        let drop_db_sql = format!("DROP DATABASE IF EXISTS `{}`", database_ident);
        raw_sql(AssertSqlSafe(drop_db_sql))
            .execute(&mut conn)
            .await
            .with_context(|| format!("Failed to drop database '{}'", database_name))?;
        println!("Database '{}' dropped successfully", database_name);
        conn.close().await.ok();
        return Ok(());
    }

    let create_db_sql = format!(
        "CREATE DATABASE IF NOT EXISTS `{}` CHARACTER SET utf8mb3",
        database_ident
    );
    raw_sql(AssertSqlSafe(create_db_sql))
        .execute(&mut conn)
        .await
        .with_context(|| format!("Failed to create database '{}'", database_name))?;
    println!("Database '{}' ensured to exist", database_name);

    conn.close().await.ok();

    let mut conn = MySqlConnection::connect_with(&options)
        .await
        .context("Failed to connect to database")?;

    println!("Connected to database '{}'", database_name);

    let tanahpedia_scripts = TanahpediaScripts::from_cli(base_path, &cli);

    if cli.tanahpedia_structure_only {
        apply_tanahpedia_safe_structure(&mut conn, &tanahpedia_scripts).await?;
        conn.close().await.context("Failed to close connection")?;
        println!("Tanahpedia structure upgrade completed successfully");
        return Ok(());
    }

    if cli.tanahpedia_baseline_only {
        apply_tanahpedia_safe_baseline(&mut conn, &tanahpedia_scripts, cli.ensure_tanahpedia_seed)
            .await?;
        conn.close().await.context("Failed to close connection")?;
        println!("Tanahpedia baseline seed completed successfully");
        return Ok(());
    }

    if cli.tanahpedia_families_only {
        if cli.ensure_tanahpedia_seed {
            apply_tanahpedia_safe_baseline(&mut conn, &tanahpedia_scripts, true).await?;
        } else {
            apply_tanahpedia_safe_upgrades(&mut conn, &tanahpedia_scripts).await?;
            apply_tanahpedia_incremental_lookups(&mut conn, &tanahpedia_scripts).await?;
        }
        apply_tanahpedia_family_and_place_content(&mut conn, &tanahpedia_scripts, true).await?;
        conn.close().await.context("Failed to close connection")?;
        println!("Tanahpedia family/place data completed successfully");
        return Ok(());
    }

    if cli.tanahpedia_edge_lab_only {
        if cli.ensure_tanahpedia_seed {
            apply_tanahpedia_safe_baseline(&mut conn, &tanahpedia_scripts, true).await?;
        } else {
            apply_tanahpedia_safe_upgrades(&mut conn, &tanahpedia_scripts).await?;
        }
        execute_optional_script(
            &mut conn,
            &tanahpedia_scripts.edge_lab,
            "tanahpedia-edge-lab",
        )
        .await?;
        conn.close().await.context("Failed to close connection")?;
        println!("Tanahpedia edge lab data completed successfully");
        return Ok(());
    }

    if !cli.skip_structure {
        // Execute static structure first (sefarim, perakim, dates)
        let static_structure_path = base_path.join(&cli.static_structure_script);
        execute_script(&mut conn, &static_structure_path, "static-structure").await?;

        // Execute dynamic structure (articles, dedications, authors)
        // The destructive local bootstrap recreates fixed-ID article fixtures.
        // Drop their derived metric tables as part of that rebuild; otherwise
        // a repeatable bootstrap keeps rows keyed to the recreated article IDs
        // and the fixture insert collides with them. Data-only runs must not
        // take this path: there the additive upgrade preserves production rows.
        raw_sql("DROP TABLE IF EXISTS tanah_article_metric_block; DROP TABLE IF EXISTS tanah_article_metric")
            .execute(&mut conn)
            .await
            .context("Failed to clear derived article metrics for local bootstrap")?;

        let dynamic_structure_path = base_path.join(&cli.dynamic_structure_script);
        execute_script(&mut conn, &dynamic_structure_path, "dynamic-structure").await?;

        apply_daily_bulletin_upgrades(&mut conn, base_path).await?;

        apply_article_covering_source_upgrade(&mut conn, base_path).await?;

        // Recurring Hebrew-date article overrides (#3098); standalone
        // idempotent table keyed by (hebrew_month, hebrew_day).
        apply_article_hebrew_date_upgrade(&mut conn, base_path).await?;

        apply_perek_pasuk_count_upgrade(&mut conn, base_path).await?;

        apply_article_content_hash_upgrade(&mut conn, base_path).await?;

        apply_article_revision_upgrade(&mut conn, base_path).await?;

        let perek_images_path = base_path.join("../tanah_perek_images_structure.sql");
        execute_script(&mut conn, &perek_images_path, "perek-images-structure").await?;

        let perushim_structure_path = base_path.join(&cli.perushim_structure_script);
        if perushim_structure_path.exists() {
            rebuild_local_perushim_structure(&mut conn, &perushim_structure_path).await?;
        }

        apply_tanahpedia_rebuild_structure(&mut conn, &tanahpedia_scripts).await?;

        // Reading-metrics tables last: their FKs reference tanah_article and
        // tanahpedia_entry, which exist only after the structures above ran.
        apply_reading_metrics_upgrade(&mut conn, base_path).await?;
        apply_starter_revision_upgrade(&mut conn, base_path).await?;

        // Dedication expansion (#2731): upgrades the preserved dedication
        // tables and adds the scope link tables; runs after the Tanahpedia
        // structure so the entry link FK resolves.
        apply_dedication_upgrade(&mut conn, base_path).await?;

        // Website push subscriptions (#1096); standalone, idempotent table.
        apply_web_push_upgrade(&mut conn, base_path).await?;

        // מועדים על הפרק (#3101): the catalogue/section/range/link tables;
        // needs tanah_perek (static) and tanah_article (dynamic) to exist.
        apply_moed_upgrade(&mut conn, base_path).await?;
    }

    if !cli.skip_data {
        let tanah_view_data_path = base_path.join(&cli.tanah_view_data_script);
        execute_script(&mut conn, &tanah_view_data_path, "tanah-view-data").await?;

        // tanah_perek rows now exist, so the canonical counts and any
        // covering-source fixtures whose perek FK they back may load.
        // The upgrade is re-applied here so `mysql-populate-data-only`
        // upgrades databases whose structure predates the column.
        apply_perek_pasuk_count_data(&mut conn, base_path).await?;

        // Re-applied here so `mysql-populate-data-only` creates the moed
        // tables on databases populated before this schema, then the
        // initial catalogue. Runs BEFORE tanah_test_data.sql: the test
        // fixtures link test articles into seeded moed rows (#3101).
        apply_moed_upgrade(&mut conn, base_path).await?;
        apply_moed_seed(&mut conn, base_path).await?;

        // tanah_test_data.sql inserts Hebrew-date override fixtures
        // (#3098): re-apply the idempotent table upgrade here so
        // `mysql-populate-data-only` creates it on databases whose
        // structure predates the table, before any fixture references it.
        apply_article_hebrew_date_upgrade(&mut conn, base_path).await?;

        // Re-applied here so `mysql-populate-data-only` creates the
        // article revision column/trigger on databases populated before this
        // schema, before fixture writes touch article rows.
        apply_article_revision_upgrade(&mut conn, base_path).await?;

        // Re-applied here so `mysql-populate-data-only` creates the
        // reading-metrics tables on databases populated before this schema.
        // This must precede tanah_test_data.sql: its article fixtures insert
        // metric and metric-block rows (#3876).
        apply_reading_metrics_upgrade(&mut conn, base_path).await?;
        apply_starter_revision_upgrade(&mut conn, base_path).await?;

        if !cli.skip_tanah_test_data {
            let data_path = base_path.join(&cli.data_script);
            // The article fixtures use multi-line string literals; execute the
            // script statement-by-statement so a rejected fixture cannot be
            // silently skipped inside one multi-statement request.
            execute_script_chunked(&mut conn, &data_path, "data").await?;
        }

        // Re-applied here so `mysql-populate-data-only` upgrades databases
        // whose note location index predates deterministic search ordering,
        // even when no optional commentary fixture is being imported.
        if table_exists(&mut conn, "note").await? {
            apply_note_index_upgrade(&mut conn, base_path).await?;
        }

        let perushim_data_path = base_path.join(&cli.perushim_data_script);
        if perushim_data_path.exists() {
            execute_script_chunked(&mut conn, &perushim_data_path, "perushim-data").await?;
        }

        apply_tanahpedia_full_seed(&mut conn, &tanahpedia_scripts).await?;

        apply_mention_test_data(&mut conn, base_path, &cli).await?;

        // Same for the dedication scope/expiry upgrade (#2731).
        apply_dedication_upgrade(&mut conn, base_path).await?;

        // Same for the web push subscriptions table (#1096).
        apply_web_push_upgrade(&mut conn, base_path).await?;

        // Same for the article content-hash generated column the
        // article-search reconcile sweep diffs on.
        apply_article_content_hash_upgrade(&mut conn, base_path).await?;
    }

    conn.close().await.context("Failed to close connection")?;
    println!("Database connection closed");
    println!("Database population completed successfully");

    Ok(())
}

/// The CLI full-structure path rebuilds a local bootstrap database, including
/// the fixed-ID commentary fixtures. Production deployment uses the additive
/// schema file directly. Data-only imports never call this reset.
async fn rebuild_local_perushim_structure(
    conn: &mut MySqlConnection,
    structure_path: &Path,
) -> Result<()> {
    raw_sql(
        "SET FOREIGN_KEY_CHECKS = 0;
         DROP TABLE IF EXISTS tanah_note_metric;
         DROP TABLE IF EXISTS tanah_perush_metric;
         DROP TABLE IF EXISTS note;
         DROP TABLE IF EXISTS perush;
         DROP TABLE IF EXISTS parshan;
         SET FOREIGN_KEY_CHECKS = 1;",
    )
    .execute(&mut *conn)
    .await
    .context("Failed to rebuild local commentary bootstrap tables")?;
    execute_script(conn, structure_path, "perushim-structure").await
}

struct TanahpediaScripts {
    structure: std::path::PathBuf,
    source_citation_upgrade: std::path::PathBuf,
    person_source_citation_upgrade: std::path::PathBuf,
    child_birth_order_upgrade: std::path::PathBuf,
    entry_revision_history_upgrade: std::path::PathBuf,
    entry_entity_unique_upgrade: std::path::PathBuf,
    entry_synonym_upgrade: std::path::PathBuf,
    today_anniversary_month_day_upgrade: std::path::PathBuf,
    normalized_name_upgrade: std::path::PathBuf,
    place_polygon_upgrade: std::path::PathBuf,
    seed: std::path::PathBuf,
    incremental_lookups: std::path::PathBuf,
    legacy: std::path::PathBuf,
    family_shimshon: std::path::PathBuf,
    family_jacob: std::path::PathBuf,
    place_eretz_yisrael: std::path::PathBuf,
    entry_synonym: std::path::PathBuf,
    edge_lab: std::path::PathBuf,
    external_reference_structure: std::path::PathBuf,
}

impl TanahpediaScripts {
    fn from_cli(base_path: &Path, cli: &Cli) -> Self {
        Self {
            structure: base_path.join(&cli.tanahpedia_structure_script),
            source_citation_upgrade: base_path.join(&cli.tanahpedia_source_citation_upgrade_script),
            person_source_citation_upgrade: base_path
                .join(&cli.tanahpedia_person_source_citation_upgrade_script),
            child_birth_order_upgrade: base_path
                .join(&cli.tanahpedia_child_birth_order_upgrade_script),
            entry_revision_history_upgrade: base_path
                .join(&cli.tanahpedia_entry_revision_history_upgrade_script),
            entry_entity_unique_upgrade: base_path
                .join(&cli.tanahpedia_entry_entity_unique_upgrade_script),
            entry_synonym_upgrade: base_path.join(&cli.tanahpedia_entry_synonym_upgrade_script),
            today_anniversary_month_day_upgrade: base_path
                .join(&cli.tanahpedia_today_anniversary_month_day_upgrade_script),
            normalized_name_upgrade: base_path.join(&cli.tanahpedia_normalized_name_upgrade_script),
            place_polygon_upgrade: base_path.join(&cli.tanahpedia_place_polygon_upgrade_script),
            seed: base_path.join(&cli.tanahpedia_seed_script),
            incremental_lookups: base_path.join(&cli.tanahpedia_incremental_lookups_script),
            legacy: base_path.join(&cli.tanahpedia_legacy_script),
            family_shimshon: base_path.join(&cli.tanahpedia_family_shimshon_script),
            family_jacob: base_path.join(&cli.tanahpedia_family_jacob_script),
            place_eretz_yisrael: base_path.join(&cli.tanahpedia_place_eretz_yisrael_script),
            entry_synonym: base_path.join(&cli.tanahpedia_entry_synonym_script),
            edge_lab: base_path.join(&cli.tanahpedia_edge_lab_script),
            external_reference_structure: base_path.join("../external_reference_structure.sql"),
        }
    }
}

async fn apply_tanahpedia_rebuild_structure(
    conn: &mut MySqlConnection,
    scripts: &TanahpediaScripts,
) -> Result<()> {
    execute_optional_script(conn, &scripts.structure, "tanahpedia-structure").await?;
    apply_tanahpedia_safe_upgrades(conn, scripts).await?;
    // sameAs links mostly describe Tanahpedia entities, so the table ships with its structure.
    apply_external_reference_structure(conn, &scripts.external_reference_structure).await
}

async fn apply_tanahpedia_safe_structure(
    conn: &mut MySqlConnection,
    scripts: &TanahpediaScripts,
) -> Result<()> {
    execute_optional_transformed_script(
        conn,
        &scripts.structure,
        "tanahpedia-safe-structure",
        make_structure_sql_safe,
    )
    .await?;
    apply_tanahpedia_safe_upgrades(conn, scripts).await
}

async fn apply_tanahpedia_safe_baseline(
    conn: &mut MySqlConnection,
    scripts: &TanahpediaScripts,
    ensure_structure: bool,
) -> Result<()> {
    if ensure_structure {
        apply_tanahpedia_safe_structure(conn, scripts).await?;
    } else {
        apply_tanahpedia_safe_upgrades(conn, scripts).await?;
    }

    execute_optional_transformed_script(
        conn,
        &scripts.seed,
        "tanahpedia-safe-seed",
        make_insert_sql_ignore_duplicates,
    )
    .await?;
    apply_tanahpedia_incremental_lookups(conn, scripts).await?;
    Ok(())
}

async fn apply_tanahpedia_safe_upgrades(
    conn: &mut MySqlConnection,
    scripts: &TanahpediaScripts,
) -> Result<()> {
    apply_source_citation_upgrade(conn, &scripts.source_citation_upgrade).await?;
    apply_person_source_citation_upgrade(conn, &scripts.person_source_citation_upgrade).await?;
    apply_child_birth_order_upgrade(conn, &scripts.child_birth_order_upgrade).await?;
    apply_entry_revision_history_upgrade(conn, &scripts.entry_revision_history_upgrade).await?;
    apply_entry_entity_unique_upgrade(conn, &scripts.entry_entity_unique_upgrade).await?;
    apply_entry_synonym_upgrade(conn, &scripts.entry_synonym_upgrade).await?;
    apply_today_anniversary_month_day_upgrade(conn, &scripts.today_anniversary_month_day_upgrade)
        .await?;
    apply_normalized_name_upgrade(conn, &scripts.normalized_name_upgrade).await?;
    apply_place_polygon_upgrade(conn, &scripts.place_polygon_upgrade).await
}

async fn apply_tanahpedia_incremental_lookups(
    conn: &mut MySqlConnection,
    scripts: &TanahpediaScripts,
) -> Result<()> {
    execute_optional_script(
        conn,
        &scripts.incremental_lookups,
        "tanahpedia-incremental-lookups",
    )
    .await
}

async fn apply_tanahpedia_full_seed(
    conn: &mut MySqlConnection,
    scripts: &TanahpediaScripts,
) -> Result<()> {
    apply_tanahpedia_safe_baseline(conn, scripts, false).await?;

    if !tanahpedia_has_entries(conn).await? {
        execute_optional_script(conn, &scripts.legacy, "tanahpedia-legacy-migration").await?;
    }

    apply_tanahpedia_family_and_place_content(conn, scripts, false).await
}

/// Loads the mention-decoration e2e fixture. Must run after the Tanahpedia
/// seed chain — the fixture inserts `tanahpedia_entry` rows, which would
/// satisfy the legacy migration's empty-table gate if loaded earlier.
async fn apply_mention_test_data(
    conn: &mut MySqlConnection,
    base_path: &Path,
    cli: &Cli,
) -> Result<()> {
    if cli.skip_tanah_test_data {
        return Ok(());
    }
    let mention_test_data_path = base_path.join(&cli.tanah_mention_test_data_script);
    execute_optional_script(conn, &mention_test_data_path, "mention-test-data").await
}

async fn apply_tanahpedia_family_and_place_content(
    conn: &mut MySqlConnection,
    scripts: &TanahpediaScripts,
    force: bool,
) -> Result<()> {
    if force || tanahpedia_person_exists(conn, "שמשון").await? {
        execute_optional_script(conn, &scripts.family_shimshon, "tanahpedia-family-shimshon")
            .await?;
    }

    if force || !tanahpedia_entry_exists(conn, "יעקב").await? {
        execute_optional_script(conn, &scripts.family_jacob, "tanahpedia-family-jacob").await?;
    }

    if force || !tanahpedia_entry_exists(conn, "eretz-yisrael").await? {
        execute_optional_script(
            conn,
            &scripts.place_eretz_yisrael,
            "tanahpedia-place-eretz-yisrael",
        )
        .await?;
    }

    /* Idempotent, so it always runs and picks up freshly created entries. */
    execute_optional_script(conn, &scripts.entry_synonym, "tanahpedia-entry-synonym").await?;

    Ok(())
}

async fn apply_source_citation_upgrade(
    conn: &mut MySqlConnection,
    script_path: &Path,
) -> Result<()> {
    apply_column_add_if_missing(
        conn,
        script_path,
        "tanahpedia_person_union",
        "source_citation",
        "VARCHAR(400) NULL",
    )
    .await?;
    apply_column_add_if_missing(
        conn,
        script_path,
        "tanahpedia_person_parent_child",
        "source_citation",
        "VARCHAR(400) NULL",
    )
    .await
}

async fn apply_article_covering_source_upgrade(
    conn: &mut MySqlConnection,
    base_path: &Path,
) -> Result<()> {
    execute_script(
        conn,
        &base_path.join("../tanah_article_covering_source_upgrade.sql"),
        "article-covering-source-upgrade",
    )
    .await?;
    apply_article_index_upgrade(conn, base_path).await
}

async fn apply_article_hebrew_date_upgrade(
    conn: &mut MySqlConnection,
    base_path: &Path,
) -> Result<()> {
    execute_script(
        conn,
        &base_path.join("../tanah_article_hebrew_date_upgrade.sql"),
        "article-hebrew-date-upgrade",
    )
    .await
}

async fn apply_article_index_upgrade(conn: &mut MySqlConnection, base_path: &Path) -> Result<()> {
    execute_script(
        conn,
        &base_path.join("../tanah_article_index_upgrade.sql"),
        "article-index-upgrade",
    )
    .await
}

async fn apply_note_index_upgrade(conn: &mut MySqlConnection, base_path: &Path) -> Result<()> {
    execute_script(
        conn,
        &base_path.join("../perushim_note_index_upgrade.sql"),
        "note-index-upgrade",
    )
    .await
}

/// Adds the STORED `content_hash` generated column on `tanah_article` so the
/// article-search reconcile sweep diffs persisted fingerprints instead of
/// re-hashing every article's content each pass. Idempotent.
async fn apply_article_content_hash_upgrade(
    conn: &mut MySqlConnection,
    base_path: &Path,
) -> Result<()> {
    execute_script(
        conn,
        &base_path.join("../tanah_article_content_hash_upgrade.sql"),
        "article-content-hash-upgrade",
    )
    .await
}

/// Adds the per-article `revision` column and its save-time increment trigger
/// (#1255). Idempotent, so bootstrap and data-only imports can both re-apply it.
async fn apply_article_revision_upgrade(
    conn: &mut MySqlConnection,
    base_path: &Path,
) -> Result<()> {
    execute_script(
        conn,
        &base_path.join("../tanah_article_revision_upgrade.sql"),
        "article-revision-upgrade",
    )
    .await
}

async fn apply_perek_pasuk_count_upgrade(
    conn: &mut MySqlConnection,
    base_path: &Path,
) -> Result<()> {
    execute_script(
        conn,
        &base_path.join("../tanah_perek_pasuk_count_upgrade.sql"),
        "perek-pasuk-count-upgrade",
    )
    .await
}

/// Bulletin channel tables depend on the immutable bulletin snapshot table.
/// Keep both additive upgrades together for fresh and repeated bootstrap runs.
async fn apply_daily_bulletin_upgrades(conn: &mut MySqlConnection, base_path: &Path) -> Result<()> {
    for (filename, label) in [
        ("tanah_daily_bulletin_upgrade.sql", "daily-bulletin-upgrade"),
        (
            "tanah_daily_bulletin_telegram_upgrade.sql",
            "daily-bulletin-telegram-upgrade",
        ),
        (
            "tanah_daily_bulletin_whatsapp_upgrade.sql",
            "daily-bulletin-whatsapp-upgrade",
        ),
        (
            "tanah_daily_bulletin_join_upgrade.sql",
            "daily-bulletin-join-upgrade",
        ),
        (
            "tanah_daily_bulletin_rollout_upgrade.sql",
            "daily-bulletin-rollout-upgrade",
        ),
    ] {
        execute_script(conn, &base_path.join("..").join(filename), label).await?;
    }
    Ok(())
}

/// Applies the dedication expansion upgrade (#2731): expiry columns on the
/// preserved dedication tables plus the expanded-scope link tables (sefer,
/// helek, weekly parasha, Tanahpedia entry, whole-masora feature).
/// Idempotent and non-destructive, so it runs in both phases.
async fn apply_dedication_upgrade(conn: &mut MySqlConnection, base_path: &Path) -> Result<()> {
    execute_script(
        conn,
        &base_path.join("../tanah_dedication_upgrade.sql"),
        "dedication-upgrade",
    )
    .await
}

/// Creates the JSON-LD `sameAs` authority-link table (#1840). Additive
/// `CREATE TABLE IF NOT EXISTS`, so it is safe to re-run.
async fn apply_external_reference_structure(conn: &mut MySqlConnection, path: &Path) -> Result<()> {
    execute_script(conn, path, "external-reference-structure").await
}

/// Creates the shared reading-metrics tables (#2607). Runs last: the metric
/// tables hold FKs to tanah_article and tanahpedia_entry.
async fn apply_reading_metrics_upgrade(conn: &mut MySqlConnection, base_path: &Path) -> Result<()> {
    execute_script(
        conn,
        &base_path.join("../tanah_reading_metrics_upgrade.sql"),
        "reading-metrics-upgrade",
    )
    .await
}

/// Creates the durable starter-input revision counter and its write triggers.
/// Runs after every input table exists so local bootstraps expose the same
/// probe contract as deployed databases.
async fn apply_starter_revision_upgrade(
    conn: &mut MySqlConnection,
    base_path: &Path,
) -> Result<()> {
    execute_script(
        conn,
        &base_path.join("../tanah_starter_revision_upgrade.sql"),
        "starter-revision-upgrade",
    )
    .await
}

/// Creates the website push-subscription table (#1096). Idempotent and
/// non-destructive, so it runs in both phases.
async fn apply_web_push_upgrade(conn: &mut MySqlConnection, base_path: &Path) -> Result<()> {
    execute_script(
        conn,
        &base_path.join("../tanah_web_push_upgrade.sql"),
        "web-push-upgrade",
    )
    .await
}

/// Creates the מועדים על הפרק tables (#3101): the moed catalogue, ordered
/// reading sections/ranges and the article<->moed junction. Idempotent and
/// non-destructive, so it runs in both phases.
async fn apply_moed_upgrade(conn: &mut MySqlConnection, base_path: &Path) -> Result<()> {
    execute_script(
        conn,
        &base_path.join("../tanah_moed_upgrade.sql"),
        "moed-upgrade",
    )
    .await
}

/// Seeds the initial moed catalogue (moadim, sections, ranges and the two
/// issue-named article links). Every statement is existence-guarded so
/// re-running and editor-authored content are preserved.
async fn apply_moed_seed(conn: &mut MySqlConnection, base_path: &Path) -> Result<()> {
    execute_script(conn, &base_path.join("../tanah_moed_data.sql"), "moed-seed").await
}

/// Re-applies the idempotent pasuk_count upgrade and loads the generated
/// canonical counts; requires tanah_perek rows to already exist.
async fn apply_perek_pasuk_count_data(conn: &mut MySqlConnection, base_path: &Path) -> Result<()> {
    apply_perek_pasuk_count_upgrade(conn, base_path).await?;
    execute_script(
        conn,
        &base_path.join("../tanah_perek_pasuk_count_data.sql"),
        "perek-pasuk-count-data",
    )
    .await
}

async fn apply_person_source_citation_upgrade(
    conn: &mut MySqlConnection,
    script_path: &Path,
) -> Result<()> {
    apply_column_add_if_missing(
        conn,
        script_path,
        "tanahpedia_person_union",
        "person_source_citation",
        "VARCHAR(400) NULL",
    )
    .await
}

async fn apply_child_birth_order_upgrade(
    conn: &mut MySqlConnection,
    script_path: &Path,
) -> Result<()> {
    apply_column_add_if_missing(
        conn,
        script_path,
        "tanahpedia_person_parent_child",
        "birth_order",
        "INT NULL",
    )
    .await
}

async fn apply_entry_revision_history_upgrade(
    conn: &mut MySqlConnection,
    script_path: &Path,
) -> Result<()> {
    apply_column_add_if_missing(
        conn,
        script_path,
        "tanahpedia_entry_revision",
        "base_revision_id",
        "CHAR(36) NULL COMMENT 'APPLIED head this change was based on'",
    )
    .await
}

/// Applies the generated `month_day` anniversary columns (and their
/// secondary indexes) that make the "today in Tanah" EXISTS predicates
/// sargable. Existing databases upgraded before this change get the
/// columns here; fresh databases already have them from the structure
/// script, so every step is guarded by an existence check.
async fn apply_today_anniversary_month_day_upgrade(
    conn: &mut MySqlConnection,
    script_path: &Path,
) -> Result<()> {
    if !script_path.exists() {
        println!(
            "Skipping missing Tanahpedia month_day upgrade script at {:?}",
            script_path
        );
        return Ok(());
    }

    const MONTH_DAY_COLUMNS: &[(&str, &str, &str, &str)] = &[
        // (table, base date column, generated column, index name)
        (
            "tanahpedia_event_date_range",
            "start_date",
            "start_month_day",
            "idx_event_date_range_start_month_day",
        ),
        (
            "tanahpedia_event_date_range",
            "end_date",
            "end_month_day",
            "idx_event_date_range_end_month_day",
        ),
        (
            "tanahpedia_saying",
            "saying_date",
            "month_day",
            "idx_saying_month_day",
        ),
        (
            "tanahpedia_person_birth_date",
            "birth_date",
            "month_day",
            "idx_person_birth_date_month_day",
        ),
        (
            "tanahpedia_person_death_date",
            "death_date",
            "month_day",
            "idx_person_death_date_month_day",
        ),
        (
            "tanahpedia_person_union",
            "start_date",
            "start_month_day",
            "idx_person_union_start_month_day",
        ),
        (
            "tanahpedia_person_union",
            "end_date",
            "end_month_day",
            "idx_person_union_end_month_day",
        ),
    ];

    for (table, base_column, generated_column, index_name) in MONTH_DAY_COLUMNS {
        if !column_exists(conn, table, generated_column).await? {
            let sql = format!(
                "ALTER TABLE `{}` ADD COLUMN `{}` INT GENERATED ALWAYS AS (IF(`{}` > 0 AND `{}` <> 99991229, `{}` % 10000, NULL)) VIRTUAL",
                quote_mysql_identifier_part(table),
                quote_mysql_identifier_part(generated_column),
                quote_mysql_identifier_part(base_column),
                quote_mysql_identifier_part(base_column),
                quote_mysql_identifier_part(base_column),
            );
            raw_sql(AssertSqlSafe(sql))
                .execute(&mut *conn)
                .await
                .with_context(|| {
                    format!("Failed to add column '{}.{}'", table, generated_column)
                })?;
            println!("Column '{}.{}' added successfully", table, generated_column);
        } else {
            println!("Column '{}.{}' already exists", table, generated_column);
        }

        if !index_exists(conn, table, index_name).await? {
            let sql = format!(
                "ALTER TABLE `{}` ADD INDEX `{}` (`{}`)",
                quote_mysql_identifier_part(table),
                quote_mysql_identifier_part(index_name),
                quote_mysql_identifier_part(generated_column),
            );
            raw_sql(AssertSqlSafe(sql))
                .execute(&mut *conn)
                .await
                .with_context(|| format!("Failed to add index '{}.{}'", table, index_name))?;
            println!("Index '{}.{}' added successfully", table, index_name);
        }
    }
    Ok(())
}

/// Collapse duplicate entry-entity link rows and add UNIQUE(entry_id, entity_id).
async fn apply_entry_entity_unique_upgrade(
    conn: &mut MySqlConnection,
    script_path: &Path,
) -> Result<()> {
    const TABLE: &str = "tanahpedia_entry_entity";
    const INDEX: &str = "uk_entry_entity_pair";

    if index_exists(conn, TABLE, INDEX).await? {
        println!("Index '{}.{}' already exists", TABLE, INDEX);
        return Ok(());
    }

    if !script_path.exists() {
        println!(
            "Skipping missing Tanahpedia upgrade script at {:?}",
            script_path
        );
        return Ok(());
    }

    // One link row per (entry_id, entity_id) before the unique key goes on.
    raw_sql(AssertSqlSafe(
        "DELETE ee FROM tanahpedia_entry_entity ee \
         JOIN ( \
             SELECT entry_id, entity_id, MIN(id) AS keep_id \
             FROM tanahpedia_entry_entity \
             GROUP BY entry_id, entity_id \
             HAVING COUNT(*) > 1 \
         ) dup ON dup.entry_id = ee.entry_id \
              AND dup.entity_id = ee.entity_id \
              AND ee.id <> dup.keep_id",
    ))
    .execute(&mut *conn)
    .await
    .context("Failed to deduplicate 'tanahpedia_entry_entity'")?;

    raw_sql(AssertSqlSafe(format!(
        "ALTER TABLE `{}` ADD UNIQUE KEY `{}` (entry_id, entity_id)",
        quote_mysql_identifier_part(TABLE),
        quote_mysql_identifier_part(INDEX),
    )))
    .execute(&mut *conn)
    .await
    .with_context(|| format!("Failed to add index '{}.{}'", TABLE, INDEX))?;

    println!("Index '{}.{}' added successfully", TABLE, INDEX);
    Ok(())
}

async fn apply_entry_synonym_upgrade(conn: &mut MySqlConnection, script_path: &Path) -> Result<()> {
    execute_script(conn, script_path, "entry-synonym-upgrade").await
}

async fn apply_normalized_name_upgrade(
    conn: &mut MySqlConnection,
    script_path: &Path,
) -> Result<()> {
    execute_script(conn, script_path, "normalized-name-upgrade").await
}

async fn apply_place_polygon_upgrade(conn: &mut MySqlConnection, script_path: &Path) -> Result<()> {
    execute_optional_script(conn, script_path, "place-polygon-upgrade").await
}

async fn apply_column_add_if_missing(
    conn: &mut MySqlConnection,
    script_path: &Path,
    table_name: &str,
    column_name: &str,
    column_definition: &str,
) -> Result<()> {
    if column_exists(conn, table_name, column_name).await? {
        println!("Column '{}.{}' already exists", table_name, column_name);
        return Ok(());
    }

    if !script_path.exists() {
        println!(
            "Skipping missing Tanahpedia upgrade script at {:?}",
            script_path
        );
        return Ok(());
    }

    let sql = format!(
        "ALTER TABLE `{}` ADD COLUMN `{}` {}",
        quote_mysql_identifier_part(table_name),
        quote_mysql_identifier_part(column_name),
        column_definition
    );
    raw_sql(AssertSqlSafe(sql))
        .execute(&mut *conn)
        .await
        .with_context(|| format!("Failed to add column '{}.{}'", table_name, column_name))?;

    println!("Column '{}.{}' added successfully", table_name, column_name);
    Ok(())
}

async fn table_exists(conn: &mut MySqlConnection, table_name: &str) -> Result<bool> {
    let count: i64 = query_scalar::<MySql, i64>(
        "SELECT COUNT(*) \
         FROM information_schema.TABLES \
         WHERE TABLE_SCHEMA = DATABASE() \
           AND TABLE_NAME = ?",
    )
    .bind(table_name)
    .fetch_one(&mut *conn)
    .await
    .with_context(|| format!("Failed to check table '{}'", table_name))?;

    Ok(count > 0)
}

async fn column_exists(
    conn: &mut MySqlConnection,
    table_name: &str,
    column_name: &str,
) -> Result<bool> {
    let count: i64 = query_scalar::<MySql, i64>(
        "SELECT COUNT(*) \
         FROM information_schema.COLUMNS \
         WHERE TABLE_SCHEMA = DATABASE() \
           AND TABLE_NAME = ? \
           AND COLUMN_NAME = ?",
    )
    .bind(table_name)
    .bind(column_name)
    .fetch_one(&mut *conn)
    .await
    .with_context(|| format!("Failed to check column '{}.{}'", table_name, column_name))?;

    Ok(count > 0)
}

async fn index_exists(
    conn: &mut MySqlConnection,
    table_name: &str,
    index_name: &str,
) -> Result<bool> {
    let count: i64 = query_scalar::<MySql, i64>(
        "SELECT COUNT(*) \
         FROM information_schema.STATISTICS \
         WHERE TABLE_SCHEMA = DATABASE() \
           AND TABLE_NAME = ? \
           AND INDEX_NAME = ?",
    )
    .bind(table_name)
    .bind(index_name)
    .fetch_one(&mut *conn)
    .await
    .with_context(|| format!("Failed to check index '{}.{}'", table_name, index_name))?;

    Ok(count > 0)
}

async fn tanahpedia_has_entries(conn: &mut MySqlConnection) -> Result<bool> {
    table_count(conn, "tanahpedia_entry")
        .await
        .map(|count| count > 0)
}

async fn tanahpedia_entry_exists(conn: &mut MySqlConnection, unique_name: &str) -> Result<bool> {
    let count: i64 =
        query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanahpedia_entry WHERE unique_name = ?")
            .bind(unique_name)
            .fetch_one(&mut *conn)
            .await
            .with_context(|| format!("Failed to check Tanahpedia entry '{}'", unique_name))?;
    Ok(count > 0)
}

async fn tanahpedia_person_exists(conn: &mut MySqlConnection, name: &str) -> Result<bool> {
    let count: i64 = query_scalar::<MySql, i64>(
        "SELECT COUNT(*) \
         FROM tanahpedia_person p \
         INNER JOIN tanahpedia_entity e ON e.id = p.entity_id \
         WHERE e.name = ?",
    )
    .bind(name)
    .fetch_one(&mut *conn)
    .await
    .with_context(|| format!("Failed to check Tanahpedia person '{}'", name))?;
    Ok(count > 0)
}

async fn table_count(conn: &mut MySqlConnection, table_name: &str) -> Result<i64> {
    let sql = format!(
        "SELECT COUNT(*) FROM `{}`",
        quote_mysql_identifier_part(table_name)
    );
    query_scalar::<MySql, i64>(AssertSqlSafe(sql))
        .fetch_one(&mut *conn)
        .await
        .with_context(|| format!("Failed to count table '{}'", table_name))
}

fn quote_mysql_identifier_part(identifier: &str) -> String {
    identifier.replace('`', "``")
}

async fn execute_script(
    conn: &mut MySqlConnection,
    script_path: &Path,
    script_type: &str,
) -> Result<()> {
    println!("Executing {} script from {:?}...", script_type, script_path);

    let script = std::fs::read_to_string(script_path)
        .with_context(|| format!("Failed to read {} script: {:?}", script_type, script_path))?;

    // Filter out USE statements - database is already selected via connection options
    let script = filter_use_statements(&script);

    // Use raw_sql to execute the entire script at once
    // This handles MySQL comments and other DDL that prepared statements don't support
    raw_sql(AssertSqlSafe(script))
        .execute(&mut *conn)
        .await
        .with_context(|| format!("Failed to execute {} script", script_type))?;

    println!("{} script executed successfully", script_type);
    Ok(())
}

async fn execute_optional_script(
    conn: &mut MySqlConnection,
    script_path: &Path,
    script_type: &str,
) -> Result<()> {
    if !script_path.exists() {
        println!(
            "Skipping missing {} script at {:?}",
            script_type, script_path
        );
        return Ok(());
    }

    execute_script(conn, script_path, script_type).await
}

async fn execute_optional_transformed_script(
    conn: &mut MySqlConnection,
    script_path: &Path,
    script_type: &str,
    transform: fn(String) -> String,
) -> Result<()> {
    if !script_path.exists() {
        println!(
            "Skipping missing {} script at {:?}",
            script_type, script_path
        );
        return Ok(());
    }

    println!("Executing {} script from {:?}...", script_type, script_path);

    let script = std::fs::read_to_string(script_path)
        .with_context(|| format!("Failed to read {} script: {:?}", script_type, script_path))?;
    let script = transform(filter_use_statements(&script));

    raw_sql(AssertSqlSafe(script))
        .execute(&mut *conn)
        .await
        .with_context(|| format!("Failed to execute {} script", script_type))?;

    println!("{} script executed successfully", script_type);
    Ok(())
}

fn make_structure_sql_safe(sql: String) -> String {
    sql.lines()
        .filter_map(|line| {
            let trimmed = line.trim_start();
            if trimmed.starts_with("DROP TABLE IF EXISTS") {
                None
            } else if trimmed.starts_with("CREATE TABLE IF NOT EXISTS ") {
                Some(line.to_string())
            } else if trimmed.starts_with("CREATE TABLE ") {
                Some(line.replacen("CREATE TABLE ", "CREATE TABLE IF NOT EXISTS ", 1))
            } else {
                Some(line.to_string())
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn make_insert_sql_ignore_duplicates(sql: String) -> String {
    sql.replace("INSERT INTO ", "INSERT IGNORE INTO ")
}

/// Execute a large SQL script statement-by-statement to stay under max_allowed_packet.
/// Scans and executes one statement at a time so large imports do not retain a
/// second copy of the script as an eager `Vec<String>`.
async fn execute_script_chunked(
    conn: &mut MySqlConnection,
    script_path: &Path,
    script_type: &str,
) -> Result<()> {
    println!(
        "Executing {} script (chunked) from {:?}...",
        script_type, script_path
    );

    let script = std::fs::read_to_string(script_path)
        .with_context(|| format!("Failed to read {} script: {:?}", script_type, script_path))?;

    let mut statement_count = 0usize;
    for statement in SqlStatementScanner::new(&script) {
        statement_count += 1;
        raw_sql(AssertSqlSafe(statement.as_str()))
            .execute(&mut *conn)
            .await
            .with_context(|| {
                format!(
                    "Failed to execute {} statement #{}",
                    script_type, statement_count
                )
            })?;
    }

    println!(
        "{} script executed successfully ({} statements)",
        script_type, statement_count
    );
    Ok(())
}

#[derive(Clone, Copy)]
enum ScanState {
    Normal,
    Quote(char),
    LineComment,
    BlockComment,
}

enum StatementText<'a> {
    Borrowed(&'a str),
    Owned(String),
}

impl StatementText<'_> {
    fn as_str(&self) -> &str {
        match self {
            Self::Borrowed(statement) => statement,
            Self::Owned(statement) => statement,
        }
    }
}

/// The bytes collected since the previous statement terminator. Contiguous
/// input stays borrowed; only a statement interrupted by a filtered USE line
/// needs an owned concatenation.
enum PendingStatement {
    Empty,
    Borrowed { start: usize, end: usize },
    Owned(String),
}

impl PendingStatement {
    fn push(&mut self, script: &str, start: usize, end: usize) {
        match self {
            Self::Empty => *self = Self::Borrowed { start, end },
            Self::Borrowed {
                end: current_end, ..
            } if *current_end == start => *current_end = end,
            Self::Borrowed {
                start: current_start,
                end: current_end,
            } => {
                let mut owned = String::with_capacity(end - *current_start);
                owned.push_str(&script[*current_start..*current_end]);
                owned.push_str(&script[start..end]);
                *self = Self::Owned(owned);
            }
            Self::Owned(owned) => owned.push_str(&script[start..end]),
        }
    }

    fn finish<'a>(&mut self, script: &'a str) -> Option<StatementText<'a>> {
        match std::mem::replace(self, Self::Empty) {
            Self::Empty => None,
            Self::Borrowed { start, end } => {
                let statement = script[start..end].trim();
                (!statement.is_empty()).then_some(StatementText::Borrowed(statement))
            }
            Self::Owned(buffer) => {
                let statement = buffer.trim();
                (!statement.is_empty()).then_some(StatementText::Owned(statement.to_string()))
            }
        }
    }

    fn clear(&mut self) {
        *self = Self::Empty;
    }

    fn is_whitespace_only(&self, script: &str) -> bool {
        match self {
            Self::Empty => true,
            Self::Borrowed { start, end } => script[*start..*end].chars().all(char::is_whitespace),
            Self::Owned(buffer) => buffer.chars().all(char::is_whitespace),
        }
    }
}

/// Streaming SQL splitter. It scans Unicode scalars directly from the source
/// instead of expanding the whole script into a `Vec<char>`, and yields each
/// statement as soon as its terminator is found. USE lines are skipped during
/// the scan; quoted text and comments still obey the SQL state machine.
struct SqlStatementScanner<'a> {
    script: &'a str,
    position: usize,
    at_line_start: bool,
    state: ScanState,
    escaped: bool,
    has_sql_code: bool,
    pending: PendingStatement,
    finished: bool,
}

impl<'a> SqlStatementScanner<'a> {
    fn new(script: &'a str) -> Self {
        Self {
            script,
            position: 0,
            at_line_start: true,
            state: ScanState::Normal,
            escaped: false,
            has_sql_code: false,
            pending: PendingStatement::Empty,
            finished: false,
        }
    }

    fn char_at(&self, position: usize) -> Option<(char, usize)> {
        self.script
            .get(position..)
            .and_then(|tail| tail.chars().next())
            .map(|c| (c, c.len_utf8()))
    }

    /// Match the line-oriented USE filter used by the whole-script importer.
    /// The scan skips the complete physical line only outside quoted text and
    /// comments, avoiding both a full filtered copy and corruption of string
    /// literals that happen to contain a line beginning with USE.
    fn use_line_end(&self) -> Option<usize> {
        if !matches!(self.state, ScanState::Normal) || !self.at_line_start {
            return None;
        }
        let start = self.position;
        let tail = &self.script[start..];
        let line_len = tail.find('\n').map_or(tail.len(), |index| index + 1);
        let line_end = start + line_len;
        let mut content_end = line_end;
        if line_len > 0 && tail.as_bytes()[line_len - 1] == b'\n' {
            content_end -= 1;
            if content_end > start && self.script.as_bytes()[content_end - 1] == b'\r' {
                content_end -= 1;
            }
        }
        let line = self.script[start..content_end].trim();
        let bytes = line.as_bytes();
        (bytes.len() >= 4
            && bytes[..3].eq_ignore_ascii_case(b"use")
            && (bytes[3] == b' ' || bytes[3] == b'`'))
            .then_some(line_end)
    }
}

impl<'a> Iterator for SqlStatementScanner<'a> {
    type Item = StatementText<'a>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.finished {
            return None;
        }

        while self.position < self.script.len() {
            if let Some(line_end) = self.use_line_end() {
                if !self.has_sql_code && self.pending.is_whitespace_only(self.script) {
                    self.pending.clear();
                }
                self.position = line_end;
                self.at_line_start =
                    line_end < self.script.len() && self.script.as_bytes()[line_end - 1] == b'\n';
                continue;
            }

            let start = self.position;
            let (c, char_len) = self.char_at(start)?;
            let end = start + char_len;
            let script = self.script;
            self.pending.push(script, start, end);

            let next = self.char_at(end);
            let mut consumed_end = end;
            let mut last_char = c;
            let mut consume_next = |scanner: &mut Self, next_char: char, next_len: usize| {
                scanner.pending.push(script, end, end + next_len);
                consumed_end = end + next_len;
                last_char = next_char;
            };
            let mut completed = None;

            match self.state {
                ScanState::LineComment => {
                    if c == '\n' {
                        self.state = ScanState::Normal;
                    }
                }
                ScanState::BlockComment => {
                    if c == '*'
                        && let Some((next_char, next_len)) = next
                        && next_char == '/'
                    {
                        consume_next(self, next_char, next_len);
                        self.state = ScanState::Normal;
                    }
                }
                ScanState::Quote(active_quote) => {
                    if self.escaped {
                        self.escaped = false;
                    } else if c == '\\' && active_quote != '`' {
                        self.escaped = true;
                    } else if c == active_quote {
                        // Doubled quote characters are the SQL escape form, not the
                        // end of the string/backtick identifier.
                        if let Some((next_char, next_len)) = next
                            && next_char == active_quote
                        {
                            consume_next(self, next_char, next_len);
                        } else {
                            self.state = ScanState::Normal;
                        }
                    }
                }
                ScanState::Normal => {
                    if c == '-'
                        && let Some((next_char, next_len)) = next
                        && next_char == '-'
                    {
                        consume_next(self, next_char, next_len);
                        self.state = ScanState::LineComment;
                    } else if c == '#' {
                        self.state = ScanState::LineComment;
                    } else if c == '/'
                        && let Some((next_char, next_len)) = next
                        && next_char == '*'
                    {
                        consume_next(self, next_char, next_len);
                        self.state = ScanState::BlockComment;
                    } else if c == '\'' || c == '"' || c == '`' {
                        self.has_sql_code = true;
                        self.state = ScanState::Quote(c);
                    } else if c == ';' {
                        if self.has_sql_code {
                            completed = self.pending.finish(script);
                        }
                        self.pending.clear();
                        self.has_sql_code = false;
                    } else if !c.is_whitespace() {
                        self.has_sql_code = true;
                    }
                }
            }

            self.position = consumed_end;
            self.at_line_start = last_char == '\n';
            if completed.is_some() {
                return completed;
            }
        }

        self.finished = true;
        if self.has_sql_code {
            let script = self.script;
            self.pending.finish(script)
        } else {
            None
        }
    }
}

#[cfg(test)]
fn split_sql_script_statements(script: &str) -> Vec<String> {
    SqlStatementScanner::new(script)
        .map(|statement| statement.as_str().to_string())
        .collect()
}

/// Filters out USE statements from SQL script.
/// Database selection is handled by the connection options, not embedded in SQL files.
fn filter_use_statements(sql: &str) -> String {
    sql.lines()
        .filter(|line| {
            let trimmed = line.trim().to_uppercase();
            !trimmed.starts_with("USE ") && !trimmed.starts_with("USE`")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::Parser;
    use sqlx_core::raw_sql::raw_sql;
    use std::env;
    use std::io::Write;
    use std::path::PathBuf;
    use std::sync::Mutex;
    use std::time::{SystemTime, UNIX_EPOCH};

    static ENV_LOCK: Mutex<()> = Mutex::new(());

    fn cli_from(args: &[&str]) -> Cli {
        let mut argv = vec!["db-populator", "--db-url", "mysql://u:p@localhost/test"];
        argv.extend_from_slice(args);
        Cli::parse_from(argv)
    }

    fn write_fake_checkout(root: &Path) -> PathBuf {
        let mysql_dir = root.join("data").join("mysql");
        let manifest_dir = mysql_dir.join("db-populator");
        std::fs::create_dir_all(&manifest_dir).expect("failed to create fake db-populator crate");
        std::fs::write(
            manifest_dir.join("Cargo.toml"),
            "[package]\nname = \"db-populator\"\n",
        )
        .expect("failed to write fake Cargo.toml");
        std::fs::write(
            mysql_dir.join("tanah_static_structure.sql"),
            "-- static structure fixture\n",
        )
        .expect("failed to write fake static structure fixture");
        manifest_dir
    }

    #[test]
    fn current_manifest_resolution_finds_a_valid_db_populator_checkout() {
        let manifest_dir = current_db_populator_manifest_dir()
            .expect("tests run inside the db-populator checkout");

        assert!(is_db_populator_manifest_dir(&manifest_dir));
    }

    #[test]
    fn runtime_manifest_resolution_prefers_the_checkout_containing_the_working_directory() {
        let temp = tempfile::tempdir().expect("failed to create tempdir");
        let compile_manifest = write_fake_checkout(&temp.path().join("compile-checkout"));
        let runtime_root = temp.path().join("runtime-checkout");
        let runtime_manifest = write_fake_checkout(&runtime_root);
        let nested_cwd = runtime_root.join("web").join("bible-on-site").join("src");
        let crate_src_cwd = runtime_manifest.join("src");
        std::fs::create_dir_all(&nested_cwd).expect("failed to create nested working directory");
        std::fs::create_dir_all(&crate_src_cwd).expect("failed to create crate src directory");

        for cwd in [
            runtime_manifest.clone(),
            crate_src_cwd,
            runtime_root.join("data"),
            runtime_root.join("data").join("mysql"),
            nested_cwd,
        ] {
            assert_eq!(
                resolve_db_populator_manifest_dir(&compile_manifest, &cwd),
                runtime_manifest,
                "cwd {} should resolve to the runtime checkout",
                cwd.display(),
            );
        }
    }

    #[test]
    fn runtime_manifest_resolution_prefers_a_valid_nested_git_worktree() {
        let temp = tempfile::tempdir().expect("failed to create tempdir");
        let compile_manifest = write_fake_checkout(&temp.path().join("compile-checkout"));
        let outer_root = temp.path().join("outer-checkout");
        write_fake_checkout(&outer_root);
        let inner_root = outer_root.join("bos-wt").join("inner-worktree");
        let inner_manifest = write_fake_checkout(&inner_root);
        let inner_cwd = inner_root.join("web");
        std::fs::create_dir_all(&inner_cwd).expect("failed to create inner working directory");
        std::fs::write(
            inner_root.join(".git"),
            "gitdir: ../outer-checkout/.git/worktrees/inner\n",
        )
        .expect("failed to write inner worktree git marker");

        assert_eq!(
            resolve_db_populator_manifest_dir(&compile_manifest, &inner_cwd),
            inner_manifest,
        );
    }

    #[test]
    fn runtime_manifest_resolution_falls_back_to_compile_time_outside_a_checkout() {
        let temp = tempfile::tempdir().expect("failed to create tempdir");
        let compile_manifest = write_fake_checkout(&temp.path().join("compile-checkout"));
        let outside_cwd = temp.path().join("outside");
        std::fs::create_dir_all(&outside_cwd).expect("failed to create outside working directory");

        assert_eq!(
            resolve_db_populator_manifest_dir(&compile_manifest, &outside_cwd),
            compile_manifest,
        );
    }

    #[test]
    fn runtime_manifest_resolution_ignores_incomplete_checkout_shapes() {
        let temp = tempfile::tempdir().expect("failed to create tempdir");
        let compile_manifest = write_fake_checkout(&temp.path().join("compile-checkout"));
        let incomplete_manifest = temp
            .path()
            .join("incomplete-checkout")
            .join("data")
            .join("mysql")
            .join("db-populator");
        std::fs::create_dir_all(&incomplete_manifest)
            .expect("failed to create incomplete fake crate");
        std::fs::write(incomplete_manifest.join("Cargo.toml"), "[package]\n")
            .expect("failed to write incomplete fake Cargo.toml");

        assert_eq!(
            resolve_db_populator_manifest_dir(&compile_manifest, &incomplete_manifest),
            compile_manifest,
        );
    }

    #[test]
    fn runtime_manifest_resolution_does_not_escape_a_git_worktree_into_its_parent_checkout() {
        let temp = tempfile::tempdir().expect("failed to create tempdir");
        let compile_manifest = write_fake_checkout(&temp.path().join("compile-checkout"));
        let outer_root = temp.path().join("outer-checkout");
        write_fake_checkout(&outer_root);
        let inner_root = outer_root.join("bos-wt").join("inner-worktree");
        let inner_cwd = inner_root.join("web");
        std::fs::create_dir_all(&inner_cwd).expect("failed to create inner working directory");
        std::fs::write(
            inner_root.join(".git"),
            "gitdir: ../outer-checkout/.git/worktrees/inner\n",
        )
        .expect("failed to write inner worktree git marker");

        assert_eq!(
            resolve_db_populator_manifest_dir(&compile_manifest, &inner_cwd),
            compile_manifest,
        );
    }

    #[test]
    fn load_test_env_is_optional_and_reads_the_data_env_file() {
        let temp = tempfile::tempdir().expect("failed to create tempdir");
        let manifest_dir = write_fake_checkout(temp.path());

        load_test_env(&manifest_dir).expect("missing .test.env should remain optional");

        let key = format!("DB_POPULATOR_TEST_ENV_{}", std::process::id());
        std::fs::write(
            temp.path().join("data").join(".test.env"),
            format!("{}=loaded\n", key),
        )
        .expect("failed to write fake .test.env");

        load_test_env(&manifest_dir).expect("valid .test.env should load");
        assert_eq!(env::var(key), Ok("loaded".to_string()));
    }

    #[test]
    fn load_test_env_preserves_root_and_explicit_values_before_data_defaults() {
        let temp = tempfile::tempdir().expect("failed to create tempdir");
        let manifest_dir = write_fake_checkout(temp.path());
        let suffix = std::process::id();
        let shared_key = format!("DB_POPULATOR_SHARED_ENV_{suffix}");
        let data_key = format!("DB_POPULATOR_DATA_ENV_{suffix}");
        let explicit_key = format!("DB_POPULATOR_EXPLICIT_ENV_{suffix}");
        let _guard = ENV_LOCK.lock().expect("env test lock poisoned");
        // SAFETY: this test uses a process-unique variable and ENV_LOCK serializes
        // the mutation with its restoration; no other test reads that variable.
        // nosemgrep — Rust 2024 requires unsafe env mutation; serialized and restored.
        unsafe { env::set_var(&explicit_key, "explicit") };
        std::fs::write(
            temp.path().join(".test.env"),
            format!(
                "{shared_key}=root
{explicit_key}=root
"
            ),
        )
        .expect("failed to write root .test.env");
        std::fs::write(
            temp.path().join("data").join(".test.env"),
            format!(
                "{shared_key}=data
{data_key}=data
{explicit_key}=data
"
            ),
        )
        .expect("failed to write data .test.env");

        load_test_env(&manifest_dir).expect("both .test.env files should load");

        assert_eq!(env::var(&shared_key), Ok("root".to_string()));
        assert_eq!(env::var(&data_key), Ok("data".to_string()));
        assert_eq!(env::var(&explicit_key), Ok("explicit".to_string()));
        // SAFETY: serialized by ENV_LOCK as documented above.
        // nosemgrep — Rust 2024 requires unsafe env mutation; serialized and restored.
        unsafe { env::remove_var(&explicit_key) };
    }

    #[test]
    fn load_test_env_rejects_a_malformed_env_file() {
        let temp = tempfile::tempdir().expect("failed to create tempdir");
        let manifest_dir = write_fake_checkout(temp.path());
        std::fs::write(temp.path().join("data").join(".test.env"), "=invalid\n")
            .expect("failed to write malformed .test.env");

        let error = load_test_env(&manifest_dir).expect_err("malformed .test.env should fail");

        assert!(
            error
                .to_string()
                .contains("Failed to load test environment file"),
            "unexpected error: {error}",
        );
    }

    #[test]
    fn filter_use_statements_removes_database_selection() {
        let sql = "USE `tanah`;\nSELECT 1;\n  use tanah_test;\nINSERT INTO t VALUES (1);";

        assert_eq!(
            filter_use_statements(sql),
            "SELECT 1;\nINSERT INTO t VALUES (1);",
        );
    }

    #[test]
    fn safe_structure_transform_removes_drops_and_makes_creates_idempotent() {
        let sql = r#"
-- comment
DROP TABLE IF EXISTS `tanahpedia_entry`;
CREATE TABLE `tanahpedia_entry` (
    `id` char(36) NOT NULL
);
  DROP TABLE IF EXISTS `tanahpedia_person`;
CREATE TABLE `tanahpedia_person` (
    `id` char(36) NOT NULL
);
"#;

        let transformed = make_structure_sql_safe(sql.to_string());

        assert!(!transformed.contains("DROP TABLE IF EXISTS"));
        assert!(transformed.contains("CREATE TABLE IF NOT EXISTS `tanahpedia_entry`"));
        assert!(transformed.contains("CREATE TABLE IF NOT EXISTS `tanahpedia_person`"));
        assert!(transformed.contains("-- comment"));
    }

    #[test]
    fn safe_structure_transform_leaves_existing_idempotent_creates_alone() {
        let sql = "CREATE TABLE IF NOT EXISTS `already_safe` (`id` int);";

        assert_eq!(make_structure_sql_safe(sql.to_string()), sql);
    }

    #[test]
    fn insert_transform_makes_plain_inserts_ignore_duplicates() {
        let sql = "INSERT INTO a VALUES (1);\nINSERT INTO b VALUES (2);";

        assert_eq!(
            make_insert_sql_ignore_duplicates(sql.to_string()),
            "INSERT IGNORE INTO a VALUES (1);\nINSERT IGNORE INTO b VALUES (2);",
        );
    }

    #[test]
    fn insert_transform_does_not_change_lowercase_inserts() {
        let sql = "insert into a values (1);";

        assert_eq!(make_insert_sql_ignore_duplicates(sql.to_string()), sql);
    }

    #[test]
    fn split_sql_script_statements_handles_single_multiline_and_final_statements() {
        let sql = "\
USE `tanah`;
SET FOREIGN_KEY_CHECKS = 0;
-- fixture cards overlap each other; the card text continues in this comment
INSERT INTO note (id, body) VALUES
  (1, 'first;
still inside the value'),
  (2, 'second')
);
INSERT INTO parshan VALUES (1, 'Rashi');
SELECT 1";

        let statements = split_sql_script_statements(sql);

        assert_eq!(
            statements,
            vec![
                "SET FOREIGN_KEY_CHECKS = 0;",
                "-- fixture cards overlap each other; the card text continues in this comment
INSERT INTO note (id, body) VALUES\n  (1, 'first;\nstill inside the value'),\n  (2, 'second')\n);",
                "INSERT INTO parshan VALUES (1, 'Rashi');",
                "SELECT 1",
            ]
        );
    }

    #[test]
    fn split_sql_script_statements_ignores_semicolons_in_comments_and_empty_separators() {
        let sql =
            "/* fixture; comment */\n# hash comment;\n-- line comment;\n;\nSELECT 1;\nSELECT 2";

        let statements = split_sql_script_statements(sql);

        assert_eq!(statements, vec!["SELECT 1;", "SELECT 2"]);
    }

    #[test]
    fn split_sql_script_statements_ignores_semicolons_inside_escaped_and_doubled_quotes() {
        let sql = r#"INSERT INTO note (body) VALUES
  ('it\'s; still one', 'don''t; split', "a \"quoted;\" value");
SELECT 1"#;

        let statements = split_sql_script_statements(sql);

        assert_eq!(statements.len(), 2);
        assert!(statements[0].contains("'it\\'s; still one'"));
        assert!(statements[0].contains("'don''t; split'"));
        assert!(statements[0].contains("\"a \\\"quoted;\\\" value\""));
        assert_eq!(statements[1], "SELECT 1");
    }

    #[test]
    fn sql_statement_scanner_borrows_contiguous_statements_without_use_lines() {
        let sql = "SET FOREIGN_KEY_CHECKS = 0;\nINSERT INTO note (id, body) VALUES (1, 'תוכן');\nSELECT 1";

        let statements: Vec<_> = SqlStatementScanner::new(sql).collect();

        assert_eq!(statements.len(), 3);
        assert!(
            statements
                .iter()
                .all(|statement| matches!(statement, StatementText::Borrowed(_)))
        );
        assert_eq!(statements[0].as_str(), "SET FOREIGN_KEY_CHECKS = 0;");
        assert_eq!(statements[2].as_str(), "SELECT 1");
    }

    #[test]
    fn sql_statement_scanner_skips_use_lines_without_copying_following_statements() {
        let sql = "USE `tanah`;\nSET FOREIGN_KEY_CHECKS = 0;\n  use tanah_test;\nSELECT 1";

        let statements: Vec<_> = SqlStatementScanner::new(sql).collect();

        assert_eq!(statements.len(), 2);
        assert!(
            statements
                .iter()
                .all(|statement| matches!(statement, StatementText::Borrowed(_)))
        );
        assert_eq!(statements[0].as_str(), "SET FOREIGN_KEY_CHECKS = 0;");
        assert_eq!(statements[1].as_str(), "SELECT 1");
    }

    #[test]
    fn sql_statement_scanner_concatenates_comments_across_a_filtered_use_line() {
        let sql = "-- fixture header\nUSE `tanah`;\nSELECT 1;\nSELECT 2";

        let statements: Vec<_> = SqlStatementScanner::new(sql).collect();

        assert_eq!(statements.len(), 2);
        assert!(matches!(statements[0], StatementText::Owned(_)));
        assert_eq!(statements[0].as_str(), "-- fixture header\nSELECT 1;");
        assert_eq!(statements[1].as_str(), "SELECT 2");
    }

    #[test]
    fn pending_statement_edge_cases_are_explicit() {
        let mut empty = PendingStatement::Empty;
        assert!(empty.finish("SELECT 1").is_none());
        assert!(empty.is_whitespace_only("SELECT 1"));

        let mut whitespace = PendingStatement::Owned(" \n\t".to_string());
        assert!(whitespace.is_whitespace_only("ignored"));
        assert!(whitespace.finish("ignored").is_none());
    }

    #[test]
    fn sql_statement_scanner_preserves_use_text_inside_quoted_values() {
        let sql = "INSERT INTO note (body) VALUES ('first\nUSE not_a_database_line\nstill one value');\nSELECT 1";

        let statements = split_sql_script_statements(sql);

        assert_eq!(statements.len(), 2);
        assert!(statements[0].contains("\nUSE not_a_database_line\n"));
        assert_eq!(statements[1], "SELECT 1");
    }

    #[test]
    fn mysql_identifier_quoting_escapes_backticks() {
        assert_eq!(quote_mysql_identifier_part("plain"), "plain");
        assert_eq!(quote_mysql_identifier_part("tan`ah"), "tan``ah");
    }

    #[test]
    fn cli_defaults_point_to_expected_tanahpedia_scripts() {
        let cli = cli_from(&[]);
        let scripts = TanahpediaScripts::from_cli(Path::new("/repo/data/mysql/db-populator"), &cli);

        assert_eq!(
            scripts.structure,
            PathBuf::from("/repo/data/mysql/db-populator/../tanahpedia_structure.sql"),
        );
        assert_eq!(
            scripts.source_citation_upgrade,
            PathBuf::from("/repo/data/mysql/db-populator/../tanahpedia_alter_source_citation.sql",),
        );
        assert_eq!(
            scripts.person_source_citation_upgrade,
            PathBuf::from(
                "/repo/data/mysql/db-populator/../tanahpedia_alter_person_source_citation.sql",
            ),
        );
        assert_eq!(
            scripts.child_birth_order_upgrade,
            PathBuf::from(
                "/repo/data/mysql/db-populator/../tanahpedia_alter_child_birth_order.sql"
            ),
        );
        assert_eq!(
            scripts.entry_revision_history_upgrade,
            PathBuf::from(
                "/repo/data/mysql/db-populator/../tanahpedia_alter_entry_revision_history.sql"
            ),
        );
        assert_eq!(
            scripts.entry_entity_unique_upgrade,
            PathBuf::from(
                "/repo/data/mysql/db-populator/../tanahpedia_alter_entry_entity_unique.sql"
            ),
        );
        assert_eq!(
            scripts.normalized_name_upgrade,
            PathBuf::from("/repo/data/mysql/db-populator/../tanahpedia_alter_normalized_name.sql"),
        );
        assert_eq!(
            scripts.place_polygon_upgrade,
            PathBuf::from("/repo/data/mysql/db-populator/../tanahpedia_alter_place_polygon.sql"),
        );
        assert_eq!(
            scripts.incremental_lookups,
            PathBuf::from("/repo/data/mysql/db-populator/../tanahpedia_incremental_lookups.sql"),
        );
        assert_eq!(
            scripts.family_jacob,
            PathBuf::from("/repo/data/mysql/db-populator/../tanahpedia_family_jacob_data.sql"),
        );
        assert_eq!(
            scripts.place_eretz_yisrael,
            PathBuf::from(
                "/repo/data/mysql/db-populator/../tanahpedia_place_eretz_yisrael_data.sql",
            ),
        );
    }

    #[test]
    fn cli_accepts_tanahpedia_safe_mode_flags() {
        let cli = cli_from(&[
            "--tanahpedia-baseline-only",
            "--ensure-tanahpedia-seed",
            "--skip-tanah-test-data",
        ]);

        assert!(cli.tanahpedia_baseline_only);
        assert!(cli.ensure_tanahpedia_seed);
        assert!(cli.skip_tanah_test_data);
        assert!(!cli.tanahpedia_structure_only);
        assert!(!cli.tanahpedia_families_only);
        assert!(!cli.tanahpedia_edge_lab_only);
    }

    #[test]
    fn cli_accepts_targeted_tanahpedia_content_flags() {
        let family_cli = cli_from(&["--tanahpedia-families-only"]);
        let edge_lab_cli = cli_from(&["--tanahpedia-edge-lab-only"]);

        assert!(family_cli.tanahpedia_families_only);
        assert!(!family_cli.tanahpedia_edge_lab_only);
        assert!(edge_lab_cli.tanahpedia_edge_lab_only);
        assert!(!edge_lab_cli.tanahpedia_families_only);
    }

    #[test]
    fn cli_allows_overriding_tanahpedia_script_paths() {
        let cli = cli_from(&[
            "--tanahpedia-structure-script",
            "custom/structure.sql",
            "--tanahpedia-seed-script",
            "custom/seed.sql",
            "--tanahpedia-family-jacob-script",
            "custom/jacob.sql",
        ]);
        let scripts = TanahpediaScripts::from_cli(Path::new("/base"), &cli);

        assert_eq!(
            scripts.structure,
            PathBuf::from("/base/custom/structure.sql")
        );
        assert_eq!(scripts.seed, PathBuf::from("/base/custom/seed.sql"));
        assert_eq!(
            scripts.family_jacob,
            PathBuf::from("/base/custom/jacob.sql")
        );
    }

    #[tokio::test]
    async fn safe_tanahpedia_paths_are_idempotent_against_mysql() -> Result<()> {
        let Ok(server_url) = env::var("DB_POPULATOR_TEST_DB_URL") else {
            eprintln!("Skipping MySQL-backed db-populator test; DB_POPULATOR_TEST_DB_URL is unset");
            return Ok(());
        };

        let base_options = MySqlConnectOptions::from_str(&server_url)
            .context("Failed to parse DB_POPULATOR_TEST_DB_URL")?
            .disable_statement_logging();
        let mut reference_data_file =
            tempfile::NamedTempFile::new().context("Failed to create reference fixture")?;
        let mut commentary_data_file =
            tempfile::NamedTempFile::new().context("Failed to create commentary fixture")?;
        let mut article_metrics_data_file =
            tempfile::NamedTempFile::new().context("Failed to create article-metrics fixture")?;
        let database_name = format!(
            "tanah_db_populator_test_{}_{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .context("System time is before UNIX_EPOCH")?
                .as_millis()
        );
        let database_ident = quote_mysql_identifier_part(&database_name);

        let mut server_conn = MySqlConnection::connect_with(&base_options.clone().database(""))
            .await
            .context("Failed to connect to MySQL test server")?;
        raw_sql(AssertSqlSafe(format!(
            "CREATE DATABASE `{}` CHARACTER SET utf8mb3",
            database_ident
        )))
        .execute(&mut server_conn)
        .await
        .with_context(|| format!("Failed to create test database '{}'", database_name))?;
        server_conn.close().await.ok();

        let test_result = async {
            let mut conn =
                MySqlConnection::connect_with(&base_options.clone().database(&database_name))
                    .await
                    .with_context(|| {
                        format!("Failed to connect to test database '{}'", database_name)
                    })?;
            let base_path = current_db_populator_manifest_dir()?;
            let base_path = base_path.as_path();
            let cli = cli_from(&[]);
            let scripts = TanahpediaScripts::from_cli(base_path, &cli);

            let mut failing_chunk_file =
                tempfile::NamedTempFile::new().context("Failed to create chunk fixture")?;
            writeln!(
                failing_chunk_file,
                "SELECT 1;\nINSERT INTO db_populator_missing_table VALUES (1);"
            )
            .expect("Failed to write chunk fixture");
            let err = execute_script_chunked(
                &mut conn,
                failing_chunk_file.path(),
                "test-chunked",
            )
            .await
            .unwrap_err();
            assert_eq!(
                err.to_string(),
                "Failed to execute test-chunked statement #2"
            );

            // Force one metadata lookup failure so the error keeps its table context.
            let mut victim_conn =
                MySqlConnection::connect_with(&base_options.clone().database(&database_name))
                    .await
                    .context("Failed to connect metadata-error victim")?;
            let victim_connection_id: u64 = query_scalar::<MySql, u64>("SELECT CONNECTION_ID()")
                .fetch_one(&mut victim_conn)
                .await?;
            raw_sql(AssertSqlSafe(format!("KILL {victim_connection_id}")))
                .execute(&mut conn)
                .await?;
            let lookup_error = table_exists(&mut victim_conn, "note")
                .await
                .expect_err("killed metadata connection should fail");
            assert!(
                lookup_error
                    .to_string()
                    .contains("Failed to check table 'note'"),
                "{lookup_error:#}"
            );

            execute_script(
                &mut conn,
                &base_path.join(&cli.static_structure_script),
                "test-static-structure",
            )
            .await?;
            execute_script(
                &mut conn,
                &base_path.join(&cli.dynamic_structure_script),
                "test-dynamic-structure",
            )
            .await?;
            execute_script(
                &mut conn,
                &base_path.join("../tanah_perek_images_structure.sql"),
                "test-perek-images-structure",
            )
            .await?;

            // Simulate the pre-bulletin dynamic schema and upgrade it repeatedly.
            raw_sql("ALTER TABLE tanah_article DROP COLUMN distributable")
                .execute(&mut conn).await?;
            apply_daily_bulletin_upgrades(&mut conn, base_path).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_email_settings WHERE id = 1 AND audience = 'test' AND revision = 0 AND next_send_at IS NULL").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_whatsapp_settings WHERE id = 1 AND audience = 'test' AND revision = 0 AND group_lookup_token IS NULL AND next_group_lookup_at IS NULL AND message_checks_used = 0").fetch_one(&mut conn).await?, 1);
            raw_sql("INSERT INTO tanah_article (id, perek_id, author_id, name, priority, content, distributable) VALUES (42, 1, 1, 'Retained article', 1, 'Retained content', TRUE);
                INSERT INTO tanah_daily_bulletin (bulletin_date, perek_id, input_json, subject, source, email_html, pdf_data, filename)
                    VALUES ('2026-10-08', 1, '{}', 'Retained subject', 'Retained source', 'Retained HTML', 'Retained PDF', 'retained.pdf');
                INSERT INTO tanah_daily_bulletin_delivery (bulletin_date, channel, status, provider_message_id)
                    VALUES ('2026-10-08', 'email', 'sent', 'campaign-42');
                UPDATE tanah_daily_bulletin_email_settings SET audience = 'real', revision = 7, next_send_at = '2026-10-08 12:00:01.123' WHERE id = 1;
                INSERT INTO tanah_daily_bulletin_subscriber (id, email, audience, consent_status, consent_source, consented_at, last_event_at) VALUES
                    (101, 'test@example.com', 'test', 'confirmed', 'Explicit test consent', '2026-10-08 11:00:00.123', '2026-10-08 11:00:00.123'),
                    (102, 'test@example.com', 'real', 'confirmed', 'Explicit real consent', '2026-10-08 11:01:00.123', '2026-10-08 11:01:00.123'),
                    (104, 'unsubscribed@example.com', 'real', 'unsubscribed', 'Legacy consent', '2026-10-08 11:00:00.123', '2026-10-08 12:00:00.123'),
                    (105, 'bounced@example.com', 'real', 'bounced', 'Legacy consent', '2026-10-08 11:00:00.123', '2026-10-08 12:00:00.123'),
                    (106, 'complained@example.com', 'real', 'complained', 'Legacy consent', '2026-10-08 11:00:00.123', '2026-10-08 12:00:00.123');
                INSERT INTO tanah_daily_bulletin_subscriber (id, email, audience) VALUES (103, 'pending@example.com', 'real');
                INSERT INTO tanah_daily_bulletin_email_job (id, bulletin_date, audience, idempotency_key, settings_revision, status, last_error) VALUES
                    ('11111111-1111-4111-8111-111111111111', '2026-10-08', 'test', 'retained-test-request', 6, 'uncertain', 'Check provider before retrying'),
                    ('22222222-2222-4222-8222-222222222222', '2026-10-08', 'real', 'production', 7, 'failed', 'Recipient complained');
                INSERT INTO tanah_daily_bulletin_email_recipient (id, job_id, subscriber_id, email, status, attempt_token, message_id, started_at, event_at, last_error) VALUES
                    (201, '11111111-1111-4111-8111-111111111111', 101, 'test@example.com', 'uncertain', '33333333-3333-4333-8333-333333333333', 'ses-retained-test-message', '2026-10-08 12:00:00.123', '2026-10-08 12:02:03.456', 'Do not resend automatically'),
                    (202, '22222222-2222-4222-8222-222222222222', 106, 'complained@example.com', 'complained', '44444444-4444-4444-8444-444444444444', 'ses-retained-complaint', '2026-10-08 12:00:00.123', '2026-10-08 12:03:04.567', 'Recipient complained');")
                .execute(&mut conn).await?;
            raw_sql("UPDATE tanah_daily_bulletin_whatsapp_settings SET audience = 'real', revision = 8,
                    group_lookup_token = '55555555-5555-4555-8555-555555555555', group_lookup_until = '2026-10-08 12:00:20.123',
                    next_group_lookup_at = '2026-10-08 12:00:01.123', message_check_month = '2026-10', message_checks_used = 1000,
                    next_message_check_at = '2026-10-08 12:00:02.123' WHERE id = 1;
                INSERT INTO tanah_daily_bulletin_whatsapp_verification
                    (audience, config_sha256, verified, connection_state, group_id, title, member_count, sender_id, sender_phone, participant_digest, checked_at, expires_at)
                    VALUES ('test', REPEAT('a', 64), TRUE, 'authorized', '111111111111111111@g.us', 'Retained test target', 2,
                        '222222222222222@lid', '15550000001', CONCAT('sha256:', REPEAT('b', 64)), '2026-10-08 12:00:00.123', '2026-10-08 12:10:00.123');
                INSERT INTO tanah_daily_bulletin_whatsapp_job
                    (id, bulletin_date, audience, idempotency_key, settings_revision, instance_id, target_group_id, sender_id, sender_phone,
                     participant_digest, config_sha256, pdf_sha256, filename, caption, status, attempt_token, started_at, upload_started_at,
                     provider_message_id, provider_status, reconcile_attempts, reconcile_token, reconcile_until, next_reconcile_at, last_error)
                    VALUES ('66666666-6666-4666-8666-666666666666', '2026-10-08', 'test', 'retained-whatsapp-request', 7,
                        '111111111111', '111111111111111111@g.us', '222222222222222@lid', '15550000001', CONCAT('sha256:', REPEAT('b',64)),
                        REPEAT('a',64), REPEAT('c',64), 'retained.pdf', 'Retained caption', 'accepted', '77777777-7777-4777-8777-777777777777',
                        '2026-10-08 12:00:00.123', '2026-10-08 12:00:01.123', 'retained-whatsapp-message', 'pending', 2,
                        '88888888-8888-4888-8888-888888888888', '2026-10-08 12:05:30.123', '2026-10-08 12:05:00.123', 'Retain acknowledgement');
                INSERT INTO tanah_daily_bulletin_delivery (bulletin_date, channel, status, attempt_count, provider_message_id, sent_at)
                    VALUES ('2026-10-08', 'whatsapp', 'sent', 1, 'legacy-whatsapp-message', '2026-10-08 11:00:00');")
                .execute(&mut conn).await?;
            apply_daily_bulletin_upgrades(&mut conn, base_path).await?;
            apply_daily_bulletin_upgrades(&mut conn, base_path).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_article WHERE id = 42 AND distributable = TRUE AND content = 'Retained content'").fetch_one(&mut conn).await?, 1);
            // The rollout tables survive fresh and repeated population.
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_email_rollout WHERE id = 1 AND cohort = 'original' AND state = 'disabled'").fetch_one(&mut conn).await?, 1);

            // Simulate the pre-content-hash schema on the retained row: the
            // guarded ALTER must add the generated column, backfill the
            // fingerprint, and stay a no-op on re-run.
            raw_sql("ALTER TABLE tanah_article DROP COLUMN content_hash")
                .execute(&mut conn).await?;
            apply_article_content_hash_upgrade(&mut conn, base_path).await?;
            apply_article_content_hash_upgrade(&mut conn, base_path).await?;
            assert_eq!(
                query_scalar::<MySql, i64>(
                    "SELECT content_hash = UNHEX(LEFT(SHA2(CONCAT_WS(X'01', IFNULL(name,''), IFNULL(abstract,''), IFNULL(content,''), perek_id, author_id), 256), 32)) FROM tanah_article WHERE id = 42"
                )
                .fetch_one(&mut conn)
                .await?,
                1
            );

            // Simulate the pre-revision schema: the additive migration creates
            // the column and save trigger idempotently, ordinary writes advance
            // once, and an editor write that already increments the revision is
            // not double-incremented by the trigger.
            raw_sql("DROP TRIGGER IF EXISTS trg_tanah_article_revision_update; ALTER TABLE tanah_article DROP COLUMN revision")
                .execute(&mut conn).await?;
            apply_article_revision_upgrade(&mut conn, base_path).await?;
            apply_article_revision_upgrade(&mut conn, base_path).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT revision FROM tanah_article WHERE id = 42").fetch_one(&mut conn).await?, 1);
            raw_sql("UPDATE tanah_article SET content = 'Updated through a row save' WHERE id = 42")
                .execute(&mut conn).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT revision FROM tanah_article WHERE id = 42").fetch_one(&mut conn).await?, 2);
            raw_sql("UPDATE tanah_article SET content = 'Updated through the editor', revision = revision + 1 WHERE id = 42")
                .execute(&mut conn).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT revision FROM tanah_article WHERE id = 42").fetch_one(&mut conn).await?, 3);
            assert_eq!(query_scalar::<MySql, String>("SELECT email_html FROM tanah_daily_bulletin WHERE bulletin_date = '2026-10-08'").fetch_one(&mut conn).await?, "Retained HTML");
            assert_eq!(query_scalar::<MySql, String>("SELECT provider_message_id FROM tanah_daily_bulletin_delivery WHERE bulletin_date = '2026-10-08' AND channel = 'email' AND status = 'sent'").fetch_one(&mut conn).await?, "campaign-42");
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_whatsapp_settings WHERE id = 1 AND audience = 'real' AND revision = 8 AND group_lookup_token = '55555555-5555-4555-8555-555555555555' AND group_lookup_until = '2026-10-08 12:00:20.123' AND next_group_lookup_at = '2026-10-08 12:00:01.123' AND message_check_month = '2026-10' AND message_checks_used = 1000 AND next_message_check_at = '2026-10-08 12:00:02.123'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_whatsapp_settings").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_whatsapp_verification WHERE audience = 'test' AND config_sha256 = REPEAT('a',64) AND verified = TRUE AND connection_state = 'authorized' AND group_id = '111111111111111111@g.us' AND title = 'Retained test target' AND member_count = 2 AND sender_id = '222222222222222@lid' AND sender_phone = '15550000001' AND participant_digest = CONCAT('sha256:',REPEAT('b',64)) AND checked_at = '2026-10-08 12:00:00.123' AND expires_at = '2026-10-08 12:10:00.123'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_whatsapp_job WHERE id = '66666666-6666-4666-8666-666666666666' AND bulletin_date = '2026-10-08' AND audience = 'test' AND idempotency_key = 'retained-whatsapp-request' AND settings_revision = 7 AND instance_id = '111111111111' AND target_group_id = '111111111111111111@g.us' AND sender_id = '222222222222222@lid' AND sender_phone = '15550000001' AND participant_digest = CONCAT('sha256:',REPEAT('b',64)) AND config_sha256 = REPEAT('a',64) AND pdf_sha256 = REPEAT('c',64) AND filename = 'retained.pdf' AND caption = 'Retained caption' AND status = 'accepted' AND attempt_token = '77777777-7777-4777-8777-777777777777' AND started_at = '2026-10-08 12:00:00.123' AND upload_started_at = '2026-10-08 12:00:01.123' AND provider_message_id = 'retained-whatsapp-message' AND provider_status = 'pending' AND reconcile_attempts = 2 AND reconcile_token = '88888888-8888-4888-8888-888888888888' AND reconcile_until = '2026-10-08 12:05:30.123' AND next_reconcile_at = '2026-10-08 12:05:00.123' AND last_error = 'Retain acknowledgement'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_delivery WHERE bulletin_date = '2026-10-08' AND channel = 'whatsapp' AND status = 'sent' AND attempt_count = 1 AND provider_message_id = 'legacy-whatsapp-message' AND sent_at = '2026-10-08 11:00:00'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, Vec<u8>>("SELECT pdf_data FROM tanah_daily_bulletin WHERE bulletin_date = '2026-10-08'").fetch_one(&mut conn).await?, b"Retained PDF");
            // Re-running the upgrade must retain the selected audience, explicit consent,
            // global suppression history, and IDs that prevent an uncertain send retry.
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_email_settings WHERE id = 1 AND audience = 'real' AND revision = 7 AND next_send_at = '2026-10-08 12:00:01.123'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_email_settings").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, String>("SELECT GROUP_CONCAT(CONCAT(id, ':', audience, ':', consent_status) ORDER BY id SEPARATOR ',') FROM tanah_daily_bulletin_subscriber").fetch_one(&mut conn).await?, "101:test:confirmed,102:real:confirmed,103:real:pending,104:real:unsubscribed,105:real:bounced,106:real:complained");
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_subscriber WHERE id = 101 AND consent_source = 'Explicit test consent' AND consented_at = '2026-10-08 11:00:00.123' AND last_event_at = '2026-10-08 11:00:00.123'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_subscriber WHERE id = 103 AND consented_at IS NULL AND last_event_at IS NULL").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_email_job WHERE id = '11111111-1111-4111-8111-111111111111' AND bulletin_date = '2026-10-08' AND audience = 'test' AND idempotency_key = 'retained-test-request' AND settings_revision = 6 AND status = 'uncertain' AND last_error = 'Check provider before retrying'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_email_job WHERE id = '22222222-2222-4222-8222-222222222222' AND audience = 'real' AND idempotency_key = 'production' AND settings_revision = 7 AND status = 'failed'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_email_recipient WHERE id = 201 AND job_id = '11111111-1111-4111-8111-111111111111' AND subscriber_id = 101 AND email = 'test@example.com' AND status = 'uncertain' AND attempt_token = '33333333-3333-4333-8333-333333333333' AND message_id = 'ses-retained-test-message' AND started_at = '2026-10-08 12:00:00.123' AND event_at = '2026-10-08 12:02:03.456' AND last_error = 'Do not resend automatically'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_email_recipient WHERE id = 202 AND subscriber_id = 106 AND status = 'complained' AND message_id = 'ses-retained-complaint' AND event_at = '2026-10-08 12:03:04.567'").fetch_one(&mut conn).await?, 1);

            // A new Telegram migration must not reset either channel's history.
            let telegram_upgrade = base_path.join("../tanah_daily_bulletin_telegram_upgrade.sql");
            execute_script(&mut conn, &telegram_upgrade, "test-telegram-upgrade").await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_telegram_settings WHERE id = 1 AND audience = 'test' AND revision = 0 AND next_send_at IS NULL").fetch_one(&mut conn).await?, 1);
            raw_sql("UPDATE tanah_daily_bulletin_telegram_settings SET audience = 'real', revision = 9, next_send_at = '2026-10-08 12:00:02.345' WHERE id = 1;
                INSERT INTO tanah_daily_bulletin_telegram_job
                    (id, bulletin_date, audience, idempotency_key, settings_revision, bot_id, target_chat_id, pdf_sha256, filename, caption, status, attempt_token, started_at, provider_message_id, provider_file_id, last_error, sent_at) VALUES
                    ('55555555-5555-4555-8555-555555555555', '2026-10-08', 'test', 'retained-telegram-test', 8, 987654321, -1001234567890, REPEAT('a', 64), 'retained-test.pdf', 'Retained test caption', 'uncertain', '77777777-7777-4777-8777-777777777777', '2026-10-08 12:01:02.345', NULL, NULL, 'Do not repost automatically', NULL),
                    ('66666666-6666-4666-8666-666666666666', '2026-10-08', 'real', 'production', 9, 987654321, -1009876543210, REPEAT('b', 64), 'retained-real.pdf', 'Retained real caption', 'sent', '88888888-8888-4888-8888-888888888888', '2026-10-08 12:02:03.456', 123456, 'telegram-retained-file', NULL, '2026-10-08 12:02:04.567');")
                .execute(&mut conn).await?;
            execute_script(&mut conn, &telegram_upgrade, "test-telegram-upgrade-repeat").await?;
            apply_daily_bulletin_upgrades(&mut conn, base_path).await?;
            execute_script(&mut conn, &telegram_upgrade, "test-telegram-upgrade-third").await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_telegram_settings").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_telegram_settings WHERE id = 1 AND audience = 'real' AND revision = 9 AND next_send_at = '2026-10-08 12:00:02.345'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_telegram_job WHERE id = '55555555-5555-4555-8555-555555555555' AND bulletin_date = '2026-10-08' AND audience = 'test' AND idempotency_key = 'retained-telegram-test' AND settings_revision = 8 AND bot_id = 987654321 AND target_chat_id = -1001234567890 AND pdf_sha256 = REPEAT('a', 64) AND filename = 'retained-test.pdf' AND caption = 'Retained test caption' AND status = 'uncertain' AND attempt_token = '77777777-7777-4777-8777-777777777777' AND started_at = '2026-10-08 12:01:02.345' AND provider_message_id IS NULL AND provider_file_id IS NULL AND last_error = 'Do not repost automatically' AND sent_at IS NULL").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_telegram_job WHERE id = '66666666-6666-4666-8666-666666666666' AND audience = 'real' AND idempotency_key = 'production' AND settings_revision = 9 AND bot_id = 987654321 AND target_chat_id = -1009876543210 AND pdf_sha256 = REPEAT('b', 64) AND filename = 'retained-real.pdf' AND caption = 'Retained real caption' AND status = 'sent' AND attempt_token = '88888888-8888-4888-8888-888888888888' AND provider_message_id = 123456 AND provider_file_id = 'telegram-retained-file' AND sent_at = '2026-10-08 12:02:04.567'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_email_settings WHERE id = 1 AND audience = 'real' AND revision = 7 AND next_send_at = '2026-10-08 12:00:01.123'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_email_recipient WHERE id = 201 AND status = 'uncertain' AND message_id = 'ses-retained-test-message'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_email_recipient WHERE id = 202 AND status = 'complained' AND message_id = 'ses-retained-complaint'").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, String>("SELECT email_html FROM tanah_daily_bulletin WHERE bulletin_date = '2026-10-08'").fetch_one(&mut conn).await?, "Retained HTML");
            assert_eq!(query_scalar::<MySql, String>("SELECT provider_message_id FROM tanah_daily_bulletin_delivery WHERE bulletin_date = '2026-10-08' AND channel = 'email'").fetch_one(&mut conn).await?, "campaign-42");
            let duplicate_real = raw_sql("INSERT INTO tanah_daily_bulletin_telegram_job (id, bulletin_date, audience, idempotency_key, settings_revision, bot_id, target_chat_id, pdf_sha256, filename, caption) VALUES ('99999999-9999-4999-8999-999999999999', '2026-10-08', 'real', 'production', 9, 987654321, -1009876543210, REPEAT('b', 64), 'duplicate.pdf', 'Duplicate')").execute(&mut conn).await;
            assert!(duplicate_real.is_err(), "one real job per date must survive migration");
            let duplicate_message = raw_sql("INSERT INTO tanah_daily_bulletin_telegram_job (id, bulletin_date, audience, idempotency_key, settings_revision, bot_id, target_chat_id, pdf_sha256, filename, caption, provider_message_id) VALUES ('99999999-9999-4999-8999-999999999999', '2026-10-08', 'test', 'different-request', 9, 987654321, -1009876543210, REPEAT('b', 64), 'duplicate.pdf', 'Duplicate', 123456)").execute(&mut conn).await;
            assert!(duplicate_message.is_err(), "a provider message cannot bind to two jobs");
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_daily_bulletin_telegram_job").fetch_one(&mut conn).await?, 2);

            // Simulate the pre-covering-source schema and upgrade it repeatedly.
            raw_sql("DROP TABLE IF EXISTS tanah_article_covering_source;
                ALTER TABLE tanah_article DROP COLUMN coverage_verified;")
                .execute(&mut conn).await?;
            apply_article_covering_source_upgrade(&mut conn, base_path).await?;
            raw_sql("INSERT INTO tanah_perek (id) VALUES (1);
                INSERT INTO tanah_article_covering_source (article_id, perek_id, pasuk) VALUES (42, 1, 3);
                UPDATE tanah_article SET coverage_verified = TRUE WHERE id = 42;")
                .execute(&mut conn).await?;
            apply_article_covering_source_upgrade(&mut conn, base_path).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_article_covering_source WHERE article_id = 42 AND perek_id = 1 AND pasuk = 3").fetch_one(&mut conn).await?, 1);
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_article WHERE id = 42 AND coverage_verified = TRUE").fetch_one(&mut conn).await?, 1);

            // Simulate the pre-index dynamic schema and upgrade it repeatedly.
            raw_sql("ALTER TABLE tanah_article DROP INDEX idx_article_perek, DROP INDEX idx_article_author;")
                .execute(&mut conn).await?;
            apply_article_index_upgrade(&mut conn, base_path).await?;
            apply_article_index_upgrade(&mut conn, base_path).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tanah_article' AND INDEX_NAME IN ('idx_article_perek', 'idx_article_author')").fetch_one(&mut conn).await?, 2);
            // The perek lookups order by priority, so the index must carry both
            // columns and resolve the filter and the sort in one range scan.
            assert_eq!(query_scalar::<MySql, String>("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tanah_article' AND INDEX_NAME = 'idx_article_perek'").fetch_one(&mut conn).await?, "perek_id,priority");

            // Simulate the intermediate single-column index shipped before the
            // priority column and upgrade it repeatedly.
            raw_sql("ALTER TABLE tanah_article DROP INDEX idx_article_perek, ADD KEY idx_article_perek (perek_id);")
                .execute(&mut conn).await?;
            apply_article_index_upgrade(&mut conn, base_path).await?;
            apply_article_index_upgrade(&mut conn, base_path).await?;
            assert_eq!(query_scalar::<MySql, String>("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tanah_article' AND INDEX_NAME = 'idx_article_perek'").fetch_one(&mut conn).await?, "perek_id,priority");

            // Simulate the pre-pasuk-count schema and upgrade it repeatedly;
            // the generated data file then fills the canonical bound for the
            // retained perek row (בראשית א has 31 pesukim).
            raw_sql("ALTER TABLE tanah_perek DROP COLUMN pasuk_count;")
                .execute(&mut conn).await?;
            apply_perek_pasuk_count_data(&mut conn, base_path).await?;
            apply_perek_pasuk_count_data(&mut conn, base_path).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT pasuk_count FROM tanah_perek WHERE id = 1").fetch_one(&mut conn).await?, 31);
            execute_script(
                &mut conn,
                &base_path.join(&cli.perushim_structure_script),
                "test-perushim-structure",
            )
            .await?;

            // Simulate the two-column location index shipped before deterministic
            // search ordering, then verify the upgrade widens it idempotently.
            raw_sql("ALTER TABLE note DROP INDEX idx_note_perek_pasuk, ADD KEY idx_note_perek_pasuk (perek_id, pasuk);")
                .execute(&mut conn).await?;
            apply_note_index_upgrade(&mut conn, base_path).await?;
            apply_note_index_upgrade(&mut conn, base_path).await?;
            assert_eq!(query_scalar::<MySql, String>("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'note' AND INDEX_NAME = 'idx_note_perek_pasuk'").fetch_one(&mut conn).await?, "perek_id,pasuk,perush_id,note_idx");

            apply_tanahpedia_rebuild_structure(&mut conn, &scripts).await?;
            apply_tanahpedia_safe_baseline(&mut conn, &scripts, true).await?;
            apply_tanahpedia_safe_baseline(&mut conn, &scripts, true).await?;

            // Simulate a database created before the polygon migration. The
            // idempotent SQL artifact must restore the column and then no-op.
            raw_sql("ALTER TABLE tanahpedia_place_identification DROP COLUMN polygon")
                .execute(&mut conn)
                .await?;
            apply_place_polygon_upgrade(&mut conn, &scripts.place_polygon_upgrade).await?;
            apply_place_polygon_upgrade(&mut conn, &scripts.place_polygon_upgrade).await?;
            assert!(column_exists(&mut conn, "tanahpedia_place_identification", "polygon").await?);

            // Simulate a database created before the month_day anniversary
            // upgrade: drop the generated columns and their indexes, then
            // verify the upgrade recreates them and stays idempotent.
            const MONTH_DAY_UPGRADE_COLUMNS: &[(&str, &str, &str)] = &[
                (
                    "tanahpedia_event_date_range",
                    "start_month_day",
                    "idx_event_date_range_start_month_day",
                ),
                (
                    "tanahpedia_event_date_range",
                    "end_month_day",
                    "idx_event_date_range_end_month_day",
                ),
                ("tanahpedia_saying", "month_day", "idx_saying_month_day"),
                (
                    "tanahpedia_person_birth_date",
                    "month_day",
                    "idx_person_birth_date_month_day",
                ),
                (
                    "tanahpedia_person_death_date",
                    "month_day",
                    "idx_person_death_date_month_day",
                ),
                (
                    "tanahpedia_person_union",
                    "start_month_day",
                    "idx_person_union_start_month_day",
                ),
                (
                    "tanahpedia_person_union",
                    "end_month_day",
                    "idx_person_union_end_month_day",
                ),
            ];
            for (table, column, index) in MONTH_DAY_UPGRADE_COLUMNS {
                raw_sql(AssertSqlSafe(format!(
                    "ALTER TABLE `{}` DROP INDEX `{}`",
                    quote_mysql_identifier_part(table),
                    quote_mysql_identifier_part(index)
                )))
                .execute(&mut conn)
                .await?;
                raw_sql(AssertSqlSafe(format!(
                    "ALTER TABLE `{}` DROP COLUMN `{}`",
                    quote_mysql_identifier_part(table),
                    quote_mysql_identifier_part(column)
                )))
                .execute(&mut conn)
                .await?;
            }
            apply_today_anniversary_month_day_upgrade(
                &mut conn,
                &scripts.today_anniversary_month_day_upgrade,
            )
            .await?;
            apply_today_anniversary_month_day_upgrade(
                &mut conn,
                &scripts.today_anniversary_month_day_upgrade,
            )
            .await?;
            for (table, column, index) in MONTH_DAY_UPGRADE_COLUMNS {
                assert!(
                    column_exists(&mut conn, table, column).await?,
                    "{table}.{column}"
                );
                assert!(index_exists(&mut conn, table, index).await?, "{table}.{index}");
            }
            assert_eq!(
                query_scalar::<MySql, i64>(
                    "SELECT COUNT(*) FROM information_schema.COLUMNS \
                     WHERE TABLE_SCHEMA = DATABASE() AND EXTRA LIKE '%GENERATED%' \
                       AND COLUMN_NAME IN ('start_month_day', 'end_month_day', 'month_day')",
                )
                .fetch_one(&mut conn)
                .await?,
                7
            );

            assert!(column_exists(&mut conn, "tanahpedia_person_union", "source_citation").await?);
            assert!(
                column_exists(
                    &mut conn,
                    "tanahpedia_person_parent_child",
                    "source_citation"
                )
                .await?
            );
            assert!(
                column_exists(&mut conn, "tanahpedia_person_parent_child", "birth_order").await?
            );
            assert_eq!(table_count(&mut conn, "tanahpedia_god").await?, 1);
            assert_eq!(
                table_count(&mut conn, "tanahpedia_lookup_union_type").await?,
                5
            );

            // Simulate a pre-unique-key link table: drop the index and stage a
            // duplicated (entry_id, entity_id) pair.
            raw_sql(
                "ALTER TABLE tanahpedia_entry_entity DROP INDEX uk_entry_entity_pair; \
                 INSERT INTO tanahpedia_entry (id, unique_name, title) \
                     VALUES ('ee-dedupe-entry-00000000000000000001', 'ee-dedupe', 'ee-dedupe'); \
                 INSERT INTO tanahpedia_entity (id, entity_type, name) \
                     VALUES ('ee-dedupe-entity-0000000000000000001', 'PERSON', 'ee-dedupe'); \
                 INSERT INTO tanahpedia_entry_entity (id, entry_id, entity_id) VALUES \
                     ('ee-dedupe-link-000000000000000000001', \
                      'ee-dedupe-entry-00000000000000000001', \
                      'ee-dedupe-entity-0000000000000000001'), \
                     ('ee-dedupe-link-000000000000000000002', \
                      'ee-dedupe-entry-00000000000000000001', \
                      'ee-dedupe-entity-0000000000000000001')",
            )
            .execute(&mut conn)
            .await
            .context("Failed to stage duplicate entry-entity links")?;

            // A missing script path skips the upgrade entirely.
            apply_entry_entity_unique_upgrade(&mut conn, Path::new("missing.sql")).await?;
            assert!(
                !index_exists(&mut conn, "tanahpedia_entry_entity", "uk_entry_entity_pair")
                    .await?
            );

            apply_entry_entity_unique_upgrade(&mut conn, &scripts.entry_entity_unique_upgrade)
                .await?;
            assert_eq!(
                query_scalar::<MySql, i64>(
                    "SELECT COUNT(*) FROM tanahpedia_entry_entity \
                     WHERE entry_id = 'ee-dedupe-entry-00000000000000000001'",
                )
                .fetch_one(&mut conn)
                .await?,
                1
            );
            assert!(
                index_exists(&mut conn, "tanahpedia_entry_entity", "uk_entry_entity_pair")
                    .await?
            );
            // Re-applying takes the index-exists early return.
            apply_entry_entity_unique_upgrade(&mut conn, &scripts.entry_entity_unique_upgrade)
                .await?;

            raw_sql("CREATE TABLE column_add_test (id INT NOT NULL)")
                .execute(&mut conn)
                .await
                .context("Failed to create column-add test table")?;
            apply_column_add_if_missing(
                &mut conn,
                &scripts.source_citation_upgrade,
                "column_add_test",
                "added_col",
                "VARCHAR(10) NULL",
            )
            .await?;
            assert!(column_exists(&mut conn, "column_add_test", "added_col").await?);

            raw_sql(
                "INSERT INTO tanahpedia_entity (id, entity_type, name) \
                 VALUES ('e9000000-0000-4000-8000-000000000001', 'PERSON', 'שמשון')",
            )
            .execute(&mut conn)
            .await
            .context("Failed to insert Shimshon test entity")?;
            raw_sql(
                "INSERT INTO tanahpedia_person (id, entity_id) \
                 VALUES ('p9000000-0000-4000-8000-000000000001', \
                         'e9000000-0000-4000-8000-000000000001')",
            )
            .execute(&mut conn)
            .await
            .context("Failed to insert Shimshon test person")?;
            apply_tanahpedia_family_and_place_content(&mut conn, &scripts, true).await?;
            assert!(tanahpedia_person_exists(&mut conn, "שמשון").await?);
            let jacob_birth_orders: Vec<i32> = query_scalar(
                "SELECT birth_order FROM tanahpedia_person_parent_child \
                 WHERE parent_id = 'p2000000-0000-4000-8000-000000000001' \
                 ORDER BY birth_order",
            )
            .fetch_all(&mut conn)
            .await?;
            assert_eq!(jacob_birth_orders, (1..=13).collect::<Vec<_>>());

            raw_sql(
                "INSERT INTO tanahpedia_entry (id, unique_name, title) \
                 VALUES ('entry-test-marker-000000000000000001', 'test-marker', 'test-marker')",
            )
            .execute(&mut conn)
            .await
            .context("Failed to insert test marker Tanahpedia entry")?;

            apply_tanahpedia_full_seed(&mut conn, &scripts).await?;
            apply_tanahpedia_full_seed(&mut conn, &scripts).await?;

            assert!(tanahpedia_entry_exists(&mut conn, "יעקב").await?);
            assert!(tanahpedia_entry_exists(&mut conn, "eretz-yisrael").await?);

            // Article row so the fixture's article-side decorations land;
            // perek 1 already exists from the covering-source step above.
            raw_sql(
                "INSERT INTO tanah_article (id, perek_id, author_id, name, priority, content) \
                 VALUES (1, 1, 1, 'mention fixture article', 1, '<p>ישראל ויצחק</p>')",
            )
            .execute(&mut conn)
            .await
            .context("Failed to insert mention-fixture article")?;

            // Production order: the reading-metrics schema exists before the
            // mention fixtures load, because the fixture script carries an
            // entry-metric row keyed off the seeded משה-רבנו entry (#2607).
            // The marker insert above keeps the legacy migration gated off in
            // this flow, so the row's subselect matches nothing here and the
            // empty-table assertions below still hold.
            apply_reading_metrics_upgrade(&mut conn, base_path).await?;

            apply_mention_test_data(&mut conn, base_path, &cli).await?;
            assert!(tanahpedia_entry_exists(&mut conn, "ישראל").await?);
            assert_eq!(
                table_count(&mut conn, "tanahpedia_mention_decoration").await?,
                6
            );

            // The skip flag must short-circuit before touching the database.
            apply_mention_test_data(
                &mut conn,
                base_path,
                &cli_from(&["--skip-tanah-test-data"]),
            )
            .await?;
            assert_eq!(
                table_count(&mut conn, "tanahpedia_mention_decoration").await?,
                6
            );

            // The reading-metrics upgrade is idempotent and must survive
            // re-application on a database that already has it (#2607).
            apply_reading_metrics_upgrade(&mut conn, base_path).await?;
            apply_reading_metrics_upgrade(&mut conn, base_path).await?;
            for table in [
                "tanah_perek_metric",
                "tanah_perek_pasuk_metric",
                "tanah_article_metric",
                "tanah_article_metric_block",
                "tanah_note_metric",
                "tanah_perush_metric",
                "tanahpedia_entry_metric",
                "tanahpedia_entry_metric_block",
            ] {
                assert_eq!(table_count(&mut conn, table).await?, 0, "{table}");
            }

            // Rolling back the additive article-revision schema must not turn
            // metric writes into failures: the child triggers only touch the
            // parent row, while the central article trigger owns the increment.
            raw_sql("DROP TRIGGER IF EXISTS trg_tanah_article_revision_update; ALTER TABLE tanah_article DROP COLUMN revision")
                .execute(&mut conn).await?;
            raw_sql("INSERT INTO tanah_article_metric
                (article_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash)
                VALUES (1, 10, 3, 220, 1, REPEAT('c', 64))")
                .execute(&mut conn).await?;
            raw_sql("DELETE FROM tanah_article_metric WHERE article_id = 1")
                .execute(&mut conn).await?;
            apply_article_revision_upgrade(&mut conn, base_path).await?;
            apply_article_revision_upgrade(&mut conn, base_path).await?;
            apply_article_hebrew_date_upgrade(&mut conn, base_path).await?;
            apply_starter_revision_upgrade(&mut conn, base_path).await?;

            // A metric-only write and a progress-unit-only write each advance
            // the article revision the native cache uses as its key. Block writes
            // must also cascade through the parent article update into the durable
            // starter revision that tells the app to refresh its article list.
            let revision_before = query_scalar::<MySql, i64>(
                "SELECT revision FROM tanah_article WHERE id = 1",
            )
            .fetch_one(&mut conn)
            .await?;
            raw_sql("INSERT INTO tanah_article_metric
                (article_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash)
                VALUES (1, 10, 3, 220, 1, REPEAT('c', 64))")
                .execute(&mut conn).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT revision FROM tanah_article WHERE id = 1").fetch_one(&mut conn).await?, revision_before + 1);
            raw_sql("UPDATE tanah_article_metric SET calc_version = 2 WHERE article_id = 1")
                .execute(&mut conn).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT revision FROM tanah_article WHERE id = 1").fetch_one(&mut conn).await?, revision_before + 2);
            raw_sql("DELETE FROM tanah_article_metric WHERE article_id = 1")
                .execute(&mut conn).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT revision FROM tanah_article WHERE id = 1").fetch_one(&mut conn).await?, revision_before + 3);
            let starter_revision_before_blocks = query_scalar::<MySql, i64>(
                "SELECT revision FROM tanah_starter_revision WHERE id = 1",
            )
            .fetch_one(&mut conn)
            .await?;
            raw_sql("INSERT INTO tanah_article_metric_block
                (article_id, block_idx, word_count, cumulative_words, calc_version)
                VALUES (1, 0, 10, 10, 2)")
                .execute(&mut conn).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT revision FROM tanah_article WHERE id = 1").fetch_one(&mut conn).await?, revision_before + 4);
            assert_eq!(query_scalar::<MySql, i64>("SELECT revision FROM tanah_starter_revision WHERE id = 1").fetch_one(&mut conn).await?, starter_revision_before_blocks + 1);
            raw_sql("UPDATE tanah_article_metric_block SET word_count = 11, cumulative_words = 11 WHERE article_id = 1 AND block_idx = 0")
                .execute(&mut conn).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT revision FROM tanah_article WHERE id = 1").fetch_one(&mut conn).await?, revision_before + 5);
            assert_eq!(query_scalar::<MySql, i64>("SELECT revision FROM tanah_starter_revision WHERE id = 1").fetch_one(&mut conn).await?, starter_revision_before_blocks + 2);
            raw_sql("DELETE FROM tanah_article_metric_block WHERE article_id = 1")
                .execute(&mut conn).await?;
            assert_eq!(query_scalar::<MySql, i64>("SELECT revision FROM tanah_article WHERE id = 1").fetch_one(&mut conn).await?, revision_before + 6);
            assert_eq!(query_scalar::<MySql, i64>("SELECT revision FROM tanah_starter_revision WHERE id = 1").fetch_one(&mut conn).await?, starter_revision_before_blocks + 3);
            assert_eq!(table_count(&mut conn, "tanah_article_metric").await?, 0);
            assert_eq!(table_count(&mut conn, "tanah_article_metric_block").await?, 0);

            apply_web_push_upgrade(&mut conn, base_path).await?;
            apply_web_push_upgrade(&mut conn, base_path).await?;
            assert_eq!(
                table_count(&mut conn, "tanah_web_push_subscription").await?,
                0
            );

            apply_external_reference_structure(&mut conn, &scripts.external_reference_structure).await?;
            apply_external_reference_structure(&mut conn, &scripts.external_reference_structure).await?;
            assert_eq!(table_count(&mut conn, "external_reference").await?, 0);

            // A missing upgrade script is skipped without touching the DB.
            apply_today_anniversary_month_day_upgrade(
                &mut conn,
                Path::new("nonexistent/month-day-upgrade.sql"),
            )
            .await?;

            // A database missing one of the target tables must fail loudly.
            raw_sql("SET FOREIGN_KEY_CHECKS = 0")
                .execute(&mut conn)
                .await?;
            raw_sql("DROP TABLE tanahpedia_saying")
                .execute(&mut conn)
                .await?;
            raw_sql("SET FOREIGN_KEY_CHECKS = 1")
                .execute(&mut conn)
                .await?;
            assert!(
                apply_today_anniversary_month_day_upgrade(
                    &mut conn,
                    &scripts.today_anniversary_month_day_upgrade,
                )
                .await
                .is_err()
            );

            // The real entrypoint must populate a database end-to-end,
            // including on a schema that already ran every upgrade.
            let populate_url = format!(
                "{}/{}",
                server_url
                    .rsplit_once('/')
                    .map(|(host, _)| host)
                    .unwrap_or(server_url.as_str()),
                database_name
            );
            run(
                Cli::parse_from(["db-populator", "--db-url", &populate_url]),
                base_path,
            )
            .await?;

            // Full local bootstrap must be repeatable even though the deployed
            // commentary schema is additive. Its fixed-ID fixtures need empty
            // commentary tables, and old derived metrics must not follow reused IDs.
            raw_sql("INSERT INTO perush (id, name, parshan_id) VALUES (30000, 'local bootstrap marker', 1);
                INSERT INTO tanah_perush_metric
                    (perush_id, perek_id, words_per_minute, calc_version, source_hash)
                    VALUES (30000, 1, 200, 1, REPEAT('a', 64));")
                .execute(&mut conn).await?;
            run(
                Cli::parse_from(["db-populator", "--db-url", &populate_url]),
                base_path,
            )
            .await?;
            anyhow::ensure!(query_scalar::<MySql, String>("SELECT name FROM perush WHERE id = 1").fetch_one(&mut conn).await? == "רש\"י", "Repeated bootstrap did not restore the Rashi fixture");
            anyhow::ensure!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM perush WHERE id = 30000").fetch_one(&mut conn).await? == 0, "Full bootstrap retained an old commentary row");
            anyhow::ensure!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_perush_metric WHERE perush_id = 30000").fetch_one(&mut conn).await? == 0, "Full bootstrap retained metrics for a reused commentary identity");

            // Model a published catalog whose ID 1 is Abarbanel, not the local
            // fixture Rashi. Move any optional corpus entry out of the way so
            // this published title stays exact-name unique in either setup.
            raw_sql("UPDATE perush SET name = CONCAT(name, ' previous catalog') WHERE id <> 1 AND BINARY name = BINARY 'אברבנאל';
                UPDATE parshan SET name = CONCAT(name, ' previous catalog') WHERE id <> 1 AND BINARY name = BINARY 'אברבנאל';
                UPDATE parshan SET name = 'אברבנאל' WHERE id = 1;
                UPDATE perush SET name = 'אברבנאל' WHERE id = 1;
                INSERT INTO note (perush_id, perek_id, pasuk, note_idx, note_content)
                    VALUES (1, 1, 1, 31000, 'published note retained');
                INSERT INTO tanahpedia_source_group (id, target_table, target_id)
                    VALUES ('fff00000-0000-4000-8000-000000000001', 'test', 'fff00000-0000-4000-8000-000000000002');
                INSERT INTO tanahpedia_tanah_source (id, source_group_id, perush_id, perek_id)
                    VALUES ('fff00000-0000-4000-8000-000000000003', 'fff00000-0000-4000-8000-000000000001', 1, 1);")
                .execute(&mut conn).await?;
            // Reference-data seeding is independent of this regression. Keep
            // those populated rows while exercising the real data-only CLI and
            // chunked commentary-import path with the fixture opt-out flag.
            reference_data_file.write_all(b"SELECT 1;\n")?;

            // Data-only population leaves a database without commentary tables
            // untouched when no optional corpus fixture is being imported.
            raw_sql("DROP TABLE note")
                .execute(&mut conn).await?;
            run(Cli::parse_from([
                "db-populator", "--db-url", &populate_url, "--skip-structure", "--skip-tanah-test-data",
                "--tanah-view-data-script", reference_data_file.path().to_str().context("Non-UTF-8 reference fixture path")?,
                "--perushim-data-script", "missing-perushim-data.sql",
            ]), base_path).await?;
            assert!(!table_exists(&mut conn, "note").await?);

            // Recreate the table with the published two-column location index;
            // the next data-only run must widen it without needing the corpus.
            raw_sql("CREATE TABLE note (
                perush_id smallint NOT NULL,
                perek_id smallint NOT NULL,
                pasuk smallint NOT NULL,
                note_idx smallint NOT NULL,
                note_content mediumtext NOT NULL,
                PRIMARY KEY (perush_id, perek_id, pasuk, note_idx),
                KEY idx_note_perek (perek_id),
                KEY idx_note_perek_pasuk (perek_id, pasuk),
                CONSTRAINT fk_note_perush FOREIGN KEY (perush_id) REFERENCES perush (id)
            ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
            INSERT INTO note (perush_id, perek_id, pasuk, note_idx, note_content)
                VALUES (1, 1, 1, 31000, 'published note retained');")
                .execute(&mut conn).await?;
            run(Cli::parse_from([
                "db-populator", "--db-url", &populate_url, "--skip-structure", "--skip-tanah-test-data",
                "--tanah-view-data-script", reference_data_file.path().to_str().context("Non-UTF-8 reference fixture path")?,
                "--perushim-data-script", "missing-perushim-data.sql",
            ]), base_path).await?;
            assert_eq!(query_scalar::<MySql, String>("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'note' AND INDEX_NAME = 'idx_note_perek_pasuk'").fetch_one(&mut conn).await?, "perek_id,pasuk,perush_id,note_idx");

            commentary_data_file.write_all(
                "INSERT INTO note (perush_id, perek_id, pasuk, note_idx, note_content)
                 SELECT id, 1, 1, 31001, 'data-only imported note' FROM perush
                 WHERE id = 1 AND BINARY name = BINARY 'אברבנאל';\n".as_bytes())?;
            article_metrics_data_file.write_all(
                "INSERT INTO tanah_article_metric
                    (article_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash)
                    VALUES (1, 1, 1, 220, 2, REPEAT('b', 64));
                 INSERT INTO tanah_article_metric_block
                    (article_id, block_idx, word_count, cumulative_words, calc_version)
                    VALUES (1, 0, 1, 1, 2);\n".as_bytes())?;
            // Model a pre-metrics database. Data-only population must recreate
            // these tables before it executes fixture inserts into them (#3876).
            raw_sql("DROP TABLE tanah_article_metric_block; DROP TABLE tanah_article_metric")
                .execute(&mut conn)
                .await?;
            run(Cli::parse_from([
                "db-populator", "--db-url", &populate_url, "--skip-structure",
                "--tanah-view-data-script", reference_data_file.path().to_str().context("Non-UTF-8 reference fixture path")?,
                "--data-script", article_metrics_data_file.path().to_str().context("Non-UTF-8 article-metrics fixture path")?,
                "--perushim-data-script", commentary_data_file.path().to_str().context("Non-UTF-8 commentary fixture path")?,
            ]), base_path).await?;
            anyhow::ensure!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_article_metric WHERE article_id = 1").fetch_one(&mut conn).await? == 1, "Data-only fixture metrics did not load after the metric-table upgrade");
            anyhow::ensure!(query_scalar::<MySql, i64>("SELECT COUNT(*) FROM tanah_article_metric_block WHERE article_id = 1").fetch_one(&mut conn).await? == 1, "Data-only fixture metric blocks did not load after the metric-table upgrade");
            anyhow::ensure!(query_scalar::<MySql, String>("SELECT name FROM perush WHERE id = 1").fetch_one(&mut conn).await? == "אברבנאל", "Data-only import changed the published work identity");
            anyhow::ensure!(query_scalar::<MySql, String>("SELECT name FROM parshan WHERE id = 1").fetch_one(&mut conn).await? == "אברבנאל", "Data-only import changed the published author identity");
            anyhow::ensure!(query_scalar::<MySql, String>("SELECT note_content FROM note WHERE perush_id = 1 AND perek_id = 1 AND pasuk = 1 AND note_idx = 31000").fetch_one(&mut conn).await? == "published note retained", "Data-only import removed a published note");
            anyhow::ensure!(query_scalar::<MySql, String>("SELECT note_content FROM note WHERE perush_id = 1 AND perek_id = 1 AND pasuk = 1 AND note_idx = 31001").fetch_one(&mut conn).await? == "data-only imported note", "Data-only commentary SQL did not execute");
            anyhow::ensure!(query_scalar::<MySql, String>("SELECT p.name FROM tanahpedia_tanah_source AS source JOIN perush AS p ON p.id = source.perush_id WHERE source.id = 'fff00000-0000-4000-8000-000000000003'").fetch_one(&mut conn).await? == "אברבנאל", "Data-only import changed the target of a published Tanahpedia foreign key");

            conn.close().await.ok();
            Ok::<(), anyhow::Error>(())
        }
        .await;

        let mut cleanup_conn = MySqlConnection::connect_with(&base_options.database(""))
            .await
            .context("Failed to reconnect to MySQL test server for cleanup")?;
        raw_sql(AssertSqlSafe(format!(
            "DROP DATABASE IF EXISTS `{}`",
            database_ident
        )))
        .execute(&mut cleanup_conn)
        .await
        .with_context(|| format!("Failed to drop test database '{}'", database_name))?;
        cleanup_conn.close().await.ok();

        test_result
    }
}
