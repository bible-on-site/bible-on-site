//! Only the preparation command accesses the network. Analysis checks the
//! entire set against a pinned digest before using any of the readings.
use anyhow::{Context, Result, ensure};
use niqqud::mam;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, path::Path, process::Command};

pub const REVISION: &str = "c3fbed30ec44877fb4707890c0c8a9b06aeaa8c7";
const DIGEST: &str = "21026115471ed2f3f1f26f56272c63af972a11e332ad04ef6c348a515af0a81e";
const GROUPS: &str = "1Chr-2Chr 1Kgs-2Kgs 1Sam-2Sam Dan Deut Eccl Esth Exod Ezek Ezra-Neh Gen Hos-Mal Isa Jer Job Josh Judg Lam Lev Num Prov Ps Ruth Song";

pub type Index = BTreeMap<String, String>;

fn url(group: &str) -> String {
    let tradition = match group {
        "1Sam-2Sam" | "Deut" | "Exod" | "Jer" | "Josh" => "sef",
        _ => "mam",
    };
    format!(
        "https://raw.githubusercontent.com/bdenckla/MAM-basics/{REVISION}/MAM-simple/json-vtrad-{tradition}/{group}.json"
    )
}

fn check(files: &[String]) -> Result<()> {
    let mut hash = Sha256::new();
    for file in files {
        hash.update(file.as_bytes());
    }
    ensure!(
        hash.finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
            == DIGEST,
        "MAM files differ from {REVISION}"
    );
    Ok(())
}

pub fn fetch(dest: &Path) -> Result<()> {
    ensure!(!dest.exists(), "choose a new reference directory");
    let mut files = vec![];
    for group in GROUPS.split_whitespace() {
        let result = Command::new("curl")
            .args(["-q", "--fail", "--silent", "--show-error", &url(group)])
            .output()
            .context("fetch requires curl")?;
        ensure!(
            result.status.success(),
            "{group}: {}",
            String::from_utf8_lossy(&result.stderr)
        );
        files.push(String::from_utf8(result.stdout)?);
    }
    check(&files)?;
    fs::create_dir(dest)?;
    for (group, text) in GROUPS.split_whitespace().zip(files) {
        fs::write(dest.join(format!("{group}.json")), text)?;
    }
    Ok(())
}

pub fn load(dir: &Path) -> Result<Index> {
    let mut files = vec![];
    for group in GROUPS.split_whitespace() {
        let path = dir.join(format!("{group}.json"));
        files.push(fs::read_to_string(&path).with_context(|| path.display().to_string())?);
    }
    check(&files)?;
    let mut verses = Index::new();
    for file in files {
        verses.extend(mam::parse(&file)?);
    }
    ensure!(verses.len() == 23_204, "incomplete MAM index");
    Ok(verses)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_sefaria_numbering_and_rejects_incomplete_sources() {
        assert!(url("Exod").contains("/json-vtrad-sef/Exod.json"));
        assert!(url("Num").contains("/json-vtrad-mam/Num.json"));
        assert!(check(&["{}".into()]).is_err());
        assert!(fetch(Path::new(".")).is_err());
        assert!(load(Path::new(".")).is_err());
    }
}
