//! Only the preparation commands access the network. Analysis checks the
//! entire set against a pinned digest before using any of the readings.
use anyhow::{Context, Result, ensure};
use niqqud::{letteris, mam};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, io::Write, path::Path, process::Command};

pub const REVISION: &str = "c3fbed30ec44877fb4707890c0c8a9b06aeaa8c7";
pub struct Edition<'a> {
    pub root: &'a str,
    pub groups: &'a str,
    pub digest: &'a str,
    pub verses: usize,
}

pub const MAM: Edition<'static> = Edition {
    root: "https://raw.githubusercontent.com/bdenckla/MAM-basics",
    groups: "1Chr-2Chr 1Kgs-2Kgs 1Sam-2Sam Dan Deut Eccl Esth Exod Ezek Ezra-Neh Gen Hos-Mal Isa Jer Job Josh Judg Lam Lev Num Prov Ps Ruth Song",
    digest: "21026115471ed2f3f1f26f56272c63af972a11e332ad04ef6c348a515af0a81e",
    verses: 23_204,
};

pub type Index = BTreeMap<String, String>;

pub const LETTERIS_REVISION: &str = "760fa9220b2a98a450da311139be3a7eb94293dd";
pub struct Letteris<'a> {
    pub root: &'a str,
    pub digest: &'a str,
    pub verses: usize,
}

pub const LETTERIS: Letteris<'static> = Letteris {
    root: "https://raw.githubusercontent.com/benemanuel/letteris",
    digest: "4e3fc5d73567592372f799a8845357a5f2ffb24584b981345d775676f4a8740b",
    verses: 23_202,
};

fn download(url: &str) -> Result<String> {
    let result = Command::new("curl")
        .args(["-q", "--fail", "--silent", "--show-error", url])
        .output()
        .context("fetch requires curl")?;
    ensure!(
        result.status.success(),
        "{url}: {}",
        String::from_utf8_lossy(&result.stderr)
    );
    Ok(String::from_utf8(result.stdout)?)
}

impl Letteris<'_> {
    fn check(&self, text: &str) -> Result<()> {
        let digest = Sha256::digest(text.as_bytes())
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        ensure!(
            digest == self.digest,
            "Letteris file differs from {LETTERIS_REVISION}"
        );
        Ok(())
    }

    pub fn fetch(&self, dest: &Path) -> Result<()> {
        let url = format!("{}/{LETTERIS_REVISION}/letteris.utf8_txt", self.root);
        ensure!(!dest.exists(), "choose a new Letteris file");
        let text = download(&url)?;
        self.check(&text)?;
        fs::File::create_new(dest)?.write_all(text.as_bytes())?;
        Ok(())
    }

    pub fn load(&self, path: &Path) -> Result<Index> {
        let text = fs::read_to_string(path).with_context(|| path.display().to_string())?;
        self.check(&text)?;
        let verses = letteris::parse(&text)?;
        ensure!(verses.len() == self.verses, "incomplete Letteris index");
        Ok(verses)
    }
}

impl Edition<'_> {
    fn url(&self, group: &str) -> String {
        let tradition = match group {
            "1Sam-2Sam" | "Deut" | "Exod" | "Jer" | "Josh" => "sef",
            _ => "mam",
        };
        format!(
            "{}/{REVISION}/MAM-simple/json-vtrad-{tradition}/{group}.json",
            self.root
        )
    }

    fn check(&self, files: &[String]) -> Result<()> {
        let mut hash = Sha256::new();
        for file in files {
            hash.update(file.as_bytes());
        }
        ensure!(
            hash.finalize()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
                == self.digest,
            "MAM files differ from {REVISION}"
        );
        Ok(())
    }

    pub fn fetch(&self, dest: &Path) -> Result<()> {
        ensure!(!dest.exists(), "choose a new reference directory");
        let mut files = vec![];
        for group in self.groups.split_whitespace() {
            files.push(
                download(&self.url(group)).with_context(|| format!("{group}: download failed"))?,
            );
        }
        self.check(&files)?;
        fs::create_dir(dest)?;
        for (group, text) in self.groups.split_whitespace().zip(files) {
            fs::write(dest.join(format!("{group}.json")), text)?;
        }
        Ok(())
    }

    pub fn load(&self, dir: &Path) -> Result<Index> {
        let mut files = vec![];
        for group in self.groups.split_whitespace() {
            let path = dir.join(format!("{group}.json"));
            files.push(fs::read_to_string(&path).with_context(|| path.display().to_string())?);
        }
        self.check(&files)?;
        let mut verses = Index::new();
        for file in files {
            verses.extend(mam::parse(&file)?);
        }
        ensure!(verses.len() == self.verses, "incomplete MAM index");
        Ok(verses)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_sefaria_numbering_and_rejects_incomplete_sources() {
        assert!(MAM.url("Exod").contains("/json-vtrad-sef/Exod.json"));
        assert!(MAM.url("Num").contains("/json-vtrad-mam/Num.json"));
        assert!(MAM.check(&["{}".into()]).is_err());
        assert!(MAM.fetch(Path::new(".")).is_err());
        assert!(MAM.load(Path::new(".")).is_err());
    }
}
