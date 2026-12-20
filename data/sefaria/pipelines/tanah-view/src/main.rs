//! CLI entry point for tanah-view pipeline.

use anyhow::{Context, Result};
use bson::Document;
use clap::{Parser, ValueEnum};
use mongo_config::{mongo_host_port_from_env, mongodb_uri};
use mongodb::{Client, options::ClientOptions};
use std::path::Path;

use tanah_view::{aggregation, commands, models::Sefer};

#[derive(Parser)]
#[command(name = "tanah-view")]
#[command(about = "Generate Tanah view from MongoDB Sefaria data")]
struct Cli {
    /// Durable recitation intermediate database (independent of Sefaria output)
    #[arg(long)]
    recitation_db: Option<std::path::PathBuf>,

    /// Output format
    #[arg(long, value_enum)]
    format: Option<OutputFormat>,

    /// Dump name (e.g., sefaria-dump-5784-sivan-4)
    #[arg(long, default_value = "sefaria-dump-5784-sivan-4")]
    dump_name: String,

    /// Output to dependent modules (web/bible-on-site for JSON, app/BibleOnSite for SQLite)
    // Field name keeps the legacy spelling so the flag's primary name is the
    // explicit `long` below; the misspelled flag stays accepted via `alias`.
    #[arg(
        long = "output-to-dependent-modules",
        alias = "output-to-dependant-modules"
    )]
    output_to_dependant_modules: bool,

    /// Read the canonical corpus from a tanah_view JSON export instead of
    /// MongoDB. The JSON is the already-merged corpus the website consumes,
    /// so SQLite regenerated from it keeps website/app parity by
    /// construction (the recitation merge is skipped — its output is
    /// already inside the export).
    #[arg(long)]
    from_json: Option<std::path::PathBuf>,

    /// Verify an existing SQLite pack against a freshly generated candidate
    /// instead of overwriting it. Requires --format sqlite.
    #[arg(long)]
    verify_against: Option<std::path::PathBuf>,

    /// Verify the מסורה division against the Tanach Yomi sedarim reference
    /// fixture and write a markdown report + expected snapshot instead of
    /// exporting. Requires --format sedarim-report.
    #[arg(long)]
    sedarim_reference: Option<std::path::PathBuf>,

    /// Override the markdown report output path (with --format sedarim-report).
    #[arg(long)]
    report_out: Option<std::path::PathBuf>,

    /// Override the expected-snapshot output path (with --format sedarim-report).
    #[arg(long)]
    expected_out: Option<std::path::PathBuf>,
}

#[derive(Clone, ValueEnum)]
enum OutputFormat {
    Json,
    Mysql,
    Sqlite,
    CompassStages,
    /// Verify the מסורה division against the sedarim reference fixture;
    /// writes a markdown report and the expected verification snapshot.
    SedarimReport,
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();

    // Handle compass-stages format separately (no MongoDB connection needed)
    if matches!(cli.format, Some(OutputFormat::CompassStages)) {
        return commands::compass_stages::generate();
    }

    let format = require_format(cli.format.clone())?;

    validate_output_options(&format, &cli)?;

    let sefarim = match &cli.from_json {
        Some(path) => load_from_json(path)?,
        None => {
            let mut sefarim = fetch_from_mongodb(&cli.dump_name).await?;
            let default_recitation_db =
                Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../recitation/recitation.sqlite");
            tanah_view::recitation::merge(
                &mut sefarim,
                cli.recitation_db
                    .as_deref()
                    .unwrap_or(&default_recitation_db),
            )?;
            sefarim
        }
    };

    // TODO: Validate sefarim against tanah_view.schema.json before generating output
    // This will ensure the aggregation pipeline output matches the expected schema

    match format {
        OutputFormat::Json => {
            commands::json::generate(&sefarim, &cli.dump_name, cli.output_to_dependant_modules)?
        }
        OutputFormat::Mysql => {
            commands::mysql::generate(&sefarim, &cli.dump_name, cli.output_to_dependant_modules)?
        }
        OutputFormat::Sqlite => {
            if let Some(reference) = cli.verify_against.as_deref() {
                commands::sqlite::verify_generated(&sefarim, &cli.dump_name, reference)?;
            } else {
                commands::sqlite::generate(
                    &sefarim,
                    &cli.dump_name,
                    cli.output_to_dependant_modules,
                )?;
            }
        }
        OutputFormat::CompassStages => unreachable!("Handled above"),
        OutputFormat::SedarimReport => commands::sedarim_report::generate(
            &sefarim,
            &cli.dump_name,
            cli.sedarim_reference.as_deref().expect("checked above"),
            cli.report_out.as_deref(),
            cli.expected_out.as_deref(),
        )?,
    }

    Ok(())
}

fn validate_output_options(format: &OutputFormat, cli: &Cli) -> Result<()> {
    if matches!(format, OutputFormat::SedarimReport) && cli.sedarim_reference.is_none() {
        anyhow::bail!("--format sedarim-report requires --sedarim-reference <fixture.json>");
    }
    if cli.verify_against.is_some() && !matches!(format, OutputFormat::Sqlite) {
        anyhow::bail!("--verify-against requires --format sqlite");
    }
    if cli.verify_against.is_some() && cli.output_to_dependant_modules {
        anyhow::bail!("--verify-against cannot write --output-to-dependent-modules");
    }
    Ok(())
}

/// `--format` is only optional for the self-contained compass-stages mode,
/// which is handled before this call.
fn require_format(format: Option<OutputFormat>) -> Result<OutputFormat> {
    format.context("--format is required for json/sqlite output")
}

/// Load the canonical corpus from a tanah_view JSON export (the same
/// `Vec<Sefer>` the MongoDB aggregation produces, with the recitation
/// merge already applied at export time).
fn load_from_json(path: &Path) -> Result<Vec<Sefer>> {
    let json = std::fs::read_to_string(path)
        .with_context(|| format!("Failed to read corpus {}", path.display()))?;
    let sefarim: Vec<Sefer> = serde_json::from_str(&json)
        .with_context(|| format!("Failed to parse corpus {}", path.display()))?;
    println!(
        "✅ Loaded {} sefarim from {}",
        sefarim.len(),
        path.display()
    );
    Ok(sefarim)
}

async fn fetch_from_mongodb(dump_name: &str) -> Result<Vec<Sefer>> {
    // Load environment variables
    dotenvy::from_path("../../setup-and-population/.env").ok();
    dotenvy::dotenv().ok();

    let (mongo_host, mongo_port) = mongo_host_port_from_env();

    println!(
        "🔗 Connecting to MongoDB at {}:{}...",
        mongo_host, mongo_port
    );

    // Connect to MongoDB
    let client_options = ClientOptions::parse(mongodb_uri(&mongo_host, &mongo_port))
        .await
        .context("Failed to parse MongoDB connection string")?;

    let client = Client::with_options(client_options)?;
    let db = client.database(dump_name);

    println!("📊 Running aggregation pipeline...");

    // Build the aggregation pipeline with data from the data/ directory
    let data_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let pipeline = aggregation::build_pipeline(&data_root)?;

    // Run the aggregation
    let collection = db.collection::<Document>("texts");
    let mut cursor = collection.aggregate(pipeline).await?;

    let mut results: Vec<Sefer> = Vec::new();
    while cursor.advance().await? {
        let doc = cursor.deserialize_current()?;
        results.push(bson::deserialize_from_document(doc)?);
    }

    println!("✅ Retrieved {} sefarim", results.len());

    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::{CommandFactory, Parser};

    fn cli_from(args: &[&str]) -> Cli {
        let mut argv = vec!["tanah-view"];
        argv.extend_from_slice(args);
        Cli::parse_from(argv)
    }

    #[test]
    fn cli_defaults_dump_name_and_requires_no_format_at_parse_time() {
        let cli = cli_from(&[]);

        assert!(cli.format.is_none());
        assert_eq!(cli.dump_name, "sefaria-dump-5784-sivan-4");
        assert!(!cli.output_to_dependant_modules);
    }

    #[test]
    fn cli_accepts_all_output_formats_and_dependent_output_flag() {
        let json = cli_from(&["--format", "json", "--output-to-dependent-modules"]);
        assert!(matches!(json.format, Some(OutputFormat::Json)));
        assert!(json.output_to_dependant_modules);

        // Backward compatibility: the pre-rename misspelled flag stays accepted.
        let aliased = cli_from(&["--format", "json", "--output-to-dependant-modules"]);
        assert!(aliased.output_to_dependant_modules);

        let mysql = cli_from(&["--format", "mysql"]);
        assert!(matches!(mysql.format, Some(OutputFormat::Mysql)));

        let sqlite = cli_from(&["--format", "sqlite"]);
        assert!(matches!(sqlite.format, Some(OutputFormat::Sqlite)));

        let compass = cli_from(&["--format", "compass-stages"]);
        assert!(matches!(compass.format, Some(OutputFormat::CompassStages)));
    }

    #[test]
    fn cli_allows_dump_name_override() {
        let cli = cli_from(&["--dump-name", "sefaria-dump-custom"]);

        assert_eq!(cli.dump_name, "sefaria-dump-custom");
    }

    #[test]
    fn cli_accepts_from_json_corpus_path() {
        let cli = cli_from(&["--format", "sqlite", "--from-json", "dump.tanah_view.json"]);

        assert!(cli.from_json.is_some());
        assert_eq!(
            cli.from_json.as_deref(),
            Some(std::path::Path::new("dump.tanah_view.json"))
        );
    }

    #[test]
    fn cli_accepts_sqlite_verification_reference() {
        let cli = cli_from(&[
            "--format",
            "sqlite",
            "--from-json",
            "dump.tanah_view.json",
            "--verify-against",
            "bundled.tanah_view.sqlite",
        ]);

        assert_eq!(
            cli.verify_against.as_deref(),
            Some(std::path::Path::new("bundled.tanah_view.sqlite"))
        );
    }

    #[test]
    fn output_option_validation_scopes_sqlite_verification() {
        let json_cli = cli_from(&[
            "--format",
            "json",
            "--verify-against",
            "bundled.tanah_view.sqlite",
        ]);
        let err = validate_output_options(&OutputFormat::Json, &json_cli).unwrap_err();
        assert!(err.to_string().contains("--format sqlite"));

        let sqlite_cli = cli_from(&[
            "--format",
            "sqlite",
            "--verify-against",
            "bundled.tanah_view.sqlite",
        ]);
        validate_output_options(&OutputFormat::Sqlite, &sqlite_cli).unwrap();
    }

    #[test]
    fn output_option_validation_rejects_verification_with_dependent_writes() {
        let cli = cli_from(&[
            "--format",
            "sqlite",
            "--verify-against",
            "bundled.tanah_view.sqlite",
            "--output-to-dependent-modules",
        ]);

        let err = validate_output_options(&OutputFormat::Sqlite, &cli).unwrap_err();
        assert!(err.to_string().contains("--output-to-dependent-modules"));
    }

    #[test]
    fn output_option_validation_requires_sedarim_reference() {
        let cli = cli_from(&["--format", "sedarim-report"]);

        let err = validate_output_options(&OutputFormat::SedarimReport, &cli).unwrap_err();
        assert!(err.to_string().contains("--sedarim-reference"));
    }

    #[test]
    fn load_from_json_reads_checked_in_corpus() {
        let corpus_path = Path::new(env!("CARGO_MANIFEST_DIR")).join(
            "../../../../web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json",
        );
        let sefarim = load_from_json(&corpus_path).unwrap();
        assert_eq!(sefarim.len(), 35);
        assert_eq!(sefarim[0].name, "בראשית");
    }

    #[test]
    fn require_format_rejects_none_and_passes_each_format() {
        assert!(require_format(None).is_err());
        assert!(matches!(
            require_format(Some(OutputFormat::Json)).unwrap(),
            OutputFormat::Json
        ));
        assert!(require_format(Some(OutputFormat::Sqlite)).is_ok());
    }

    #[test]
    fn clap_metadata_matches_binary_contract() {
        let command = Cli::command();

        assert_eq!(command.get_name(), "tanah-view");
        assert_eq!(
            command.get_about().map(|about| about.to_string()),
            Some("Generate Tanah view from MongoDB Sefaria data".to_string())
        );
    }
}
