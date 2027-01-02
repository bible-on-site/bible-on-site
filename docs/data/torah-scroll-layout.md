# Torah scroll layout

`web/bible-on-site/src/data/parasha/torah-scroll-layout.json` records, for
the Torah only, the exact word on which every row of a Torah scroll begins
and ends, and where each column breaks. It follows the common layout of 245
columns with 42 rows each. Like the aliyot, it stores coordinates into the
canonical corpus and never copies scripture.

`src/data/parasha/torah-scroll.ts` resolves it for the `/תיקון-קוראים`
pages.

## Format

| Key              | Content                                                                    |
| ---------------- | -------------------------------------------------------------------------- |
| `columns`        | 245 arrays of 42 row strings, in scroll order                               |
| `spelling`       | Scroll letters where they differ from the corpus, by word coordinate       |
| `specialLetters` | Large, small and broken letters: letter index in the word, and form         |
| `provenance`     | Source, license and pinned commit                                           |

A coordinate is `perekId:pasuk:segmentIndex`, with the global perek id, a
1-based pasuk and a 0-based segment, as in
[reading-units.md](reading-units.md). A row string is built from:

| Token               | Meaning                                                   |
| ------------------- | --------------------------------------------------------- |
| `1:1:0-1:1:6`       | First and last word of the row, inclusive                 |
| a pipe between two  | Space of a closed section (סתומה) inside the row          |
| `/` between two     | Space inside a row of the songs                           |
| trailing `.`        | An open section (פתוחה) ends the row                      |
| empty string        | Blank row: between sefarim, and around the Song of the Sea |

An empty `spelling` value means that the word is written together with the
previous one.

## SQLite export

The bundled `tanah_view` SQLite carries the same boundary layer for offline
readers. It stores coordinates into the canonical corpus; unmodified scripture
letters remain in the corpus tables rather than being copied.

- `tanah_scroll_row` has one row for each of the 245 × 42 physical rows,
  including blank rows, with 1-based `column_number` and `row_number` and
  whether an open section ends the row.
- `tanah_scroll_block` has the row's word groups in 1-based `block_index`
  order. `first_*` and `last_*` are inclusive canonical word coordinates.
  `separator` describes the space after that block: `stuma`, `song`, or NULL
  after the row's final block. Blank rows have no block rows.
- `tanah_scroll_word` has word-level exceptions only, keyed by the first
  coordinate of the canonical word. `written` is NULL when the corpus spelling
  is written, the scroll spelling where it differs, or an empty string when
  the word is written together with the previous one. `special_letter_index`
  is a 0-based index into the written scroll word and pairs with
  `special_letter_form`.
- `tanah_scroll_source` is the single-row (`id = 1`) provenance and format
  version of the imported layout.

The SQLite exporter repeats the verification below before writing these
tables.

## Source

- **Name**: tikkun.io, `src/data/pages/torah`
- **Repository**: <https://github.com/akivajgordon/tikkun.io>
- **License**: MIT, reproduced below
- **Commit**: `57ba104e8de055cf92d3cf6aa91245bd92b34d60`

`node devops/import-torah-scroll-layout.mjs` rebuilds the JSON from the pinned
commit. `--check` runs offline against the corpus and is a pre-commit hook.

## Spelling

The corpus follows the Leningrad codex, whose spelling differs from a kosher
scroll in full and defective vowels. The importer stores an override for each
such word, so the scroll side must never show corpus letters directly.

The source spells nine words as Yemenite scrolls do. The importer replaces
them with the readings of Ashkenazi and Sephardi scrolls: מנשוא (Genesis
4:13), מעינות (7:11), ויהי (9:29), תיעשה (Exodus 25:31), האפוד (28:26), בשמות
(Numbers 1:17), חדשכם (10:10), בעור (22:5) and דכה (Deuteronomy 23:2). Chabad
scrolls write דכא in the last one; that reading is not offered.

## Verification

`--check` and the unit tests require all of these:

- Every Torah word appears in exactly one row, in order.
- There are 290 open and 379 closed sections, the Rambam's counts.
- The letters come to 304,805: 78,064 in Genesis, 63,529 in Exodus, 44,790 in
  Leviticus, 63,530 in Numbers and 54,892 in Deuteronomy.
- Columns open with the letter ו, except columns 1 (בראשית), 59 (יהודה), 78
  (הבאים), 102 (שמר), 132 (שני) and 184 (מה טבו).

The written rows, 10,270 in all, were also compared with scans of a printed
245-column tiqqun, taken from two collections that do not derive from
tikkun.io: the ORT scroll images collected by
[ScrollScraper](https://github.com/jae-63/scrollscraper) and the column scans
in [young-golomb](https://github.com/doronlevy6/young-golomb). A script
compared the word count of each row and the position of each verse, and rows
it could not decide were compared by eye.

Eleven row ends in four columns differed by one word: column 16 row 37,
column 82 rows 22-23, column 83 rows 12-14 and 28-31, and column 88 row 15.
The importer follows the printed tiqqun there (`PRINTED_ROW_ENDS`). All other
rows matched. This does not make the view a substitute for checking a scroll.

## Judgment calls

- **Blank rows**: the source leaves five rows between sefarim, and the
  importer keeps the required four. It adds the blank row before and after
  the Song of the Sea.
- **Special letters**: only the large and small letters that the Jewish
  Encyclopedia's Masoretic table lists without reservation are marked, plus
  the broken ו of שלום (Numbers 25:12). Disputed large letters are left out.

## Source license

```text
The MIT License (MIT)

Copyright (c) 2015 Akiva Gordon

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
