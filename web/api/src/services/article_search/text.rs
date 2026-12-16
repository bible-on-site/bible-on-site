//! Hebrew-aware text processing for the article search index.
//!
//! Mirrors the app's `SearchText` normalization (Helpers/SearchText.cs) so the
//! remote index and the local FTS index tokenize identically, and additionally
//! folds Hebrew final-letter forms (ם→מ, ן→נ, ף→פ, ץ→צ, ך→כ) because they are
//! positional variants of the same letter.

use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// Tags whose content is never article text — dropped together with contents.
const SKIP_CONTENT_TAGS: [&str; 2] = ["script", "style"];

/// Tags that separate phrases — rendered as a space so adjacent words in
/// different blocks do not merge into a single token. Shared with the app's
/// `SearchText.cs`, the website's `lib/search/normalize.ts` and the shipped
/// index builder (`data/sefaria/pipelines/perushim-view/.../search_text.rs`);
/// every open or close tag of one of these names is a word break.
const BLOCK_TAGS: [&str; 22] = [
    "br",
    "p",
    "div",
    "li",
    "tr",
    "td",
    "th",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "ul",
    "ol",
    "table",
    "blockquote",
    "section",
    "article",
    "header",
    "footer",
    "hr",
];

/// Strips HTML markup, dropping script/style bodies and decoding the entities
/// that appear in authored article content. Block-level tags become spaces so
/// words keep their phrase boundaries, matching the app's PlainText behavior.
pub fn strip_html(html: &str) -> String {
    if !html.contains('<') && !html.contains('&') {
        return html.to_string();
    }
    let mut out = String::with_capacity(html.len());
    let mut chars = html.chars().peekable();
    let mut skipping: Option<String> = None;
    while let Some(c) = chars.next() {
        if skipping.is_some() && c != '<' {
            continue;
        }
        match c {
            '<' => {
                // Inside a skipped script/style body only the matching
                // `</name>` matters — `<` starting anything else (a comment
                // marker, a stray tag) is inert content, as HtmlAgilityPack
                // parses it. A naive tag-parse would swallow the closing tag
                // into a bogus `<…>` and drop the rest of the document.
                if let Some(open) = skipping.clone() {
                    let close = format!("/{open}");
                    let probe: String = chars
                        .clone()
                        .take(close.len() + 1)
                        .collect::<String>()
                        .to_lowercase();
                    if probe.starts_with(&close)
                        && probe[close.len()..]
                            .chars()
                            .next()
                            .is_none_or(|u| u.is_whitespace() || u == '/' || u == '>')
                    {
                        for _ in 0..close.len() {
                            chars.next();
                        }
                        for u in chars.by_ref() {
                            if u == '>' {
                                break;
                            }
                        }
                        skipping = None;
                    }
                    continue;
                }
                // A comment emits nothing — HtmlAgilityPack keeps it as an
                // inert comment node. Drop the whole `<!-- … -->` block so
                // its tail doesn't survive as literal text. Never inside a
                // skipped script/style body (handled above), where `-->`
                // could be absent and the swallow would hide the closing tag.
                if chars.clone().take(3).collect::<String>() == "!--" {
                    for _ in 0..3 {
                        chars.next();
                    }
                    let mut tail = String::new();
                    for u in chars.by_ref() {
                        if u == '>' && tail.ends_with("--") {
                            break;
                        }
                        tail.push(u);
                    }
                    continue;
                }
                let mut tag = String::new();
                let mut closed = false;
                for inner in chars.by_ref() {
                    if inner == '>' {
                        closed = true;
                        break;
                    }
                    tag.push(inner);
                }
                if !closed {
                    break;
                }
                let is_close = tag.trim_start().starts_with('/');
                let name = tag
                    .trim_start_matches('/')
                    .split(|ch: char| ch.is_whitespace() || ch == '/')
                    .next()
                    .unwrap_or_default()
                    .to_lowercase();
                let self_closing = tag.trim_end().ends_with('/');
                if !is_close && !self_closing && SKIP_CONTENT_TAGS.contains(&name.as_str()) {
                    skipping = Some(name);
                    continue;
                }
                if BLOCK_TAGS.contains(&name.as_str()) && !out.is_empty() && !out.ends_with(' ') {
                    out.push(' ');
                }
            }
            '&' => {
                let mut entity = String::new();
                let mut terminated = false;
                for inner in chars.by_ref() {
                    if inner == ';' {
                        terminated = true;
                        break;
                    }
                    if entity.len() > 10 || !(inner.is_ascii_alphanumeric() || inner == '#') {
                        break;
                    }
                    entity.push(inner);
                }
                if terminated {
                    if let Some(decoded) = decode_entity(&entity) {
                        out.push(decoded);
                        continue;
                    }
                    out.push('&');
                    out.push_str(&entity);
                    out.push(';');
                } else {
                    out.push('&');
                    out.push_str(&entity);
                }
            }
            _ => out.push(c),
        }
    }
    out.trim().to_string()
}

/// Removes one leading `<h1>` only when its text repeats the article title.
/// Authored articles often duplicate the title before the body; section
/// headings with different text are part of the opening and must be kept.
pub(crate) fn strip_leading_title_h1<'a>(html: &'a str, title: &str) -> &'a str {
    let Some((heading, rest)) = leading_h1_parts(html) else {
        return html;
    };
    if normalize(&strip_html(heading)) == normalize(title) {
        rest
    } else {
        html
    }
}

fn leading_h1_parts(html: &str) -> Option<(&str, &str)> {
    let trimmed = html.trim_start();
    let bytes = trimmed.as_bytes();
    if bytes.len() < 8
        || bytes[0] != b'<'
        || !bytes[1].eq_ignore_ascii_case(&b'h')
        || bytes[2] != b'1'
        || !matches!(bytes[3], b'>' | b'/' | b' ' | b'\t' | b'\r' | b'\n')
    {
        return None;
    }
    let open_end = bytes.iter().position(|b| *b == b'>')?;
    for pos in open_end + 1..bytes.len().saturating_sub(4) {
        if bytes[pos] == b'<'
            && bytes[pos + 1] == b'/'
            && bytes[pos + 2].eq_ignore_ascii_case(&b'h')
            && bytes[pos + 3] == b'1'
            && matches!(bytes[pos + 4], b'>' | b'/' | b' ' | b'\t' | b'\r' | b'\n')
        {
            let close_end = bytes[pos..].iter().position(|b| *b == b'>')?;
            return Some((&trimmed[open_end + 1..pos], &trimmed[pos + close_end + 1..]));
        }
    }
    None
}

/// Decodes the HTML entities that appear in article content: the named XML
/// entities plus `&nbsp;`, and numeric (decimal/hex) character references.
fn decode_entity(entity: &str) -> Option<char> {
    match entity {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        "nbsp" => Some(' '),
        _ if entity.starts_with("#x") || entity.starts_with("#X") => {
            u32::from_str_radix(&entity[2..], 16)
                .ok()
                .and_then(char::from_u32)
        }
        _ if entity.starts_with('#') => entity[1..].parse::<u32>().ok().and_then(char::from_u32),
        _ => None,
    }
}

/// Folds a Hebrew final letter (sofit) into its regular form; returns the
/// character unchanged for every other input.
fn fold_final_form(c: char) -> char {
    match c {
        'ך' => 'כ',
        'ם' => 'מ',
        'ן' => 'נ',
        'ף' => 'פ',
        'ץ' => 'צ',
        _ => c,
    }
}

/// Normalizes text for indexing and querying: NFD decomposition, removal of
/// combining marks (niqqud/teamim), removal of gershayim/geresh and quote
/// characters, Hebrew final-letter folding, lowercasing, and whitespace
/// collapsing.
pub fn normalize(text: &str) -> String {
    normalize_impl(text, true)
}

/// The same normalization minus final-letter folding — the exact semantics of
/// the app's `SearchText.Normalize` and the website's `normalizeSearchText`,
/// which the Tanahpedia search scoring shares for cross-platform parity.
pub fn normalize_strict(text: &str) -> String {
    normalize_impl(text, false)
}

fn normalize_impl(text: &str, fold_finals: bool) -> String {
    let mut out = String::with_capacity(text.len());
    write_normalized(text, fold_finals, &mut out);
    out.trim().to_string()
}

/// Appends the normalized form of `text` to `out` without trimming, so callers
/// scanning many tokens can reuse one allocation.
fn write_normalized(text: &str, fold_finals: bool, out: &mut String) {
    // ASCII and regular Hebrew letters have identity NFD decompositions.
    // Keep the generic per-character path for every other Unicode scalar.
    for c in text.chars() {
        match c {
            'a'..='z' | '0'..='9' => out.push(c),
            'A'..='Z' => out.push(c.to_ascii_lowercase()),
            // Quotes are removed without creating a word boundary.
            '\'' | '"' => {}
            '\u{05d0}'..='\u{05ea}' => out.push(if fold_finals { fold_final_form(c) } else { c }),
            _ if c.is_ascii() => {
                if !out.ends_with(' ') && !out.is_empty() {
                    out.push(' ');
                }
            }
            _ => {
                for decomposed in c.nfd() {
                    if is_combining_mark(decomposed)
                        || matches!(
                            decomposed,
                            '\'' | '"'
                                | '\u{05f3}'
                                | '\u{05f4}'
                                | '\u{2018}'
                                | '\u{2019}'
                                | '\u{201c}'
                                | '\u{201d}'
                        )
                    {
                        continue;
                    }
                    let normalized = if fold_finals {
                        fold_final_form(decomposed)
                    } else {
                        decomposed
                    };
                    if normalized.is_alphanumeric() {
                        for lower in normalized.to_lowercase() {
                            if lower.is_alphanumeric() {
                                out.push(lower);
                            }
                        }
                    } else if !out.ends_with(' ') && !out.is_empty() {
                        out.push(' ');
                    }
                }
            }
        }
    }
}

/// Splits text into normalized tokens.
pub fn tokenize(text: &str) -> Vec<String> {
    normalize(text)
        .split(' ')
        .filter(|token| !token.is_empty())
        .map(str::to_string)
        .collect()
}

/// Counts term frequencies over a token stream.
pub fn term_frequencies(tokens: &[String]) -> std::collections::HashMap<String, u32> {
    let mut counts = std::collections::HashMap::with_capacity(tokens.len());
    for token in tokens {
        *counts.entry(token.clone()).or_insert(0) += 1;
    }
    counts
}

/// True for characters that can appear inside a search "word" — letters,
/// digits, combining marks (niqqud/teamim), and intra-word gershayim.
fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || is_combining_mark(c) || matches!(c, '\'' | '"' | '\u{05f3}' | '\u{05f4}')
}

/// Builds a bounded excerpt centered on the window covering the most matching
/// words. Matching compares each *normalized* word against the normalized query
/// terms (exact or the term as a prefix of the word), while the returned slice
/// preserves the original spelling and vowel marks. Falls back to the document
/// head when no query term occurs. The input should already be markup-free
/// (see [`strip_html`]).
pub fn excerpt(plain: &str, terms: &[String], max_chars: usize) -> String {
    let trimmed = plain.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let mut positions: Vec<usize> = Vec::new();
    if !terms.is_empty() {
        // Word chars never normalize to a space, so a word span produces a
        // contiguous normalized token with no separators to trim.
        let mut word = String::new();
        let mut word_start: Option<usize> = None;
        for (i, c) in trimmed.char_indices() {
            if is_word_char(c) {
                if word_start.is_none() {
                    word_start = Some(i);
                }
            } else if let Some(start) = word_start.take() {
                word.clear();
                write_normalized(&trimmed[start..i], true, &mut word);
                if !word.is_empty()
                    && terms
                        .iter()
                        .any(|term| !term.is_empty() && word.starts_with(term.as_str()))
                {
                    positions.push(start);
                }
            }
        }
        if let Some(start) = word_start {
            word.clear();
            write_normalized(&trimmed[start..], true, &mut word);
            if terms
                .iter()
                .any(|term| !term.is_empty() && word.starts_with(term.as_str()))
            {
                positions.push(start);
            }
        }
    }
    positions.sort_unstable();
    positions.dedup();
    // Byte budget: Hebrew chars take 2 bytes, ASCII 1 — cap char count after.
    let budget = max_chars.saturating_mul(2);
    let window = budget.saturating_sub(40).max(80);
    let best = positions
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let covered = positions[i..]
                .iter()
                .take_while(|q| **q < p + window)
                .count();
            (covered, *p)
        })
        .max_by(|a, b| a.0.cmp(&b.0).then(b.1.cmp(&a.1)));
    let center = best.map(|(_, p)| p).unwrap_or(0);
    let mut start = center.saturating_sub(40);
    while start > 0 && !trimmed.is_char_boundary(start) {
        start -= 1;
    }
    while start > 0
        && trimmed[..start]
            .chars()
            .next_back()
            .is_some_and(is_word_char)
    {
        start -= trimmed[..start]
            .chars()
            .next_back()
            .map_or(1, |c| c.len_utf8());
    }
    let mut end = (start + budget).min(trimmed.len());
    while end < trimmed.len() && !trimmed.is_char_boundary(end) {
        end += 1;
    }
    while end < trimmed.len() && trimmed[end..].chars().next().is_some_and(is_word_char) {
        end += trimmed[end..].chars().next().map_or(1, |c| c.len_utf8());
    }
    let mut body: String = trimmed[start..end].trim().to_string();
    // Hard-cap the visible character budget on a word boundary.
    if body.chars().count() > max_chars {
        let mut cut = body
            .char_indices()
            .nth(max_chars)
            .map_or(body.len(), |(i, _)| i);
        while cut > 0 && body[..cut].chars().next_back().is_some_and(is_word_char) {
            cut -= body[..cut].chars().next_back().map_or(1, |c| c.len_utf8());
        }
        body = body[..cut].trim_end().to_string();
    }
    let mut result = String::new();
    if start > 0 {
        result.push('…');
    }
    result.push_str(&body);
    if start + body.len() < trimmed.len() {
        result.push('…');
    }
    result
}

/// Bounded Levenshtein distance used for spelling-variant expansion. Returns
/// `limit + 1` early once the limit is provably exceeded.
pub fn distance(left: &str, right: &str, limit: usize) -> usize {
    let left: Vec<char> = left.chars().collect();
    let right: Vec<char> = right.chars().collect();
    if left.len().abs_diff(right.len()) > limit {
        return limit + 1;
    }
    let mut previous: Vec<usize> = (0..=right.len()).collect();
    let mut current = vec![0usize; right.len() + 1];
    for (i, lc) in left.iter().enumerate() {
        current[0] = i + 1;
        let mut row_min = current[0];
        for (j, rc) in right.iter().enumerate() {
            current[j + 1] = (current[j] + 1)
                .min(previous[j + 1] + 1)
                .min(previous[j] + usize::from(lc != rc));
            row_min = row_min.min(current[j + 1]);
        }
        if row_min > limit {
            return limit + 1;
        }
        std::mem::swap(&mut previous, &mut current);
    }
    previous[right.len()]
}

/// Maximum tolerated edit distance by term length, matching the app policy.
pub fn max_edits(term: &str) -> usize {
    let len = term.chars().count();
    if len < 4 {
        0
    } else if len < 8 {
        1
    } else {
        2
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_html_removes_tags_and_decodes_entities() {
        assert_eq!(
            strip_html("<p>שלום <b>עולם</b>&amp; בע&quot;ה</p>"),
            "שלום עולם& בע\"ה"
        );
        assert_eq!(strip_html("plain text"), "plain text");
        assert_eq!(strip_html("<script>evil()</script><p>keep</p>"), "keep");
        assert_eq!(strip_html("<style>.a{color:red}</style><div>x</div>"), "x");
        assert_eq!(strip_html("<p>one</p><p>two</p>"), "one two");
        assert_eq!(strip_html("a&nbsp;b"), "a b");
        assert_eq!(strip_html("&unknown; x"), "&unknown; x");
        assert_eq!(strip_html("5 &#1513;"), "5 ש");
        assert_eq!(strip_html("5 &#x5E9;"), "5 ש");
        // Case-sensitive: unknown-case entities pass through untouched.
        assert_eq!(strip_html("&AMP;"), "&AMP;");
        // Self-closing script does not swallow the rest of the document.
        assert_eq!(strip_html("<script src=\"x\"/>tail"), "tail");
    }

    #[test]
    fn strip_html_truncated_tag_is_safe() {
        assert_eq!(strip_html("abc <p"), "abc");
        assert_eq!(strip_html("<img src=\"x\">tail"), "tail");
    }

    #[test]
    fn strip_leading_title_h1_removes_only_a_leading_repeated_title() {
        assert_eq!(
            strip_leading_title_h1("<h1>כותרת המאמר</h1><p>גוף המאמר</p>", "כותרת המאמר"),
            "<p>גוף המאמר</p>"
        );
        assert_eq!(
            strip_leading_title_h1(
                "<H1 class=\"title\">כותרת המאמר</H1><p>גוף המאמר</p>",
                "כותרת המאמר",
            ),
            "<p>גוף המאמר</p>"
        );
        assert_eq!(
            strip_leading_title_h1("<h1>פתיחת המאמר</h1><p>גוף המאמר</p>", "כותרת המאמר"),
            "<h1>פתיחת המאמר</h1><p>גוף המאמר</p>"
        );
        assert_eq!(
            strip_leading_title_h1("<p>כותרת בגוף</p><h1>כותרת מאוחרת</h1>", "כותרת מאוחרת",),
            "<p>כותרת בגוף</p><h1>כותרת מאוחרת</h1>"
        );
        assert_eq!(
            strip_leading_title_h1("<h1>כותרת המאמר", "כותרת המאמר"),
            "<h1>כותרת המאמר"
        );
    }

    // The same cases are asserted in search-normalize.test.ts (website),
    // SearchTextTests.cs (app) and the index builder's search_text.rs: every
    // open or close block-level tag is a word break in all four ports, and
    // each emits the same plain text byte-for-byte.
    #[test]
    fn block_tags_break_words_like_the_other_ports() {
        for (html, expected) in [
            ("<td>foo</td><td>bar</td>", "foo bar"),
            ("<th>א</th><td>ב</td>", "א ב"),
            ("<h4>א</h4>ב", "א ב"),
            ("<ul><li>א</li><li>ב</li></ul>", "א ב"),
            ("<table><tr><td>א</td><td>ב</td></tr></table>", "א ב"),
            ("<blockquote>א</blockquote><section>ב</section>", "א ב"),
            ("<header>א</header><article>ב</article>", "א ב"),
            ("<footer>א</footer>ב", "א ב"),
            ("א<hr>ב", "א ב"),
            ("<div>א", "א"),
            ("<p>א</p><p>ב</p>", "א ב"),
            ("א<br>ב", "א ב"),
            // A boundary emits one space unless preceding text ends in one.
            // whitespace around tags stays literal in every port.
            ("א <br>ב", "א ב"),
            ("א  <br>ב", "א  ב"),
            ("א<br> ב", "א  ב"),
            ("א <br> <br>ב", "א  ב"),
            ("א<div></div>ב", "א ב"),
            // A comment emits nothing; markup inside it never reaches the scanner.
            ("א<!-- <style> -->ב", "אב"),
            // A commented-out opener must not pair with a real close tag.
            ("א<!-- <style> -->ב<style>x</style>ג", "אבג"),
            // Comment markers inside a skipped script/style body are inert —
            // the closing tag still ends the block.
            ("א<script><!--</script>ב", "אב"),
            ("א<style>x<!-- -->y</style>ב", "אב"),
            // A script block starting before a comment marker still wins —
            // whichever construct opens first is the one removed.
            ("א<script>x<!--y</script>ב", "אב"),
            // An unterminated comment swallows to end of input.
            ("א<!--x", "א"),
        ] {
            assert_eq!(strip_html(html), expected, "for {html}");
        }
    }

    #[test]
    fn normalize_strips_niqqud_teamim_quotes_and_folds_finals() {
        // בְּרֵאשִׁית with niqqud/teamim → בראשית
        assert_eq!(normalize("בְּרֵאשִׁ֖ית"), "בראשית");
        assert_eq!(normalize("תנ\"ך"), "תנכ");
        assert_eq!(normalize("רמב\"ם"), "רמבמ");
        // Final forms fold to the base letter.
        assert_eq!(normalize("עם"), "עמ");
        assert_eq!(normalize("לך"), "לכ");
        assert_eq!(normalize("אבן"), "אבנ");
        assert_eq!(normalize("סוף"), "סופ");
        assert_eq!(normalize("ארץ"), "ארצ");
        assert_eq!(normalize("Hello"), "hello");
        assert_eq!(normalize("  מלים   רבות  "), "מלימ רבות");
        // Maqaf is punctuation: splits into separate tokens.
        assert_eq!(normalize("שמואל־א"), "שמואל א");
    }

    #[test]
    fn normalization_fast_ranges_preserve_boundaries_and_final_forms() {
        let input = " ABC xyz 012\"'() \t\r\n ךםןףץ אבג! דהו ";
        assert_eq!(normalize(input), "abc xyz 012 כמנפצ אבג דהו");
        assert_eq!(normalize_strict(input), "abc xyz 012 ךםןףץ אבג דהו");
        assert_eq!(normalize("\"\t'\n"), "");
        assert_eq!(normalize("one\"'two"), "onetwo");
    }

    #[test]
    fn normalization_generic_path_keeps_unicode_decomposition_and_case() {
        let input = "CAFÉ İ Σ שׁ ﭏ 각 ﺏ 𐐀 𝟘";
        assert_eq!(normalize(input), "cafe i σ ש ﭏ 각 ﺏ 𐐨 𝟘");
        assert_eq!(normalize_strict(input), "cafe i σ ש ﭏ 각 ﺏ 𐐨 𝟘");
    }

    #[test]
    fn tokenize_splits_normalized_text() {
        assert_eq!(tokenize("שלום, עולם!"), vec!["שלומ", "עולמ"]);
        assert_eq!(tokenize(""), Vec::<String>::new());
    }

    #[test]
    fn term_frequencies_counts_tokens() {
        let counts = term_frequencies(&["אמת".to_string(), "אמת".to_string(), "שלומ".to_string()]);
        assert_eq!(counts.get("אמת"), Some(&2));
        assert_eq!(counts.get("שלומ"), Some(&1));
    }

    #[test]
    fn excerpt_prefers_window_covering_query_terms() {
        let plain = format!(
            "{} פרשת בראשית מדברת על בריאת העולם {}",
            "אב ".repeat(200),
            "גד ".repeat(200)
        );
        let excerpt = excerpt(&plain, &["בריאת".to_string(), "העולם".to_string()], 120);
        assert!(excerpt.contains("בריאת"), "{excerpt}");
        assert!(excerpt.chars().count() <= 140);
        assert!(excerpt.starts_with('…'));
        assert!(excerpt.ends_with('…'));
    }

    #[test]
    fn excerpt_returns_whole_short_text_and_empty() {
        assert_eq!(excerpt("קצר", &["x".to_string()], 120), "קצר");
        assert_eq!(excerpt("", &["x".to_string()], 120), "");
    }

    #[test]
    fn excerpt_falls_back_to_head_without_matches() {
        let plain = "אבגדה ".repeat(100);
        let excerpt = excerpt(&plain, &["נעדר".to_string()], 60);
        assert!(excerpt.starts_with("אבגדה"), "{excerpt}");
        assert!(excerpt.ends_with('…'));
    }

    #[test]
    fn distance_is_bounded() {
        assert_eq!(distance("שלומ", "שלום", 1), 1);
        assert_eq!(distance("שלומ", "שלימ", 1), 1);
        assert_eq!(distance("שלומ", "שלום עולמ", 1), 2); // over limit
        assert_eq!(distance("אב", "אב", 0), 0);
        assert_eq!(distance("", "abc", 2), 3); // over limit
    }

    #[test]
    fn max_edits_scales_with_length() {
        assert_eq!(max_edits("אבג"), 0);
        assert_eq!(max_edits("אבגדה"), 1);
        assert_eq!(max_edits("אבגדהוזחטי"), 2);
    }
}
