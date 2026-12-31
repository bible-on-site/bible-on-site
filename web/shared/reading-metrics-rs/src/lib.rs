//! Shared reading-metrics counting contract (#2607) — the Rust port of
//! `web/shared/reading-metrics`, used by GraphQL revision writes, the
//! packaged-sqlite pipelines and perushim MySQL imports so every Rust writer
//! emits the exact same metric rows.
//! `count_text_words`, `html_to_readable_segments`/`html_to_plain_text`
//! and `pasuk_counted_text` port the TypeScript implementations. Numeric
//! surrogate entities independently decode to U+FFFD under the shared HTML-like
//! numeric-reference contract; they never combine into astral scalars. Unicode
//! classification and normalization are pinned to Unicode 18.0.0 in both
//! runtimes. The counting policy is versioned (`READING_METRICS_CALC_VERSION`)
//! and must only change together with the TS original.

use sha2::{Digest, Sha256};
use unicode_normalization::UnicodeNormalization;
use unicode_properties::{GeneralCategoryGroup, UnicodeGeneralCategory};

/// Baseline Hebrew silent-reading rate — a rounded product choice informed
/// by Brysbaert's 2019 meta-analysis (224 wpm for Hebrew). An estimate, not
/// study time, recitation length or measured reader performance.
pub const READING_WORDS_PER_MINUTE: i64 = 220;

/// Counting-policy version persisted on every metric row. Bump only together
/// with the TS contract (`web/shared/reading-metrics/policy.ts`).
///
/// v1: script/style removal, entity decode, NFD mark strip (niqqud/taamim
/// never become words), quote/geresh/gershayim strip, maqaf and intra-word
/// hyphen join words, everything else separates.
/// v2: article metrics count main prose only; recognized footnote/endnote
/// apparatus no longer contributes words or progress units.
pub const READING_METRICS_CALC_VERSION: i64 = 2;

/// `ceil(word_count * 60 / words_per_minute)`. A verified-empty body honestly
/// estimates 0 — callers distinguish it from a missing metric and never
/// fabricate a one-minute floor onto empty content.
pub fn estimate_reading_seconds(word_count: i64) -> i64 {
    if word_count <= 0 {
        return 0;
    }
    word_count
        .saturating_mul(60)
        .saturating_add(READING_WORDS_PER_MINUTE - 1)
        / READING_WORDS_PER_MINUTE
}

/// sha256 hex of the readable counted text — the stored `source_hash`.
pub fn metric_source_hash(text: &str) -> String {
    let digest = Sha256::digest(text.as_bytes());
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

fn is_quote_like(c: char) -> bool {
    matches!(
        c,
        '\'' | '"' | '\u{05f3}' | '\u{05f4}' | '\u{2018}' | '\u{2019}' | '\u{201c}' | '\u{201d}'
    )
}

fn is_joiner(c: char) -> bool {
    matches!(c, '-' | '\u{05be}')
}

fn is_combining_mark(c: char) -> bool {
    // Unicode M*: Mn + Mc + Me, pinned to the shared Unicode 18.0.0 contract.
    c.general_category_group() == GeneralCategoryGroup::Mark
}

fn is_word_char(c: char) -> bool {
    // Unicode L* + N*: all letters + all numbers (Nd, Nl, No), pinned to the
    // same Unicode 18.0.0 data as the TypeScript generated tables.
    matches!(
        c.general_category_group(),
        GeneralCategoryGroup::Letter | GeneralCategoryGroup::Number
    )
}

/// Normalize text to its counted token stream: letter/digit runs that may
/// carry intra-word joiners; separators collapse to single spaces.
pub fn normalize_for_count(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.nfd() {
        if is_combining_mark(c) || is_quote_like(c) {
            continue;
        }
        if is_word_char(c) || is_joiner(c) {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with(' ') {
            out.push(' ');
        }
    }
    out.trim_end().to_string()
}

/// Word count of plain (markup-free) text under the shared counting contract.
pub fn count_text_words(text: &str) -> i64 {
    let normalized = normalize_for_count(text);
    if normalized.is_empty() {
        return 0;
    }
    normalized
        .split(' ')
        .map(|token| token.trim_matches(is_joiner))
        .filter(|token| !token.is_empty())
        .count() as i64
}

// ---------------------------------------------------------------------------
// HTML → readable text (port of web/shared/reading-metrics/text.ts)
// ---------------------------------------------------------------------------

/// Block-level elements whose close tag ends a readable block.
fn is_block_tag(name: &str) -> bool {
    matches!(
        name,
        "address"
            | "article"
            | "aside"
            | "blockquote"
            | "dd"
            | "details"
            | "dialog"
            | "div"
            | "dl"
            | "dt"
            | "fieldset"
            | "figcaption"
            | "figure"
            | "footer"
            | "form"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "header"
            | "hr"
            | "li"
            | "main"
            | "nav"
            | "ol"
            | "p"
            | "pre"
            | "section"
            | "summary"
            | "table"
            | "tbody"
            | "td"
            | "tfoot"
            | "th"
            | "thead"
            | "tr"
            | "ul"
    )
}

/// Void tags that break text on their own (no close tag needed).
fn is_void_break_tag(name: &str) -> bool {
    matches!(name, "br" | "hr")
}

fn is_tag_name_char(c: char) -> bool {
    c.is_ascii_alphanumeric()
}

fn named_entity(body: &str) -> Option<&'static str> {
    match body {
        "lt" => Some("<"),
        "gt" => Some(">"),
        "amp" => Some("&"),
        "quot" => Some("\""),
        "apos" => Some("'"),
        "nbsp" => Some("\u{a0}"),
        _ => None,
    }
}

/// Decode the entities that appear in stored content: the standard XML set,
/// `nbsp`, and numeric (decimal/hex) references. Unknown or out-of-range
/// entities stay literal.
pub fn decode_entities(text: &str) -> String {
    if !text.contains('&') {
        return text.to_string();
    }
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'&' {
            // Non-ASCII spans are copied verbatim — '&' is ASCII so scanning
            // byte-wise is safe.
            let mut j = i + 1;
            while j < bytes.len() && bytes[j] != b'&' {
                j += 1;
            }
            out.push_str(&text[i..j]);
            i = j;
            continue;
        }
        // Try to match `&<body>;` where body is #xHEX | #digits | [a-zA-Z]+.
        let body_start = i + 1;
        let mut k = body_start;
        // TS regex: #x[0-9a-fA-F]+ | #\d+ | [a-zA-Z]+ — only lowercase "#x".
        let is_hex = bytes.get(body_start) == Some(&b'#')
            && bytes.get(body_start + 1).is_some_and(|c| *c == b'x');
        if is_hex {
            k = body_start + 2;
            while k < bytes.len() && bytes[k].is_ascii_hexdigit() {
                k += 1;
            }
        } else if bytes.get(body_start) == Some(&b'#') {
            k = body_start + 1;
            while k < bytes.len() && bytes[k].is_ascii_digit() {
                k += 1;
            }
        } else {
            while k < bytes.len() && bytes[k].is_ascii_alphabetic() {
                k += 1;
            }
        }
        let body_len = k
            - body_start
            - if is_hex {
                2
            } else if bytes.get(body_start) == Some(&b'#') {
                1
            } else {
                0
            };
        let matched = body_len > 0 && bytes.get(k) == Some(&b';');
        if !matched {
            out.push('&');
            i += 1;
            continue;
        }
        let entity = &text[i..=k];
        let body = &text[body_start
            + if is_hex {
                2
            } else if bytes.get(body_start) == Some(&b'#') {
                1
            } else {
                0
            }..k];
        if is_hex || bytes.get(body_start) == Some(&b'#') {
            let radix = if is_hex { 16 } else { 10 };
            match u32::from_str_radix(body, radix)
                .ok()
                .filter(|cp| *cp <= 0x10ffff)
            {
                Some(cp) => match char::from_u32(cp) {
                    Some(ch) => out.push(ch),
                    // HTML numeric-reference error behavior: every surrogate-
                    // valued reference independently becomes U+FFFD. Adjacent
                    // high/low surrogate entities must never recombine into an
                    // astral scalar. Rust cannot carry surrogates anyway, so
                    // emit the replacement scalar directly.
                    None => out.push('\u{fffd}'),
                },
                None => out.push_str(entity),
            }
        } else {
            match named_entity(body) {
                Some(decoded) => out.push_str(decoded),
                None => out.push_str(entity),
            }
        }
        i = k + 1;
    }
    out
}

/// Finds an ASCII needle case-insensitively in the original UTF-8 text.
/// Matching a lowercased copy would report positions in the wrong string:
/// Unicode lowercase mappings can change byte length (for example U+0130),
/// which can corrupt or panic the script/style scanner.
fn find_ascii_case_insensitive(text: &str, needle: &str, from: usize) -> Option<usize> {
    let haystack = text.as_bytes();
    let needle = needle.as_bytes();
    if from > haystack.len() || needle.len() > haystack.len().saturating_sub(from) {
        return None;
    }
    haystack[from..]
        .windows(needle.len())
        .position(|window| window.eq_ignore_ascii_case(needle))
        .map(|offset| from + offset)
}

/// Locate the index just past the `>` of a valid `</{name}...>` closing tag
/// starting at or after `from`. A closing-tag prefix followed by a non-delimiter
/// (such as `</scriptx` or `</scriptש`) is skipped so multibyte characters can
/// never be split and lookalikes inside script/style text do not terminate the
/// block early.
fn find_closing_tag_end(text: &str, close_prefix: &str, from: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut search = from;
    while let Some(close_pos) = find_ascii_case_insensitive(text, close_prefix, search) {
        let after_name = close_pos + close_prefix.len();
        match bytes.get(after_name).copied() {
            Some(b'>') => return Some(after_name + 1),
            Some(b) if b.is_ascii_whitespace() || b == b'/' => {
                let rel_gt = bytes[after_name..].iter().position(|&byte| byte == b'>')?;
                return Some(after_name + rel_gt + 1);
            }
            None => return None,
            Some(_) => {
                search = after_name;
            }
        }
    }
    None
}

/// If `text[lt..]` starts a `<script` or `<style` open tag (case-insensitively,
/// ending at EOF or a tag-name delimiter), returns the matching lowercase tag
/// name (`"script"` or `"style"`). Hyphens and every other non-delimiter stay
/// part of the tag name, so custom elements such as `<style-note>` are ordinary
/// elements rather than raw-text blocks.
fn match_script_or_style_open(text: &str, lt: usize) -> Option<&'static str> {
    let bytes = text.as_bytes();
    for name in ["script", "style"] {
        let name_start = lt + 1;
        let name_end = name_start + name.len();
        let exact_name = bytes
            .get(name_start..name_end)
            .is_some_and(|slice| slice.eq_ignore_ascii_case(name.as_bytes()));
        let open_end = match bytes.get(name_end) {
            None => true,
            Some(&b) => b == b'>' || b == b'/' || b.is_ascii_whitespace(),
        };
        if exact_name && open_end {
            return Some(name);
        }
    }
    None
}

#[derive(Clone, Copy)]
enum TagScanState {
    Normal,
    BeforeAttrValue,
    UnquotedAttrValue,
    QuotedAttrValue(u8),
}

/// Advance from `from` (inside a tag body after `<` and its leading char) past
/// the closing `>` of a tag, ignoring `>` and comment-like text inside quoted
/// attribute values. Returns `(end, terminated)` where `terminated` is `true`
/// only when a real unquoted `>` was found.
fn scan_tag_end(bytes: &[u8], from: usize) -> (usize, bool) {
    let mut j = from;
    let mut state = TagScanState::Normal;
    while j < bytes.len() {
        let b = bytes[j];
        state = match state {
            TagScanState::QuotedAttrValue(q) if b == q => TagScanState::Normal,
            TagScanState::QuotedAttrValue(q) => TagScanState::QuotedAttrValue(q),
            TagScanState::Normal
            | TagScanState::BeforeAttrValue
            | TagScanState::UnquotedAttrValue
                if b == b'>' =>
            {
                return (j + 1, true);
            }
            TagScanState::Normal if b == b'=' => TagScanState::BeforeAttrValue,
            TagScanState::Normal => TagScanState::Normal,
            TagScanState::BeforeAttrValue if b.is_ascii_whitespace() => {
                TagScanState::BeforeAttrValue
            }
            TagScanState::BeforeAttrValue if b == b'"' || b == b'\'' => {
                TagScanState::QuotedAttrValue(b)
            }
            TagScanState::BeforeAttrValue => TagScanState::UnquotedAttrValue,
            TagScanState::UnquotedAttrValue if b.is_ascii_whitespace() => TagScanState::Normal,
            TagScanState::UnquotedAttrValue => TagScanState::UnquotedAttrValue,
        };
        j += 1;
    }
    (bytes.len(), false)
}

/// Remove every `<script>…</script>` and `<style>…</style>` block, skipping
/// HTML comments (only outside tags and quoted attributes) so tag-like text
/// inside `<!-- … -->` cannot consume `-->` and `<!--` inside attributes cannot
/// suppress stripping of later blocks.
pub fn strip_scripts_and_styles(text: &str) -> String {
    if !text.contains('<') {
        return text.to_string();
    }
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < bytes.len() {
        let Some(rel_lt) = bytes[i..].iter().position(|&b| b == b'<') else {
            out.push_str(&text[i..]);
            break;
        };
        let lt = i + rel_lt;
        out.push_str(&text[i..lt]);
        if text[lt..].starts_with("<!--") {
            let Some(relative_end) = text[lt + 4..].find("-->") else {
                out.push_str(&text[lt..]);
                break;
            };
            let after_comment = lt + 4 + relative_end + 3;
            out.push_str(&text[lt..after_comment]);
            i = after_comment;
            continue;
        }
        if let Some(name) = match_script_or_style_open(text, lt) {
            let at = lt + 1 + name.len();
            if at >= bytes.len() {
                break;
            }
            // The raw-text scan starts only after the opening tag; a close-looking
            // sequence inside one of its quoted attributes is still attribute text.
            let (open_end, terminated) = scan_tag_end(bytes, at);
            if !terminated {
                i = bytes.len();
                continue;
            }
            let close = format!("</{name}");
            // Raw script/style text has no recovery boundary: without a valid
            // close tag it consumes the remainder of the document through EOF.
            i = find_closing_tag_end(text, &close, open_end).unwrap_or(bytes.len());
            continue;
        }
        if bytes
            .get(lt + 1)
            .is_some_and(|&b| b.is_ascii_alphabetic() || matches!(b, b'/' | b'!' | b'?'))
        {
            let (tag_end, _) = scan_tag_end(bytes, lt + 2);
            out.push_str(&text[lt..tag_end]);
            i = tag_end;
            continue;
        }
        out.push('<');
        i = lt + 1;
    }
    out
}

struct TagMatch {
    /// Index just past the tag's `>`.
    end: usize,
    /// Lowercased tag name ("" when the construct carried none).
    name: String,
    closing: bool,
    terminated: bool,
}

/// Parse a tag starting at `text[start] === '<'`. Returns None when the '<'
/// is literal text (not followed by a letter, '/', '!' or '?'). An
/// unterminated tag consumes to EOF (`terminated: false`).
fn parse_tag_at(text: &str, start: usize) -> Option<TagMatch> {
    let bytes = text.as_bytes();
    let next = *bytes.get(start + 1)?;
    if !(next.is_ascii_alphabetic() || next == b'/' || next == b'!' || next == b'?') {
        return None;
    }
    let mut i = start + 1;
    let mut closing = false;
    if bytes[i] == b'/' {
        closing = true;
        i += 1;
    }
    let mut name = String::new();
    while i < bytes.len() && is_tag_name_char(bytes[i] as char) {
        name.push((bytes[i] as char).to_ascii_lowercase());
        i += 1;
    }
    let (end, terminated) = scan_tag_end(bytes, i);
    Some(TagMatch {
        end,
        name,
        closing,
        terminated,
    })
}

/// Split authored/stored HTML into readable-text segments: one per readable
/// block, in document order. Entities decode inside each segment, scripts and
/// styles never reach a segment, and every block-boundary tag ends the
/// current segment.
pub fn html_to_readable_segments(html: &str) -> Vec<String> {
    let cleaned = strip_scripts_and_styles(html);
    let mut segments: Vec<String> = Vec::new();
    let mut current = String::new();
    let bytes = cleaned.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'<' {
            // Copy one UTF-8 char (bytes[i] is not '<', an ASCII byte, so the
            // next char boundary is safe to walk by char).
            let ch_len = cleaned[i..].chars().next().unwrap().len_utf8();
            current.push_str(&cleaned[i..i + ch_len]);
            i += ch_len;
            continue;
        }
        if cleaned[i..].starts_with("<!--") {
            let Some(relative_end) = cleaned[i + 4..].find("-->") else {
                break;
            };
            i += 4 + relative_end + 3;
            continue;
        }
        match parse_tag_at(&cleaned, i) {
            None => {
                current.push('<');
                i += 1;
            }
            Some(tag) => {
                if !tag.terminated {
                    // '<tag' dangling at EOF stays literal text.
                    current.push_str(&cleaned[i..]);
                    break;
                }
                if ((tag.closing && is_block_tag(&tag.name)) || is_void_break_tag(&tag.name))
                    && !current.is_empty()
                {
                    segments.push(std::mem::take(&mut current));
                }
                i = tag.end;
            }
        }
    }
    if !current.is_empty() {
        segments.push(current);
    }
    segments.iter().map(|s| decode_entities(s)).collect()
}

/// Flat readable text of an HTML fragment — the segments joined by spaces.
pub fn html_to_plain_text(html: &str) -> String {
    html_to_readable_segments(html).join(" ")
}

/// Counted result for one HTML document, including only positive-count blocks.
///
/// This is the Rust counterpart of `countHtmlBlocks` in
/// `web/shared/reading-metrics/index.ts`; `word_count` is the sum of `blocks`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HtmlBlockCounts {
    pub word_count: i64,
    pub blocks: Vec<i64>,
}

/// Count positive-count readable blocks in HTML in document order.
pub fn count_html_blocks(html: &str) -> HtmlBlockCounts {
    let blocks = html_to_readable_segments(html)
        .iter()
        .map(|segment| count_text_words(segment))
        .filter(|count| *count > 0)
        .collect::<Vec<_>>();
    HtmlBlockCounts {
        word_count: blocks.iter().sum(),
        blocks,
    }
}

// ---------------------------------------------------------------------------
// Canonical-scripture counting (port of web/shared/reading-metrics/perek.ts)
// ---------------------------------------------------------------------------

/// The minimal tanah-view pasuk segment shape the counting contract needs.
pub struct CorpusSegment<'a> {
    pub segment_type: &'a str,
    pub value: Option<&'a str>,
    /// Set on ktiv that differs from its qri pair (0 = orphan ktiv).
    pub qri_offset: Option<i32>,
}

/// The counted (qri) word stream of one pasuk: readable segments joined in
/// order, ktiv variants with a qri pair and section marks skipped, and a
/// trailing maqaf gluing the next word without a separator.
pub fn pasuk_counted_text<'a>(segments: impl Iterator<Item = CorpusSegment<'a>>) -> String {
    let mut words: Vec<String> = Vec::new();
    let mut glue = false;
    for segment in segments {
        if segment.segment_type == "ptuha" || segment.segment_type == "stuma" {
            continue;
        }
        if segment.segment_type == "ktiv" && segment.qri_offset.is_some_and(|o| o != 0) {
            continue;
        }
        let value = segment.value.unwrap_or("");
        if glue && !words.is_empty() {
            words.last_mut().unwrap().push_str(value);
        } else {
            words.push(value.to_string());
        }
        glue = value.ends_with('\u{05be}');
    }
    words.join(" ").trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    // The cases below mirror web/admin/tests/unit/server/reading-metrics-count.test.ts
    // — the port is only faithful while both suites assert the same outputs.

    #[test]
    fn estimate_reading_seconds_uses_ceil_and_zero_floor() {
        assert_eq!(estimate_reading_seconds(220), 60);
        assert_eq!(estimate_reading_seconds(221), 61);
        assert_eq!(estimate_reading_seconds(1), 1);
        assert_eq!(estimate_reading_seconds(440), 120);
        assert_eq!(estimate_reading_seconds(0), 0);
        assert_eq!(estimate_reading_seconds(-5), 0);
        assert_eq!(READING_WORDS_PER_MINUTE, 220);
        assert_eq!(READING_METRICS_CALC_VERSION, 2);
    }

    #[test]
    fn normalize_strips_niqqud_and_taamim_without_splitting() {
        assert_eq!(normalize_for_count("בְּרֵאשִׁ֖ית"), "בראשית");
        assert_eq!(normalize_for_count("בָּרָ֣א אֱלֹהִ֑ים"), "ברא אלהים");
    }

    #[test]
    fn normalize_drops_quotes_so_abbreviations_stay_whole() {
        assert_eq!(normalize_for_count("תנ\"ך"), "תנך");
        assert_eq!(normalize_for_count("שליט\"א"), "שליטא");
        assert_eq!(normalize_for_count("שמואל א'"), "שמואל א");
    }

    #[test]
    fn normalize_treats_maqaf_and_hyphen_as_joiners() {
        assert_eq!(normalize_for_count("בית־לחם"), "בית־לחם");
        assert_eq!(normalize_for_count("well-known"), "well-known");
    }

    #[test]
    fn normalize_collapses_punctuation_and_whitespace() {
        assert_eq!(normalize_for_count("  שלום,   עולם! "), "שלום עולם");
        assert_eq!(normalize_for_count("א:ב"), "א ב");
        assert_eq!(normalize_for_count("א\u{a0}ב"), "א ב");
    }

    #[test]
    fn pinned_unicode18_covers_late_assigned_letters_and_numbers() {
        // Arabic Extended-B, Wancho and Garay all postdate the stale
        // unicode_categories 0.1 table.
        for text in ['\u{0870}', '\u{1e2c0}', '\u{10d40}'] {
            assert_eq!(
                count_text_words(&text.to_string()),
                1,
                "U+{:04X}",
                text as u32
            );
        }
        assert_eq!(unicode_properties::UNICODE_VERSION, (18, 0, 0));
        assert_eq!(unicode_normalization::UNICODE_VERSION, (18, 0, 0));
    }

    #[test]
    fn canonical_decomposition_matches_the_typescript_contract() {
        assert_eq!(normalize_for_count("\u{2126}"), "Ω");
        assert_eq!(normalize_for_count("\u{212b}"), "A");
        assert_eq!(normalize_for_count("가"), "가");
        assert_eq!(normalize_for_count("각"), "각");
    }

    #[test]
    fn unicode18_normalization_sample_matches_the_typescript_digest() {
        // Cross-runtime regression proof over a prime-strided sample of the
        // whole scalar space plus the late-assigned/decomposition-sensitive
        // cases above. Framing each output with its lowercase hex code point
        // makes concatenation unambiguous; the TS suite hashes the same stream.
        use std::fmt::Write as _;

        let mut hasher = Sha256::new();
        let mut frame = String::new();
        let mut update = |code_point: u32| {
            let c = char::from_u32(code_point).unwrap();
            let normalized = normalize_for_count(&c.to_string());
            frame.clear();
            write!(frame, "{code_point:x}=").unwrap();
            frame.push_str(&normalized);
            frame.push('\n');
            hasher.update(frame.as_bytes());
        };
        for code_point in (0..=0x10ffffu32).step_by(251) {
            if !(0xd800..=0xdfff).contains(&code_point) {
                update(code_point);
            }
        }
        for code_point in [
            0x0870, 0x1e2c0, 0x10d40, 0x2126, 0x212b, 0xac00, 0xac01, 0xd7a3,
        ] {
            update(code_point);
        }
        let digest = hasher.finalize();
        let hex = digest
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        assert_eq!(
            hex,
            "2c83629f9dc2d9be814b61002fba04d821eca2c57993fea759cb6b8dd7535cbe"
        );
    }

    #[test]
    fn count_text_words_matches_the_ts_cases() {
        assert_eq!(count_text_words("בראשית ברא אלהים"), 3);
        assert_eq!(count_text_words("בית־לחם"), 1);
        assert_eq!(count_text_words("וכל־הארץ"), 1);
        assert_eq!(count_text_words("א - ב"), 2);
        assert_eq!(count_text_words("א -ב"), 2);
        assert_eq!(count_text_words("-"), 0);
        assert_eq!(count_text_words("־"), 0);
        assert_eq!(count_text_words("hello world"), 2);
        assert_eq!(count_text_words("שנת 2024"), 2);
        assert_eq!(count_text_words("word's end"), 2);
        assert_eq!(count_text_words(""), 0);
        assert_eq!(count_text_words("   "), 0);
        assert_eq!(count_text_words("…"), 0);
    }

    #[test]
    fn html_to_plain_text_strips_markup_and_decodes_entities() {
        assert_eq!(
            html_to_plain_text("<b>bold</b> and <i>it</i>"),
            "bold and it"
        );
        assert_eq!(
            html_to_plain_text("fish &lt; meat &amp; &gt; veg"),
            "fish < meat & > veg"
        );
        assert_eq!(html_to_plain_text("a&nbsp;b"), "a\u{a0}b");
        assert_eq!(count_text_words(&html_to_plain_text("a&nbsp;b")), 2);
        assert_eq!(html_to_plain_text("&#65;&#x42;"), "AB");
    }

    #[test]
    fn html_to_plain_text_removes_script_and_style_bodies() {
        assert_eq!(html_to_plain_text("x<script>alert(1)</script>y"), "xy");
        assert_eq!(html_to_plain_text("x<SCRIPT>alert(1)</SCRIPT>y"), "xy");
        assert_eq!(html_to_plain_text("a<style>x{}</style>b"), "ab");
        assert_eq!(html_to_plain_text("a<scriptx>y</scriptx>b"), "ayb");
    }

    #[test]
    fn unterminated_script_and_style_consume_raw_text_through_eof() {
        assert_eq!(html_to_plain_text("<p>before</p><script>var x"), "before");
        assert_eq!(
            html_to_plain_text("<p>before</p><style>.hidden{}"),
            "before"
        );
        assert_eq!(
            html_to_plain_text("<p>before</p><script>hidden</scriptx><p>also hidden</p>"),
            "before"
        );
        assert_eq!(
            html_to_plain_text("<p>before</p><script>hidden</scriptש><p>also hidden</p>"),
            "before"
        );
        assert_eq!(
            html_to_readable_segments("<p>before</p><script>var x"),
            vec!["before"]
        );
        assert_eq!(
            count_html_blocks("<p>before</p><script>var x"),
            HtmlBlockCounts {
                word_count: 1,
                blocks: vec![1],
            }
        );
    }

    #[test]
    fn valid_script_and_style_close_tags_resume_readable_text() {
        assert_eq!(
            html_to_plain_text("<p>before</p><script>hidden</SCRIPT><p>after</p>"),
            "before after"
        );
        assert_eq!(
            html_to_plain_text("<p>before</p><script>hidden</script ><p>after</p>"),
            "before after"
        );
        assert_eq!(
            html_to_plain_text("<p>before</p><style>hidden</style><p>after</p>"),
            "before after"
        );
    }

    #[test]
    fn hyphenated_script_style_lookalikes_keep_visible_text() {
        let html = "<style-note><p>First paragraph</p></style-note><p>Second paragraph</p>";
        assert_eq!(html_to_plain_text(html), "First paragraph Second paragraph");
        assert_eq!(
            count_html_blocks(html),
            HtmlBlockCounts {
                word_count: 4,
                blocks: vec![2, 2],
            }
        );
        assert_eq!(
            html_to_plain_text("<script-note><p>Visible words</p></script-note>"),
            "Visible words"
        );
    }

    #[test]
    fn html_to_plain_text_ignores_html_comments() {
        assert_eq!(html_to_plain_text("one<!-- <b>draft</b> -->two"), "onetwo");
        assert_eq!(
            html_to_plain_text("one<!-- unterminated draft"),
            "one",
            "a dangling comment consumes only its own tail"
        );
    }

    #[test]
    fn html_to_plain_text_keeps_literal_angle_brackets() {
        assert_eq!(html_to_plain_text("a < b"), "a < b");
        assert_eq!(html_to_plain_text("dangling <"), "dangling <");
        assert_eq!(html_to_plain_text("unclosed <b text"), "unclosed <b text");
    }

    #[test]
    fn html_to_plain_text_treats_block_boundaries_as_separators() {
        assert_eq!(html_to_plain_text("<p>one</p><p>two</p>"), "one two");
        assert_eq!(html_to_plain_text("a<br>b"), "a b");
        assert_eq!(html_to_plain_text("<div>x</div>tail"), "x tail");
    }

    #[test]
    fn readable_segments_split_at_block_closes_and_void_breaks() {
        assert_eq!(
            html_to_readable_segments("<p>א</p><p>ב</p>"),
            vec!["א", "ב"]
        );
        assert_eq!(html_to_readable_segments("a<br>b"), vec!["a", "b"]);
        assert_eq!(
            html_to_readable_segments("<ul><li>x</li><li>y</li></ul>"),
            vec!["x", "y"]
        );
        assert_eq!(
            html_to_readable_segments("<p>a <b>bold</b> c</p>"),
            vec!["a bold c"]
        );
    }

    #[test]
    fn count_html_blocks_counts_positive_blocks_in_document_order() {
        assert_eq!(
            count_html_blocks("<p>one two</p><p>three</p>"),
            HtmlBlockCounts {
                word_count: 3,
                blocks: vec![2, 1],
            }
        );
        assert_eq!(
            count_html_blocks("<p>one</p><br/><p>two</p>"),
            HtmlBlockCounts {
                word_count: 2,
                blocks: vec![1, 1],
            }
        );
        assert_eq!(
            count_html_blocks("<script>ten words here</script><p>visible words</p>"),
            HtmlBlockCounts {
                word_count: 2,
                blocks: vec![2],
            }
        );
        assert_eq!(
            count_html_blocks("<!-- only a hidden comment -->"),
            HtmlBlockCounts {
                word_count: 0,
                blocks: vec![],
            }
        );
        assert_eq!(
            count_html_blocks("<p>!!!</p><p>שלום עולם</p><p>בית־לחם</p>"),
            HtmlBlockCounts {
                word_count: 3,
                blocks: vec![2, 1],
            },
            "punctuation-only blocks are omitted and maqaf stays one word"
        );
    }

    #[test]
    fn decode_entities_handles_named_numeric_and_bogus() {
        assert_eq!(decode_entities("&quot;q&quot;"), "\"q\"");
        assert_eq!(decode_entities("&#39; &#x27;"), "' '");
        assert_eq!(decode_entities("&bogus;"), "&bogus;");
        assert_eq!(decode_entities("&#x110000;"), "&#x110000;");
        assert_eq!(
            decode_entities("no &amp entity here"),
            "no &amp entity here"
        );
    }

    #[test]
    fn strip_scripts_and_styles_is_noop_without_markup() {
        assert_eq!(strip_scripts_and_styles("plain text"), "plain text");
    }

    fn seg<'a>(segment_type: &'a str, value: &'a str) -> CorpusSegment<'a> {
        CorpusSegment {
            segment_type,
            value: Some(value),
            qri_offset: None,
        }
    }

    #[test]
    fn pasuk_counted_text_counts_qri_and_skips_section_marks() {
        let segments = vec![
            seg("qri", "בְּרֵאשִׁ֖ית"),
            seg("qri", "בָּרָ֣א"),
            CorpusSegment {
                segment_type: "stuma",
                value: None,
                qri_offset: None,
            },
            seg("qri", "אֱלֹהִ֑ים"),
        ];
        assert_eq!(
            count_text_words(&pasuk_counted_text(segments.into_iter())),
            3
        );
    }

    #[test]
    fn pasuk_counted_text_skips_paired_ktiv_keeps_orphan() {
        let paired = vec![
            CorpusSegment {
                segment_type: "ktiv",
                value: Some("abc"),
                qri_offset: Some(1),
            },
            seg("qri", "def"),
        ];
        assert_eq!(pasuk_counted_text(paired.into_iter()), "def");
        let orphan = vec![CorpusSegment {
            segment_type: "ktiv",
            value: Some("abc"),
            qri_offset: Some(0),
        }];
        assert_eq!(pasuk_counted_text(orphan.into_iter()), "abc");
    }

    #[test]
    fn pasuk_counted_text_glues_maqaf_final_segment() {
        let segments = vec![seg("qri", "בית־"), seg("qri", "לחם")];
        assert_eq!(pasuk_counted_text(segments.into_iter()), "בית־לחם");
        let segments = vec![seg("qri", "בית־"), seg("qri", "לחם")];
        assert_eq!(
            count_text_words(&pasuk_counted_text(segments.into_iter())),
            1
        );
    }

    #[test]
    fn pasuk_counted_text_handles_value_free_segments() {
        let segments = vec![
            CorpusSegment {
                segment_type: "ptuha",
                value: None,
                qri_offset: None,
            },
            seg("qri", "א"),
        ];
        assert_eq!(pasuk_counted_text(segments.into_iter()), "א");
    }

    #[test]
    fn strip_scripts_and_styles_keeps_positions_after_expanding_unicode_lowercase() {
        // U+0130 lowercases to a multi-code-unit sequence. Matching positions
        // in a lowercased copy would no longer be positions in this string.
        assert_eq!(
            strip_scripts_and_styles("İ<script>hidden</script> גלוי"),
            "İ גלוי"
        );
        assert_eq!(
            html_to_plain_text("<p>İ</p><script>hidden</script><p>גלוי</p>"),
            "İ גלוי"
        );
    }

    #[test]
    fn strip_scripts_and_styles_keeps_the_earliest_block_boundary() {
        // A <style> opening after a <script> must not move the cut backwards.
        assert_eq!(
            strip_scripts_and_styles("a<script>x</script>b<style>y</style>c"),
            "abc"
        );
    }

    #[test]
    fn strip_scripts_and_styles_dangling_open_swallows_the_tail() {
        // "<script" at EOF has no close to find — the tail is the block.
        assert_eq!(strip_scripts_and_styles("keep me<script"), "keep me");
    }

    #[test]
    fn strip_scripts_and_styles_skips_closing_lookalikes_including_multibyte_chars() {
        // A closing-tag prefix followed by a multibyte Hebrew char must not
        // split a UTF-8 boundary or end the script block early.
        assert_eq!(
            strip_scripts_and_styles(r#"<script>const s = "</scriptש";</script><p>גלוי</p>"#),
            "<p>גלוי</p>"
        );
        assert_eq!(
            html_to_plain_text(r#"<script>const s = "</scriptש";</script><p>גלוי</p>"#),
            "גלוי"
        );
        assert_eq!(
            strip_scripts_and_styles(r#"<style>/* </stylex> */</style>גלוי"#),
            "גלוי"
        );
        assert_eq!(
            strip_scripts_and_styles(r#"keep<script>const s = "</scriptש";"#),
            "keep"
        );
    }

    #[test]
    fn strip_scripts_and_styles_ignores_close_lookalikes_inside_opening_tag_attributes() {
        let scripted =
            r#"<script type="</script>"><p>Hidden words</p></script><p>Visible words</p>"#;
        assert_eq!(strip_scripts_and_styles(scripted), "<p>Visible words</p>");
        assert_eq!(html_to_plain_text(scripted), "Visible words");
        assert_eq!(
            html_to_plain_text("<style data-close='</style>'>hidden</style><p>Visible words</p>"),
            "Visible words"
        );
        assert_eq!(
            html_to_plain_text(
                r#"<p>before</p><script type="unterminated>hidden</script><p>still hidden</p>"#
            ),
            "before"
        );
    }

    #[test]
    fn strip_scripts_and_styles_consumes_closing_tag_with_trailing_whitespace() {
        assert_eq!(
            strip_scripts_and_styles("<script>hidden</script  \n>גלוי"),
            "גלוי"
        );
        assert_eq!(
            strip_scripts_and_styles("<style>hidden</style\t/>גלוי"),
            "גלוי"
        );
        assert_eq!(strip_scripts_and_styles("keep<script>x</script  "), "keep");
        assert_eq!(strip_scripts_and_styles("keep<script>x</script"), "keep");
    }

    #[test]
    fn strip_scripts_and_styles_skips_html_comments() {
        // A script/style lookalike inside an HTML comment must not consume the
        // `>` from `-->` and leave an unmatched `<!--` that hides later text.
        let commented = "<!-- <script>draft</script --><p>Visible words</p>";
        assert_eq!(strip_scripts_and_styles(commented), commented);
        assert_eq!(html_to_plain_text(commented), "Visible words");
        assert_eq!(
            html_to_plain_text("<!-- <script>draft</script --><script>hidden</script><p>גלוי</p>"),
            "גלוי"
        );
        assert_eq!(
            html_to_plain_text("<p>Before</p><!-- <script>draft</script> <p>Hidden</p>"),
            "Before"
        );
        // Legacy comments inside a real script block are still stripped with it.
        assert_eq!(
            html_to_plain_text("<script><!-- hidden // --></script><p>גלוי</p>"),
            "גלוי"
        );
    }

    #[test]
    fn strip_scripts_and_styles_ignores_comment_openers_inside_tag_attributes() {
        // `<!--` inside a quoted attribute is attribute data, not a comment opener,
        // so later `<style>`/`<script>` blocks must still be stripped.
        assert_eq!(
            html_to_plain_text(
                r#"<p title="<!--">Visible words</p><style>.note { color: red }</style>"#
            ),
            "Visible words"
        );
        assert_eq!(
            html_to_plain_text(
                "<p title='<!--'>Visible words</p><script>hidden()</script><!-- end -->"
            ),
            "Visible words"
        );
        assert_eq!(
            strip_scripts_and_styles(
                r#"<p title="a>b<!--">Visible words</p><style>.note { color: red }</style>"#
            ),
            r#"<p title="a>b<!--">Visible words</p>"#
        );
        assert_eq!(
            html_to_plain_text(
                "<p title=o'clock>Visible words</p><style>.note { color: red }</style>"
            ),
            "Visible words"
        );
        assert_eq!(
            html_to_plain_text(
                "<a href=https://example.org/?q='tis>Visible words</a><style>p { color: red }</style>"
            ),
            "Visible words"
        );
        assert_eq!(
            html_to_plain_text(
                r#"<a href=https://example.org/?q='tis title="<!--">Visible words</a><style>p { color: red }</style>"#
            ),
            "Visible words"
        );
        assert_eq!(
            html_to_plain_text(
                r#"<style-note title="Score > target"></style-note><style>p { color: black }</style><p>Visible words</p>"#
            ),
            "Visible words"
        );
        assert_eq!(
            count_html_blocks(
                r#"<style-note title="Score > target"></style-note><style>p { color: black }</style><p>Visible words</p>"#
            ),
            HtmlBlockCounts {
                word_count: 2,
                blocks: vec![2],
            }
        );
        // An unfinished quoted attribute containing `>` does not terminate the tag.
        assert_eq!(
            html_to_plain_text(r#"<style-note title="Score > target"#),
            r#"<style-note title="Score > target"#
        );
    }

    #[test]
    fn decode_entities_replaces_every_surrogate_reference_independently() {
        assert_eq!(decode_entities("&#xD800;"), "\u{fffd}");
        assert_eq!(decode_entities("&#55296;"), "\u{fffd}");
        assert_eq!(decode_entities("&#xD800;&#xDC00;"), "\u{fffd}\u{fffd}");
        assert_eq!(
            metric_source_hash(&decode_entities("&#xD800;&#xDC00;")),
            "52793f8dc1d85e409f8c88be99d8b31d58f676246340150f406289e04a11151e"
        );
        assert_eq!(count_text_words(&decode_entities("&#xD800;&#xDC00;")), 0);
    }

    #[test]
    fn adjacent_surrogate_entities_keep_exact_hash_and_count_parity() {
        let adjacent = html_to_plain_text("<p>a&#xD800;&#xDC00;b</p>");
        assert_eq!(adjacent, "a\u{fffd}\u{fffd}b");
        assert_eq!(
            metric_source_hash(&adjacent),
            "df6bc292638d56dc79730424c8c70e0b90271d0ee49a96462e3b1c2fbc37b810"
        );
        assert_eq!(count_text_words(&adjacent), 2);

        let isolated = html_to_plain_text("<p>a&#xD800;b</p>");
        assert_eq!(isolated, "a\u{fffd}b");
        assert_eq!(
            metric_source_hash(&isolated),
            "05087813392efc16fe8ff448920c6328e53af865df39419436659d9ffda90f7b"
        );
        assert_eq!(count_text_words(&isolated), 2);
    }

    #[test]
    fn decode_entities_keeps_non_surrogate_astral_references_as_scalars() {
        assert_eq!(decode_entities("&#x10000;"), "\u{10000}");
        assert_eq!(count_text_words(&decode_entities("&#x10000;")), 1);
    }
}
