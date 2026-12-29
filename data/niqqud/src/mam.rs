//! Project a MAM-simple book group to its Sefaria-numbered reading text.
//! See https://bdenckla.github.io/MAM-basics/MAM-simple/reading-mam-simple-json.html

use std::collections::BTreeMap;

use anyhow::{Context, Result, bail, ensure};
use serde::Deserialize;

#[derive(Deserialize)]
struct Group {
    #[serde(rename = "versification-tradition")]
    traditions: String,
    contents: Vec<Node>,
}

#[derive(Deserialize)]
struct Node {
    #[serde(rename = "type")]
    kind: String,
    #[serde(rename = "osisID")]
    id: Option<String>,
    #[serde(rename = "contents-corresponds-to")]
    correspondence: Option<String>,
    class: Option<String>,
    text: Option<String>,
    contents: Option<Vec<Node>>,
}

/// Keep MAM's mark order. A placeholder without a MAM reading (Josh.21.36-37)
/// is absent from the map, so it cannot be mistaken for a reference text.
pub fn parse(input: &str) -> Result<BTreeMap<String, String>> {
    let group: Group = serde_json::from_str(input)?;
    ensure!(
        group.traditions.split(',').any(|v| v == "vtsef"),
        "expected MAM-simple in Sefaria versification (vtsef)"
    );
    let mut readings = BTreeMap::new();
    for book in records(&group.contents, "book39")? {
        let book_id = book.id.as_deref().context("book missing osisID")?;
        ensure!(
            !book_id.is_empty() && book_id.bytes().all(|c| c.is_ascii_alphanumeric()),
            "invalid book {book_id}"
        );
        for chapter in records(book.children()?, "chapter")? {
            let chapter_id = chapter.child_id(book_id)?;
            for verse in records(chapter.children()?, "verse")? {
                let id = verse.child_id(chapter_id)?;
                let text = verse.body().with_context(|| format!("reading {id}"))?;
                if verse.correspondence.as_deref() == Some("no verse in MAM") {
                    ensure!(text == "—", "unexpected placeholder at {id}");
                } else {
                    ensure!(
                        text.chars().any(|c| ('א'..='ת').contains(&c)),
                        "no Hebrew reading for {id}"
                    );
                }
                ensure!(
                    readings.insert(id.to_owned(), text).is_none(),
                    "duplicate {id}"
                );
            }
        }
    }
    readings.retain(|_, text| text != "—");
    Ok(readings)
}

// Between records, section markers belong to neither verse. Within a verse
// those same markers can be the only separator between adjacent words.
fn records<'a>(nodes: &'a [Node], expected: &str) -> Result<Vec<&'a Node>> {
    let mut records = Vec::new();
    for node in nodes {
        match node.kind.as_str() {
            "spi-pe2" | "spi-pe3" | "spi-samekh2" | "spi-samekh3" => node.marker()?,
            kind if kind == expected => records.push(node),
            kind => bail!("expected {expected}, found {kind}"),
        }
    }
    ensure!(!records.is_empty(), "no {expected} records");
    Ok(records)
}

impl Node {
    fn child_id(&self, parent: &str) -> Result<&str> {
        let id = self
            .id
            .as_deref()
            .with_context(|| format!("{} missing osisID", self.kind))?;
        let number = id
            .strip_prefix(parent)
            .and_then(|s| s.strip_prefix('.'))
            .unwrap_or("");
        ensure!(
            !number.is_empty()
                && !number.starts_with('0')
                && number.bytes().all(|c| c.is_ascii_digit()),
            "invalid {} {id} under {parent}",
            self.kind
        );
        Ok(id)
    }

    fn children(&self) -> Result<&[Node]> {
        ensure!(self.text.is_none(), "unexpected text on {}", self.kind);
        self.contents
            .as_deref()
            .with_context(|| format!("missing {} contents", self.kind))
    }

    fn marker(&self) -> Result<()> {
        ensure!(
            self.text.is_none() && self.contents.is_none(),
            "unexpected content on {}",
            self.kind
        );
        Ok(())
    }

    fn body(&self) -> Result<String> {
        match (&self.text, &self.contents) {
            (Some(text), None) => Ok(text.clone()),
            (None, Some(nodes)) => nodes.iter().map(Node::fragment).collect(),
            _ => bail!("expected text or contents on {}", self.kind),
        }
    }

    // Each named branch must occur exactly once, in any order. Validate even
    // the discarded branches, but emit only the selected reading.
    fn choose(&self, selected: &str, others: &[&str]) -> Result<String> {
        let nodes = self.children()?;
        ensure!(
            nodes.len() == others.len() + 1,
            "unexpected {} branch count",
            self.kind
        );
        let branch = |role: &str| {
            nodes
                .iter()
                .find(|n| n.kind == role)
                .with_context(|| format!("{} missing {role}", self.kind))?
                .body()
        };
        for role in others {
            branch(role)?;
        }
        branch(selected)
    }

    fn fragment(&self) -> Result<String> {
        let mark = match self.kind.as_str() {
            "text"
            | "letter-small"
            | "letter-large"
            | "letter-hung"
            | "silluq-before-meteg"
            | "kq-q-velo-k"
            | "kq-trivial"
            | "slh-word" => return self.body(),
            "kq" => return self.choose("kq-q", &["kq-k"]),
            "cant-all-three" => return self.choose("cant-combined", &["cant-alef", "cant-bet"]),
            "scrdfftar" => return self.choose("sdt-target", &["sdt-note"]),
            "kq-k-velo-q" | "good-ending" => {
                self.body()?;
                return Ok(String::new());
            }
            "kq-k-velo-q-maq" => "",
            "implicit-maqaf" => "־",
            "lp-paseq" | "lp-legarmeih" => "׀",
            "spi-invnun" if self.class.as_deref() == Some("including-trailing-space") => "׆ ",
            "spi-invnun" => "׆",
            "shirah-space" | "spi-pe2" | "spi-pe3" | "spi-samekh2" | "spi-samekh3" => " ",
            kind => bail!("unexpected MAM element {kind}"),
        };
        self.marker()?;
        Ok(mark.to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn sample(verses: Value) -> Value {
        json!({
            "versification-tradition":"vtmam,vtbhs,vtsef",
            "contents":[{
                "type":"book39", "osisID":"Gen",
                "contents":[{"type":"chapter", "osisID":"Gen.1", "contents":verses}]
            }]
        })
    }

    fn reading(parts: Value) -> Result<String> {
        let group = sample(json!([{"type":"verse", "osisID":"Gen.1.1", "contents":parts}]));
        Ok(parse(&group.to_string())?["Gen.1.1"].clone())
    }

    #[test]
    fn distinguishes_missing_verses_and_breaks_from_text() {
        let mut group = sample(json!([
            {"type":"verse", "osisID":"Gen.1.1", "text":"בְּרֵאשִׁ֖ית"},
            {"type":"spi-pe2"},
            {"type":"verse", "osisID":"Gen.1.2", "contents-corresponds-to":"no verse in MAM", "text":"—"}
        ]));
        let readings = parse(&group.to_string()).unwrap();
        assert_eq!(readings.len(), 1);
        assert_eq!(readings["Gen.1.1"], "בְּרֵאשִׁ֖ית");
        group["versification-tradition"] = json!("vtmam,vtbhs");
        assert!(parse(&group.to_string()).is_err());
    }

    #[test]
    fn reads_nested_qere_in_either_order_and_preserves_word_boundaries() {
        let parts = json!([
            {"type":"kq", "contents":[
                {"type":"kq-q","contents":[
                    {"type":"text","text":"לַבֵּ֣ן"}, {"type":"lp-paseq"}, {"type":"text","text":"יְמִינִ֑י"}
                ]},
                {"type":"kq-k","text":"לבנימיני"}
            ]},
            {"type":"shirah-space"},
            {"type":"kq", "contents":[{"type":"kq-k","text":"עמים"}, {"type":"kq-q","text":"הָֽעַמִּ֗ים"}]},
            {"type":"spi-samekh3"},
            {"type":"text","text":"כִּֽי־"},
            {"type":"kq-k-velo-q","text":"אם"}, {"type":"kq-k-velo-q-maq"},
            {"type":"kq-q-velo-k","text":"אַמְנ֥וֹן"}
        ]);
        assert_eq!(reading(parts).unwrap(), "לַבֵּ֣ן׀יְמִינִ֑י הָֽעַמִּ֗ים כִּֽי־אַמְנ֥וֹן");
    }

    #[test]
    fn selects_one_cantillation_and_omits_notes_and_repetitions() {
        let parts = json!([
            {"type":"spi-invnun","class":"including-trailing-space"},
            {"type":"slh-word","slhw-desc-0":"בְּרֵאשִׁ֖ית","contents":[
                {"type":"letter-large","text":"בְּ"}, {"type":"text","text":"רֵאשִׁ֖ית"}
            ]},
            {"type":"implicit-maqaf"},
            {"type":"cant-all-three","contents":[
                {"type":"cant-alef","text":"א"},
                {"type":"cant-combined","contents":[{"type":"text","text":"אָבִ֑֔יו"},{"type":"lp-legarmeih"}]},
                {"type":"cant-bet","text":"ב"}
            ]},
            {"type":"scrdfftar","contents":[
                {"type":"sdt-note","text":"הערה"}, {"type":"sdt-target","text":" עַל־הָאָֽרֶץ"}
            ]},
            {"type":"spi-invnun"},
            {"type":"good-ending","text":"שוב"}
        ]);
        assert_eq!(reading(parts).unwrap(), "׆ בְּרֵאשִׁ֖ית־אָבִ֑֔יו׀ עַל־הָאָֽרֶץ׆");
    }

    #[test]
    fn rejects_unknown_malformed_and_duplicate_records() {
        for parts in [
            json!([{"type":"unknown"}]),
            json!([{"type":"text","text":"א","contents":[]}]),
            json!([{"type":"kq-q","text":"א"}]),
            json!([{"type":"implicit-maqaf","text":"א"}]),
            json!([{"type":"kq","contents":[{"type":"kq-q","text":"א"},{"type":"kq-q","text":"ב"}]}]),
            json!([{"type":"scrdfftar","contents":[{"type":"sdt-target","text":"א"}]}]),
        ] {
            assert!(reading(parts).is_err());
        }
        let verse = json!({"type":"verse", "osisID":"Gen.1.1", "text":"א"});
        assert!(parse(&sample(json!([verse, verse])).to_string()).is_err());
        assert!(parse(&sample(json!([{"type":"other"}])).to_string()).is_err());
        for id in ["Gen.2.1", "Exod.1.1", "Gen.1.0", "Gen.1.1.2"] {
            let group = sample(json!([{"type":"verse", "osisID":id, "text":"א"}]));
            assert!(parse(&group.to_string()).is_err());
        }
    }
}
