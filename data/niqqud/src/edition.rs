//! The production reader starts with the site's own qri and raw segment IDs.
//! Neither a reference edition nor an older reader index is an input.
use anyhow::{Context, Result, ensure};
use niqqud::{Kind, audit, corpus};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, io::Write, path::Path};

const QRI: &str = "76d0f3d6279bcc351c917b6dec2a5b5c68e9cccedfed8e931ac192861af30d42";
const PRINT: &str = "1a5a6bd589eda27d4704721658a923d2b3cba3a0d2ac1df1d1c8ff9cee742639";

type Address = (usize, usize, usize);
type Positions = BTreeMap<Address, Vec<(usize, char)>>;

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn qri_digest(verses: &[corpus::Verse]) -> String {
    let mut hash = Sha256::new();
    for verse in verses {
        for (segment, value) in &verse.segments {
            hash.update(format!(
                "{}:{}:{segment}:{value}\n",
                verse.perek, verse.pasuk
            ));
        }
    }
    hex(&hash.finalize())
}

fn positions(bytes: &[u8]) -> Result<Positions> {
    let rows: Vec<(usize, usize, usize, usize, char)> = serde_json::from_slice(bytes)?;
    let mut index = Positions::new();
    let mut previous = (0, 0, 0, 0);
    for (chapter, verse, segment, letter, base) in rows {
        let pos = (chapter, verse, segment, letter);
        ensure!(
            pos > previous
                && ![chapter, verse, segment, letter].contains(&0)
                && ('א'..='ת').contains(&base),
            "invalid or repeated print address {pos:?}"
        );
        previous = pos;
        index
            .entry((chapter, verse, segment))
            .or_default()
            .push((letter, base));
    }
    Ok(index)
}

/// Load the pinned scan positions and attribute them in the reading source.
fn load_print_positions(
    file: &Path,
    digest: &str,
    source: &mut serde_json::Value,
) -> Result<Positions> {
    ensure!(
        digest == QRI,
        "print positions require the matching qri and segment order"
    );
    let bytes = fs::read(file)?;
    ensure!(
        hex(&Sha256::digest(&bytes)) == PRINT,
        "unexpected print positions"
    );
    let index = positions(&bytes)?;
    source["geayot"] = json!({
        "edition": "Meir Letteris, Berlin 1866, second edition",
        "copies": [
            "https://archive.org/details/letteris-tanakh-2nd-edition-berlin-1866-images",
            "https://archive.org/details/letteris-2nd-edition-berlin-1866-images"
        ],
        "use": "Independently located meteg positions in the printed pages",
        "positionsSha256": PRINT,
    });
    Ok(index)
}

pub(super) fn generate(
    corpus_path: &Path,
    print: Option<&Path>,
    out: &mut impl Write,
) -> Result<()> {
    let verses = corpus::read(&fs::read_to_string(corpus_path)?)?;
    let digest = qri_digest(&verses);
    let mut index = Positions::new();
    let mut source = json!({
        "edition": "Bible On Site",
        "base": "Tanach with Ta'amei Hamikra (Sefaria)",
        "url": "https://www.sefaria.org/Genesis?tab=versions",
        "method": "local-qri-v1",
        "qriSha256": digest,
    });
    if let Some(file) = print {
        index = load_print_positions(file, &digest, &mut source)?;
    }
    emit(&verses, index, source, out)
}

fn emit(
    verses: &[corpus::Verse],
    mut index: Positions,
    source: serde_json::Value,
    out: &mut impl Write,
) -> Result<()> {
    let mut counts = BTreeMap::<Kind, usize>::new();
    let mut n_words = 0;
    for verse in verses {
        let mut words = audit(verse, None)?.words;
        ensure!(
            words.len() == verse.segments.len(),
            "{}: expected one word per qri",
            verse.id
        );
        let last = words.len() - 1;
        for (i, word) in words.iter_mut().enumerate() {
            let segment = word.segment.context("missing qri segment")?;
            if let Some(marks) = index.remove(&(verse.perek, verse.pasuk, segment)) {
                word.apply_print_geayot(&marks, i == last)
                    .with_context(|| format!("{} segment {segment}", verse.id))?;
            }
            for finding in &word.findings {
                *counts.entry(finding.kind).or_default() += 1;
            }
        }
        n_words += words.len();
        serde_json::to_writer(
            &mut *out,
            &json!({
                "perek": verse.perek, "pasuk": verse.pasuk, "words": words
            }),
        )?;
        writeln!(out)?;
    }
    ensure!(
        index.is_empty(),
        "unmapped print segment {:?}",
        index.keys().next()
    );
    writeln!(
        out,
        "{}",
        json!({
            "summary": {"verses": verses.len(), "words": n_words, "counts": counts}, "source": source
        })
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shipped_positions_are_validated_attributed_and_match_behar() -> Result<()> {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("print-geayot.json");
        let mut source = json!({});
        let error = load_print_positions(&path, "another qri", &mut source).unwrap_err();
        assert!(error.to_string().contains("matching qri"));
        assert!(source.get("geayot").is_none());
        let missing_directory = tempfile::tempdir()?;
        assert!(
            load_print_positions(
                &missing_directory.path().join("missing.json"),
                QRI,
                &mut source
            )
            .is_err()
        );
        let index = load_print_positions(&path, QRI, &mut source)?;
        assert_eq!(index.values().map(Vec::len).sum::<usize>(), 24_145);
        assert!(index[&(115, 2, 5)].contains(&(2, 'א')));
        assert!(index[&(115, 2, 15)].contains(&(2, 'ש')));
        assert_eq!(
            source["geayot"],
            json!({
                "edition": "Meir Letteris, Berlin 1866, second edition",
                "copies": [
                    "https://archive.org/details/letteris-tanakh-2nd-edition-berlin-1866-images",
                    "https://archive.org/details/letteris-2nd-edition-berlin-1866-images"
                ],
                "use": "Independently located meteg positions in the printed pages",
                "positionsSha256": PRINT,
            })
        );
        Ok(())
    }

    #[test]
    fn verify_edition_inputs_before_applying_any_positions() -> Result<()> {
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json");
        let tmp = tempfile::NamedTempFile::new()?;
        let mut out = Vec::new();
        let error = generate(&fixture, Some(tmp.path()), &mut out).unwrap_err();
        assert!(error.to_string().contains("unexpected print positions"));
        assert!(out.is_empty());
        Ok(())
    }

    #[test]
    fn report_segment_count_errors_and_summary_write_failures() -> Result<()> {
        let mismatched = corpus::Verse {
            id: "Gen.1.1".into(),
            perek: 1,
            pasuk: 1,
            segments: vec![(1, "ברא בית".into())],
        };
        let error = emit(
            std::slice::from_ref(&mismatched),
            Positions::new(),
            json!({}),
            &mut Vec::new(),
        )
        .unwrap_err();
        assert_eq!(error.to_string(), "Gen.1.1: expected one word per qri");

        let verse = corpus::Verse {
            segments: vec![(1, "ברא".into())],
            ..mismatched
        };
        let mut complete = Vec::new();
        emit(
            std::slice::from_ref(&verse),
            Positions::new(),
            json!({}),
            &mut complete,
        )?;
        let first_line = complete.iter().position(|&byte| byte == b'\n').unwrap() + 1;
        let mut storage = vec![0; first_line];
        let mut limited = &mut storage[..];
        let error = emit(
            std::slice::from_ref(&verse),
            Positions::new(),
            json!({}),
            &mut limited,
        )
        .unwrap_err();
        assert_eq!(error.to_string(), "failed to write whole buffer");
        Ok(())
    }

    #[test]
    fn group_by_raw_address_and_reject_duplicate_or_unmapped_positions() -> Result<()> {
        let pos = positions(r#"[[115,2,5,2,"א"],[115,2,5,4,"ת"]]"#.as_bytes())?;
        assert_eq!(pos[&(115, 2, 5)], [(2, 'א'), (4, 'ת')]);
        for data in [
            r#"[[115,2,5,2,"א"],[115,2,5,2,"א"]]"#,
            r#"[[1,1,0,1,"א"]]"#,
            r#"[[1,1,2,1,"ְ"]]"#,
        ] {
            assert!(positions(data.as_bytes()).is_err());
        }
        let verse = corpus::Verse {
            id: "Lev.25.2".into(),
            perek: 115,
            pasuk: 2,
            segments: vec![(5, "וְאָמַרְתָּ֣".into()), (15, "וְשָׁבְתָ֣ה".into())],
        };
        let generate = |segment, base| {
            let mut out = Vec::new();
            let marks = Positions::from([((115, 2, segment), vec![(2, base)])]);
            let res = emit(std::slice::from_ref(&verse), marks, json!({}), &mut out);
            (res, String::from_utf8(out).unwrap())
        };
        let (res, output) = generate(5, 'א');
        res?;
        let rows: Vec<serde_json::Value> = output
            .lines()
            .map(serde_json::from_str)
            .collect::<Result<_, _>>()?;
        assert_eq!(rows[0]["words"][0]["pointed"], "וְאָֽמַרְתָּ֣");
        assert_eq!(rows[0]["words"][0]["segment"], 5);
        assert_eq!(rows[1]["summary"]["counts"]["meteg_letteris"], 1);
        for (segment, base) in [(1, 'א'), (5, 'ת')] {
            let (res, output) = generate(segment, base);
            assert!(res.is_err());
            assert!(!output.contains("summary"));
        }
        Ok(())
    }
}
