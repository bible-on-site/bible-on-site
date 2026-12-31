# Default Tanakh reading

The website, MAUI, Kotlin and Swift readers consume the same
`web/shared/niqqud/reading.json`. It holds combining-mark edits and OpenType
settings keyed to the canonical qri. The database remains the only source
of the words. Recitation hashes, word timings, selection and Torah scroll
coordinates use the unchanged raw segments.

## Editorial policy

- Analyze each local verse with its book, chapter, verse and raw segment
  numbers. Use the same rules for every book. The analyzer retains the
  original vowels unless there is a specific rule or a documented reading
  decision. Uncertain cases retain ordinary glyphs.
- Resolve stress, sheva, dagesh and qamats before considering any extra
  meteg. A supplemental mark cannot change a vowel or make a sheva mobile.
- Use the local reading of the divine name, including the yod's qere sign
  and the holam on the first he. Keep the two readings distinct.
- Preserve maqaf, paseq, sof pasuq, section markers and ketiv offsets.
  Exact full and defective Torah scroll spellings remain in the separately
  sourced scroll layout. The niqqud compiler rejects consonant changes.
- Explicit upper and lower Decalogue readings use the separate
  [cantillation mapping](taamim-sources.md), including a selected variant
  whose text happens to equal the raw word.
- In ויקרא כה ד and ויקרא כה כ the he of הַשְּׁבִיעִת carries no meteg.
  In ויקרא כה י-יא read הַֽחֲמִשִּׁים.
- The projected text uses ordinary Hebrew points. In Al Heperek UI 1.0.8,
  ss04 selects mobile sheva and ss05 selects strong dagesh. Preserve whole
  words where possible. On a split double pashta apply ss06 to both the
  medial U+05A8 and the final U+0599. Alternative fonts, copied text and
  text-only exports retain standard Unicode points without custom glyphs.

## Regeneration

Run from the repository root with the position file for the matching qri.
The local command reads only the named files and does not fetch an edition.
The compiler accepts just one complete local stream. It rejects comparison
exports, reordering, invalid raw offsets, mismatched hashes and incomplete
summaries. It writes the index after all checks pass. Use `--check` for a
byte comparison or `--output PATH` for a separate local preview.

```sh
cargo build --release --locked --manifest-path data/Cargo.toml -p niqqud
source=web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json
positions="${LETTERIS_PRINT_DIR:?Set the print extraction directory}/positions.json"
data/target/release/niqqud local "$source" --geayot "$positions" | python data/niqqud/compile_reading.py
python -B -m unittest discover -s data/niqqud -p test_compile_reading.py
```

Use a byte-preserving pipe, such as Bash or PowerShell 7.4 or newer.
Omit `--geayot` for a rules-only analysis. This stream cannot replace the
packaged edition. Regenerate after an editorial change. A change to any
qri or raw position requires revalidating the print positions before
updating the pins in `data/niqqud/src/edition.rs`. A stale word in a client
falls back to its existing standard text.

## Data contract

- `chapters[perekId - 1][pasuk - 1]` is a dot-separated list indexed by
  raw segment position, including non-spoken segments. Empty entries and
  omitted trailing entries leave the segment untouched.
- The first four lowercase hex digits of each entry check the original
  UTF-16 value, including punctuation. Start at zero. For every code unit,
  multiply by 31, add the unit and keep the low 16 bits. This is a local
  guard against stale offsets. The full `qriSha256` covers the ordered
  UTF-8 records `perekId:pasuk:segment:value\n` with one-based coordinates.
- Each subsequent digit addresses a Hebrew base letter. Bit values 1, 2
  and 4 select ss04, ss05 and ss06. Missing digits mean zero.
- An optional `@` introduces ordered replacements. `A` addresses the first
  letter, `B` the second and so on. The following combining marks replace
  the existing marks at that position. An empty replacement removes them.
  For example `e3c11@Bָֽ` on וְאָמַרְתָּ֣ yields וְאָֽמַרְתָּ֣ and selects ss04
  on the vav.

## Sources

The base qri is the site's [Tanach with Ta'amei Hamikra](https://www.sefaria.org/Genesis?tab=versions)
from Sefaria. See the [engine notes](../../data/niqqud/README.md) for the
grammar, editorial conventions and individual rulings.

Supplemental strokes were located directly on the pages of Meir Letteris,
Berlin 1866, second edition. The [first copy](https://archive.org/details/letteris-tanakh-2nd-edition-berlin-1866-images)
and [second copy](https://archive.org/details/letteris-2nd-edition-berlin-1866-images)
are two impressions of the same edition. Their agreement provides optical
evidence for the presence of a stroke. It cannot by itself establish its
function or guarantee that every meteg was found.

Use `positions.json` from the independent Berlin 1866 scan extraction.
Keep this editorial input outside Git. The required SHA-256 appears in
`src/edition.rs` in the engine and under `source.geayot.positionsSha256`
in the reading index. Rebuilding with print marks requires the external
file. Site and app builds use only the compiled instructions.

The position file is a JSON array of five-element records ordered by
`[perekId, pasuk, rawSegment, HebrewLetterIndex, expectedConsonant]`, all
indices one-based. Existing positions are skipped during analysis.
Each record must point to an existing spoken segment
and the specified Hebrew letter. Preserve the current file's UTF-8
encoding and LF endings. The compiler and readers do not need scans or
word transcriptions.

The niqqud CLI also supports optional edition comparisons. Their source
licenses and attribution remain with those exports. The production path
does not read comparison data, previous reader tokens or a second Bible.
