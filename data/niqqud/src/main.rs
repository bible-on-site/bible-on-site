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

fn run(action: Action, out: &mut impl Write) -> Result<()> {
    match action {
        Action::Analyze { text } => writeln!(out, "{}", preview(&analyze(&text)))?,
        Action::Fetch { directory } => {
            reference::fetch(&directory)?;
            writeln!(out, "{}", attribution())?;
        }
        Action::Verse {
            directory,
            id,
            text,
        } => {
            let index = reference::load(&directory)?;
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
            let index = reference::load(&directory)?;
            let verses = corpus::read(&fs::read_to_string(corpus)?)?;
            compare(&verses, &index, verse.as_deref(), jsonl, out)?;
        }
    }
    Ok(())
}

fn main() -> Result<()> {
    run(Cli::parse().command, &mut io::stdout().lock())
}

#[cfg(test)]
mod tests {
    use super::*;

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

    #[test]
    fn offline_analysis_has_no_reference_requirement() -> Result<()> {
        let mut out = Vec::new();
        run(
            Action::Analyze {
                text: "הַמַּ֙יִם֙".into(),
            },
            &mut out,
        )?;
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&out)?["legacy"],
            "הַמַּ֨יִם֙"
        );
        Ok(())
    }
}
