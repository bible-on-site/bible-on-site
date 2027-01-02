//! Shared reading-unit contract — version 1 export parity.
//!
//! A reading division presents the canonical pesukim corpus sliced into
//! units: על הפרק (/929) uses perakim, מסורה על הפרק (/מסורה) uses
//! Masoretic parashot, פרשה על הפרק (/פרשה) uses synagogue Torah
//! parashiot with auxiliary Haftarah readings. Divisions map scripture —
//! they never copy, renumber, or replace canonical verses.
//!
//! This module is the SQLite-side derivation of the same contract the
//! website resolves at runtime from the tanah_view JSON export
//! (web/bible-on-site/src/lib/reading/contract.ts and
//! web/bible-on-site/src/data/masora/masora-units.ts). The parity test
//! at the bottom derives Masoretic units from the checked-in dump JSON
//! and asserts the exact mapping the website produces.
//!
//! See docs/data/reading-units.md for the full contract.

use anyhow::{Context, Result, bail};
use rusqlite::Transaction;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

use crate::models::{Perek, Sefer};

/// Contract version shared with the website contract module.
pub const READING_CONTRACT_VERSION: i64 = 1;
pub const MASORA_DIVISION_ID: &str = "masora";
pub const MASORA_ROOT_PATH: &str = "/מסורה";
pub const MASORA_MENU_LABEL: &str = "מסורה על הפרק";
pub const PARASHA_DIVISION_ID: &str = "parasha";

/// A canonical scripture position. `segment_index` is the 0-based index
/// into the pasuk's segment list for precise intra-pasuk bounds;
/// `None` means the whole-pasuk edge.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Coordinate {
    pub perek_id: i32,
    pub pasuk: i32,
    pub segment_index: Option<i32>,
}

/// An inclusive canonical range. `start` and `end` are both included.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScriptureRange {
    pub start: Coordinate,
    pub end: Coordinate,
}

/// An auxiliary reading attached to a unit (e.g. a Haftarah). Its
/// ranges are ordered, preserving jumps and intentional repeats.
#[derive(Debug, Clone)]
pub struct AuxiliaryReading {
    pub id: String,
    pub label: String,
    pub ranges: Vec<ScriptureRange>,
}

/// A reading unit — the addressable entry inside a division.
#[derive(Debug, Clone)]
pub struct ReadingUnit {
    /// Stable unit id, unique and contiguous within the division.
    pub unit_id: i32,
    /// Canonical URL slug under the division root — the decimal
    /// unit_id for מסורה, the Hebrew parasha name for פרשה (#2738).
    pub slug: String,
    /// Parent sefer id (1-based, matching tanah_sefer.id).
    pub sefer_id: i32,
    /// 1-based order of this unit inside its sefer.
    pub order: i32,
    /// Display heading (scripture reference span).
    pub heading: String,
    /// Primary reading ranges in order.
    pub ranges: Vec<ScriptureRange>,
    /// Auxiliary readings such as Haftarot, when present.
    pub auxiliary_readings: Vec<AuxiliaryReading>,
    /// The boundary break that closes this unit ("ptuha"/"stuma"), or
    /// None for the final unit of a sefer (closed by the sefer end).
    pub closing_break: Option<&'static str>,
}

/// Hebrew numeral letters — port of gematry's `toLetters` used by the
/// website. Greedy digits with repeated ת above 400; a remainder of
/// exactly 15/16 becomes טו/טז.
pub fn to_letters(n: i32) -> String {
    const DIGITS: [(i32, &str); 22] = [
        (400, "ת"),
        (300, "ש"),
        (200, "ר"),
        (100, "ק"),
        (90, "צ"),
        (80, "פ"),
        (70, "ע"),
        (60, "ס"),
        (50, "נ"),
        (40, "מ"),
        (30, "ל"),
        (20, "כ"),
        (10, "י"),
        (9, "ט"),
        (8, "ח"),
        (7, "ז"),
        (6, "ו"),
        (5, "ה"),
        (4, "ד"),
        (3, "ג"),
        (2, "ב"),
        (1, "א"),
    ];
    assert!(n > 0, "to_letters expects a positive number, got {n}");
    let mut result = String::new();
    let mut remaining = n;
    while remaining > 0 {
        match remaining {
            15 => {
                result.push_str("טו");
                break;
            }
            16 => {
                result.push_str("טז");
                break;
            }
            _ => {}
        }
        for &(value, letter) in &DIGITS {
            if value <= remaining {
                result.push_str(letter);
                remaining -= value;
                break;
            }
        }
    }
    result
}

/// Perakim part — a contiguous run of perakim within a sefer, either the
/// sefer itself or one additional (שמואל א/ב etc.).
struct PerakimPart<'a> {
    perek_from: i32,
    perek_to: i32,
    perakim: &'a [Perek],
}

fn sefer_perakim_parts(sefer: &Sefer) -> Vec<PerakimPart<'_>> {
    if let Some(perakim) = &sefer.perakim {
        vec![PerakimPart {
            perek_from: sefer.perek_from,
            perek_to: sefer.perek_to,
            perakim,
        }]
    } else {
        sefer
            .additionals
            .as_ref()
            .map(|additionals| {
                additionals
                    .iter()
                    .map(|additional| PerakimPart {
                        perek_from: additional.perek_from,
                        perek_to: additional.perek_to,
                        perakim: &additional.perakim,
                    })
                    .collect()
            })
            .unwrap_or_default()
    }
}

/// Display heading for a unit — port of `formatMasoraUnitHeading`:
/// the Masoretic parasha identity (sefer name + the unit's 1-based
/// ordinal inside its sefer, e.g. "בראשית פרשה ח"). Conventional
/// perek/pasuk references stay internal and never surface in the
/// מסורה reader chrome.
fn format_masora_heading(sefer_name: &str, order: i32) -> String {
    format!("{sefer_name} פרשה {}", to_letters(order))
}

/// The coordinate that opens the unit after a break marker — port of
/// `coordinateAfterMarker`.
fn coordinate_after_marker(
    perek_id: i32,
    pasuk_idx: usize,
    marker_idx: usize,
    perek: &Perek,
    next_perek_id: Option<i32>,
) -> Result<Coordinate> {
    let pasuk = &perek.pesukim[pasuk_idx];
    if marker_idx + 1 < pasuk.segments.len() {
        return Ok(Coordinate {
            perek_id,
            pasuk: pasuk_idx as i32 + 1,
            segment_index: Some(marker_idx as i32 + 1),
        });
    }
    if pasuk_idx + 1 < perek.pesukim.len() {
        return Ok(Coordinate {
            perek_id,
            pasuk: pasuk_idx as i32 + 2,
            segment_index: None,
        });
    }
    // A break at the very end of a perek: the next unit opens the next
    // perek (perakim ids are contiguous across a sefer's additionals).
    match next_perek_id {
        Some(next) => Ok(Coordinate {
            perek_id: next,
            pasuk: 1,
            segment_index: None,
        }),
        None => bail!("Masora break after final pasuk of sefer (perekId {perek_id})"),
    }
}

/// Derive the מסורה division's units from the canonical corpus — port
/// of `deriveUnitsFromSefarim`. Every `ptuha`/`stuma` segment closes the
/// preceding unit; the text after the marker starts the next. A sefer's
/// last unit is closed by the sefer end with `closing_break: None`.
/// Unit ids are globally contiguous; `order` is 1-based per sefer.
pub fn derive_masora_units(sefarim: &[Sefer]) -> Result<Vec<ReadingUnit>> {
    let mut units = Vec::new();
    let mut next_unit_id = 1i32;

    for (sefer_idx, sefer) in sefarim.iter().enumerate() {
        let sefer_id = sefer_idx as i32 + 1;
        let parts = sefer_perakim_parts(sefer);
        let Some(first_part) = parts.first() else {
            continue;
        };
        let sefer_start = Coordinate {
            perek_id: first_part.perek_from,
            pasuk: 1,
            segment_index: None,
        };
        let mut pending_start: Option<Coordinate> = None;
        let mut order = 0i32;

        // emit() equivalent — appends one unit spanning start..=end.
        macro_rules! emit {
            ($end:expr, $closing_break:expr) => {{
                let start = pending_start.clone().unwrap_or_else(|| sefer_start.clone());
                order += 1;
                units.push(ReadingUnit {
                    unit_id: next_unit_id,
                    slug: next_unit_id.to_string(),
                    sefer_id,
                    order,
                    heading: format_masora_heading(&sefer.name, order),
                    ranges: vec![ScriptureRange { start, end: $end }],
                    auxiliary_readings: Vec::new(),
                    closing_break: $closing_break,
                });
                next_unit_id += 1;
            }};
        }

        for (part_idx, part) in parts.iter().enumerate() {
            for (pi, perek) in part.perakim.iter().enumerate() {
                let perek_id = part.perek_from + pi as i32;
                // The perek after this one, within the same sefer.
                let is_last_perek_of_part = pi == part.perakim.len() - 1;
                let is_last_part = part_idx == parts.len() - 1;
                let next_perek_id = if is_last_perek_of_part {
                    if is_last_part {
                        None
                    } else {
                        Some(parts[part_idx + 1].perek_from)
                    }
                } else {
                    Some(perek_id + 1)
                };
                for (vi, pasuk) in perek.pesukim.iter().enumerate() {
                    for (si, segment) in pasuk.segments.iter().enumerate() {
                        let seg_type = segment.segment_type.as_str();
                        if seg_type != "ptuha" && seg_type != "stuma" {
                            continue;
                        }
                        let closing_break: &'static str = if seg_type == "ptuha" {
                            "ptuha"
                        } else {
                            "stuma"
                        };
                        emit!(
                            Coordinate {
                                perek_id,
                                pasuk: vi as i32 + 1,
                                segment_index: Some(si as i32),
                            },
                            Some(closing_break)
                        );
                        pending_start = Some(coordinate_after_marker(
                            perek_id,
                            vi,
                            si,
                            perek,
                            next_perek_id,
                        )?);
                    }
                }
            }
        }

        let last_part = parts.last().expect("parts is non-empty");
        let last_perek = last_part.perakim.last().expect("part has perakim");
        emit!(
            Coordinate {
                perek_id: last_part.perek_to,
                pasuk: last_perek.pesukim.len() as i32,
                segment_index: None,
            },
            None
        );
    }

    Ok(units)
}

/// Insert the מסורה division row plus all its units and ranges into the
/// reading-unit tables declared in tanah_structure.sql.
pub fn insert_masora_reading_units(tx: &Transaction, sefarim: &[Sefer]) -> Result<()> {
    tx.execute(
        "INSERT INTO tanah_reading_division (id, contract_version, root_path, menu_label)
         VALUES (?1, ?2, ?3, ?4)",
        (
            MASORA_DIVISION_ID,
            READING_CONTRACT_VERSION,
            MASORA_ROOT_PATH,
            MASORA_MENU_LABEL,
        ),
    )?;

    let units = derive_masora_units(sefarim)?;
    insert_units(tx, MASORA_DIVISION_ID, &units)
}

/// Insert one division's units — every unit row, its ordered primary
/// ranges (auxiliary columns NULL), and each auxiliary reading's ranges
/// keyed by (auxiliary_ordinal, auxiliary_id). The unit shape is shared
/// across divisions; only the derive step differs between them.
fn insert_units(tx: &Transaction, division_id: &str, units: &[ReadingUnit]) -> Result<()> {
    let mut unit_stmt = tx.prepare(
        "INSERT INTO tanah_reading_unit
         (division_id, unit_id, slug, sefer_id, unit_order, heading, closing_break)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?;
    let mut range_stmt = tx.prepare(
        "INSERT INTO tanah_reading_unit_range
         (division_id, unit_id, range_index, auxiliary_ordinal, auxiliary_id, auxiliary_label,
          start_perek_id, start_pasuk, start_segment_index,
          end_perek_id, end_pasuk, end_segment_index)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
    )?;

    for unit in units {
        unit_stmt.execute((
            division_id,
            unit.unit_id,
            &unit.slug,
            unit.sefer_id,
            unit.order,
            &unit.heading,
            unit.closing_break,
        ))?;

        for (range_index, range) in unit.ranges.iter().enumerate() {
            insert_range(
                &mut range_stmt,
                division_id,
                unit.unit_id,
                range_index as i32,
                None,
                None,
                None,
                range,
            )?;
        }
        for (aux_ordinal, aux) in unit.auxiliary_readings.iter().enumerate() {
            for (range_index, range) in aux.ranges.iter().enumerate() {
                insert_range(
                    &mut range_stmt,
                    division_id,
                    unit.unit_id,
                    range_index as i32,
                    Some(aux_ordinal as i32),
                    Some(&aux.id),
                    Some(&aux.label),
                    range,
                )?;
            }
        }
    }

    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn insert_range(
    stmt: &mut rusqlite::Statement,
    division_id: &str,
    unit_id: i32,
    range_index: i32,
    auxiliary_ordinal: Option<i32>,
    auxiliary_id: Option<&str>,
    auxiliary_label: Option<&str>,
    range: &ScriptureRange,
) -> Result<()> {
    stmt.execute((
        division_id,
        unit_id,
        range_index,
        auxiliary_ordinal,
        auxiliary_id,
        auxiliary_label,
        range.start.perek_id,
        range.start.pasuk,
        range.start.segment_index,
        range.end.perek_id,
        range.end.pasuk,
        range.end.segment_index,
    ))?;
    Ok(())
}

// ===== פרשה על הפרק — the synagogue Torah parasha division =====
//
// Unlike מסורה (derived from corpus break markers), the weekly
// parashiot come from a curated source table shared verbatim with the
// website: web/bible-on-site/src/data/parasha/parasha-division.json.
// This module resolves that table's (sefer, printed perek, pasuk)
// references to canonical perekId coordinates — the exact resolution
// parasha-units.ts performs at module load — so the SQLite export and
// the website stay in parity.

/// Source-table mirror of parasha-division.json. Only the fields the
/// export needs are modeled; `occasions` are special-day tiqqun readings
/// rather than units of the weekly parasha division.
#[derive(Debug, serde::Deserialize)]
pub struct ParashaDivisionSource {
    #[serde(rename = "rootPath")]
    pub root_path: String,
    #[serde(rename = "menuLabel")]
    pub menu_label: String,
    pub customs: HashMap<String, String>,
    pub units: Vec<ParashaSourceUnit>,
    #[serde(default)]
    pub occasions: Vec<ParashaOccasionSource>,
}

/// Special-day metadata curated in parasha-division.json.
#[derive(Debug, serde::Deserialize)]
pub struct ParashaOccasionSource {
    pub name: String,
    pub slug: String,
    pub group: String,
    #[serde(rename = "withWeeklyParasha", default)]
    pub with_weekly_parasha: bool,
    #[serde(default)]
    pub haftarot: Vec<SourceHaftara>,
    #[serde(default)]
    pub notes: Vec<String>,
}

#[derive(Debug, serde::Deserialize)]
pub struct ParashaSourceUnit {
    pub name: String,
    /// Canonical public URL slug — plain unpointed Hebrew, ASCII
    /// hyphens (issue #2738). Read verbatim: the website's
    /// parasha-slugs.ts validates it against the name.
    pub slug: String,
    /// Researched lexical variants; the website resolves/redirects
    /// them — export parity only needs the canonical slug.
    #[serde(default)]
    pub aliases: Vec<String>,
    pub sefer: String,
    pub start: SourceVerse,
    pub end: SourceVerse,
    #[serde(default)]
    pub haftarot: Vec<SourceHaftara>,
}

#[derive(Debug, Clone, serde::Deserialize)]
pub struct SourceVerse {
    pub perek: i32,
    pub pasuk: i32,
}

#[derive(Debug, serde::Deserialize)]
pub struct SourceRange {
    pub sefer: String,
    pub additional: Option<String>,
    pub start: SourceVerse,
    pub end: SourceVerse,
}

#[derive(Debug, serde::Deserialize)]
pub struct SourceHaftara {
    pub customs: Vec<String>,
    pub ranges: Vec<SourceRange>,
    pub note: Option<String>,
}

/// The (perek_from, perek_to) span of a sefer part named in the source
/// table — the sefer itself or one additional (מלכים א etc.).
fn sefer_part_range(
    sefarim: &[Sefer],
    sefer_name: &str,
    additional: Option<&str>,
) -> Result<(i32, i32)> {
    let sefer = sefarim
        .iter()
        .find(|s| s.name == sefer_name)
        .ok_or_else(|| anyhow::anyhow!("parasha data: unknown sefer \"{sefer_name}\""))?;
    match additional {
        None => {
            if sefer.additionals.is_some() {
                bail!(
                    "parasha data: \"{sefer_name}\" is split into additionals; \"additional\" is required"
                );
            }
            Ok((sefer.perek_from, sefer.perek_to))
        }
        Some(letter) => {
            let part = sefer
                .additionals
                .as_ref()
                .ok_or_else(|| {
                    anyhow::anyhow!("parasha data: \"{sefer_name}\" has no additional \"{letter}\"")
                })?
                .iter()
                .find(|a| a.letter == letter)
                .ok_or_else(|| {
                    anyhow::anyhow!("parasha data: \"{sefer_name}\" has no additional \"{letter}\"")
                })?;
            Ok((part.perek_from, part.perek_to))
        }
    }
}

/// Canonical pasuk count of a perek id, resolved over sefer parts.
fn parasha_pasuk_count(sefarim: &[Sefer], perek_id: i32) -> Result<i32> {
    for sefer in sefarim {
        for part in sefer_perakim_parts(sefer) {
            if perek_id >= part.perek_from && perek_id <= part.perek_to {
                return Ok(part.perakim[(perek_id - part.perek_from) as usize]
                    .pesukim
                    .len() as i32);
            }
        }
    }
    bail!("parasha data: unknown perekId {perek_id}");
}

/// Resolve one printed reference to canonical coordinates — port of the
/// website's resolveVerse, including its bounds validation.
fn resolve_parasha_verse(
    sefarim: &[Sefer],
    range: &SourceRange,
    verse: &SourceVerse,
) -> Result<Coordinate> {
    let (perek_from, perek_to) =
        sefer_part_range(sefarim, &range.sefer, range.additional.as_deref())?;
    let perek_id = perek_from + verse.perek - 1;
    let display = format!(
        "{}{} {}",
        range.sefer,
        range
            .additional
            .as_ref()
            .map(|a| format!(" {a}"))
            .unwrap_or_default(),
        verse.perek,
    );
    if perek_id > perek_to {
        bail!(
            "parasha data: {display} exceeds {}'s perek count",
            range.sefer
        );
    }
    let pasuk_count = parasha_pasuk_count(sefarim, perek_id)?;
    if verse.pasuk < 1 || verse.pasuk > pasuk_count {
        bail!(
            "parasha data: {display}:{} is outside the canonical {pasuk_count} pesukim",
            verse.pasuk
        );
    }
    Ok(Coordinate {
        perek_id,
        pasuk: verse.pasuk,
        segment_index: None,
    })
}

fn resolve_parasha_range(sefarim: &[Sefer], range: &SourceRange) -> Result<ScriptureRange> {
    let resolved = ScriptureRange {
        start: resolve_parasha_verse(sefarim, range, &range.start)?,
        end: resolve_parasha_verse(sefarim, range, &range.end)?,
    };
    // Backwards ranges are impossible endpoints, not reading order —
    // ordered multi-range lists stay untouched (jumps are legal).
    if resolved.start.perek_id > resolved.end.perek_id
        || (resolved.start.perek_id == resolved.end.perek_id
            && resolved.start.pasuk > resolved.end.pasuk)
    {
        bail!(
            "parasha data: backwards range in {} {}:{} - {}:{}",
            range.sefer,
            range.start.perek,
            range.start.pasuk,
            range.end.perek,
            range.end.pasuk,
        );
    }
    Ok(resolved)
}

/// Port of the website's haftaraId: `haftara-{customs-joined}`.
fn haftara_id(customs: &[String]) -> String {
    format!("haftara-{}", customs.join("-"))
}

/// Port of the website's haftaraLabel: custom labels with a Hebrew
/// conjunction before the last ("ספרדים ותימנים").
fn haftara_label(customs: &[String], labels: &HashMap<String, String>) -> String {
    let names: Vec<String> = customs
        .iter()
        .map(|custom| {
            labels
                .get(custom)
                .cloned()
                .unwrap_or_else(|| custom.clone())
        })
        .collect();
    match names.len() {
        0 => String::new(),
        1 => names[0].clone(),
        2 => format!("{} ו{}", names[0], names[1]),
        n => format!("{} ו{}", names[..n - 1].join(", "), names[n - 1]),
    }
}

/// Resolve the parasha source table into contract units — port of
/// parasha-units.ts `deriveUnits`: positional unit ids, per-sefer order,
/// the parasha name as heading, one primary Torah range, and every
/// Haftarah custom as an ordered auxiliary reading.
pub fn derive_parasha_units(
    source: &ParashaDivisionSource,
    sefarim: &[Sefer],
) -> Result<Vec<ReadingUnit>> {
    let mut units = Vec::with_capacity(source.units.len());
    let mut order_by_sefer: HashMap<&str, i32> = HashMap::new();

    for (index, parasha) in source.units.iter().enumerate() {
        let order = order_by_sefer.entry(parasha.sefer.as_str()).or_insert(0);
        *order += 1;
        let order = *order;

        let primary_range = resolve_parasha_range(
            sefarim,
            &SourceRange {
                sefer: parasha.sefer.clone(),
                additional: None,
                start: SourceVerse {
                    perek: parasha.start.perek,
                    pasuk: parasha.start.pasuk,
                },
                end: SourceVerse {
                    perek: parasha.end.perek,
                    pasuk: parasha.end.pasuk,
                },
            },
        )?;

        let mut auxiliary_readings = Vec::with_capacity(parasha.haftarot.len());
        for haftara in &parasha.haftarot {
            let ranges = haftara
                .ranges
                .iter()
                .map(|range| resolve_parasha_range(sefarim, range))
                .collect::<Result<Vec<_>>>()?;
            auxiliary_readings.push(AuxiliaryReading {
                id: haftara_id(&haftara.customs),
                label: haftara_label(&haftara.customs, &source.customs),
                ranges,
            });
        }

        let sefer_id = sefarim
            .iter()
            .position(|s| s.name == parasha.sefer)
            .ok_or_else(|| anyhow::anyhow!("parasha data: unknown sefer \"{}\"", parasha.sefer))?
            as i32
            + 1;

        if parasha.slug.is_empty() || parasha.slug.contains([' ', '־']) {
            bail!(
                "parasha data: unit {} slug \"{}\" is not hyphen-joined Hebrew",
                index + 1,
                parasha.slug
            );
        }
        let unit_id = index as i32 + 1;
        units.push(ReadingUnit {
            unit_id,
            slug: parasha.slug.clone(),
            sefer_id,
            order,
            heading: parasha.name.clone(),
            ranges: vec![primary_range],
            auxiliary_readings,
            closing_break: None,
        });
    }
    Ok(units)
}

/// Path of the shared source table the website also consumes.
pub fn parasha_division_path() -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../web/bible-on-site/src/data/parasha/parasha-division.json")
}

/// Load and parse the shared parasha source table.
pub fn load_parasha_division() -> Result<ParashaDivisionSource> {
    let path = parasha_division_path();
    let json = std::fs::read_to_string(&path)
        .with_context(|| format!("Failed to read parasha division {}", path.display()))?;
    serde_json::from_str(&json)
        .with_context(|| format!("Failed to parse parasha division {}", path.display()))
}

/// Insert the פרשה division row plus all 54 units, their Torah ranges,
/// and every ordered Haftarah auxiliary range.
pub fn insert_parasha_reading_units(tx: &Transaction, sefarim: &[Sefer]) -> Result<()> {
    let source = load_parasha_division()?;
    tx.execute(
        "INSERT INTO tanah_reading_division (id, contract_version, root_path, menu_label)
         VALUES (?1, ?2, ?3, ?4)",
        (
            PARASHA_DIVISION_ID,
            READING_CONTRACT_VERSION,
            &source.root_path,
            &source.menu_label,
        ),
    )?;

    // The parasha division is defined over the five Torah sefarim only.
    // A corpus that carries none of them (a fixture or a partial
    // export) still gets the division row — for a stable schema — but
    // no units. When any Torah sefer is present, resolution stays
    // strict: impossible references fail the export.
    if !source
        .units
        .iter()
        .any(|unit| sefarim.iter().any(|sefer| sefer.name == unit.sefer))
    {
        return Ok(());
    }

    let units = derive_parasha_units(&source, sefarim)?;
    insert_units(tx, PARASHA_DIVISION_ID, &units)
}

// --------------------------------------------------------------------
// Aliyah boundaries (#2519) — reading contexts, named schemes, and the
// per-(reading, scheme) boundary rows. The curated table is
// web/bible-on-site/src/data/parasha/parasha-aliyot.json, imported from
// hebcal-leyning by devops/import-parasha-aliyot.mjs — same shared-source
// shape as parasha-division.json so all consumers resolve identical data.
// --------------------------------------------------------------------

/// Source-table mirror of parasha-aliyot.json (fields the export needs).
#[derive(Debug, serde::Deserialize)]
pub struct ParashaAliyotSource {
    pub provenance: AliyahProvenanceSource,
    pub schemes: Vec<AliyahSchemeSource>,
    pub readings: Vec<AliyahReadingSource>,
    #[serde(default)]
    pub occasions: Vec<OccasionAliyotReadingSource>,
}

#[derive(Debug, serde::Deserialize)]
pub struct AliyahProvenanceSource {
    pub name: String,
    pub repository: String,
    pub license: String,
    pub commit: String,
    pub retrieved: String,
}

#[derive(Debug, serde::Deserialize)]
pub struct AliyahSchemeSource {
    pub id: String,
    pub label: String,
    pub description: String,
}

#[derive(Debug, serde::Deserialize)]
pub struct AliyahReadingSource {
    pub id: String,
    /// Constituent parasha names in reading order (1 standalone, 2 joined).
    pub units: Vec<String>,
    pub sefer: String,
    /// Where the context applies (e.g. חוץ לארץ-only joins); absent = everywhere.
    pub applicability: Option<String>,
    pub schemes: HashMap<String, Vec<AliyahBoundarySource>>,
}

#[derive(Debug, serde::Deserialize)]
pub struct AliyahBoundarySource {
    pub ordinal: i32,
    pub role: String,
    pub label: String,
    pub start: SourceVerse,
    pub end: SourceVerse,
    /// Documented alternative divisions of this aliyah (different
    /// minhag boundaries for the same stretch); each carries the
    /// alternative's own start/end plus optional custom and source.
    pub alternatives: Option<Vec<AliyahAlternativeSource>>,
}

#[derive(Debug, serde::Deserialize)]
pub struct AliyahAlternativeSource {
    pub start: SourceVerse,
    pub end: SourceVerse,
    pub custom: Option<String>,
    pub source: Option<String>,
}

/// Torah-reading divisions curated for one special-day slug.
#[derive(Debug, serde::Deserialize)]
pub struct OccasionAliyotReadingSource {
    pub slug: String,
    #[serde(default)]
    pub divisions: Vec<OccasionDivisionSource>,
}

/// One documented division of a special day's Torah reading.
#[derive(Debug, serde::Deserialize)]
pub struct OccasionDivisionSource {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub customs: Vec<String>,
    pub source: String,
    #[serde(default)]
    pub aliyot: Vec<OccasionAliyahSource>,
}

/// One special-day aliyah. `scroll` is the authored 1-based opening in the
/// source table; clients resolve cross-division scroll use at render time.
#[derive(Debug, serde::Deserialize)]
pub struct OccasionAliyahSource {
    pub ordinal: i32,
    pub role: String,
    pub label: String,
    pub scroll: i32,
    #[serde(flatten)]
    pub range: SourceRange,
}

/// Path of the shared aliyah source table the website also consumes.
pub fn parasha_aliyot_path() -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../web/bible-on-site/src/data/parasha/parasha-aliyot.json")
}

/// Load and parse the shared aliyah source table.
pub fn load_parasha_aliyot() -> Result<ParashaAliyotSource> {
    let path = parasha_aliyot_path();
    let json = std::fs::read_to_string(&path)
        .with_context(|| format!("Failed to read parasha aliyot {}", path.display()))?;
    serde_json::from_str(&json)
        .with_context(|| format!("Failed to parse parasha aliyot {}", path.display()))
}

/// Insert aliyah schemes, reading contexts, their ordered constituent
/// units, and every resolved boundary row. Skips silently when the
/// corpus carries no parasha units (fixture/partial exports) — the same
/// degradation rule as insert_parasha_reading_units — but any present
/// Torah sefer resolves strictly.
pub fn insert_parasha_aliyot(tx: &Transaction, sefarim: &[Sefer]) -> Result<()> {
    let source = load_parasha_aliyot()?;
    if source.readings.is_empty() {
        return Ok(());
    }
    let division = load_parasha_division()?;
    if !division
        .units
        .iter()
        .any(|unit| sefarim.iter().any(|sefer| sefer.name == unit.sefer))
    {
        return Ok(());
    }

    tx.execute(
        "INSERT INTO tanah_parasha_aliyah_source
           (id, name, repository, license, upstream_commit, retrieved)
         VALUES (1, ?1, ?2, ?3, ?4, ?5)",
        (
            &source.provenance.name,
            &source.provenance.repository,
            &source.provenance.license,
            &source.provenance.commit,
            &source.provenance.retrieved,
        ),
    )?;

    let mut scheme_stmt = tx.prepare(
        "INSERT INTO tanah_parasha_aliyah_scheme (id, label, description, scheme_order)
         VALUES (?1, ?2, ?3, ?4)",
    )?;
    let mut reading_stmt = tx.prepare(
        "INSERT INTO tanah_parasha_reading (id, kind, sefer_id, applicability)
         VALUES (?1, ?2, ?3, ?4)",
    )?;
    let mut reading_unit_stmt = tx.prepare(
        "INSERT INTO tanah_parasha_reading_unit
           (reading_id, unit_position, division_id, unit_id)
         VALUES (?1, ?2, ?3, ?4)",
    )?;
    let mut aliyah_stmt = tx.prepare(
        "INSERT INTO tanah_parasha_aliyah
           (reading_id, scheme_id, ordinal, role, label,
            start_perek_id, start_pasuk, end_perek_id, end_pasuk)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
    )?;
    let mut alternative_stmt = tx.prepare(
        "INSERT INTO tanah_parasha_aliyah_alternative
           (reading_id, scheme_id, ordinal, alternative,
            start_perek_id, start_pasuk, end_perek_id, end_pasuk,
            custom, source)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
    )?;

    for (index, scheme) in source.schemes.iter().enumerate() {
        scheme_stmt.execute((
            &scheme.id,
            &scheme.label,
            &scheme.description,
            index as i32 + 1,
        ))?;
    }

    // unit_id (positional, 1-based) by parasha name — the join key into
    // tanah_reading_unit rows just emitted.
    let unit_id_by_name: HashMap<&str, i32> = division
        .units
        .iter()
        .enumerate()
        .map(|(index, unit)| (unit.name.as_str(), index as i32 + 1))
        .collect();

    for reading in &source.readings {
        let sefer_id = sefarim
            .iter()
            .position(|s| s.name == reading.sefer)
            .ok_or_else(|| anyhow::anyhow!("aliyah data: unknown sefer \"{}\"", reading.sefer))?
            as i32
            + 1;
        let kind = if reading.units.len() > 1 {
            "joined"
        } else {
            "standalone"
        };
        reading_stmt.execute((&reading.id, kind, sefer_id, &reading.applicability))?;
        for (position, name) in reading.units.iter().enumerate() {
            let unit_id = unit_id_by_name.get(name.as_str()).ok_or_else(|| {
                anyhow::anyhow!(
                    "aliyah data: {} references unknown parasha \"{name}\"",
                    reading.id
                )
            })?;
            reading_unit_stmt.execute((
                &reading.id,
                position as i32 + 1,
                PARASHA_DIVISION_ID,
                unit_id,
            ))?;
        }
        for (scheme_id, boundaries) in &reading.schemes {
            for boundary in boundaries {
                let range = resolve_parasha_range(
                    sefarim,
                    &SourceRange {
                        sefer: reading.sefer.clone(),
                        additional: None,
                        start: SourceVerse {
                            perek: boundary.start.perek,
                            pasuk: boundary.start.pasuk,
                        },
                        end: SourceVerse {
                            perek: boundary.end.perek,
                            pasuk: boundary.end.pasuk,
                        },
                    },
                )
                .with_context(|| {
                    format!(
                        "aliyah data: {}/{} boundary {}",
                        reading.id, scheme_id, boundary.ordinal
                    )
                })?;
                aliyah_stmt.execute((
                    &reading.id,
                    scheme_id,
                    boundary.ordinal,
                    &boundary.role,
                    &boundary.label,
                    range.start.perek_id,
                    range.start.pasuk,
                    range.end.perek_id,
                    range.end.pasuk,
                ))?;
                for (alternative_index, alternative) in boundary
                    .alternatives
                    .as_deref()
                    .unwrap_or_default()
                    .iter()
                    .enumerate()
                {
                    let alternative_range = resolve_parasha_range(
                        sefarim,
                        &SourceRange {
                            sefer: reading.sefer.clone(),
                            additional: None,
                            start: alternative.start.clone(),
                            end: alternative.end.clone(),
                        },
                    )
                    .with_context(|| {
                        format!(
                            "aliyah data: {}/{} boundary {} alternative {}",
                            reading.id,
                            scheme_id,
                            boundary.ordinal,
                            alternative_index + 1
                        )
                    })?;
                    alternative_stmt.execute((
                        &reading.id,
                        scheme_id,
                        boundary.ordinal,
                        alternative_index as i32 + 1,
                        alternative_range.start.perek_id,
                        alternative_range.start.pasuk,
                        alternative_range.end.perek_id,
                        alternative_range.end.pasuk,
                        &alternative.custom,
                        &alternative.source,
                    ))?;
                }
            }
        }
    }
    Ok(())
}

/// Insert the curated special-day occasions, their Haftarah variants, and
/// every Torah-reading division/aliyah. Occasions are not reading units:
/// they have no ordinal unit identity, but they share the same canonical
/// coordinate resolution so the Android tiqqun reader consumes exactly the
/// data the website renders.
pub fn insert_parasha_occasions(tx: &Transaction, sefarim: &[Sefer]) -> Result<()> {
    let division_source = load_parasha_division()?;
    if division_source.occasions.is_empty() {
        return Ok(());
    }
    if !division_source
        .units
        .iter()
        .any(|unit| sefarim.iter().any(|sefer| sefer.name == unit.sefer))
    {
        return Ok(());
    }
    let aliyot_source = load_parasha_aliyot()?;
    let readings_by_slug: HashMap<&str, &OccasionAliyotReadingSource> = aliyot_source
        .occasions
        .iter()
        .map(|reading| (reading.slug.as_str(), reading))
        .collect();

    let mut occasion_stmt = tx.prepare(
        "INSERT INTO tanah_parasha_occasion
           (slug, occasion_order, name, group_name, with_weekly_parasha)
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )?;
    let mut note_stmt = tx.prepare(
        "INSERT INTO tanah_parasha_occasion_note (slug, note_index, note)
         VALUES (?1, ?2, ?3)",
    )?;
    let mut haftarah_stmt = tx.prepare(
        "INSERT INTO tanah_parasha_occasion_haftarah
           (slug, auxiliary_ordinal, auxiliary_id, auxiliary_label, range_index,
            start_perek_id, start_pasuk, end_perek_id, end_pasuk, note)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
    )?;
    let mut division_stmt = tx.prepare(
        "INSERT INTO tanah_parasha_occasion_division
           (slug, division_id, division_order, label, source)
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )?;
    let mut custom_stmt = tx.prepare(
        "INSERT INTO tanah_parasha_occasion_division_custom
           (slug, division_id, custom_order, custom)
         VALUES (?1, ?2, ?3, ?4)",
    )?;
    let mut aliyah_stmt = tx.prepare(
        "INSERT INTO tanah_parasha_occasion_aliyah
           (slug, division_id, ordinal, role, label, scroll,
            start_perek_id, start_pasuk, end_perek_id, end_pasuk)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
    )?;

    for (occasion_index, occasion) in division_source.occasions.iter().enumerate() {
        occasion_stmt.execute((
            &occasion.slug,
            occasion_index as i32 + 1,
            &occasion.name,
            &occasion.group,
            occasion.with_weekly_parasha as i32,
        ))?;
        for (note_index, note) in occasion.notes.iter().enumerate() {
            note_stmt.execute((&occasion.slug, note_index as i32 + 1, note))?;
        }
        for (auxiliary_ordinal, haftara) in occasion.haftarot.iter().enumerate() {
            let auxiliary_id = haftara_id(&haftara.customs);
            let auxiliary_label = haftara_label(&haftara.customs, &division_source.customs);
            for (range_index, source_range) in haftara.ranges.iter().enumerate() {
                let range = resolve_parasha_range(sefarim, source_range).with_context(|| {
                    format!(
                        "occasion data: {} haftarah {} range {}",
                        occasion.slug,
                        auxiliary_ordinal + 1,
                        range_index + 1
                    )
                })?;
                haftarah_stmt.execute((
                    &occasion.slug,
                    auxiliary_ordinal as i32,
                    &auxiliary_id,
                    &auxiliary_label,
                    range_index as i32,
                    range.start.perek_id,
                    range.start.pasuk,
                    range.end.perek_id,
                    range.end.pasuk,
                    &haftara.note,
                ))?;
            }
        }

        let Some(reading) = readings_by_slug.get(occasion.slug.as_str()) else {
            continue;
        };
        for (division_index, division) in reading.divisions.iter().enumerate() {
            division_stmt.execute((
                &occasion.slug,
                &division.id,
                division_index as i32 + 1,
                &division.label,
                &division.source,
            ))?;
            for (custom_order, custom) in division.customs.iter().enumerate() {
                custom_stmt.execute((
                    &occasion.slug,
                    &division.id,
                    custom_order as i32 + 1,
                    custom,
                ))?;
            }
            for aliyah in &division.aliyot {
                let range = resolve_parasha_range(sefarim, &aliyah.range).with_context(|| {
                    format!(
                        "occasion data: {}/{} aliyah {}",
                        occasion.slug, division.id, aliyah.ordinal
                    )
                })?;
                aliyah_stmt.execute((
                    &occasion.slug,
                    &division.id,
                    aliyah.ordinal,
                    &aliyah.role,
                    &aliyah.label,
                    aliyah.scroll,
                    range.start.perek_id,
                    range.start.pasuk,
                    range.end.perek_id,
                    range.end.pasuk,
                ))?;
            }
        }
    }
    Ok(())
}

// --------------------------------------------------------------------
// Torah-scroll layout (#4601) — the common 245-column, 42-row Sefer
// Torah as a coordinate layer over the same canonical corpus. Like the
// website and native readers, the export consumes the shared
// torah-scroll-layout.json verbatim; unmodified scroll letters stay in
// the corpus and only spelling/special-letter exceptions become rows.
// --------------------------------------------------------------------

const TORAH_SCROLL_FORMAT_VERSION: i32 = 1;
const TORAH_SCROLL_COLUMNS: usize = 245;
const TORAH_SCROLL_ROWS_PER_COLUMN: usize = 42;
const TORAH_SCROLL_OPEN_SECTIONS: usize = 290;
const TORAH_SCROLL_CLOSED_SECTIONS: usize = 379;
const TORAH_SCROLL_LETTER_COUNTS: [(&str, usize); 5] = [
    ("בראשית", 78_064),
    ("שמות", 63_529),
    ("ויקרא", 44_790),
    ("במדבר", 63_530),
    ("דברים", 54_892),
];
const TORAH_SCROLL_COLUMN_OPENING_EXCEPTIONS: [(i32, &str); 6] = [
    (1, "בראשית"),
    (59, "יהודה"),
    (78, "הבאים"),
    (102, "שמר"),
    (132, "שני"),
    (184, "מה"),
];

/// Source-table mirror of torah-scroll-layout.json.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct TorahScrollLayoutSource {
    pub version: i32,
    pub provenance: TorahScrollProvenanceSource,
    #[serde(rename = "rowsPerColumn")]
    pub rows_per_column: i32,
    pub spelling: BTreeMap<String, String>,
    #[serde(rename = "specialLetters")]
    pub special_letters: BTreeMap<String, TorahScrollSpecialLetterSource>,
    pub columns: Vec<Vec<String>>,
}

#[derive(Debug, Clone, serde::Deserialize)]
pub struct TorahScrollProvenanceSource {
    pub name: String,
    pub repository: String,
    pub license: String,
    pub copyright: String,
    pub commit: String,
    pub retrieved: String,
}

#[derive(Debug, Clone, serde::Deserialize)]
pub struct TorahScrollSpecialLetterSource {
    pub letter: i32,
    pub form: String,
}

/// A canonical segment coordinate, mandatory in the scroll layout.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
struct TorahScrollCoordinate {
    perek_id: i32,
    pasuk: i32,
    segment_index: i32,
}

impl TorahScrollCoordinate {
    fn key(self) -> (i32, i32, i32) {
        (self.perek_id, self.pasuk, self.segment_index)
    }
}

impl std::fmt::Display for TorahScrollCoordinate {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            formatter,
            "{}:{}:{}",
            self.perek_id, self.pasuk, self.segment_index
        )
    }
}

fn parse_torah_scroll_coordinate(text: &str, context: &str) -> Result<TorahScrollCoordinate> {
    let parts: Vec<&str> = text.split(':').collect();
    if parts.len() != 3 {
        bail!("torah scroll layout: bad coordinate \"{text}\" in {context}");
    }
    let mut numbers = [0i32; 3];
    for (index, part) in parts.iter().enumerate() {
        numbers[index] = part.parse::<i32>().with_context(|| {
            format!("torah scroll layout: non-numeric coordinate \"{text}\" in {context}")
        })?;
    }
    let coordinate = TorahScrollCoordinate {
        perek_id: numbers[0],
        pasuk: numbers[1],
        segment_index: numbers[2],
    };
    if coordinate.perek_id < 1 || coordinate.pasuk < 1 || coordinate.segment_index < 0 {
        bail!("torah scroll layout: impossible coordinate {coordinate} in {context}");
    }
    Ok(coordinate)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TorahScrollSeparator {
    Stuma,
    Song,
}

impl TorahScrollSeparator {
    fn as_str(self) -> &'static str {
        match self {
            Self::Stuma => "stuma",
            Self::Song => "song",
        }
    }
}

#[derive(Debug)]
struct TorahScrollBlock {
    first: TorahScrollCoordinate,
    last: TorahScrollCoordinate,
    /// The space after this block; None after the row's final block.
    separator: Option<TorahScrollSeparator>,
}

#[derive(Debug)]
struct TorahScrollRow {
    column_number: i32,
    row_number: i32,
    ends_open_section: bool,
    blocks: Vec<TorahScrollBlock>,
}

fn parse_torah_scroll_block(
    text: &str,
    separator: Option<TorahScrollSeparator>,
    context: &str,
) -> Result<TorahScrollBlock> {
    let parts: Vec<&str> = text.split('-').collect();
    if parts.len() != 2 || parts.iter().any(|part| part.is_empty()) {
        bail!("torah scroll layout: bad block \"{text}\" in {context}");
    }
    let first = parse_torah_scroll_coordinate(parts[0], context)?;
    let last = parse_torah_scroll_coordinate(parts[1], context)?;
    if first > last {
        bail!("torah scroll layout: backwards block \"{text}\" in {context}");
    }
    Ok(TorahScrollBlock {
        first,
        last,
        separator,
    })
}

fn parse_torah_scroll_row(
    source: &str,
    column_number: i32,
    row_number: i32,
) -> Result<TorahScrollRow> {
    let context = format!("column {column_number} row {row_number}");
    let ends_open_section = source.ends_with('.');
    let body = source.strip_suffix('.').unwrap_or(source);
    if body.contains('.') {
        bail!("torah scroll layout: misplaced open-section marker in {context}");
    }
    if body.is_empty() {
        if source.is_empty() {
            return Ok(TorahScrollRow {
                column_number,
                row_number,
                ends_open_section,
                blocks: Vec::new(),
            });
        }
        bail!("torah scroll layout: open-section marker without words in {context}");
    }

    let mut blocks = Vec::new();
    let mut block_start = 0usize;
    for (index, character) in body.char_indices() {
        let separator = match character {
            '|' => TorahScrollSeparator::Stuma,
            '/' => TorahScrollSeparator::Song,
            _ => continue,
        };
        let block_text = &body[block_start..index];
        if block_text.is_empty() {
            bail!("torah scroll layout: empty block in {context}");
        }
        blocks.push(parse_torah_scroll_block(
            block_text,
            Some(separator),
            &context,
        )?);
        block_start = index + 1;
    }
    let block_text = &body[block_start..];
    if block_text.is_empty() {
        bail!("torah scroll layout: trailing separator in {context}");
    }
    blocks.push(parse_torah_scroll_block(block_text, None, &context)?);

    Ok(TorahScrollRow {
        column_number,
        row_number,
        ends_open_section,
        blocks,
    })
}

fn parse_torah_scroll_rows(layout: &TorahScrollLayoutSource) -> Result<Vec<TorahScrollRow>> {
    if layout.version != TORAH_SCROLL_FORMAT_VERSION {
        bail!(
            "torah scroll layout: unsupported format version {} (expected {TORAH_SCROLL_FORMAT_VERSION})",
            layout.version
        );
    }
    if layout.rows_per_column as usize != TORAH_SCROLL_ROWS_PER_COLUMN {
        bail!(
            "torah scroll layout: {} rows per column (expected {TORAH_SCROLL_ROWS_PER_COLUMN})",
            layout.rows_per_column
        );
    }
    if layout.columns.len() != TORAH_SCROLL_COLUMNS {
        bail!(
            "torah scroll layout: {} columns (expected {TORAH_SCROLL_COLUMNS})",
            layout.columns.len()
        );
    }

    let mut rows = Vec::with_capacity(TORAH_SCROLL_COLUMNS * TORAH_SCROLL_ROWS_PER_COLUMN);
    for (column_index, column) in layout.columns.iter().enumerate() {
        let column_number = column_index as i32 + 1;
        if column.len() != TORAH_SCROLL_ROWS_PER_COLUMN {
            bail!(
                "torah scroll layout: column {column_number} has {} rows (expected {TORAH_SCROLL_ROWS_PER_COLUMN})",
                column.len()
            );
        }
        for (row_index, source) in column.iter().enumerate() {
            rows.push(parse_torah_scroll_row(
                source,
                column_number,
                row_index as i32 + 1,
            )?);
        }
    }
    Ok(rows)
}

/// One written word in canonical corpus order. A qri paired with its
/// ktiv, and letterless scribal signs such as the inverted nun, extend
/// the preceding written word instead of becoming separate words.
#[derive(Debug)]
struct CorpusScrollWord {
    sefer_name: String,
    perek_id: i32,
    pasuk: i32,
    first_segment_index: i32,
    last_segment_index: i32,
    /// Corpus consonants used when the layout has no spelling override.
    text: String,
}

impl CorpusScrollWord {
    fn first_coordinate(&self) -> TorahScrollCoordinate {
        TorahScrollCoordinate {
            perek_id: self.perek_id,
            pasuk: self.pasuk,
            segment_index: self.first_segment_index,
        }
    }

    fn last_coordinate(&self) -> TorahScrollCoordinate {
        TorahScrollCoordinate {
            perek_id: self.perek_id,
            pasuk: self.pasuk,
            segment_index: self.last_segment_index,
        }
    }
}

fn hebrew_scroll_letters(value: &str) -> String {
    value.chars().filter(|c| ('א'..='ת').contains(c)).collect()
}

fn extend_previous_scroll_word(
    words: &mut [CorpusScrollWord],
    perek_id: i32,
    pasuk: i32,
    segment_index: i32,
    reason: &str,
) -> Result<()> {
    let Some(word) = words.last_mut() else {
        bail!(
            "torah scroll corpus: {reason} at {perek_id}:{pasuk}:{segment_index} has no preceding word"
        );
    };
    if word.perek_id != perek_id || word.pasuk != pasuk {
        bail!(
            "torah scroll corpus: {reason} at {perek_id}:{pasuk}:{segment_index} is outside its word's pasuk"
        );
    }
    word.last_segment_index = segment_index;
    Ok(())
}

/// The Torah's written words in canonical order — the same derivation
/// devops/import-torah-scroll-layout.mjs uses for its offline check.
fn corpus_scroll_words(sefarim: &[Sefer]) -> Result<Vec<CorpusScrollWord>> {
    let mut words = Vec::new();
    for sefer in sefarim {
        if !TORAH_SCROLL_LETTER_COUNTS
            .iter()
            .any(|(name, _)| *name == sefer.name)
        {
            continue;
        }
        let Some(perakim) = &sefer.perakim else {
            bail!("torah scroll corpus: {} has no perakim list", sefer.name);
        };
        for (perek_index, perek) in perakim.iter().enumerate() {
            // The layout was authored against the contiguous global ids
            // derived from the Torah sefer spans. Require that invariant
            // instead of silently writing coordinates tanah_perek lacks.
            let perek_id = sefer.perek_from + perek_index as i32;
            if perek.perek_id != perek_id {
                bail!(
                    "torah scroll corpus: {} has perek id {} where {perek_id} is expected",
                    sefer.name,
                    perek.perek_id
                );
            }
            for (pasuk_index, pasuk) in perek.pesukim.iter().enumerate() {
                let pasuk_number = pasuk_index as i32 + 1;
                for (segment_index, segment) in pasuk.segments.iter().enumerate() {
                    let segment_index = segment_index as i32;
                    let segment_type = segment.segment_type.as_str();
                    if segment_type != "ktiv" && segment_type != "qri" {
                        continue;
                    }
                    if segment_type == "qri" && segment.ktiv_offset.is_some() {
                        extend_previous_scroll_word(
                            &mut words,
                            perek_id,
                            pasuk_number,
                            segment_index,
                            "paired qri",
                        )?;
                        continue;
                    }
                    let text = hebrew_scroll_letters(segment.value.as_deref().unwrap_or(""));
                    if text.is_empty() {
                        extend_previous_scroll_word(
                            &mut words,
                            perek_id,
                            pasuk_number,
                            segment_index,
                            "letterless scribal sign",
                        )?;
                        continue;
                    }
                    words.push(CorpusScrollWord {
                        sefer_name: sefer.name.clone(),
                        perek_id,
                        pasuk: pasuk_number,
                        first_segment_index: segment_index,
                        last_segment_index: segment_index,
                        text,
                    });
                }
            }
        }
    }
    Ok(words)
}

/// Repeat the layout's independent integrity checks before any row is
/// written: exact ordered word coverage, Rambam's section counts, the
/// 304,805-letter count by sefer, valid exception coordinates, and the
/// fixed column-opening vav rule.
fn verify_torah_scroll_layout(
    layout: &TorahScrollLayoutSource,
    rows: &[TorahScrollRow],
    words: &[CorpusScrollWord],
) -> Result<()> {
    let mut index_by_first = HashMap::with_capacity(words.len());
    let mut index_by_last = HashMap::with_capacity(words.len());
    for (index, word) in words.iter().enumerate() {
        if index_by_first
            .insert(word.first_coordinate().key(), index)
            .is_some()
        {
            bail!(
                "torah scroll corpus: duplicate word start {}",
                word.first_coordinate()
            );
        }
        if index_by_last
            .insert(word.last_coordinate().key(), index)
            .is_some()
        {
            bail!(
                "torah scroll corpus: duplicate word end {}",
                word.last_coordinate()
            );
        }
    }

    let mut next_word = 0usize;
    for row in rows {
        for block in &row.blocks {
            let context = format!("column {} row {}", row.column_number, row.row_number);
            if index_by_first.get(&block.first.key()).copied() != Some(next_word) {
                bail!(
                    "torah scroll layout: {context} has a gap or overlap at {}",
                    block.first
                );
            }
            let Some(end_index) = index_by_last.get(&block.last.key()).copied() else {
                bail!(
                    "torah scroll layout: {context} has bad row end {}",
                    block.last
                );
            };
            if end_index < next_word {
                bail!(
                    "torah scroll layout: {context} ends before it starts at {}",
                    block.last
                );
            }
            next_word = end_index + 1;
        }
    }
    if next_word != words.len() {
        bail!(
            "torah scroll layout: rows cover {next_word} of {} canonical words",
            words.len()
        );
    }

    let open_sections = rows.iter().filter(|row| row.ends_open_section).count();
    let closed_sections = rows
        .iter()
        .flat_map(|row| &row.blocks)
        .filter(|block| block.separator == Some(TorahScrollSeparator::Stuma))
        .count();
    if open_sections != TORAH_SCROLL_OPEN_SECTIONS
        || closed_sections != TORAH_SCROLL_CLOSED_SECTIONS
    {
        bail!(
            "torah scroll layout: {open_sections} open and {closed_sections} closed sections (expected {TORAH_SCROLL_OPEN_SECTIONS} and {TORAH_SCROLL_CLOSED_SECTIONS})"
        );
    }

    let mut spelling_by_coordinate = HashMap::with_capacity(layout.spelling.len());
    for (key, written) in &layout.spelling {
        let coordinate = parse_torah_scroll_coordinate(key, "spelling")?;
        if !index_by_first.contains_key(&coordinate.key()) {
            bail!("torah scroll layout: spelling for unknown word {key}");
        }
        spelling_by_coordinate.insert(coordinate.key(), written.as_str());
    }

    let mut letter_totals: HashMap<&str, usize> = HashMap::new();
    for word in words {
        let written = spelling_by_coordinate
            .get(&word.first_coordinate().key())
            .copied()
            .unwrap_or(word.text.as_str());
        *letter_totals.entry(word.sefer_name.as_str()).or_insert(0) += written.chars().count();
    }
    for (sefer_name, expected) in TORAH_SCROLL_LETTER_COUNTS {
        let actual = letter_totals.get(sefer_name).copied().unwrap_or(0);
        if actual != expected {
            bail!("torah scroll layout: {sefer_name} has {actual} letters (expected {expected})");
        }
    }

    for (key, special) in &layout.special_letters {
        let coordinate = parse_torah_scroll_coordinate(key, "special letters")?;
        let Some(word_index) = index_by_first.get(&coordinate.key()).copied() else {
            bail!("torah scroll layout: special letter in unknown word {key}");
        };
        if special.letter < 0 {
            bail!("torah scroll layout: negative special letter index in {key}");
        }
        if !matches!(special.form.as_str(), "large" | "small" | "broken") {
            bail!(
                "torah scroll layout: unknown special letter form \"{}\" in {key}",
                special.form
            );
        }
        let word = &words[word_index];
        let written = spelling_by_coordinate
            .get(&coordinate.key())
            .copied()
            .unwrap_or(word.text.as_str());
        if written.chars().count() <= special.letter as usize {
            bail!("torah scroll layout: special letter index out of range in {key}");
        }
    }

    for column_rows in rows.chunks(TORAH_SCROLL_ROWS_PER_COLUMN) {
        let column_number = column_rows
            .first()
            .map(|row| row.column_number)
            .unwrap_or_default();
        let Some(first_block) = column_rows.iter().flat_map(|row| &row.blocks).next() else {
            bail!("torah scroll layout: column {column_number} has no words");
        };
        // The coverage proof above already established that every block
        // starts at a canonical word start.
        let word = &words[index_by_first[&first_block.first.key()]];
        let written = spelling_by_coordinate
            .get(&first_block.first.key())
            .copied()
            .unwrap_or(word.text.as_str());
        if let Some((_, expected)) = TORAH_SCROLL_COLUMN_OPENING_EXCEPTIONS
            .iter()
            .find(|(column, _)| *column == column_number)
        {
            if written != *expected {
                bail!(
                    "torah scroll layout: column {column_number} opens with \"{written}\" (expected \"{expected}\")"
                );
            }
        } else if !written.starts_with('ו') {
            bail!("torah scroll layout: column {column_number} opens with \"{written}\", not ו");
        }
    }

    Ok(())
}

/// Path of the shared scroll-layout source table every client consumes.
pub fn torah_scroll_layout_path() -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../web/bible-on-site/src/data/parasha/torah-scroll-layout.json")
}

/// Load and parse a scroll-layout source table from an explicit path.
fn load_torah_scroll_layout_from(path: &Path) -> Result<TorahScrollLayoutSource> {
    let json = std::fs::read_to_string(path)
        .with_context(|| format!("Failed to read Torah scroll layout {}", path.display()))?;
    serde_json::from_str(&json)
        .with_context(|| format!("Failed to parse Torah scroll layout {}", path.display()))
}

/// Load and parse the shared scroll-layout source table.
pub fn load_torah_scroll_layout() -> Result<TorahScrollLayoutSource> {
    load_torah_scroll_layout_from(&torah_scroll_layout_path())
}

/// Insert the Torah-scroll rows, blocks, word exceptions, and provenance.
/// Fixture/partial corpora without any Torah sefer skip the layer, just
/// like the parasha boundary layers; once a Torah sefer is present the
/// full 245-column coverage proof is strict.
pub fn insert_torah_scroll_layout(tx: &Transaction, sefarim: &[Sefer]) -> Result<()> {
    if !sefarim.iter().any(|sefer| {
        TORAH_SCROLL_LETTER_COUNTS
            .iter()
            .any(|(name, _)| *name == sefer.name)
    }) {
        return Ok(());
    }

    let layout = load_torah_scroll_layout()?;
    let rows = parse_torah_scroll_rows(&layout)?;
    let words = corpus_scroll_words(sefarim)?;
    verify_torah_scroll_layout(&layout, &rows, &words)?;

    tx.execute(
        "INSERT INTO tanah_scroll_source
           (id, format_version, name, repository, license, copyright, upstream_commit, retrieved)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        (
            layout.version,
            &layout.provenance.name,
            &layout.provenance.repository,
            &layout.provenance.license,
            &layout.provenance.copyright,
            &layout.provenance.commit,
            &layout.provenance.retrieved,
        ),
    )?;

    let mut row_stmt = tx.prepare(
        "INSERT INTO tanah_scroll_row (column_number, row_number, ends_open_section)
         VALUES (?1, ?2, ?3)",
    )?;
    let mut block_stmt = tx.prepare(
        "INSERT INTO tanah_scroll_block
           (column_number, row_number, block_index, separator,
            first_perek_id, first_pasuk, first_segment_index,
            last_perek_id, last_pasuk, last_segment_index)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
    )?;
    for row in &rows {
        row_stmt.execute((
            row.column_number,
            row.row_number,
            row.ends_open_section as i32,
        ))?;
        for (block_index, block) in row.blocks.iter().enumerate() {
            block_stmt.execute((
                row.column_number,
                row.row_number,
                block_index as i32 + 1,
                block.separator.map(TorahScrollSeparator::as_str),
                block.first.perek_id,
                block.first.pasuk,
                block.first.segment_index,
                block.last.perek_id,
                block.last.pasuk,
                block.last.segment_index,
            ))?;
        }
    }

    let exception_keys: BTreeSet<&String> = layout
        .spelling
        .keys()
        .chain(layout.special_letters.keys())
        .collect();
    let mut word_stmt = tx.prepare(
        "INSERT INTO tanah_scroll_word
           (perek_id, pasuk, segment_index, written, special_letter_index, special_letter_form)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )?;
    for key in exception_keys {
        let coordinate = parse_torah_scroll_coordinate(key, "word exceptions")?;
        let special = layout.special_letters.get(key);
        word_stmt.execute((
            coordinate.perek_id,
            coordinate.pasuk,
            coordinate.segment_index,
            layout.spelling.get(key),
            special.map(|letter| letter.letter),
            special.map(|letter| letter.form.as_str()),
        ))?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{Additional, Pasuk, Segment};
    use rusqlite::Connection;
    use std::fs;
    use std::path::Path;

    fn text_segment() -> Segment {
        Segment {
            value: Some("word".to_string()),
            segment_type: "qri".to_string(),
            recording_time_frame: None,
            ktiv_offset: None,
            qri_offset: None,
        }
    }

    fn marker(segment_type: &str) -> Segment {
        Segment {
            value: None,
            segment_type: segment_type.to_string(),
            recording_time_frame: None,
            ktiv_offset: None,
            qri_offset: None,
        }
    }

    fn pasuk(segments: Vec<Segment>) -> Pasuk {
        Pasuk { segments }
    }

    fn text_pasuk() -> Pasuk {
        pasuk(vec![text_segment(), text_segment()])
    }

    fn perek(perek_id: i32, pesukim: Vec<Pasuk>) -> Perek {
        Perek {
            recitation: None,
            perek_id,
            header: format!("Header {perek_id}"),
            date: vec![],
            star_rise: vec![],
            pesukim,
        }
    }

    #[test]
    fn to_letters_matches_gematry_conventions() {
        let cases = [
            (1, "א"),
            (2, "ב"),
            (5, "ה"),
            (12, "יב"),
            (15, "טו"),
            (16, "טז"),
            (19, "יט"),
            (22, "כב"),
            (30, "ל"),
            (115, "קטו"),
            (116, "קטז"),
            (119, "קיט"),
            (150, "קנ"),
            (176, "קעו"),
            (400, "ת"),
            (500, "תק"),
            (760, "תשס"),
            (999, "תתקצט"),
            (1000, "תתר"),
        ];
        for (n, expected) in cases {
            assert_eq!(to_letters(n), expected, "to_letters({n})");
        }
    }

    /// Two-perakim corpus where a mid-pasuk marker splits a unit inside
    /// a pasuk and an end-of-perek marker opens the next perek.
    fn masora_sample_sefarim() -> Vec<Sefer> {
        vec![
            Sefer {
                id: "book-a".to_string(),
                name: "בראשית".to_string(),
                tanach_us_name: None,
                helek: "תורה".to_string(),
                pesukim_count: 5,
                perek_from: 1,
                perek_to: 2,
                additionals: None,
                perakim: Some(vec![
                    perek(
                        1,
                        vec![
                            // pasuk 1: text, mid-pasuk marker, more text
                            pasuk(vec![text_segment(), marker("stuma"), text_segment()]),
                            // pasuk 2: plain
                            text_pasuk(),
                            // pasuk 3: marker at the last segment
                            pasuk(vec![text_segment(), marker("ptuha")]),
                        ],
                    ),
                    perek(
                        2,
                        vec![
                            // pasuk 1: end-of-perek marker
                            pasuk(vec![text_segment(), marker("stuma")]),
                            // pasuk 2: trailing text (sefer-end unit)
                            text_pasuk(),
                        ],
                    ),
                ]),
            },
            // A sefer split into additionals: marker ending the last
            // pasuk of א opens the first perek of ב.
            Sefer {
                id: "book-b".to_string(),
                name: "שמואל".to_string(),
                tanach_us_name: None,
                helek: "נביאים".to_string(),
                pesukim_count: 4,
                perek_from: 3,
                perek_to: 4,
                additionals: Some(vec![
                    Additional {
                        letter: "א".to_string(),
                        name: "שמואל א".to_string(),
                        tanach_us_name: None,
                        helek: "נביאים".to_string(),
                        order: 1,
                        pesukim_count: 2,
                        perek_from: 3,
                        perek_to: 3,
                        perakim: vec![perek(
                            3,
                            vec![pasuk(vec![text_segment(), text_segment(), marker("ptuha")])],
                        )],
                    },
                    Additional {
                        letter: "ב".to_string(),
                        name: "שמואל ב".to_string(),
                        tanach_us_name: None,
                        helek: "נביאים".to_string(),
                        order: 2,
                        pesukim_count: 2,
                        perek_from: 4,
                        perek_to: 4,
                        perakim: vec![perek(4, vec![text_pasuk(), text_pasuk()])],
                    },
                ]),
                perakim: None,
            },
        ]
    }

    #[test]
    fn derive_masora_units_skips_sefarim_without_perakim_parts() {
        // A sefer carrying neither `perakim` nor `additionals` has no
        // perakim parts at all — the derive loop skips it entirely.
        let mut sefarim = masora_sample_sefarim();
        sefarim.push(Sefer {
            id: "empty".to_string(),
            name: "ריק".to_string(),
            tanach_us_name: None,
            helek: "כתובים".to_string(),
            pesukim_count: 0,
            perek_from: 5,
            perek_to: 4,
            additionals: None,
            perakim: None,
        });
        let units = derive_masora_units(&sefarim).unwrap();
        assert_eq!(units.len(), 6);
        assert!(units.iter().all(|unit| unit.sefer_id != 3));
    }

    #[test]
    fn derive_masora_units_maps_breaks_and_boundaries() {
        let units = derive_masora_units(&masora_sample_sefarim()).unwrap();
        // 4 units in בראשית + 2 units in שמואל.
        assert_eq!(units.len(), 6);

        // Unit 1: perek 1 pasuk 1, ends mid-pasuk at the stuma marker.
        assert_eq!(units[0].unit_id, 1);
        assert_eq!(units[0].sefer_id, 1);
        assert_eq!(units[0].order, 1);
        assert_eq!(units[0].closing_break, Some("stuma"));
        assert_eq!(
            units[0].ranges[0],
            ScriptureRange {
                start: Coordinate {
                    perek_id: 1,
                    pasuk: 1,
                    segment_index: None,
                },
                end: Coordinate {
                    perek_id: 1,
                    pasuk: 1,
                    segment_index: Some(1),
                },
            }
        );
        assert_eq!(units[0].heading, "בראשית פרשה א");

        // Unit 2: rest of pasuk 1 through the marker ending pasuk 3.
        assert_eq!(units[1].closing_break, Some("ptuha"));
        assert_eq!(
            units[1].ranges[0].start,
            Coordinate {
                perek_id: 1,
                pasuk: 1,
                segment_index: Some(2),
            }
        );
        assert_eq!(
            units[1].ranges[0].end,
            Coordinate {
                perek_id: 1,
                pasuk: 3,
                segment_index: Some(1),
            }
        );
        assert_eq!(units[1].heading, "בראשית פרשה ב");

        // Unit 3: whole pasuk 1 of perek 2, closed by stuma.
        assert_eq!(units[2].closing_break, Some("stuma"));
        assert_eq!(
            units[2].ranges[0],
            ScriptureRange {
                start: Coordinate {
                    perek_id: 2,
                    pasuk: 1,
                    segment_index: None,
                },
                end: Coordinate {
                    perek_id: 2,
                    pasuk: 1,
                    segment_index: Some(1),
                },
            }
        );
        assert_eq!(units[2].heading, "בראשית פרשה ג");

        // Unit 4: sefer-end unit of בראשית, no closing break.
        assert_eq!(units[3].closing_break, None);
        assert_eq!(units[3].order, 4);
        assert_eq!(
            units[3].ranges[0],
            ScriptureRange {
                start: Coordinate {
                    perek_id: 2,
                    pasuk: 2,
                    segment_index: None,
                },
                end: Coordinate {
                    perek_id: 2,
                    pasuk: 2,
                    segment_index: None,
                },
            }
        );
        assert_eq!(units[3].heading, "בראשית פרשה ד");

        // Unit 5: שמואל's first unit opens at sefer start (first perek
        // of additional א) and is closed by the ptuha at the last pasuk
        // of that additional.
        assert_eq!(units[4].sefer_id, 2);
        assert_eq!(units[4].order, 1);
        assert_eq!(units[4].closing_break, Some("ptuha"));
        assert_eq!(
            units[4].ranges[0].end,
            Coordinate {
                perek_id: 3,
                pasuk: 1,
                segment_index: Some(2),
            }
        );
        assert_eq!(units[4].heading, "שמואל פרשה א");

        // Unit 6: the break at the end of additional א opens the unit
        // at perek 4 (first perek of additional ב); closed by sefer end.
        assert_eq!(units[5].sefer_id, 2);
        assert_eq!(units[5].order, 2);
        assert_eq!(units[5].closing_break, None);
        assert_eq!(
            units[5].ranges[0],
            ScriptureRange {
                start: Coordinate {
                    perek_id: 4,
                    pasuk: 1,
                    segment_index: None,
                },
                end: Coordinate {
                    perek_id: 4,
                    pasuk: 2,
                    segment_index: None,
                },
            }
        );
        assert_eq!(units[5].heading, "שמואל פרשה ב");
    }

    #[test]
    fn derive_masora_units_rejects_marker_after_final_pasuk() {
        let sefarim = vec![Sefer {
            id: "book-a".to_string(),
            name: "בראשית".to_string(),
            tanach_us_name: None,
            helek: "תורה".to_string(),
            pesukim_count: 1,
            perek_from: 1,
            perek_to: 1,
            additionals: None,
            perakim: Some(vec![perek(
                1,
                vec![pasuk(vec![text_segment(), marker("stuma")])],
            )]),
        }];
        let err = derive_masora_units(&sefarim).unwrap_err();
        assert!(err.to_string().contains("final pasuk of sefer"));
    }

    #[test]
    fn insert_masora_reading_units_writes_division_units_and_ranges() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE tanah_reading_division (
                id TEXT PRIMARY KEY,
                contract_version INTEGER NOT NULL,
                root_path TEXT NOT NULL,
                menu_label TEXT NOT NULL
            );
            CREATE TABLE tanah_reading_unit (
                division_id TEXT NOT NULL,
                unit_id INTEGER NOT NULL,
                slug TEXT NOT NULL,
                sefer_id INTEGER NOT NULL,
                unit_order INTEGER NOT NULL,
                heading TEXT NOT NULL,
                closing_break TEXT,
                PRIMARY KEY (division_id, unit_id)
            );
            CREATE TABLE tanah_reading_unit_range (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                division_id TEXT NOT NULL,
                unit_id INTEGER NOT NULL,
                range_index INTEGER NOT NULL,
                auxiliary_ordinal INTEGER,
                auxiliary_id TEXT,
                auxiliary_label TEXT,
                start_perek_id INTEGER NOT NULL,
                start_pasuk INTEGER NOT NULL,
                start_segment_index INTEGER,
                end_perek_id INTEGER NOT NULL,
                end_pasuk INTEGER NOT NULL,
                end_segment_index INTEGER
            );",
        )
        .unwrap();

        let tx = conn.transaction().unwrap();
        insert_masora_reading_units(&tx, &masora_sample_sefarim()).unwrap();
        tx.commit().unwrap();

        let division: (String, i64, String, String) = conn
            .query_row(
                "SELECT id, contract_version, root_path, menu_label
                 FROM tanah_reading_division WHERE id = 'masora'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(
            division,
            (
                MASORA_DIVISION_ID.to_string(),
                READING_CONTRACT_VERSION,
                MASORA_ROOT_PATH.to_string(),
                MASORA_MENU_LABEL.to_string(),
            )
        );

        let unit_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_reading_unit", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(unit_count, 6);

        let range_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_reading_unit_range WHERE auxiliary_id IS NULL",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(range_count, 6);

        // Intra-pasuk bound round-trips through the range table.
        let mid_bound: (i64, Option<i64>) = conn
            .query_row(
                "SELECT start_segment_index, end_segment_index
                 FROM tanah_reading_unit_range WHERE unit_id = 2",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(mid_bound, (2, Some(1)));
    }

    /// Export parity: derive from the checked-in tanah_view dump (the
    /// exact JSON the website consumes via src/data/db/sefarim) and
    /// assert the mapping the website's masora-units.ts produces.
    #[test]
    fn masora_derivation_matches_website_export_parity() {
        let corpus_path = Path::new(env!("CARGO_MANIFEST_DIR")).join(
            "../../../../web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json",
        );
        let json = fs::read_to_string(&corpus_path)
            .unwrap_or_else(|e| panic!("Failed to read corpus {}: {e}", corpus_path.display()));
        let sefarim: Vec<Sefer> = serde_json::from_str(&json).unwrap();

        let units = derive_masora_units(&sefarim).unwrap();

        // Counts produced by the website's getAllMasoraUnits() on the
        // same dump (verified via src/data/masora/masora-units.ts).
        assert_eq!(units.len(), 3197);
        assert_eq!(sefarim.len(), 35);

        let ptuha = units
            .iter()
            .filter(|u| u.closing_break == Some("ptuha"))
            .count();
        let stuma = units
            .iter()
            .filter(|u| u.closing_break == Some("stuma"))
            .count();
        let sefer_end = units.iter().filter(|u| u.closing_break.is_none()).count();
        assert_eq!(ptuha, 1181);
        assert_eq!(stuma, 1981);
        assert_eq!(sefer_end, 35);

        let cross_perek = units
            .iter()
            .filter(|u| u.ranges[0].start.perek_id != u.ranges[0].end.perek_id)
            .count();
        assert_eq!(cross_perek, 153);

        // Slugs are contiguous decimal ids; per-sefer order resets.
        for (i, unit) in units.iter().enumerate() {
            assert_eq!(unit.unit_id, i as i32 + 1);
            assert_eq!(unit.slug, (i as i32 + 1).to_string());
        }
        assert_eq!(units[0].order, 1);
        assert_eq!(units[93 - 1].sefer_id, 1);
        assert_eq!(units[93].sefer_id, 2); // שמואל starts unit 94

        // Spot-check headings the website formats identically.
        assert_eq!(units[0].heading, "בראשית פרשה א");
        assert_eq!(units[49].heading, "בראשית פרשה נ");
        assert_eq!(units[3196].heading, "דברי הימים פרשה תכט");
        assert_eq!(units[3196].closing_break, None);

        // First unit's range endpoints, including the intra-pasuk bound.
        assert_eq!(
            units[0].ranges[0],
            ScriptureRange {
                start: Coordinate {
                    perek_id: 1,
                    pasuk: 1,
                    segment_index: None,
                },
                end: Coordinate {
                    perek_id: 1,
                    pasuk: 5,
                    segment_index: Some(13),
                },
            }
        );
    }

    /// Load the checked-in tanah_view dump — the exact JSON the website
    /// resolves parasha references against.
    fn corpus_sefarim() -> Vec<Sefer> {
        let corpus_path = Path::new(env!("CARGO_MANIFEST_DIR")).join(
            "../../../../web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json",
        );
        let json = fs::read_to_string(&corpus_path)
            .unwrap_or_else(|e| panic!("Failed to read corpus {}: {e}", corpus_path.display()));
        serde_json::from_str(&json).unwrap()
    }

    /// Applies the exact shipping SQLite schema to an in-memory database.
    fn create_tanah_schema(conn: &Connection) {
        let schema_path =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../sqlite/tanah_structure.sql");
        let schema = fs::read_to_string(&schema_path)
            .unwrap_or_else(|e| panic!("Failed to read schema {}: {e}", schema_path.display()));
        conn.execute_batch(&schema).unwrap();
    }

    /// Export parity: resolve the shared parasha source table against
    /// the checked-in dump and assert the exact units, ranges, and
    /// auxiliary readings the website's parasha-units.ts produces.
    #[test]
    fn parasha_derivation_matches_website_export_parity() {
        let sefarim = corpus_sefarim();
        let source = load_parasha_division().unwrap();
        let units = derive_parasha_units(&source, &sefarim).unwrap();

        // 54 weekly parashiot — joined pairs stay separate identities.
        assert_eq!(units.len(), 54);
        // Canonical slugs are the shared table's Hebrew names,
        // hyphen-joined — website/SQLite parity is by construction.
        const EXPECTED_SLUGS: [&str; 54] = [
            "בראשית",
            "נח",
            "לך-לך",
            "וירא",
            "חיי-שרה",
            "תולדות",
            "ויצא",
            "וישלח",
            "וישב",
            "מקץ",
            "ויגש",
            "ויחי",
            "שמות",
            "וארא",
            "בא",
            "בשלח",
            "יתרו",
            "משפטים",
            "תרומה",
            "תצוה",
            "כי-תשא",
            "ויקהל",
            "פקודי",
            "ויקרא",
            "צו",
            "שמיני",
            "תזריע",
            "מצורע",
            "אחרי-מות",
            "קדושים",
            "אמור",
            "בהר",
            "בחוקותי",
            "במדבר",
            "נשא",
            "בהעלותך",
            "שלח",
            "קרח",
            "חוקת",
            "בלק",
            "פינחס",
            "מטות",
            "מסעי",
            "דברים",
            "ואתחנן",
            "עקב",
            "ראה",
            "שופטים",
            "כי-תצא",
            "כי-תבוא",
            "נצבים",
            "וילך",
            "האזינו",
            "וזאת-הברכה",
        ];
        for (i, unit) in units.iter().enumerate() {
            assert_eq!(unit.unit_id, i as i32 + 1);
            assert_eq!(unit.slug, EXPECTED_SLUGS[i]);
            assert_eq!(unit.closing_break, None);
            assert_eq!(unit.ranges.len(), 1);
        }

        // Only the five Torah sefarim carry primary parasha units, in
        // canonical order with per-sefer order resetting.
        let torah_sefer_ids: Vec<i32> = (1..=5).collect();
        assert!(units.iter().all(|u| torah_sefer_ids.contains(&u.sefer_id)));
        assert_eq!(units[0].sefer_id, 1);
        assert_eq!(units[0].order, 1);
        assert_eq!(units[11].order, 12); // ויחי — בראשית's 12th parasha
        assert_eq!(units[12].sefer_id, 2); // שמות — שמות's 1st
        assert_eq!(units[12].order, 1);
        assert_eq!(units[23].sefer_id, 3); // ויקרא
        assert_eq!(units[33].sefer_id, 4); // במדבר
        assert_eq!(units[43].sefer_id, 5); // דברים
        assert_eq!(units[53].sefer_id, 5);
        assert_eq!(units[53].order, 11); // וזאת הברכה — דברים's 11th

        // Headings are the parasha names — unit identities, not ref
        // spans — and joined pairs are never merged.
        assert_eq!(units[0].heading, "בראשית");
        assert_eq!(units[21].heading, "ויקהל");
        assert_eq!(units[22].heading, "פקודי");
        assert_eq!(units[41].heading, "מטות");
        assert_eq!(units[42].heading, "מסעי");

        // Unit 1: בראשית א א - ו ח → canonical perekIds 1..6.
        assert_eq!(
            units[0].ranges[0],
            ScriptureRange {
                start: Coordinate {
                    perek_id: 1,
                    pasuk: 1,
                    segment_index: None,
                },
                end: Coordinate {
                    perek_id: 6,
                    pasuk: 8,
                    segment_index: None,
                },
            }
        );

        // Unit 54 ends the Torah: דברים לד יב → last perekId of דברים.
        let devarim_last = sefarim[4].perek_to;
        assert_eq!(
            units[53].ranges[0].end,
            Coordinate {
                perek_id: devarim_last,
                pasuk: 12,
                segment_index: None,
            }
        );

        // Every primary range resolves inside its own Torah sefer.
        for unit in &units {
            let sefer = &sefarim[(unit.sefer_id - 1) as usize];
            let range = &unit.ranges[0];
            assert!(range.start.perek_id >= sefer.perek_from);
            assert!(range.end.perek_id <= sefer.perek_to);
        }

        // Auxiliary Haftarah readings: ordered, custom-keyed, never
        // flattened into a single reading.
        let aux_count: usize = units.iter().map(|u| u.auxiliary_readings.len()).sum();
        assert!(aux_count > 54); // most parashiot carry 2-3 custom variants

        // פרשת יתרו (unit 17): אשכנזים reads two ordered ranges with a
        // perek jump inside ישעיהו — order and non-contiguity preserved.
        let yitro = &units[16];
        assert_eq!(yitro.heading, "יתרו");
        let ashkenazi = yitro
            .auxiliary_readings
            .iter()
            .find(|a| a.id == "haftara-ashkenazi")
            .expect("יתרו ashkenazi haftara");
        assert_eq!(ashkenazi.label, "אשכנזים");
        assert_eq!(ashkenazi.ranges.len(), 2);
        assert!(ashkenazi.ranges[0].end.perek_id < ashkenazi.ranges[1].start.perek_id);

        // פרשת תזריע (unit 27): one reading shared by all three customs —
        // joined id, conjunctive label, and מלכים ב resolved through its
        // additional into מלכים's canonical perek space.
        let tazria = &units[26];
        assert_eq!(tazria.heading, "תזריע");
        let shared_tazria = tazria
            .auxiliary_readings
            .iter()
            .find(|a| a.id == "haftara-sefaradi-ashkenazi-temani")
            .expect("תזריע shared haftara");
        assert_eq!(shared_tazria.label, "ספרדים, אשכנזים ותימנים");
        assert_eq!(shared_tazria.ranges.len(), 1);
        let melachim = sefarim
            .iter()
            .find(|s| s.name == "מלכים")
            .expect("מלכים in corpus");
        let bet = melachim
            .additionals
            .as_ref()
            .expect("מלכים additionals")
            .iter()
            .find(|a| a.letter == "ב")
            .expect("מלכים ב");
        assert_eq!(
            shared_tazria.ranges[0].start.perek_id,
            bet.perek_from + 4 - 1
        );

        // מטות (unit 42): תימנים reads ירמיהו א א-יט — resolves in
        // ירמיהו's own perek space, beyond the אשכנזים end at ב ג.
        let matot = &units[41];
        let temani = matot
            .auxiliary_readings
            .iter()
            .find(|a| a.id == "haftara-temani")
            .expect("מטות temani haftara");
        assert_eq!(temani.ranges[0].end.pasuk, 19);

        // Shared-custom readings get a joined id and a conjunctive label.
        let vezot = &units[53];
        let shared = vezot
            .auxiliary_readings
            .iter()
            .find(|a| a.id == "haftara-sefaradi-temani")
            .expect("וזאת הברכה shared sefaradi+temani haftara");
        assert_eq!(shared.label, "ספרדים ותימנים");
    }

    /// Impossible references fail resolution, mirroring the website's
    /// module-load validation.
    #[test]
    fn parasha_derivation_rejects_impossible_references() {
        let sefarim = corpus_sefarim();
        let mut source = load_parasha_division().unwrap();

        // דברים has no perek 35.
        source.units[53].end.perek = 35;
        let err = derive_parasha_units(&source, &sefarim).unwrap_err();
        assert!(err.to_string().contains("exceeds"));

        let mut source = load_parasha_division().unwrap();
        // ירמיהו א has 19 pesukim; pasuk 20 is impossible.
        source.units[41].haftarot[1].ranges[0].end.pasuk = 20;
        let err = derive_parasha_units(&source, &sefarim).unwrap_err();
        assert!(err.to_string().contains("outside the canonical"));

        let mut source = load_parasha_division().unwrap();
        // מלכים is split into additionals — the letter is required.
        source.units[26].haftarot[0].ranges[0].additional = None;
        let err = derive_parasha_units(&source, &sefarim).unwrap_err();
        assert!(err.to_string().contains("split into additionals"));
    }

    /// Small corpus for parasha resolution edge cases: בראשית unsplit
    /// (perakim 1..=3, five pesukim each) and מלכים split into
    /// additionals א (perek 4) and ב (perek 5).
    fn parasha_fixture_sefarim() -> Vec<Sefer> {
        let five_pesukim = || (0..5).map(|_| text_pasuk()).collect::<Vec<_>>();
        vec![
            Sefer {
                id: "bereshit".to_string(),
                name: "בראשית".to_string(),
                tanach_us_name: None,
                helek: "תורה".to_string(),
                pesukim_count: 15,
                perek_from: 1,
                perek_to: 3,
                additionals: None,
                perakim: Some(vec![
                    perek(1, five_pesukim()),
                    perek(2, five_pesukim()),
                    perek(3, five_pesukim()),
                ]),
            },
            Sefer {
                id: "melachim".to_string(),
                name: "מלכים".to_string(),
                tanach_us_name: None,
                helek: "נביאים".to_string(),
                pesukim_count: 10,
                perek_from: 4,
                perek_to: 5,
                additionals: Some(vec![
                    Additional {
                        letter: "א".to_string(),
                        name: "מלכים א".to_string(),
                        tanach_us_name: None,
                        helek: "נביאים".to_string(),
                        order: 1,
                        pesukim_count: 5,
                        perek_from: 4,
                        perek_to: 4,
                        perakim: vec![perek(4, five_pesukim())],
                    },
                    Additional {
                        letter: "ב".to_string(),
                        name: "מלכים ב".to_string(),
                        tanach_us_name: None,
                        helek: "נביאים".to_string(),
                        order: 2,
                        pesukim_count: 5,
                        perek_from: 5,
                        perek_to: 5,
                        perakim: vec![perek(5, five_pesukim())],
                    },
                ]),
                perakim: None,
            },
        ]
    }

    fn source_verse(perek: i32, pasuk: i32) -> SourceVerse {
        SourceVerse { perek, pasuk }
    }

    fn source_range(
        sefer: &str,
        additional: Option<&str>,
        start: (i32, i32),
        end: (i32, i32),
    ) -> SourceRange {
        SourceRange {
            sefer: sefer.to_string(),
            additional: additional.map(str::to_string),
            start: source_verse(start.0, start.1),
            end: source_verse(end.0, end.1),
        }
    }

    fn parasha_fixture_source(units: Vec<ParashaSourceUnit>) -> ParashaDivisionSource {
        ParashaDivisionSource {
            root_path: "/פרשה".to_string(),
            menu_label: "פרשה על הפרק".to_string(),
            customs: HashMap::from([("ashkenazi".to_string(), "אשכנזים".to_string())]),
            units,
            occasions: vec![],
        }
    }

    fn parasha_fixture_unit(
        sefer: &str,
        start: (i32, i32),
        end: (i32, i32),
        haftarot: Vec<SourceHaftara>,
    ) -> ParashaSourceUnit {
        ParashaSourceUnit {
            name: "פלוני".to_string(),
            slug: "פלוני".to_string(),
            aliases: vec![],
            sefer: sefer.to_string(),
            start: source_verse(start.0, start.1),
            end: source_verse(end.0, end.1),
            haftarot,
        }
    }

    /// An "additional" letter on a sefer that is not split at all fails
    /// the sefer-part lookup.
    #[test]
    fn parasha_derivation_rejects_additional_on_unsplit_sefer() {
        let source = parasha_fixture_source(vec![parasha_fixture_unit(
            "בראשית",
            (1, 1),
            (1, 5),
            vec![SourceHaftara {
                customs: vec!["ashkenazi".to_string()],
                ranges: vec![source_range("בראשית", Some("א"), (1, 1), (1, 2))],
                note: None,
            }],
        )]);
        let err = derive_parasha_units(&source, &parasha_fixture_sefarim()).unwrap_err();
        assert!(err.to_string().contains("has no additional \"א\""), "{err}");
    }

    /// A letter outside the sefer's real additionals fails the same
    /// lookup after the parts list is found.
    #[test]
    fn parasha_derivation_rejects_unknown_additional_letter() {
        let source = parasha_fixture_source(vec![parasha_fixture_unit(
            "בראשית",
            (1, 1),
            (1, 5),
            vec![SourceHaftara {
                customs: vec!["ashkenazi".to_string()],
                ranges: vec![source_range("מלכים", Some("ז"), (1, 1), (1, 2))],
                note: None,
            }],
        )]);
        let err = derive_parasha_units(&source, &parasha_fixture_sefarim()).unwrap_err();
        assert!(err.to_string().contains("has no additional \"ז\""), "{err}");
    }

    /// A printed perek below the sefer's range resolves to a perekId
    /// that exists in no part, failing the pasuk-count lookup.
    #[test]
    fn parasha_derivation_rejects_perek_below_sefer_range() {
        let source =
            parasha_fixture_source(vec![parasha_fixture_unit("בראשית", (0, 1), (1, 5), vec![])]);
        let err = derive_parasha_units(&source, &parasha_fixture_sefarim()).unwrap_err();
        assert!(err.to_string().contains("unknown perekId"), "{err}");
    }

    /// Endpoints that move backwards — across perakim or within one
    /// perek — are impossible references, not reading order.
    #[test]
    fn parasha_derivation_rejects_backwards_ranges() {
        for (start, end) in [((3, 1), (1, 5)), ((2, 5), (2, 3))] {
            let source =
                parasha_fixture_source(vec![parasha_fixture_unit("בראשית", start, end, vec![])]);
            let err = derive_parasha_units(&source, &parasha_fixture_sefarim()).unwrap_err();
            assert!(err.to_string().contains("backwards range"), "{err}");
        }
    }

    /// A slug that is empty or still carries spaces/maqaf fails the
    /// canonical-slug shape check — the shared table ships hyphen-joined
    /// Hebrew only, and bad data must fail loudly rather than emit a
    /// broken route segment (issue #2738).
    #[test]
    fn parasha_derivation_rejects_non_canonical_slug() {
        for slug in ["", "פלוני פלוני", "פלוני־פלוני"] {
            let mut unit = parasha_fixture_unit("בראשית", (1, 1), (1, 5), vec![]);
            unit.slug = slug.to_string();
            let source = parasha_fixture_source(vec![unit]);
            let err = derive_parasha_units(&source, &parasha_fixture_sefarim()).unwrap_err();
            assert!(
                err.to_string().contains("is not hyphen-joined Hebrew"),
                "{err}"
            );
        }
    }

    /// A haftara with no customs gets the bare `haftara-` id and an
    /// empty label; a custom name missing from the labels table falls
    /// back to the raw key.
    #[test]
    fn parasha_derivation_labels_haftara_from_custom_keys() {
        let haftara = |customs: Vec<String>| SourceHaftara {
            customs,
            ranges: vec![source_range("מלכים", Some("ב"), (1, 1), (1, 2))],
            note: None,
        };
        let source = parasha_fixture_source(vec![parasha_fixture_unit(
            "בראשית",
            (1, 1),
            (1, 5),
            vec![haftara(vec![]), haftara(vec!["מנהג-אחר".to_string()])],
        )]);
        let units = derive_parasha_units(&source, &parasha_fixture_sefarim()).unwrap();
        let auxiliaries = &units[0].auxiliary_readings;
        assert_eq!(auxiliaries[0].id, "haftara-");
        assert_eq!(auxiliaries[0].label, "");
        assert_eq!(auxiliaries[1].id, "haftara-מנהג-אחר");
        assert_eq!(auxiliaries[1].label, "מנהג-אחר");
    }

    /// The reading-unit tables used by the insert-path tests; the range
    /// table's column list is parameterizable to exercise `?`
    /// propagation from schema mismatches.
    fn create_reading_unit_tables(conn: &Connection, range_table_sql: &str) {
        conn.execute_batch(&format!(
            "CREATE TABLE tanah_reading_division (
                id TEXT PRIMARY KEY,
                contract_version INTEGER NOT NULL,
                root_path TEXT NOT NULL,
                menu_label TEXT NOT NULL
            );
            CREATE TABLE tanah_reading_unit (
                division_id TEXT NOT NULL,
                unit_id INTEGER NOT NULL,
                slug TEXT NOT NULL,
                sefer_id INTEGER NOT NULL,
                unit_order INTEGER NOT NULL,
                heading TEXT NOT NULL,
                closing_break TEXT,
                PRIMARY KEY (division_id, unit_id)
            );
            {range_table_sql}"
        ))
        .unwrap();
    }

    /// When the range table cannot accept a primary range (here:
    /// auxiliary_ordinal must be non-NULL), the `?` on the primary
    /// insert propagates the failure out of the export.
    #[test]
    fn insert_parasha_reading_units_propagates_primary_range_failures() {
        let mut conn = Connection::open_in_memory().unwrap();
        create_reading_unit_tables(
            &conn,
            "CREATE TABLE tanah_reading_unit_range (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                division_id TEXT NOT NULL,
                unit_id INTEGER NOT NULL,
                range_index INTEGER NOT NULL,
                auxiliary_ordinal INTEGER CHECK (auxiliary_ordinal IS NOT NULL),
                auxiliary_id TEXT,
                auxiliary_label TEXT,
                start_perek_id INTEGER NOT NULL,
                start_pasuk INTEGER NOT NULL,
                start_segment_index INTEGER,
                end_perek_id INTEGER NOT NULL,
                end_pasuk INTEGER NOT NULL,
                end_segment_index INTEGER
            );",
        );

        let tx = conn.transaction().unwrap();
        let err = insert_parasha_reading_units(&tx, &corpus_sefarim()).unwrap_err();
        assert!(err.to_string().contains("auxiliary_ordinal"), "{err}");
    }

    /// When the range table accepts primary ranges but rejects
    /// auxiliary rows (here: auxiliary_id must stay NULL), the failure
    /// propagates through the auxiliary `?` after all primary inserts
    /// already succeeded.
    #[test]
    fn insert_parasha_reading_units_propagates_auxiliary_range_failures() {
        let mut conn = Connection::open_in_memory().unwrap();
        create_reading_unit_tables(
            &conn,
            "CREATE TABLE tanah_reading_unit_range (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                division_id TEXT NOT NULL,
                unit_id INTEGER NOT NULL,
                range_index INTEGER NOT NULL,
                auxiliary_ordinal INTEGER,
                auxiliary_id TEXT CHECK (auxiliary_id IS NULL),
                auxiliary_label TEXT,
                start_perek_id INTEGER NOT NULL,
                start_pasuk INTEGER NOT NULL,
                start_segment_index INTEGER,
                end_perek_id INTEGER NOT NULL,
                end_pasuk INTEGER NOT NULL,
                end_segment_index INTEGER
            );",
        );

        let tx = conn.transaction().unwrap();
        let err = insert_parasha_reading_units(&tx, &corpus_sefarim()).unwrap_err();
        assert!(err.to_string().contains("auxiliary_id"), "{err}");
    }

    /// The insert path writes the division row, all units, primary
    /// ranges, and auxiliary rows keyed by haftara id.
    #[test]
    fn insert_parasha_reading_units_writes_units_ranges_and_auxiliaries() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE tanah_reading_division (
                id TEXT PRIMARY KEY,
                contract_version INTEGER NOT NULL,
                root_path TEXT NOT NULL,
                menu_label TEXT NOT NULL
            );
            CREATE TABLE tanah_reading_unit (
                division_id TEXT NOT NULL,
                unit_id INTEGER NOT NULL,
                slug TEXT NOT NULL,
                sefer_id INTEGER NOT NULL,
                unit_order INTEGER NOT NULL,
                heading TEXT NOT NULL,
                closing_break TEXT,
                PRIMARY KEY (division_id, unit_id)
            );
            CREATE TABLE tanah_reading_unit_range (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                division_id TEXT NOT NULL,
                unit_id INTEGER NOT NULL,
                range_index INTEGER NOT NULL,
                auxiliary_ordinal INTEGER,
                auxiliary_id TEXT,
                auxiliary_label TEXT,
                start_perek_id INTEGER NOT NULL,
                start_pasuk INTEGER NOT NULL,
                start_segment_index INTEGER,
                end_perek_id INTEGER NOT NULL,
                end_pasuk INTEGER NOT NULL,
                end_segment_index INTEGER
            );",
        )
        .unwrap();

        let tx = conn.transaction().unwrap();
        insert_parasha_reading_units(&tx, &corpus_sefarim()).unwrap();
        tx.commit().unwrap();

        let division: (String, i64, String, String) = conn
            .query_row(
                "SELECT id, contract_version, root_path, menu_label
                 FROM tanah_reading_division WHERE id = 'parasha'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(
            division,
            (
                PARASHA_DIVISION_ID.to_string(),
                READING_CONTRACT_VERSION,
                "/פרשה".to_string(),
                "פרשה על הפרק".to_string(),
            )
        );

        let unit_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_reading_unit", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(unit_count, 54);

        let primary_range_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_reading_unit_range WHERE auxiliary_id IS NULL",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(primary_range_count, 54);

        let aux_range_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_reading_unit_range WHERE auxiliary_id IS NOT NULL",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(aux_range_count > 54);

        // Auxiliary ordinals preserve the source order within a unit.
        let ordered_aux: Vec<String> = {
            let mut stmt = conn
                .prepare(
                    "SELECT DISTINCT auxiliary_id FROM tanah_reading_unit_range
                     WHERE unit_id = 1 AND auxiliary_id IS NOT NULL
                     ORDER BY auxiliary_ordinal",
                )
                .unwrap();
            stmt.query_map([], |row| row.get(0))
                .unwrap()
                .collect::<rusqlite::Result<Vec<_>>>()
                .unwrap()
        };
        assert_eq!(
            ordered_aux,
            vec![
                "haftara-sefaradi".to_string(),
                "haftara-ashkenazi".to_string(),
                "haftara-temani".to_string(),
            ]
        );
    }

    /// The special-day export writes every occasion row plus its notes,
    /// unmerged Haftarah variants, Torah divisions, customs, and canonical
    /// aliyah coordinates against the shipping schema.
    #[test]
    fn insert_parasha_occasions_writes_readings_and_coordinates() {
        let mut conn = Connection::open_in_memory().unwrap();
        create_tanah_schema(&conn);
        let sefarim = corpus_sefarim();
        let tx = conn.transaction().unwrap();
        insert_parasha_occasions(&tx, &sefarim).unwrap();
        tx.commit().unwrap();

        let occasion_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_parasha_occasion", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(occasion_count, 46);
        let torah_occasions: i64 = conn
            .query_row(
                "SELECT COUNT(DISTINCT slug) FROM tanah_parasha_occasion_division",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(torah_occasions, 43);
        for slug in ["שבת-הגדול", "יום-העצמאות", "שבת-ערב-ראש-חודש"]
        {
            let divisions: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM tanah_parasha_occasion_division WHERE slug = ?1",
                    [slug],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(divisions, 0, "{slug} is Haftarah-only");
        }

        // Rosh Chodesh Shekalim resolves במדבר כח ט-טו and שמות ל יא-טז
        // to canonical perek ids 145 and 80 while preserving the two
        // authored scroll openings.
        let rosh_chodesh: (i64, i64, i64, i64, i64, i64) = conn
            .query_row(
                "SELECT scroll, start_perek_id, start_pasuk, end_perek_id, end_pasuk, ordinal
                 FROM tanah_parasha_occasion_aliyah
                 WHERE slug = 'שבת-שקלים' AND division_id = 'rosh-chodesh' AND ordinal = 1",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(rosh_chodesh, (1, 145, 9, 145, 15, 1));
        let shekalim_maftir: (i64, i64, i64, i64, i64) = conn
            .query_row(
                "SELECT scroll, start_perek_id, start_pasuk, end_perek_id, end_pasuk
                 FROM tanah_parasha_occasion_aliyah
                 WHERE slug = 'שבת-שקלים' AND division_id = 'rosh-chodesh' AND ordinal = 2",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(shekalim_maftir, (2, 80, 11, 80, 16));

        // חנוכה יום ו keeps Rosh Chodesh in scroll 1 and the day's offering
        // in scroll 2; במדבר ז is canonical perek 124.
        let chanukah_offering: (i64, i64, i64, i64, i64) = conn
            .query_row(
                "SELECT scroll, start_perek_id, start_pasuk, end_perek_id, end_pasuk
                 FROM tanah_parasha_occasion_aliyah
                 WHERE slug = 'חנוכה-יום-ו' AND division_id = 'reading' AND ordinal = 4",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(chanukah_offering, (2, 124, 42, 124, 47));

        // The default division of חנוכה is עדות המזרח, and the alternative
        // carries both Ashkenaz and Chabad in authored order.
        let first_division: String = conn
            .query_row(
                "SELECT division_id FROM tanah_parasha_occasion_division
                 WHERE slug = 'חנוכה-יום-א' AND division_order = 1",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(first_division, "edot-hamizrah");
        let customs: Vec<String> = {
            let mut stmt = conn
                .prepare(
                    "SELECT custom FROM tanah_parasha_occasion_division_custom
                     WHERE slug = 'חנוכה-יום-א' AND division_id = 'ashkenaz'
                     ORDER BY custom_order",
                )
                .unwrap();
            stmt.query_map([], |row| row.get(0))
                .unwrap()
                .collect::<rusqlite::Result<Vec<_>>>()
                .unwrap()
        };
        assert_eq!(customs, vec!["אשכנז".to_string(), "חב\"ד".to_string()]);

        // Notes and Haftarah variants survive unmerged; שמחת תורה carries
        // its Eretz-Yisrael note and variant-specific Haftarah notes.
        let simchat_note: String = conn
            .query_row(
                "SELECT note FROM tanah_parasha_occasion_note WHERE slug = 'שמחת-תורה'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(simchat_note, "בארץ ישראל שמיני עצרת ושמחת תורה הם יום אחד.");
        let haftarah_variants: i64 = conn
            .query_row(
                "SELECT COUNT(DISTINCT auxiliary_id) FROM tanah_parasha_occasion_haftarah
                 WHERE slug = 'שמחת-תורה'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(haftarah_variants, 2);
        let noted_variants: i64 = conn
            .query_row(
                "SELECT COUNT(DISTINCT auxiliary_id) FROM tanah_parasha_occasion_haftarah
                 WHERE slug = 'שמחת-תורה' AND note IS NOT NULL",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(noted_variants, 2);
    }

    /// A corpus without the Haftarah sefarim fails the export with the
    /// occasion coordinate of the first unresolvable Haftarah range.
    #[test]
    fn insert_parasha_occasions_reports_the_failing_haftarah_range() {
        let mut conn = Connection::open_in_memory().unwrap();
        create_tanah_schema(&conn);
        let sefarim: Vec<Sefer> = corpus_sefarim()
            .into_iter()
            .filter(|sefer| sefer.name == "בראשית")
            .collect();
        let tx = conn.transaction().unwrap();
        let error = insert_parasha_occasions(&tx, &sefarim).unwrap_err();
        let chain: Vec<String> = error.chain().map(|cause| cause.to_string()).collect();
        assert!(
            chain
                .iter()
                .any(|cause| cause.starts_with("occasion data: ") && cause.contains(" haftarah ")),
            "expected the Haftarah coordinate context, got {chain:?}"
        );
    }

    /// A corpus missing a Torah sefer fails the export with the occasion
    /// and division coordinate of the first unresolvable aliyah range.
    #[test]
    fn insert_parasha_occasions_reports_the_failing_aliyah_range() {
        let mut conn = Connection::open_in_memory().unwrap();
        create_tanah_schema(&conn);
        let sefarim: Vec<Sefer> = corpus_sefarim()
            .into_iter()
            .filter(|sefer| sefer.name != "דברים")
            .collect();
        let tx = conn.transaction().unwrap();
        let error = insert_parasha_occasions(&tx, &sefarim).unwrap_err();
        let chain: Vec<String> = error.chain().map(|cause| cause.to_string()).collect();
        assert!(
            chain
                .iter()
                .any(|cause| cause.starts_with("occasion data: ") && cause.contains(" aliyah ")),
            "expected the aliyah coordinate context, got {chain:?}"
        );
    }

    /// The aliyah export writes schemes, standalone and joined reading
    /// contexts, ordered constituent units, and resolved boundary rows —
    /// parity-checked against the checked-in corpus + curated table.
    #[test]
    fn insert_parasha_aliyot_writes_schemes_readings_and_boundaries() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE tanah_reading_division (
                id TEXT PRIMARY KEY,
                contract_version INTEGER NOT NULL,
                root_path TEXT NOT NULL,
                menu_label TEXT NOT NULL
            );
            CREATE TABLE tanah_reading_unit (
                division_id TEXT NOT NULL,
                unit_id INTEGER NOT NULL,
                slug TEXT NOT NULL,
                sefer_id INTEGER NOT NULL,
                unit_order INTEGER NOT NULL,
                heading TEXT NOT NULL,
                closing_break TEXT,
                PRIMARY KEY (division_id, unit_id)
            );
            CREATE TABLE tanah_reading_unit_range (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                division_id TEXT NOT NULL,
                unit_id INTEGER NOT NULL,
                range_index INTEGER NOT NULL,
                auxiliary_ordinal INTEGER,
                auxiliary_id TEXT,
                auxiliary_label TEXT,
                start_perek_id INTEGER NOT NULL,
                start_pasuk INTEGER NOT NULL,
                start_segment_index INTEGER,
                end_perek_id INTEGER NOT NULL,
                end_pasuk INTEGER NOT NULL,
                end_segment_index INTEGER
            );
            CREATE TABLE tanah_parasha_aliyah_scheme (
                id TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                description TEXT NOT NULL,
                scheme_order INTEGER NOT NULL
            );
            CREATE TABLE tanah_parasha_reading (
                id TEXT PRIMARY KEY,
                kind TEXT NOT NULL,
                sefer_id INTEGER NOT NULL,
                applicability TEXT
            );
            CREATE TABLE tanah_parasha_reading_unit (
                reading_id TEXT NOT NULL,
                unit_position INTEGER NOT NULL,
                division_id TEXT NOT NULL,
                unit_id INTEGER NOT NULL,
                PRIMARY KEY (reading_id, unit_position)
            );
            CREATE TABLE tanah_parasha_aliyah (
                reading_id TEXT NOT NULL,
                scheme_id TEXT NOT NULL,
                ordinal INTEGER NOT NULL,
                role TEXT NOT NULL,
                label TEXT NOT NULL,
                start_perek_id INTEGER NOT NULL,
                start_pasuk INTEGER NOT NULL,
                end_perek_id INTEGER NOT NULL,
                end_pasuk INTEGER NOT NULL,
                PRIMARY KEY (reading_id, scheme_id, ordinal)
            );
            CREATE TABLE tanah_parasha_aliyah_alternative (
                reading_id TEXT NOT NULL,
                scheme_id TEXT NOT NULL,
                ordinal INTEGER NOT NULL,
                alternative INTEGER NOT NULL,
                start_perek_id INTEGER NOT NULL,
                start_pasuk INTEGER NOT NULL,
                end_perek_id INTEGER NOT NULL,
                end_pasuk INTEGER NOT NULL,
                custom TEXT,
                source TEXT,
                PRIMARY KEY (reading_id, scheme_id, ordinal, alternative)
            );
            CREATE TABLE tanah_parasha_aliyah_source (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                repository TEXT NOT NULL,
                license TEXT NOT NULL,
                upstream_commit TEXT NOT NULL,
                retrieved TEXT NOT NULL
            );",
        )
        .unwrap();

        let sefarim = corpus_sefarim();
        let tx = conn.transaction().unwrap();
        insert_parasha_reading_units(&tx, &sefarim).unwrap();
        insert_parasha_aliyot(&tx, &sefarim).unwrap();
        tx.commit().unwrap();

        let scheme_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_parasha_aliyah_scheme",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(scheme_count, 2);

        let (standalone, joined): (i64, i64) = conn
            .query_row(
                "SELECT
                   COALESCE(SUM(kind = 'standalone'), 0),
                   COALESCE(SUM(kind = 'joined'), 0)
                 FROM tanah_parasha_reading",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!((standalone, joined), (54, 7));

        // Constituent links: 54 solo + 7 pairs, in reading order.
        let constituent_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_parasha_reading_unit",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(constituent_count, 54 + 14);
        let joined_units: Vec<i64> = {
            let mut stmt = conn
                .prepare(
                    "SELECT unit_id FROM tanah_parasha_reading_unit
                     WHERE reading_id = 'Nitzavim-Vayeilech' ORDER BY unit_position",
                )
                .unwrap();
            stmt.query_map([], |row| row.get(0))
                .unwrap()
                .collect::<rusqlite::Result<Vec<_>>>()
                .unwrap()
        };
        assert_eq!(joined_units.len(), 2);
        assert!(joined_units[0] < joined_units[1]);

        // Shabbat boundaries: 53 parashiot × (7+maftir), וזאת הברכה
        // carries no maftir, plus 7 joins × 8. Weekday: 54 × 3.
        let (shabbat, weekday): (i64, i64) = conn
            .query_row(
                "SELECT
                   COALESCE(SUM(scheme_id = 'shabbat'), 0),
                   COALESCE(SUM(scheme_id = 'weekday'), 0)
                 FROM tanah_parasha_aliyah",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!((shabbat, weekday), (53 * 8 + 7 + 7 * 8, 54 * 3));

        // Bereshit aliyah 1 resolves to canonical perekIds 1→2.
        let bereshit: (i64, i64, i64, i64) = conn
            .query_row(
                "SELECT start_perek_id, start_pasuk, end_perek_id, end_pasuk
                 FROM tanah_parasha_aliyah
                 WHERE reading_id = 'Bereshit' AND scheme_id = 'shabbat' AND ordinal = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(bereshit, (1, 1, 2, 3));

        // A joined aliyah may cross a perek (Nitzavim-Vayeilech #4
        // spans Devarim 30:15-31:6) — end perekId stays strictly ahead.
        let crossing: (i64, i64, i64, i64) = conn
            .query_row(
                "SELECT start_perek_id, start_pasuk, end_perek_id, end_pasuk
                 FROM tanah_parasha_aliyah
                 WHERE reading_id = 'Nitzavim-Vayeilech' AND scheme_id = 'shabbat' AND ordinal = 4",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert!(
            crossing.0 < crossing.2,
            "aliyah 4 crosses a perek: {crossing:?}"
        );
        assert_eq!((crossing.1, crossing.3), (15, 6));

        // Maftir is a distinct role; וזאת הברכה legitimately lacks one.
        let maftir_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_parasha_aliyah WHERE role = 'maftir'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(maftir_count, 53 + 7);
        let vezot_rows: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_parasha_aliyah WHERE reading_id = 'Vezot Haberakhah'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(vezot_rows, 7 + 3); // 7 shabbat + 3 weekday, no maftir

        // Documented alternative divisions export as child rows with
        // their own resolved ranges: 16 Shabbat variants (בראשית ×2
        // unattributed, תרומה/מסעי ×2+×3 עדות המזרח, ויגש/נשא/דברים
        // חב"ד, מטות-מסעי ×2 אשכנז) and 8 weekday variants.
        let alternatives: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_parasha_aliyah_alternative",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(alternatives, 24);
        let (with_custom, with_source): (i64, i64) = conn
            .query_row(
                "SELECT
                   COALESCE(SUM(custom IS NOT NULL), 0),
                   COALESCE(SUM(source IS NOT NULL), 0)
                 FROM tanah_parasha_aliyah_alternative",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!((with_custom, with_source), (14, 24));

        // חוקת-בלק and מטות-מסעי are the only restricted contexts —
        // both carve out מנהג תימן הבלדי, which joins the first pair
        // and never the second.
        let restricted: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_parasha_reading
                 WHERE applicability IS NOT NULL",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(restricted, 2);
        let chukat_applicability: String = conn
            .query_row(
                "SELECT applicability FROM tanah_parasha_reading
                 WHERE id = 'Chukat-Balak'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(chukat_applicability, "חוץ לארץ ומנהג תימן הבלדי");
        let matot_applicability: String = conn
            .query_row(
                "SELECT applicability FROM tanah_parasha_reading
                 WHERE id = 'Matot-Masei'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(matot_applicability, "למעט מנהג תימן הבלדי");

        // Provenance lands verbatim as the single source row.
        let provenance: (String, String) = conn
            .query_row(
                "SELECT name, upstream_commit FROM tanah_parasha_aliyah_source WHERE id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert!(provenance.0.contains("hebcal"));
        assert_eq!(provenance.1, "ec5c7642e3");
    }

    /// Special-day export parity: the curated Eretz-Yisrael occasions keep their
    /// notes, custom-keyed Haftarah variants, division order, raw scroll assignments,
    /// and canonical coordinates exactly as the website's shared tables author them.
    #[test]
    fn insert_parasha_occasions_matches_website_export_parity() {
        let sefarim = corpus_sefarim();
        let mut conn = Connection::open_in_memory().unwrap();
        create_tanah_schema(&conn);
        let tx = conn.transaction().unwrap();
        insert_parasha_occasions(&tx, &sefarim).unwrap();
        tx.commit().unwrap();

        let counts: (i64, i64, i64, i64, i64) = conn
            .query_row(
                "SELECT
                   (SELECT COUNT(*) FROM tanah_parasha_occasion),
                   (SELECT COUNT(*) FROM tanah_parasha_occasion_note),
                   (SELECT COUNT(DISTINCT slug) FROM tanah_parasha_occasion_haftarah),
                   (SELECT COUNT(*) FROM tanah_parasha_occasion_division),
                   (SELECT COUNT(*) FROM tanah_parasha_occasion_aliyah)",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(counts, (46, 26, 24, 77, 308));

        // Diaspora-only second days stay outside the Eretz-Yisrael table.
        let diaspora_rows: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_parasha_occasion
                 WHERE slug IN ('פסח-יום-ב', 'פסח-יום-ח', 'שבועות-יום-ב', 'שמיני-עצרת-חוץ-לארץ')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(diaspora_rows, 0);

        // Haftarah-only occasions are catalogued but intentionally have no Torah divisions.
        for slug in ["שבת-הגדול", "יום-העצמאות", "שבת-ערב-ראש-חודש"]
        {
            let divisions: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM tanah_parasha_occasion_division WHERE slug = ?1",
                    [slug],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(divisions, 0, "{slug} must remain Haftarah-only");
        }

        // שמחת תורה: חתן תורה, חתן בראשית and the offering are authored on
        // three raw scrolls; canonical coordinates cross the דברים/במדבר perek ids.
        let simchat_first: (i64, String, i64, i64, i64, i64, i64) = conn
            .query_row(
                "SELECT ordinal, label, scroll, start_perek_id, start_pasuk, end_perek_id, end_pasuk
                 FROM tanah_parasha_occasion_aliyah
                 WHERE slug = 'שמחת-תורה' AND division_id = 'weekday' AND ordinal = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?)),
            )
            .unwrap();
        assert_eq!(simchat_first, (1, "ראשון".to_string(), 1, 186, 1, 186, 7));
        let simchat_last: (String, i64, i64, i64, i64, i64) = conn
            .query_row(
                "SELECT label, scroll, start_perek_id, start_pasuk, end_perek_id, end_pasuk
                 FROM tanah_parasha_occasion_aliyah
                 WHERE slug = 'שמחת-תורה' AND division_id = 'weekday' AND role = 'maftir'",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(simchat_last, ("מפטיר".to_string(), 3, 146, 35, 147, 1));

        // חול המועד סוכות keeps עדות המזרח first and carries the Ashkenaz custom tag
        // on the alternative division. The repeated day offering is exported verbatim.
        let division_order: Vec<(String, i64)> = conn
            .prepare(
                "SELECT division_id, division_order FROM tanah_parasha_occasion_division
                 WHERE slug = 'חול-המועד-סוכות-יום-א' ORDER BY division_order",
            )
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(
            division_order,
            vec![
                ("edot-hamizrah".to_string(), 1),
                ("ashkenaz".to_string(), 2)
            ]
        );
        let ashkenaz_customs: Vec<String> = conn
            .prepare(
                "SELECT custom FROM tanah_parasha_occasion_division_custom
                 WHERE slug = 'חול-המועד-סוכות-יום-א' AND division_id = 'ashkenaz'
                 ORDER BY custom_order",
            )
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(
            ashkenaz_customs,
            vec!["אשכנז".to_string(), "חב\"ד".to_string()]
        );
        let repeated_offering: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_parasha_occasion_aliyah
                 WHERE slug = 'חול-המועד-סוכות-יום-א' AND division_id = 'edot-hamizrah'
                   AND start_perek_id = 146 AND start_pasuk = 17 AND end_perek_id = 146 AND end_pasuk = 19",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(repeated_offering, 4);

        // Composite Haftarah custom keys receive the website's conjunctive Hebrew label,
        // while separate variants keep their editorial notes per row.
        let hagadol: (String, String, i64) = conn
            .query_row(
                "SELECT auxiliary_id, auxiliary_label, COUNT(*) FROM tanah_parasha_occasion_haftarah
                 WHERE slug = 'שבת-הגדול'
                 GROUP BY auxiliary_id, auxiliary_label",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(
            hagadol,
            (
                "haftara-sefaradi-ashkenazi-temani".to_string(),
                "ספרדים, אשכנזים ותימנים".to_string(),
                2
            )
        );
        let simchat_notes: Vec<String> = conn
            .prepare(
                "SELECT DISTINCT note FROM tanah_parasha_occasion_haftarah
                 WHERE slug = 'שמחת-תורה' ORDER BY note",
            )
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(
            simchat_notes,
            vec![
                "בשמחת תורה".to_string(),
                "ויש אומרים - מוסיפים יהושע ו כז".to_string()
            ]
        );
    }

    /// Partial corpora skip the optional special-day table family atomically.
    #[test]
    fn insert_parasha_occasions_noops_without_torah_sefarim() {
        let mut conn = Connection::open_in_memory().unwrap();
        create_tanah_schema(&conn);
        let tx = conn.transaction().unwrap();
        insert_parasha_occasions(&tx, &[]).unwrap();
        tx.commit().unwrap();
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_parasha_occasion", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(rows, 0);
    }

    /// Corpus without Torah sefarim degrades to a no-op (the parasha
    /// units path already guards partial exports the same way).
    #[test]
    fn insert_parasha_aliyot_noops_without_torah_sefarim() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE tanah_parasha_aliyah_scheme (id TEXT PRIMARY KEY, label TEXT NOT NULL, description TEXT NOT NULL, scheme_order INTEGER NOT NULL);
             CREATE TABLE tanah_parasha_reading (id TEXT PRIMARY KEY, kind TEXT NOT NULL, sefer_id INTEGER NOT NULL, applicability TEXT);",
        )
        .unwrap();
        // An empty corpus carries no parasha-unit-bearing sefer, so the
        // guard fires before any resolution is attempted.
        let tx = conn.transaction().unwrap();
        insert_parasha_aliyot(&tx, &[]).unwrap();
        tx.commit().unwrap();
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_parasha_reading", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(rows, 0);
    }

    /// The lossless test spelling of one parsed layout row: separators
    /// belong after their blocks, and the open-section dot is row-final.
    fn serialized_torah_scroll_row(row: &TorahScrollRow) -> String {
        if row.blocks.is_empty() {
            return String::new();
        }
        let mut serialized = String::new();
        for block in &row.blocks {
            serialized.push_str(&format!("{}-{}", block.first, block.last));
            match block.separator {
                Some(TorahScrollSeparator::Stuma) => serialized.push('|'),
                Some(TorahScrollSeparator::Song) => serialized.push('/'),
                None => {}
            }
        }
        if row.ends_open_section {
            serialized.push('.');
        }
        serialized
    }

    fn scroll_written_text<'a>(
        layout: &'a TorahScrollLayoutSource,
        word: &'a CorpusScrollWord,
    ) -> &'a str {
        let key = word.first_coordinate().to_string();
        layout
            .spelling
            .get(&key)
            .map(String::as_str)
            .unwrap_or(word.text.as_str())
    }

    /// Rust repeats the importer's full-corpus proof rather than trusting
    /// the layout file blindly: coverage, section counts, letter counts,
    /// and lossless row parsing all match the shared source exactly.
    #[test]
    fn torah_scroll_layout_repeats_word_coverage_and_letter_counts() {
        let sefarim = corpus_sefarim();
        let layout = load_torah_scroll_layout().unwrap();
        let rows = parse_torah_scroll_rows(&layout).unwrap();
        let words = corpus_scroll_words(&sefarim).unwrap();

        assert_eq!(rows.len(), 10_290);
        assert_eq!(
            rows.iter().filter(|row| !row.blocks.is_empty()).count(),
            10_270
        );
        assert_eq!(words.len(), 79_982);
        assert_eq!(
            rows.iter().filter(|row| row.ends_open_section).count(),
            TORAH_SCROLL_OPEN_SECTIONS
        );
        assert_eq!(
            rows.iter()
                .flat_map(|row| &row.blocks)
                .filter(|block| block.separator == Some(TorahScrollSeparator::Stuma))
                .count(),
            TORAH_SCROLL_CLOSED_SECTIONS
        );
        assert_eq!(
            rows.iter()
                .flat_map(|row| &row.blocks)
                .filter(|block| block.separator == Some(TorahScrollSeparator::Song))
                .count(),
            113
        );
        assert_eq!(rows.iter().filter(|row| row.blocks.is_empty()).count(), 20);

        verify_torah_scroll_layout(&layout, &rows, &words).unwrap();

        for (row, source) in rows.iter().zip(layout.columns.iter().flatten()) {
            assert_eq!(
                serialized_torah_scroll_row(row),
                source.as_str(),
                "column {} row {}",
                row.column_number,
                row.row_number
            );
        }

        let mut letter_totals: std::collections::HashMap<&str, usize> =
            std::collections::HashMap::new();
        for word in &words {
            *letter_totals.entry(word.sefer_name.as_str()).or_insert(0) +=
                scroll_written_text(&layout, word).chars().count();
        }
        for (sefer_name, expected) in TORAH_SCROLL_LETTER_COUNTS {
            assert_eq!(
                letter_totals.get(sefer_name).copied().unwrap_or(0),
                expected,
                "{sefer_name} letter count"
            );
        }
        assert_eq!(letter_totals.values().sum::<usize>(), 304_805);
    }

    #[test]
    fn torah_scroll_validation_detects_coverage_gaps() {
        let sefarim = corpus_sefarim();
        let layout = load_torah_scroll_layout().unwrap();
        let mut rows = parse_torah_scroll_rows(&layout).unwrap();
        let words = corpus_scroll_words(&sefarim).unwrap();

        rows[0].blocks[0].first.segment_index = 1;
        let err = verify_torah_scroll_layout(&layout, &rows, &words).unwrap_err();
        assert!(
            err.to_string().contains("gap or overlap"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn torah_scroll_validation_detects_letter_count_changes() {
        let sefarim = corpus_sefarim();
        let mut layout = load_torah_scroll_layout().unwrap();
        let rows = parse_torah_scroll_rows(&layout).unwrap();
        let words = corpus_scroll_words(&sefarim).unwrap();

        layout.spelling.insert("1:1:0".to_string(), String::new());
        let err = verify_torah_scroll_layout(&layout, &rows, &words).unwrap_err();
        assert!(
            err.to_string().contains("בראשית") && err.to_string().contains("letters"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn torah_scroll_coordinate_parsing_rejects_malformed_input() {
        for bad in ["1:1", "1:1:0:0", ""] {
            let err = parse_torah_scroll_coordinate(bad, "test context").unwrap_err();
            assert!(err.to_string().contains("bad coordinate"), "{bad}: {err}");
        }
        for bad in ["1:x:0", "x:1:0", "1:1:x", "1:1:"] {
            let err = parse_torah_scroll_coordinate(bad, "test context").unwrap_err();
            assert!(
                err.to_string().contains("non-numeric coordinate"),
                "{bad}: {err}"
            );
        }
        for bad in ["0:1:0", "1:0:0", "1:1:-1"] {
            let err = parse_torah_scroll_coordinate(bad, "test context").unwrap_err();
            assert!(
                err.to_string().contains("impossible coordinate"),
                "{bad}: {err}"
            );
        }
    }

    #[test]
    fn torah_scroll_row_parsing_rejects_malformed_rows() {
        let err = parse_torah_scroll_row("1:1:0-1:1:1.1:2:0-1:2:1", 1, 1).unwrap_err();
        assert!(
            err.to_string().contains("misplaced open-section marker"),
            "{err}"
        );

        let err = parse_torah_scroll_row(".", 1, 1).unwrap_err();
        assert!(
            err.to_string()
                .contains("open-section marker without words"),
            "{err}"
        );

        for bad in ["|1:1:0-1:1:1", "1:1:0-1:1:1||1:2:0-1:2:1"] {
            let err = parse_torah_scroll_row(bad, 1, 1).unwrap_err();
            assert!(err.to_string().contains("empty block"), "{bad}: {err}");
        }

        let err = parse_torah_scroll_row("1:1:0-1:1:1|", 1, 1).unwrap_err();
        assert!(err.to_string().contains("trailing separator"), "{err}");

        for bad in ["1:1:0", "1:1:0-", "-1:1:1", "1:1:0-1:1:1-1:1:2"] {
            let err = parse_torah_scroll_row(bad, 1, 1).unwrap_err();
            assert!(err.to_string().contains("bad block"), "{bad}: {err}");
        }

        let err = parse_torah_scroll_row("1:1:5-1:1:0", 1, 1).unwrap_err();
        assert!(err.to_string().contains("backwards block"), "{err}");
    }

    #[test]
    fn torah_scroll_rows_reject_structural_mismatches() {
        let layout = load_torah_scroll_layout().unwrap();

        let mut bad = layout.clone();
        bad.version += 1;
        let err = parse_torah_scroll_rows(&bad).unwrap_err();
        assert!(
            err.to_string().contains("unsupported format version"),
            "{err}"
        );

        let mut bad = layout.clone();
        bad.rows_per_column -= 1;
        let err = parse_torah_scroll_rows(&bad).unwrap_err();
        assert!(err.to_string().contains("rows per column"), "{err}");

        let mut bad = layout.clone();
        bad.columns.pop();
        let err = parse_torah_scroll_rows(&bad).unwrap_err();
        assert!(err.to_string().contains("244 columns"), "{err}");

        let mut bad = layout.clone();
        bad.columns[0].pop();
        let err = parse_torah_scroll_rows(&bad).unwrap_err();
        assert!(err.to_string().contains("column 1 has 41 rows"), "{err}");
    }

    fn scroll_corpus_sefer(perakim: Option<Vec<Perek>>) -> Sefer {
        Sefer {
            id: "torah-scroll".to_string(),
            name: "בראשית".to_string(),
            tanach_us_name: None,
            helek: "תורה".to_string(),
            pesukim_count: 1,
            perek_from: 1,
            perek_to: 1,
            additionals: None,
            perakim,
        }
    }

    fn hebrew_word_segment() -> Segment {
        Segment {
            value: Some("אב".to_string()),
            segment_type: "qri".to_string(),
            recording_time_frame: None,
            ktiv_offset: None,
            qri_offset: None,
        }
    }

    fn paired_qri_segment() -> Segment {
        Segment {
            ktiv_offset: Some(0),
            ..hebrew_word_segment()
        }
    }

    /// The inverted nun carries no Hebrew letters, so it extends the
    /// preceding written word instead of becoming a word itself.
    fn letterless_segment() -> Segment {
        Segment {
            value: Some("׆".to_string()),
            ..hebrew_word_segment()
        }
    }

    #[test]
    fn torah_scroll_corpus_rejects_orphaned_extensions() {
        // A paired qri as the corpus's very first segment has no word
        // to extend.
        let sefarim = vec![scroll_corpus_sefer(Some(vec![perek(
            1,
            vec![pasuk(vec![paired_qri_segment()])],
        )]))];
        let err = corpus_scroll_words(&sefarim).unwrap_err();
        assert!(err.to_string().contains("no preceding word"), "{err}");

        // A letterless sign opening a new pasuk cannot extend a word
        // that ended in the previous pasuk.
        let sefarim = vec![scroll_corpus_sefer(Some(vec![perek(
            1,
            vec![
                pasuk(vec![hebrew_word_segment()]),
                pasuk(vec![letterless_segment(), hebrew_word_segment()]),
            ],
        )]))];
        let err = corpus_scroll_words(&sefarim).unwrap_err();
        assert!(
            err.to_string().contains("outside its word's pasuk"),
            "{err}"
        );
    }

    #[test]
    fn torah_scroll_corpus_requires_perakim_and_contiguous_ids() {
        let sefarim = vec![scroll_corpus_sefer(None)];
        let err = corpus_scroll_words(&sefarim).unwrap_err();
        assert!(err.to_string().contains("no perakim list"), "{err}");

        let sefarim = vec![scroll_corpus_sefer(Some(vec![perek(
            5,
            vec![pasuk(vec![hebrew_word_segment()])],
        )]))];
        let err = corpus_scroll_words(&sefarim).unwrap_err();
        assert!(err.to_string().contains("where 1 is expected"), "{err}");
    }

    fn scroll_test_word(pasuk: i32, first_segment: i32, last_segment: i32) -> CorpusScrollWord {
        CorpusScrollWord {
            sefer_name: "בראשית".to_string(),
            perek_id: 1,
            pasuk,
            first_segment_index: first_segment,
            last_segment_index: last_segment,
            text: "אב".to_string(),
        }
    }

    fn scroll_test_block(
        first: (i32, i32, i32),
        last: (i32, i32, i32),
        separator: Option<TorahScrollSeparator>,
    ) -> TorahScrollBlock {
        TorahScrollBlock {
            first: TorahScrollCoordinate {
                perek_id: first.0,
                pasuk: first.1,
                segment_index: first.2,
            },
            last: TorahScrollCoordinate {
                perek_id: last.0,
                pasuk: last.1,
                segment_index: last.2,
            },
            separator,
        }
    }

    fn scroll_test_row(
        column_number: i32,
        row_number: i32,
        ends_open_section: bool,
        blocks: Vec<TorahScrollBlock>,
    ) -> TorahScrollRow {
        TorahScrollRow {
            column_number,
            row_number,
            ends_open_section,
            blocks,
        }
    }

    fn bare_scroll_layout() -> TorahScrollLayoutSource {
        TorahScrollLayoutSource {
            version: TORAH_SCROLL_FORMAT_VERSION,
            provenance: TorahScrollProvenanceSource {
                name: String::new(),
                repository: String::new(),
                license: String::new(),
                copyright: String::new(),
                commit: String::new(),
                retrieved: String::new(),
            },
            rows_per_column: TORAH_SCROLL_ROWS_PER_COLUMN as i32,
            spelling: BTreeMap::new(),
            special_letters: BTreeMap::new(),
            columns: Vec::new(),
        }
    }

    #[test]
    fn torah_scroll_validation_rejects_duplicate_word_coordinates() {
        let layout = bare_scroll_layout();

        let words = vec![scroll_test_word(1, 0, 1), scroll_test_word(1, 0, 2)];
        let err = verify_torah_scroll_layout(&layout, &[], &words).unwrap_err();
        assert!(err.to_string().contains("duplicate word start"), "{err}");

        let words = vec![scroll_test_word(1, 0, 2), scroll_test_word(1, 1, 2)];
        let err = verify_torah_scroll_layout(&layout, &[], &words).unwrap_err();
        assert!(err.to_string().contains("duplicate word end"), "{err}");
    }

    #[test]
    fn torah_scroll_validation_rejects_broken_block_coverage() {
        let layout = bare_scroll_layout();
        let words = vec![
            scroll_test_word(1, 0, 0),
            scroll_test_word(1, 1, 1),
            scroll_test_word(1, 2, 2),
        ];

        // A block ending where no canonical word ends.
        let rows = vec![scroll_test_row(
            1,
            1,
            false,
            vec![scroll_test_block((1, 1, 0), (1, 1, 5), None)],
        )];
        let err = verify_torah_scroll_layout(&layout, &rows, &words).unwrap_err();
        assert!(err.to_string().contains("bad row end"), "{err}");

        // A block ending on an earlier word's end.
        let rows = vec![scroll_test_row(
            1,
            1,
            false,
            vec![
                scroll_test_block((1, 1, 0), (1, 1, 1), None),
                scroll_test_block((1, 1, 2), (1, 1, 1), None),
            ],
        )];
        let err = verify_torah_scroll_layout(&layout, &rows, &words).unwrap_err();
        assert!(err.to_string().contains("ends before it starts"), "{err}");

        // Rows ending before all canonical words are covered.
        let rows = vec![scroll_test_row(
            1,
            1,
            false,
            vec![scroll_test_block((1, 1, 0), (1, 1, 0), None)],
        )];
        let err = verify_torah_scroll_layout(&layout, &rows, &words).unwrap_err();
        assert!(err.to_string().contains("canonical words"), "{err}");

        // Complete coverage with wrong section totals.
        let rows = vec![scroll_test_row(
            1,
            1,
            false,
            vec![scroll_test_block((1, 1, 0), (1, 1, 2), None)],
        )];
        let err = verify_torah_scroll_layout(&layout, &rows, &words).unwrap_err();
        assert!(err.to_string().contains("closed sections"), "{err}");
    }

    /// Mutating the real layout trips each independent exception check
    /// without weakening the passing full-corpus proof.
    #[test]
    fn torah_scroll_validation_rejects_bad_word_exceptions() {
        let sefarim = corpus_sefarim();
        let base = load_torah_scroll_layout().unwrap();
        let rows = parse_torah_scroll_rows(&base).unwrap();
        let words = corpus_scroll_words(&sefarim).unwrap();
        let real_word_key = words[1].first_coordinate().to_string();

        // Spelling override for a coordinate no canonical word starts at.
        let mut layout = base.clone();
        layout
            .spelling
            .insert("999:1:0".to_string(), "א".to_string());
        let err = verify_torah_scroll_layout(&layout, &rows, &words).unwrap_err();
        assert!(
            err.to_string().contains("spelling for unknown word"),
            "{err}"
        );

        // Special letter at a coordinate no canonical word starts at.
        let mut layout = base.clone();
        layout.special_letters.insert(
            "999:1:0".to_string(),
            TorahScrollSpecialLetterSource {
                letter: 0,
                form: "large".to_string(),
            },
        );
        let err = verify_torah_scroll_layout(&layout, &rows, &words).unwrap_err();
        assert!(
            err.to_string().contains("special letter in unknown word"),
            "{err}"
        );

        // Negative letter index on a real word start.
        let mut layout = base.clone();
        layout.special_letters.insert(
            real_word_key.clone(),
            TorahScrollSpecialLetterSource {
                letter: -1,
                form: "large".to_string(),
            },
        );
        let err = verify_torah_scroll_layout(&layout, &rows, &words).unwrap_err();
        assert!(
            err.to_string().contains("negative special letter index"),
            "{err}"
        );

        // Form outside the contract's large/small/broken vocabulary.
        let mut layout = base.clone();
        layout.special_letters.insert(
            real_word_key.clone(),
            TorahScrollSpecialLetterSource {
                letter: 0,
                form: "giant".to_string(),
            },
        );
        let err = verify_torah_scroll_layout(&layout, &rows, &words).unwrap_err();
        assert!(
            err.to_string().contains("unknown special letter form"),
            "{err}"
        );

        // Index beyond the word's letters.
        let mut layout = base.clone();
        layout.special_letters.insert(
            real_word_key,
            TorahScrollSpecialLetterSource {
                letter: 99_999,
                form: "large".to_string(),
            },
        );
        let err = verify_torah_scroll_layout(&layout, &rows, &words).unwrap_err();
        assert!(
            err.to_string()
                .contains("special letter index out of range"),
            "{err}"
        );
    }

    #[test]
    fn torah_scroll_validation_enforces_column_openings() {
        let sefarim = corpus_sefarim();
        let base = load_torah_scroll_layout().unwrap();
        let rows = parse_torah_scroll_rows(&base).unwrap();
        let words = corpus_scroll_words(&sefarim).unwrap();

        let effective_written =
            |layout: &TorahScrollLayoutSource, block: &TorahScrollBlock| -> (String, usize) {
                let word = words
                    .iter()
                    .find(|word| word.first_coordinate().key() == block.first.key())
                    .unwrap();
                let written = layout
                    .spelling
                    .get(&block.first.to_string())
                    .map(String::as_str)
                    .unwrap_or(word.text.as_str());
                (written.to_string(), written.chars().count())
            };

        // A non-exception column forced to open without a leading vav.
        // The replacement preserves the written length, so the letter
        // totals still hold and the column-opening rule is what fires.
        let first_block = rows[TORAH_SCROLL_ROWS_PER_COLUMN].blocks.first().unwrap();
        let (_, length) = effective_written(&base, first_block);
        let mut layout = base.clone();
        layout
            .spelling
            .insert(first_block.first.to_string(), "א".repeat(length));
        let err = verify_torah_scroll_layout(&layout, &rows, &words).unwrap_err();
        assert!(err.to_string().contains("not ו"), "{err}");

        // An exception column forced off its documented opening.
        let first_block = rows[0].blocks.first().unwrap();
        let (_, length) = effective_written(&base, first_block);
        let replacement: String = std::iter::repeat_n('ת', length).collect();
        let mut layout = base.clone();
        layout
            .spelling
            .insert(first_block.first.to_string(), replacement);
        let err = verify_torah_scroll_layout(&layout, &rows, &words).unwrap_err();
        assert!(err.to_string().contains("column 1 opens with"), "{err}");

        // A column whose rows carry no words at all. Moving column 1's
        // blocks into column 2's first row preserves the canonical
        // concatenation order, so coverage still passes and the
        // per-column check is what fires.
        let mut rows = parse_torah_scroll_rows(&base).unwrap();
        let mut relocated = Vec::new();
        for row in rows.iter_mut().take(TORAH_SCROLL_ROWS_PER_COLUMN) {
            relocated.append(&mut row.blocks);
        }
        let mut combined = relocated;
        combined.append(&mut rows[TORAH_SCROLL_ROWS_PER_COLUMN].blocks);
        rows[TORAH_SCROLL_ROWS_PER_COLUMN].blocks = combined;
        let err = verify_torah_scroll_layout(&base, &rows, &words).unwrap_err();
        assert!(err.to_string().contains("column 1 has no words"), "{err}");
    }

    #[test]
    fn torah_scroll_layout_loading_reports_read_and_parse_failures() {
        let missing = torah_scroll_layout_path().with_file_name("no-such-scroll-layout.json");
        let err = load_torah_scroll_layout_from(&missing).unwrap_err();
        assert!(
            err.to_string()
                .contains("Failed to read Torah scroll layout"),
            "{err}"
        );

        let not_json =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../sqlite/tanah_structure.sql");
        let err = load_torah_scroll_layout_from(&not_json).unwrap_err();
        assert!(
            err.to_string()
                .contains("Failed to parse Torah scroll layout"),
            "{err}"
        );
    }

    fn torah_scroll_schema_connection() -> Connection {
        let schema_path =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../sqlite/tanah_structure.sql");
        let schema = fs::read_to_string(&schema_path).expect("tanah_structure.sql readable");
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(&schema).unwrap();
        for perek_id in 1..=187 {
            conn.execute(
                "INSERT INTO tanah_perek (id, perek, header) VALUES (?1, ?1, '')",
                [perek_id],
            )
            .unwrap();
        }
        conn
    }

    /// The generated relational layer preserves coordinates, separator
    /// placement, meaningful empty spelling overrides, special letters,
    /// and upstream provenance against the exact schema contract.
    #[test]
    fn insert_torah_scroll_layout_writes_rows_coordinates_exceptions_and_source() {
        let sefarim = corpus_sefarim();
        let layout = load_torah_scroll_layout().unwrap();
        let mut conn = torah_scroll_schema_connection();
        let tx = conn.transaction().unwrap();
        insert_torah_scroll_layout(&tx, &sefarim).unwrap();
        tx.commit().unwrap();

        let row_counts: (i64, i64) = conn
            .query_row(
                "SELECT COUNT(*), COALESCE(SUM(ends_open_section), 0)
                 FROM tanah_scroll_row",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(row_counts, (10_290, 290));
        let blank_rows: i64 = conn
            .query_row(
                "SELECT COUNT(*)
                 FROM tanah_scroll_row row
                 WHERE NOT EXISTS (
                   SELECT 1 FROM tanah_scroll_block block
                   WHERE block.column_number = row.column_number
                     AND block.row_number = row.row_number
                 )",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(blank_rows, 20);

        let block_counts: (i64, i64, i64, i64) = conn
            .query_row(
                "SELECT COUNT(*),
                   COALESCE(SUM(separator = 'stuma'), 0),
                   COALESCE(SUM(separator = 'song'), 0),
                   COALESCE(SUM(separator IS NULL), 0)
                 FROM tanah_scroll_block",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(block_counts, (10_762, 379, 113, 10_270));

        // Rebuild every compact source row from the relational rows. This
        // checks all block ordering and endpoint coordinates, not only the
        // samples below.
        let mut scroll_row_stmt = conn
            .prepare(
                "SELECT column_number, row_number, ends_open_section
                 FROM tanah_scroll_row
                 ORDER BY column_number, row_number",
            )
            .unwrap();
        let mut scroll_block_stmt = conn
            .prepare(
                "SELECT first_perek_id, first_pasuk, first_segment_index,
                   last_perek_id, last_pasuk, last_segment_index, separator
                 FROM tanah_scroll_block
                 WHERE column_number = ?1 AND row_number = ?2
                 ORDER BY block_index",
            )
            .unwrap();
        let mut serialized_rows = Vec::new();
        let mut rows_iter = scroll_row_stmt.query([]).unwrap();
        while let Some(row) = rows_iter.next().unwrap() {
            let column_number = row.get::<_, i64>(0).unwrap();
            let row_number = row.get::<_, i64>(1).unwrap();
            let mut serialized = String::new();
            let mut blocks_iter = scroll_block_stmt
                .query((column_number, row_number))
                .unwrap();
            while let Some(block) = blocks_iter.next().unwrap() {
                serialized.push_str(&format!(
                    "{}:{}:{}-{}:{}:{}",
                    block.get::<_, i64>(0).unwrap(),
                    block.get::<_, i64>(1).unwrap(),
                    block.get::<_, i64>(2).unwrap(),
                    block.get::<_, i64>(3).unwrap(),
                    block.get::<_, i64>(4).unwrap(),
                    block.get::<_, i64>(5).unwrap(),
                ));
                let separator = block.get::<_, Option<String>>(6).unwrap();
                if let Some(separator) = &separator {
                    assert!(
                        separator == "stuma" || separator == "song",
                        "unexpected separator {separator}"
                    );
                }
                match separator.as_deref() {
                    Some("stuma") => serialized.push('|'),
                    Some("song") => serialized.push('/'),
                    _ => {}
                }
            }
            if row.get::<_, i64>(2).unwrap() != 0 {
                serialized.push('.');
            }
            serialized_rows.push(serialized);
        }
        let expected_rows: Vec<&str> = layout
            .columns
            .iter()
            .flatten()
            .map(String::as_str)
            .collect();
        assert_eq!(serialized_rows, expected_rows);

        // Row 1 is the literal first compact row: 1:1:0-1:1:6.
        let first_block: (i64, i64, i64, i64, i64, i64, Option<String>) = conn
            .query_row(
                "SELECT first_perek_id, first_pasuk, first_segment_index,
                   last_perek_id, last_pasuk, last_segment_index, separator
                 FROM tanah_scroll_block
                 WHERE column_number = 1 AND row_number = 1 AND block_index = 1",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(first_block, (1, 1, 0, 1, 1, 6, None));
        let row_seven_is_open: i64 = conn
            .query_row(
                "SELECT ends_open_section FROM tanah_scroll_row
                 WHERE column_number = 1 AND row_number = 7",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(row_seven_is_open, 1);

        // The separator belongs after the first block of
        // 3:15:11-3:15:14|3:16:0-3:16:0, not before the next one.
        let closed_separator: Option<String> = conn
            .query_row(
                "SELECT separator FROM tanah_scroll_block
                 WHERE column_number = 3 AND row_number = 40 AND block_index = 1",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(closed_separator.as_deref(), Some("stuma"));
        let closed_next_start: (i64, i64, i64, Option<String>) = conn
            .query_row(
                "SELECT first_perek_id, first_pasuk, first_segment_index, separator
                 FROM tanah_scroll_block
                 WHERE column_number = 3 AND row_number = 40 AND block_index = 2",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(closed_next_start, (3, 16, 0, None));

        // Song spacing uses a distinct contract value.
        let song_separator: Option<String> = conn
            .query_row(
                "SELECT separator FROM tanah_scroll_block
                 WHERE column_number = 78 AND row_number = 8 AND block_index = 1",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(song_separator.as_deref(), Some("song"));

        // The inverted nun extends the preceding written word endpoint.
        let nun_block_end: (i64, i64, i64) = conn
            .query_row(
                "SELECT last_perek_id, last_pasuk, last_segment_index
                 FROM tanah_scroll_block
                 WHERE column_number = 165 AND row_number = 27 AND block_index = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(nun_block_end, (127, 34, 7));

        let word_counts: (i64, i64, i64, i64, i64) = conn
            .query_row(
                "SELECT COUNT(*),
                   COALESCE(SUM(written IS NOT NULL), 0),
                   COALESCE(SUM(written = ''), 0),
                   COALESCE(SUM(special_letter_form IS NOT NULL), 0),
                   COALESCE(SUM(written IS NOT NULL AND special_letter_form IS NOT NULL), 0)
                 FROM tanah_scroll_word",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(word_counts, (162, 142, 5, 20, 0));
        let special_forms: (i64, i64, i64) = conn
            .query_row(
                "SELECT
                   COALESCE(SUM(special_letter_form = 'large'), 0),
                   COALESCE(SUM(special_letter_form = 'small'), 0),
                   COALESCE(SUM(special_letter_form = 'broken'), 0)
                 FROM tanah_scroll_word",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(special_forms, (11, 8, 1));

        let bereishit_word: (Option<String>, Option<i64>, Option<String>) = conn
            .query_row(
                "SELECT written, special_letter_index, special_letter_form
                 FROM tanah_scroll_word
                 WHERE perek_id = 1 AND pasuk = 1 AND segment_index = 0",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(bereishit_word, (None, Some(0), Some("large".to_string())));

        // Spelling and special-letter exceptions occupy independent rows
        // in the current source; the empty override of a joined word
        // remains a real empty string rather than NULL.
        let spelling_word: (Option<String>, Option<i64>, Option<String>) = conn
            .query_row(
                "SELECT written, special_letter_index, special_letter_form
                 FROM tanah_scroll_word
                 WHERE perek_id = 4 AND pasuk = 13 AND segment_index = 6",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(spelling_word, (Some("מנשוא".to_string()), None, None));
        let small_word: (Option<String>, Option<i64>, Option<String>) = conn
            .query_row(
                "SELECT written, special_letter_index, special_letter_form
                 FROM tanah_scroll_word
                 WHERE perek_id = 2 AND pasuk = 4 AND segment_index = 4",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(small_word, (None, Some(1), Some("small".to_string())));
        let joined_tail: Option<String> = conn
            .query_row(
                "SELECT written FROM tanah_scroll_word
                 WHERE perek_id = 127 AND pasuk = 19 AND segment_index = 8",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(joined_tail, Some(String::new()));

        let source: (i64, i64, String, String, String, String, String, String) = conn
            .query_row(
                "SELECT id, format_version, name, repository, license,
                   copyright, upstream_commit, retrieved
                 FROM tanah_scroll_source",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(
            source,
            (
                1,
                1,
                "tikkun.io — src/data/pages/torah".to_string(),
                "https://github.com/akivajgordon/tikkun.io".to_string(),
                "MIT".to_string(),
                "Copyright (c) 2015 Akiva Gordon".to_string(),
                "57ba104e8de055cf92d3cf6aa91245bd92b34d60".to_string(),
                "2026-12-29".to_string(),
            )
        );
    }

    /// Fixture/partial corpora without Torah sefarim leave the optional
    /// scroll layer empty rather than failing unrelated SQLite tests.
    #[test]
    fn insert_torah_scroll_layout_noops_without_torah_sefarim() {
        let mut conn = torah_scroll_schema_connection();
        let tx = conn.transaction().unwrap();
        insert_torah_scroll_layout(&tx, &[]).unwrap();
        tx.commit().unwrap();
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_scroll_row", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(rows, 0);
    }

    /// When the word table rejects an insert (here: written must stay
    /// non-NULL, which the special-letter-only exception rows violate),
    /// the failure propagates through the execute `?` after the row
    /// and block inserts already succeeded.
    #[test]
    fn insert_torah_scroll_layout_propagates_word_insert_failures() {
        let sefarim = corpus_sefarim();
        let mut conn = torah_scroll_schema_connection();
        conn.execute_batch(
            "DROP TABLE tanah_scroll_word;
             CREATE TABLE tanah_scroll_word (
                 perek_id INTEGER NOT NULL,
                 pasuk INTEGER NOT NULL,
                 segment_index INTEGER NOT NULL,
                 written TEXT NOT NULL,
                 special_letter_index INTEGER,
                 special_letter_form TEXT
             );",
        )
        .unwrap();
        let tx = conn.transaction().unwrap();
        let err = insert_torah_scroll_layout(&tx, &sefarim).unwrap_err();
        assert!(err.to_string().contains("NOT NULL"), "{err}");
    }
}
