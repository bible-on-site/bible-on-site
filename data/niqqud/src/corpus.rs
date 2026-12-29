//! Read the canonical tanah_view without altering its text or recitation coordinates.

use anyhow::{Result, bail, ensure};
use serde::Deserialize;
use std::collections::HashSet;

#[derive(Debug)]
pub struct Verse {
    pub id: String,
    pub perek: usize,
    pub pasuk: usize,
    /// One-based raw segment position (including skipped ktiv and breaks) and qri.
    pub segments: Vec<(usize, String)>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Book {
    Split { additionals: Vec<Volume> },
    Single(Volume),
}

#[derive(Deserialize)]
struct Volume {
    #[serde(rename = "tanachUsName")]
    name: String,
    perakim: Vec<Perek>,
}

#[derive(Deserialize)]
struct Perek {
    #[serde(rename = "perekId")]
    id: usize,
    pesukim: Vec<Pasuk>,
}

#[derive(Deserialize)]
struct Pasuk {
    segments: Vec<Segment>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Segment {
    Qri { value: String },
    Ktiv,
    Ptuha,
    Stuma,
}

// OSIS counts chapters separately for each volume, including the four split books.
fn book_range(name: &str) -> Result<(&'static str, usize, usize)> {
    Ok(match name {
        "Genesis" => ("Gen", 1, 50),
        "Exodus" => ("Exod", 51, 90),
        "Leviticus" => ("Lev", 91, 117),
        "Numbers" => ("Num", 118, 153),
        "Deuteronomy" => ("Deut", 154, 187),
        "Joshua" => ("Josh", 188, 211),
        "Judges" => ("Judg", 212, 232),
        "I Samuel" => ("1Sam", 233, 263),
        "II Samuel" => ("2Sam", 264, 287),
        "I Kings" => ("1Kgs", 288, 309),
        "II Kings" => ("2Kgs", 310, 334),
        "Isaiah" => ("Isa", 335, 400),
        "Jeremiah" => ("Jer", 401, 452),
        "Ezekiel" => ("Ezek", 453, 500),
        "Hosea" => ("Hos", 501, 514),
        "Joel" => ("Joel", 515, 518),
        "Amos" => ("Amos", 519, 527),
        "Obadiah" => ("Obad", 528, 528),
        "Jonah" => ("Jonah", 529, 532),
        "Micah" => ("Mic", 533, 539),
        "Nahum" => ("Nah", 540, 542),
        "Habakkuk" => ("Hab", 543, 545),
        "Zephaniah" => ("Zeph", 546, 548),
        "Haggai" => ("Hag", 549, 550),
        "Zechariah" => ("Zech", 551, 564),
        "Malachi" => ("Mal", 565, 567),
        "Psalms" => ("Ps", 568, 717),
        "Proverbs" => ("Prov", 718, 748),
        "Job" => ("Job", 749, 790),
        "Song of Songs" => ("Song", 791, 798),
        "Ruth" => ("Ruth", 799, 802),
        "Lamentations" => ("Lam", 803, 807),
        "Ecclesiastes" => ("Eccl", 808, 819),
        "Esther" => ("Esth", 820, 829),
        "Daniel" => ("Dan", 830, 841),
        "Ezra" => ("Ezra", 842, 851),
        "Nehemiah" => ("Neh", 852, 864),
        "I Chronicles" => ("1Chr", 865, 893),
        "II Chronicles" => ("2Chr", 894, 929),
        _ => bail!("unknown tanachUsName {name:?}"),
    })
}

impl Pasuk {
    fn reading(self, id: &str) -> Result<Vec<(usize, String)>> {
        let mut segments = Vec::new();
        for (index, segment) in self.segments.into_iter().enumerate() {
            if let Segment::Qri { value } = segment {
                ensure!(
                    value.chars().any(|c| ('א'..='ת').contains(&c)),
                    "empty qri in {id}"
                );
                segments.push((index + 1, value));
            }
        }
        ensure!(!segments.is_empty(), "no qri in {id}");
        Ok(segments)
    }
}

pub fn read(input: &str) -> Result<Vec<Verse>> {
    let books: Vec<Book> = serde_json::from_str(input)?;
    let mut seen = HashSet::new();
    let mut verses = Vec::new();
    for book in books {
        let volumes = match book {
            Book::Split { additionals } => additionals,
            Book::Single(volume) => vec![volume],
        };
        ensure!(!volumes.is_empty(), "empty split book");
        for volume in volumes {
            let (code, first, last) = book_range(&volume.name)?;
            ensure!(!volume.perakim.is_empty(), "no chapters in {code}");
            for chapter in volume.perakim {
                let perek = chapter.id;
                ensure!(
                    (first..=last).contains(&perek),
                    "invalid {code} perekId {perek}"
                );
                ensure!(seen.insert(perek), "duplicate perekId {perek}");
                ensure!(!chapter.pesukim.is_empty(), "no verses in perek {perek}");
                for (index, verse) in chapter.pesukim.into_iter().enumerate() {
                    let pasuk = index + 1;
                    let id = format!("{code}.{}.{pasuk}", perek - first + 1);
                    let segments = verse.reading(&id)?;
                    verses.push(Verse {
                        id,
                        perek,
                        pasuk,
                        segments,
                    });
                }
            }
        }
    }
    ensure!(!verses.is_empty(), "empty corpus");
    Ok(verses)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn canonical_qri_preserves_segment_positions_and_split_book_numbers() -> Result<()> {
        let text = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json"
        ))?;
        let verses = read(&text)?;
        assert_eq!(verses.len(), 23_206);
        assert_eq!(
            verses.iter().map(|v| v.segments.len()).sum::<usize>(),
            305_507
        );
        let at = |id: &str| verses.iter().find(|v| v.id == id).unwrap();
        // The preceding ktiv occupies position 14. The qri keeps its original position.
        assert_eq!(at("Gen.8.17").segments[13], (15, "הַיְצֵ֣א".into()));
        assert_eq!(at("Judg.20.13").segments[14], (15, "בְּנֵ֣י".into()));
        let second = at("2Sam.1.1");
        assert_eq!((second.perek, second.pasuk), (264, 1));
        assert_eq!(at("2Chr.36.23").perek, 929);
        Ok(())
    }

    #[test]
    fn rejects_unknown_misplaced_or_duplicate_chapters() {
        let volume = json!({"tanachUsName":"Genesis","perakim":[{"perekId":1,
            "pesukim":[{"segments":[{"type":"qri","value":"בְּרֵאשִׁ֖ית"}]}]}]});
        assert!(read(&json!([volume, volume]).to_string()).is_err());
        for name in ["Unknown", "Exodus"] {
            let mut invalid = volume.clone();
            invalid["tanachUsName"] = json!(name);
            assert!(read(&json!([invalid]).to_string()).is_err());
        }
    }
}
