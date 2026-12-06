//! INGEST: Load all perushim and articles from MySQL into unified chunks.

use anyhow::Result;
use serde::Serialize;
use sqlx::MySqlPool;

/// One searchable chunk; source_type distinguishes perush vs article.
#[derive(Clone, Debug, Serialize)]
pub struct Chunk {
    pub source_type: String, // "perush" | "article"
    pub perek_id: i32,
    pub text: String,
    pub author: String,
    pub perush_id: Option<i32>,
    pub perush_name: Option<String>,
    pub pasuk: Option<i16>,
    pub note_idx: Option<i16>,
    pub article_id: Option<i32>,
    pub article_name: Option<String>,
}

// ─── Perushim (all parshanim) ───────────────────────────────────────────────

pub async fn load_perush_chunks(pool: &MySqlPool) -> Result<Vec<Chunk>> {
    let rows: Vec<PerushRow> = sqlx::query_as::<_, PerushRow>(
        r#"
        SELECT
            n.perush_id, p.name AS perush_name, a.name AS author,
            n.perek_id, n.pasuk, n.note_idx, n.note_content AS text
        FROM note n
        JOIN perush p ON p.id = n.perush_id
        JOIN parshan a ON a.id = p.parshan_id
        ORDER BY n.perek_id, n.pasuk, n.note_idx
        "#,
    )
    .fetch_all(pool)
    .await?;

    const MAX_CHUNK: usize = 600;

    let mut out = Vec::new();
    for r in rows {
        // Long notes get the same chunking as articles — every piece keeps
        // the note's citation identity so surfacing can still cite it.
        for piece in chunk_text(&strip_html(&r.text), MAX_CHUNK) {
            out.push(Chunk {
                source_type: "perush".into(),
                perek_id: r.perek_id,
                text: piece,
                author: r.author.clone(),
                perush_id: Some(r.perush_id),
                perush_name: Some(r.perush_name.clone()),
                pasuk: Some(r.pasuk),
                note_idx: Some(r.note_idx),
                article_id: None,
                article_name: None,
            });
        }
    }
    Ok(out)
}

#[derive(Debug, sqlx::FromRow)]
struct PerushRow {
    perush_id: i32,
    perush_name: String,
    author: String,
    perek_id: i32,
    pasuk: i16,
    note_idx: i16,
    text: String,
}

// ─── Articles ──────────────────────────────────────────────────────────────

fn is_block_tag(tag: &str) -> bool {
    let name = tag
        .trim_start_matches('/')
        .trim_end_matches('/')
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        name.as_str(),
        "p" | "div"
            | "br"
            | "li"
            | "ul"
            | "ol"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "blockquote"
            | "tr"
            | "table"
            | "section"
            | "article"
            | "header"
            | "footer"
            | "hr"
    )
}

fn push_paragraph_break(out: &mut String) {
    if out.ends_with("\n\n") || out.is_empty() {
        return;
    }
    if out.ends_with('\n') {
        out.push('\n');
    } else {
        out.push_str("\n\n");
    }
}

/// Strip tags, emitting a paragraph break at every block-level boundary so
/// adjacent `<p>` sections survive as separate paragraphs instead of joining
/// into one unchunkable string.
fn strip_html(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    let mut tag = String::new();
    for c in html.chars() {
        match c {
            '<' => {
                in_tag = true;
                tag.clear();
            }
            '>' => {
                in_tag = false;
                if is_block_tag(&tag) {
                    push_paragraph_break(&mut out);
                }
            }
            _ if in_tag => tag.push(c),
            _ => out.push(c),
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

/// Split text into paragraph-based chunks up to max_chunk_len chars.
fn chunk_text(text: &str, max_chunk_len: usize) -> Vec<String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return vec![];
    }
    let paragraphs: Vec<&str> = trimmed
        .split("\n\n")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if paragraphs.is_empty() {
        if trimmed.len() <= max_chunk_len {
            return vec![trimmed.to_string()];
        }
        return trimmed
            .chars()
            .collect::<Vec<_>>()
            .chunks(max_chunk_len)
            .map(|c| c.iter().collect::<String>())
            .collect();
    }
    let mut chunks = Vec::new();
    let mut current = String::new();
    for p in paragraphs {
        if current.len() + p.len() + 2 > max_chunk_len && !current.is_empty() {
            chunks.push(std::mem::take(&mut current).trim().to_string());
        }
        if p.len() > max_chunk_len {
            // An oversized paragraph must not stay whole — the QA extractor
            // reads only the first few hundred tokens, so unsplit text after
            // that boundary could never produce an answer.
            if !current.is_empty() {
                chunks.push(std::mem::take(&mut current).trim().to_string());
            }
            chunks.extend(split_oversized(p, max_chunk_len));
            continue;
        }
        if !current.is_empty() {
            current.push_str("\n\n");
        }
        current.push_str(p);
    }
    let tail = current.trim().to_string();
    if !tail.is_empty() {
        chunks.push(tail);
    }
    chunks
}

/// Split an oversized paragraph into windows of at most `max_len` chars with
/// an overlap, preferring whitespace boundaries so answers near a split
/// survive whole in at least one window.
fn split_oversized(text: &str, max_len: usize) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= max_len {
        return vec![text.to_string()];
    }
    let overlap = max_len / 7; // ~15%
    let step = max_len - overlap;
    let mut out = Vec::new();
    let mut start = 0;
    while start < chars.len() {
        let mut end = (start + max_len).min(chars.len());
        if end < chars.len() {
            // Prefer breaking at whitespace within the trailing quarter.
            let floor = start + max_len * 3 / 4;
            let mut probe = end;
            while probe > floor && !chars[probe - 1].is_whitespace() {
                probe -= 1;
            }
            if probe > floor {
                end = probe;
            }
        }
        let piece: String = chars[start..end]
            .iter()
            .collect::<String>()
            .trim()
            .to_string();
        if !piece.is_empty() {
            out.push(piece);
        }
        if end >= chars.len() {
            break;
        }
        start = (start + step).min(end);
        // Skip whitespace at the window start.
        while start < chars.len() && chars[start].is_whitespace() {
            start += 1;
        }
    }
    out
}

pub async fn load_article_chunks(pool: &MySqlPool) -> Result<Vec<Chunk>> {
    let rows: Vec<ArticleRow> = sqlx::query_as::<_, ArticleRow>(
        r#"
        SELECT a.id AS article_id, a.perek_id, a.name AS article_name,
               a.content, a.abstract AS abstract_field, au.name AS author
        FROM tanah_article a
        JOIN tanah_author au ON a.author_id = au.id
        ORDER BY a.perek_id, a.id
        "#,
    )
    .fetch_all(pool)
    .await?;

    const MAX_CHUNK: usize = 600;

    let mut out = Vec::new();
    for r in rows {
        let mut combined = String::new();
        if let Some(ref abs) = r.abstract_field {
            let stripped = strip_html(abs);
            let trimmed = stripped.trim();
            if !trimmed.is_empty() {
                combined.push_str(trimmed);
                combined.push_str("\n\n");
            }
        }
        if let Some(ref c) = r.content {
            combined.push_str(&strip_html(c));
        }
        for piece in chunk_text(&combined, MAX_CHUNK) {
            out.push(Chunk {
                source_type: "article".into(),
                perek_id: r.perek_id,
                text: piece,
                author: r.author.clone(),
                perush_id: None,
                perush_name: None,
                pasuk: None,
                note_idx: None,
                article_id: Some(r.article_id),
                article_name: Some(r.article_name.clone()),
            });
        }
    }
    Ok(out)
}

#[derive(Debug, sqlx::FromRow)]
struct ArticleRow {
    article_id: i32,
    perek_id: i32,
    article_name: String,
    content: Option<String>,
    abstract_field: Option<String>,
    author: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_html_removes_tags() {
        assert_eq!(strip_html("<p>שלום <b>עולם</b></p>").trim(), "שלום עולם");
        assert_eq!(strip_html("plain"), "plain");
        assert_eq!(strip_html("<div><br/></div>").trim(), "");
    }

    #[test]
    fn strip_html_decodes_entities() {
        assert_eq!(strip_html("a&nbsp;b"), "a b");
        assert_eq!(
            strip_html("&lt;x&gt; &amp; &quot;q&quot; &#39;y&#39;"),
            "<x> & \"q\" 'y'"
        );
    }

    #[test]
    fn chunk_text_empty_and_whitespace() {
        assert!(chunk_text("", 100).is_empty());
        assert!(chunk_text("   \n\n  ", 100).is_empty());
    }

    #[test]
    fn chunk_text_short_text_single_chunk() {
        assert_eq!(chunk_text("short text", 100), vec!["short text"]);
    }

    #[test]
    fn chunk_text_merges_paragraphs_up_to_limit() {
        let out = chunk_text("para one\n\npara two", 100);
        assert_eq!(out, vec!["para one\n\npara two"]);
    }

    #[test]
    fn chunk_text_splits_when_over_limit() {
        let out = chunk_text("aaa\n\nbbb\n\nccc", 8);
        // "aaa" + "bbb" merge to 7 chars ("aaa\n\nbbb" = 8 > limit→ wait: 3+3+2=8 not > 8)
        assert_eq!(out, vec!["aaa\n\nbbb", "ccc"]);
    }

    #[test]
    fn chunk_text_splits_an_oversize_paragraph_with_overlap() {
        // Words make whitespace-boundary splitting deterministic.
        let text = "aa bb cc dd ee ff gg hh ii jj kk ll mm nn oo pp";
        let out = chunk_text(text, 20);
        assert!(out.len() > 1, "oversized paragraph must split: {out:?}");
        assert!(out.iter().all(|c| c.len() <= 20), "window bound: {out:?}");
        // Overlapping windows keep boundary words whole in at least one chunk.
        for word in text.split(' ') {
            assert!(
                out.iter().any(|c| c.split(' ').any(|w| w == word)),
                "word {word} lost across splits: {out:?}"
            );
        }
    }

    #[test]
    fn chunk_text_oversize_after_normal_paragraphs() {
        let long = "l".repeat(50);
        let out = chunk_text(&format!("intro\n\n{long}"), 20);
        assert_eq!(out[0], "intro");
        assert!(out.len() > 2, "the long tail splits into windows: {out:?}");
    }

    #[test]
    fn strip_html_separates_block_paragraphs() {
        assert_eq!(strip_html("<p>one</p><p>two</p>").trim(), "one\n\ntwo");
        assert_eq!(strip_html("<div>a</div><div>b</div>").trim(), "a\n\nb");
        assert_eq!(strip_html("line<br/>next").trim(), "line\n\nnext");
    }
}
