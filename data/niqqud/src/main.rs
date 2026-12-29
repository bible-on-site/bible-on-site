mod reference;

use anyhow::{Context, Result, ensure};
use clap::{Parser, Subcommand};
use niqqud::{Display, Kind, Reading, analyze, audit, corpus, point};
use serde::Serialize;
use serde_json::json;
use std::{
    collections::BTreeMap,
    fs,
    io::{self, Write},
    path::PathBuf,
};

#[derive(Parser)]
#[command(about = "Offline Hebrew pointing and reading analysis")]
struct Cli {
    #[command(subcommand)]
    command: Action,
}

#[derive(Subcommand)]
enum Action {
    /// Annotate pointed Hebrew without consulting a Bible edition.
    Analyze { text: String },
    /// Download the pinned MAM-simple reference to a new local directory.
    Fetch { directory: PathBuf },
    /// Point a whole verse by OSIS id. Omit text to use the reference reading.
    Verse {
        directory: PathBuf,
        id: String,
        text: Option<String>,
    },
    /// Compare the site's qri segments to MAM, without writing to either input.
    Audit {
        directory: PathBuf,
        corpus: PathBuf,
        /// Emit each verse and its raw segment numbers before the summary.
        #[arg(long)]
        jsonl: bool,
        /// Inspect a single OSIS verse.
        #[arg(long)]
        verse: Option<String>,
    },
}

fn attribution() -> serde_json::Value {
    json!({
        "edition": "Miqra according to the Masorah, MAM-simple",
        "revision": reference::REVISION,
        "Hebrew Wikisource": "https://en.wikisource.org/wiki/User:Dovi/Miqra_according_to_the_Masorah#beginning",
        "ויקיטקסט": "https://he.wikisource.org/wiki/מקרא_על_פי_המסורה#ראש",
        "license": "https://creativecommons.org/licenses/by-sa/4.0/",
        "adaptation": "Qere, combined cantillation, point alignment and annotated reading decisions"
    })
}

fn preview(reading: &Reading) -> serde_json::Value {
    json!({
        "reading": reading,
        "unicode18": reading.display(Display::Unicode18),
        "legacy": reading.display(Display::Legacy)
    })
}

#[derive(Default, Serialize)]
struct Summary {
    verses: usize,
    aligned: usize,
    missing: Vec<String>,
    mismatched: Vec<String>,
    words: usize,
    changed_words: usize,
    counts: BTreeMap<Kind, usize>,
}

fn compare(
    verses: &[corpus::Verse],
    index: &reference::Index,
    filter: Option<&str>,
    jsonl: bool,
    out: &mut impl Write,
) -> Result<()> {
    let mut report = Summary::default();
    for verse in verses.iter().filter(|v| filter.is_none_or(|id| v.id == id)) {
        report.verses += 1;
        let source = index.get(&verse.id).map(String::as_str);
        let (status, reading) = match (source, audit(verse, source)) {
            (None, result) => {
                report.missing.push(verse.id.clone());
                ("missing", result?)
            }
            (Some(_), Ok(reading)) => {
                report.aligned += 1;
                ("aligned", reading)
            }
            (Some(_), Err(_)) => {
                report.mismatched.push(verse.id.clone());
                ("mismatched", audit(verse, None)?)
            }
        };
        for word in &reading.words {
            report.words += 1;
            report.changed_words += usize::from(word.pointed != word.original);
            for finding in &word.findings {
                *report.counts.entry(finding.kind).or_default() += 1;
            }
        }
        if jsonl || filter.is_some() {
            writeln!(
                out,
                "{}",
                json!({
                    "id": verse.id, "perek": verse.perek, "pasuk": verse.pasuk,
                    "alignment": status, "reference": source, "result": preview(&reading),
                })
            )?;
        }
    }
    ensure!(report.verses > 0, "no matching verse");
    writeln!(out, "{}", json!({"summary":report,"source":attribution()}))?;
    Ok(())
}

fn run(action: Action, edition: &reference::Edition<'_>, out: &mut impl Write) -> Result<()> {
    match action {
        Action::Analyze { text } => writeln!(out, "{}", preview(&analyze(&text)))?,
        Action::Fetch { directory } => {
            edition.fetch(&directory)?;
            writeln!(out, "{}", attribution())?;
        }
        Action::Verse {
            directory,
            id,
            text,
        } => {
            let index = edition.load(&directory)?;
            let source = index.get(&id).context("no MAM reading for this OSIS id")?;
            let reading = point(&id, text.as_deref().unwrap_or(source), source)?;
            writeln!(
                out,
                "{}",
                json!({"id":id, "source":attribution(), "result":preview(&reading)})
            )?;
        }
        Action::Audit {
            directory,
            corpus,
            jsonl,
            verse,
        } => {
            let index = edition.load(&directory)?;
            let verses = corpus::read(&fs::read_to_string(corpus)?)?;
            compare(&verses, &index, verse.as_deref(), jsonl, out)?;
        }
    }
    Ok(())
}

fn main() -> Result<()> {
    run(
        Cli::parse().command,
        &reference::MAM,
        &mut io::stdout().lock(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    #[test]
    fn prepare_read_and_audit_a_pinned_local_edition() -> Result<()> {
        // Exercise curl and both disk paths offline, using the same directory
        // layout and versification choice as the upstream edition.
        let tmp = tempfile::tempdir()?;
        let tree = tmp
            .path()
            .join(reference::REVISION)
            .join("MAM-simple/json-vtrad-mam");
        fs::create_dir_all(&tree)?;
        let book = json!({
            "versification-tradition":"vtmam,vtsef",
            "contents":[{"type":"book39","osisID":"Gen","contents":[
                {"type":"chapter","osisID":"Gen.1","contents":[
                    {"type":"verse","osisID":"Gen.1.1","text":"בְּרֵאשִׁ֖ית בָּרָ֣א"}
                ]}
            ]}]
        })
        .to_string();
        let root = url::Url::from_directory_path(tmp.path()).unwrap();
        let edition = reference::Edition {
            root: root.as_str().trim_end_matches('/'),
            groups: "Gen",
            digest: &Sha256::digest(book.as_bytes())
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>(),
            verses: 1,
        };
        let directory = tmp.path().join("reading");
        let invoke = |args: &[&str]| -> Result<Vec<serde_json::Value>> {
            let mut out = Vec::new();
            let cli = Cli::try_parse_from(
                ["niqqud", args[0], directory.to_str().unwrap()]
                    .into_iter()
                    .chain(args[1..].iter().copied()),
            )?;
            run(cli.command, &edition, &mut out)?;
            Ok(String::from_utf8(out)?
                .lines()
                .map(serde_json::from_str)
                .collect::<serde_json::Result<_>>()?)
        };
        let source = tree.join("Gen.json");
        assert!(
            invoke(&["fetch"])
                .unwrap_err()
                .to_string()
                .starts_with("Gen:")
        );
        assert!(!directory.exists());
        fs::write(&source, "{}")?;
        assert!(
            invoke(&["fetch"])
                .unwrap_err()
                .to_string()
                .contains("differ")
        );
        assert!(!directory.exists());
        fs::write(&source, &book)?;
        assert_eq!(invoke(&["fetch"])?[0]["revision"], reference::REVISION);
        fs::remove_file(source)?;
        let pointed = invoke(&["verse", "Gen.1.1", "בראשית ברא"])?;
        assert_eq!(pointed[0]["result"]["reading"]["pointed"], "בְּרֵאשִׁ֖ית בָּרָ֣א");
        assert_eq!(
            invoke(&["verse", "Gen.1.1"])?[0]["result"]["legacy"],
            pointed[0]["result"]["legacy"]
        );
        assert!(invoke(&["verse", "Gen.1.2"]).is_err());

        let corpus = tmp.path().join("site.json");
        let input = json!([{"tanachUsName":"Genesis","perakim":[{"perekId":1,
            "pesukim":[{"segments":[{"type":"qri","value":"בראשית"},{"type":"qri","value":"ברא"}]}]}]}]).to_string();
        fs::write(&corpus, &input)?;
        let rows = invoke(&["audit", corpus.to_str().unwrap(), "--verse", "Gen.1.1"])?;
        assert_eq!(rows[0]["result"]["legacy"], pointed[0]["result"]["legacy"]);
        assert_eq!(rows[1]["summary"]["changed_words"], 2);
        assert_eq!(fs::read_to_string(corpus)?, input);
        fs::write(directory.join("Gen.json"), "{}")?;
        assert!(
            invoke(&["verse", "Gen.1.1"])
                .unwrap_err()
                .to_string()
                .contains("differ")
        );
        Ok(())
    }

    #[test]
    fn report_distinguishes_missing_and_mismatch_from_actual_edits() -> Result<()> {
        let verses: Vec<_> = (1..=3)
            .map(|pasuk| corpus::Verse {
                id: format!("Gen.1.{pasuk}"),
                perek: 1,
                pasuk,
                segments: vec![(2, "ברא".into())],
            })
            .collect();
        let index = BTreeMap::from([
            ("Gen.1.1".into(), "בָּרָא".into()),
            ("Gen.1.2".into(), "אור".into()),
        ]);
        let mut out = Vec::new();
        compare(&verses, &index, None, true, &mut out)?;
        let rows: Vec<serde_json::Value> = String::from_utf8(out)?
            .lines()
            .map(serde_json::from_str)
            .collect::<serde_json::Result<_>>()?;
        assert_eq!(rows[0]["result"]["reading"]["words"][0]["segment"], 2);
        assert_eq!(rows[1]["result"]["reading"]["pointed"], "ברא");
        assert_eq!(rows[2]["alignment"], "missing");
        let summary = &rows[3]["summary"];
        assert_eq!(summary["changed_words"], 1);
        assert_eq!(summary["mismatched"], json!(["Gen.1.2"]));
        assert_eq!(summary["counts"]["dagesh_kal"], 1);
        assert!(compare(&verses, &index, Some("Gen.2.1"), false, &mut Vec::new()).is_err());
        Ok(())
    }
}
