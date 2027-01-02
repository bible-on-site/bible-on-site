mod edition;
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
    /// Analyze the local qri by verse. Emit only word records and a final summary.
    Local {
        corpus: PathBuf,
        /// Include independently detected strokes from the Berlin print.
        #[arg(long)]
        geayot: Option<PathBuf>,
    },
    /// Download the pinned MAM-simple reference to a new local directory.
    Fetch { directory: PathBuf },
    /// Download the pinned secondary witness for reader metegs to a new file.
    FetchLetteris { file: PathBuf },
    /// Point a whole verse by OSIS id. Omit text to use the reference reading.
    Verse {
        directory: PathBuf,
        id: String,
        text: Option<String>,
        /// Enrich the reading using a local fetch-letteris file.
        #[arg(long)]
        letteris: Option<PathBuf>,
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
        /// Enrich aligned verses using a local fetch-letteris file.
        #[arg(long)]
        letteris: Option<PathBuf>,
    },
    /// Read all MAM verses as JSON lines, followed by a summary with attribution.
    Read {
        directory: PathBuf,
        /// Enrich the readings using a local fetch-letteris file.
        #[arg(long)]
        letteris: Option<PathBuf>,
    },
}

fn letteris_source() -> serde_json::Value {
    json!({
        "edition": "Letteris Hebrew Bible",
        "revision": reference::LETTERIS_REVISION,
        "url": "https://github.com/benemanuel/letteris",
        "license": "GPL-3.0",
        "use": "Secondary evidence for meteg positions only"
    })
}

fn attribution(enriched: bool) -> serde_json::Value {
    let mut source = json!({
        "edition": "Miqra according to the Masorah, MAM-simple",
        "revision": reference::REVISION,
        "Hebrew Wikisource": "https://en.wikisource.org/wiki/User:Dovi/Miqra_according_to_the_Masorah#beginning",
        "ויקיטקסט": "https://he.wikisource.org/wiki/מקרא_על_פי_המסורה#ראש",
        "license": "https://creativecommons.org/licenses/by-sa/4.0/",
        "adaptation": "Qere, combined cantillation, point alignment and annotated reading decisions"
    });
    if enriched {
        source["letteris"] = letteris_source();
    }
    source
}

fn enrich(reading: Reading, id: &str, letteris: Option<&reference::Index>) -> Reading {
    match letteris.and_then(|index| index.get(id)) {
        Some(witness) => reading.with_geayot(witness),
        None => reading,
    }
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
    letteris: Option<&reference::Index>,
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
                ("aligned", enrich(reading, &verse.id, letteris))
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
    writeln!(
        out,
        "{}",
        json!({"summary":report,"source":attribution(letteris.is_some())})
    )?;
    Ok(())
}

fn run(
    action: Action,
    edition: &reference::Edition<'_>,
    secondary: &reference::Letteris<'_>,
    out: &mut impl Write,
) -> Result<()> {
    let load_extra =
        |file: Option<PathBuf>| file.as_deref().map(|path| secondary.load(path)).transpose();
    match action {
        Action::Local { corpus, geayot } => edition::generate(&corpus, geayot.as_deref(), out)?,
        Action::Analyze { text } => writeln!(out, "{}", preview(&analyze(&text)))?,
        Action::FetchLetteris { file } => {
            secondary.fetch(&file)?;
            writeln!(out, "{}", letteris_source())?;
        }
        Action::Read {
            directory,
            letteris,
        } => {
            let index = edition.load(&directory)?;
            let extra = load_extra(letteris)?;
            let mut counts = BTreeMap::<Kind, usize>::new();
            for (id, source) in &index {
                let reading = enrich(point(id, source, source)?, id, extra.as_ref());
                for finding in reading.words.iter().flat_map(|w| &w.findings) {
                    *counts.entry(finding.kind).or_default() += 1;
                }
                writeln!(out, "{}", json!({"id":id, "result":preview(&reading)}))?;
            }
            writeln!(
                out,
                "{}",
                json!({"summary":{"verses":index.len(),"counts":counts}, "source":attribution(extra.is_some())})
            )?;
        }
        Action::Fetch { directory } => {
            edition.fetch(&directory)?;
            writeln!(out, "{}", attribution(false))?;
        }
        Action::Verse {
            directory,
            id,
            text,
            letteris,
        } => {
            let index = edition.load(&directory)?;
            let source = index.get(&id).context("no MAM reading for this OSIS id")?;
            let extra = load_extra(letteris)?;
            let reading = enrich(
                point(&id, text.as_deref().unwrap_or(source), source)?,
                &id,
                extra.as_ref(),
            );
            writeln!(
                out,
                "{}",
                json!({"id":id, "source":attribution(extra.is_some()), "result":preview(&reading)})
            )?;
        }
        Action::Audit {
            directory,
            corpus,
            jsonl,
            verse,
            letteris,
        } => {
            let index = edition.load(&directory)?;
            let verses = corpus::read(&fs::read_to_string(corpus)?)?;
            let extra = load_extra(letteris)?;
            compare(
                &verses,
                &index,
                extra.as_ref(),
                verse.as_deref(),
                jsonl,
                out,
            )?;
        }
    }
    Ok(())
}

fn main() -> Result<()> {
    run(
        Cli::parse().command,
        &reference::MAM,
        &reference::LETTERIS,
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
        let text = "01O\t1\t1\t\t10\tבְּרֵֽאשִׁ֖ית בָּרָ֣א׃";
        let witness = tmp.path().join(reference::LETTERIS_REVISION);
        fs::create_dir(&witness)?;
        fs::write(witness.join("letteris.utf8_txt"), text)?;
        let secondary = reference::Letteris {
            root: edition.root,
            digest: &Sha256::digest(text.as_bytes())
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>(),
            verses: 1,
        };
        let directory = tmp.path().join("reading");
        let extra = tmp.path().join("letteris.txt");
        let path = extra.to_str().unwrap();
        let invoke = |args: &[&str]| -> Result<Vec<serde_json::Value>> {
            let mut out = Vec::new();
            let cli = Cli::try_parse_from(
                [
                    "niqqud",
                    args[0],
                    if args[0] == "fetch-letteris" {
                        path
                    } else {
                        directory.to_str().unwrap()
                    },
                ]
                .into_iter()
                .chain(args[1..].iter().copied()),
            )?;
            run(cli.command, &edition, &secondary, &mut out)?;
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
        assert_eq!(
            invoke(&["fetch-letteris"])?[0]["revision"],
            reference::LETTERIS_REVISION
        );
        assert!(invoke(&["fetch-letteris"]).is_err());
        let plain = invoke(&["read"])?;
        assert_eq!(
            plain[0]["result"],
            invoke(&["verse", "Gen.1.1"])?[0]["result"]
        );
        assert!(plain[1]["source"].get("letteris").is_none());
        let enriched = invoke(&["read", "--letteris", path])?;
        assert_eq!(enriched[0]["result"]["legacy"], "בְּרֵֽאשִׁ֖ית בָּרָ֣א");
        assert_eq!(enriched[1]["summary"]["counts"]["meteg_letteris"], 1);
        assert_eq!(
            enriched[1]["source"]["letteris"]["revision"],
            reference::LETTERIS_REVISION
        );
        assert_eq!(
            invoke(&["verse", "Gen.1.1", "--letteris", path])?[0]["result"],
            enriched[0]["result"]
        );
        let site = invoke(&[
            "audit",
            corpus.to_str().unwrap(),
            "--jsonl",
            "--letteris",
            path,
        ])?;
        assert_eq!(site[0]["result"]["legacy"], enriched[0]["result"]["legacy"]);
        assert_eq!(site[1]["summary"]["counts"]["meteg_letteris"], 1);
        fs::write(&extra, "tampered")?;
        assert!(
            invoke(&["read", "--letteris", path])
                .unwrap_err()
                .to_string()
                .contains("differs")
        );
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
        compare(&verses, &index, None, None, true, &mut out)?;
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
        assert!(
            compare(
                &verses,
                &index,
                None,
                Some("Gen.2.1"),
                false,
                &mut Vec::new()
            )
            .is_err()
        );
        Ok(())
    }
}
