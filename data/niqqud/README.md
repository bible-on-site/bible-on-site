# Niqqud

The Rust library and CLI analyze pointed Hebrew. The default reader uses
the local qri, grammatical rules and independent meteg evidence. Every
decision addresses a Hebrew letter in a raw spoken segment. This leaves
the database text, ketiv offsets and recitation hashes intact.

## Local reader

From `data/`, run `cargo run --release -p niqqud -- local PATH_TO_TANAH_VIEW`
for verse-aware rules alone. Add `--geayot niqqud/print-geayot.json` for
the default edition. See [regeneration and position format](../../docs/data/niqqud.md).
The command emits one record per verse with raw segment numbers, originals,
pointed words and rule findings. A final record supplies totals, source
metadata and the ordered qri hash. No network access is needed.

The site, apps and compiler do not consult MAM or a modern transcription
of Letteris. The optional comparison commands below use separate formats
and attribution. Keep their output outside the production build.

## Comparison and analysis

From `data/`, run the following commands. Only `fetch` and `fetch-letteris`
need the network and `curl`. Give each a new path under an existing parent.

```sh
cargo run -p niqqud -- analyze "לָאוֹר֙ תֹ֙הוּ֙ בְּרֵאשִׁית"
cargo run -p niqqud -- fetch target/mam
cargo run -p niqqud -- verse target/mam Gen.1.1 "בראשית ברא אלהים את השמים ואת הארץ"
cargo run -p niqqud -- verse target/mam Ps.9.14
cargo run -p niqqud -- fetch-letteris target/letteris.txt
cargo run -p niqqud -- verse target/mam Lev.25.2 --letteris target/letteris.txt
cargo run --release -p niqqud -- read target/mam --letteris target/letteris.txt > target/reader.jsonl
cargo run --release -p niqqud -- audit target/mam ../web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json
cargo test -p niqqud
```

For one comparison add `--verse Gen.8.17` to the audit. For all comparisons
add `--jsonl` and redirect stdout to a local file. The final line gives the
counts and attribution. Keep it with the readings. Each verse contains the
reference, the proposed reading, both display projections and a list of words.
Positions count from one. The perek number is absolute, the pasuk number is
within that perek and the segment number counts every raw segment, including
skipped ketiv and breaks. Letter positions count Hebrew base letters within
a word. Maqaf separates words for indexing.

## How to read the results

- `analyze` labels sheva, dagesh, shuruq, mappiq and pashta. Each finding
  includes a rule or a ruling URL. Uncertain readings have an unresolved
  label and receive no emphasis. A decision is a rule prediction unless
  supported by an explicit mark or a cited ruling.
- `verse` selects qere and combined cantillation by OSIS id. Bare words take
  the reference points and accents. Already marked words keep their other
  signs and use the reference vowels, consonant points and unambiguous
  pashta or qadma corrections. Equal sets of points keep the input order.
  Input spaces, maqaf and punctuation stay in place.
- A lone qadma on a sheva is flagged as `qadma_unresolved` unless an aligned
  reading gives a clear vowel for the same accent. In דברי הימים ב ו טז
  the [MAM note](https://he.wikisource.org/wiki/ויקיטקסט:מבוא_למקרא_על_פי_המסורה/פרק_ה#ספר_דברי_הימים)
  records a sign above the dalet. The reading לְעַבְדְּךָ֨ carries stress
  on the final kaf. The input stays available in `original`.
- U+05A8 before zaqef qatan in the same word or maqaf compound is
  [מתיגה](https://he.wikisource.org/wiki/ויקיטקסט:מבוא_למקרא_על_פי_המסורה/פרק_ד).
  The engine preserves its position and labels it as `metiga`.
- The reader keeps hataf qamats (U+05B3) and hataf patah (U+05B2) on
  א ה ח ע. On other letters it uses qamats qatan (U+05C7) for the short
  o vowel in שִׁבׇּלִים and מׇרְדׇּכַי, and evaluates hataf patah as sheva
  in context. These conventions apply to `analyze`, `verse` and `audit`.
  Each word retains its input in `original`. The audit also reports the
  unmodified reference text.
- Render non-guttural hataf segol as mobile sheva in וּבְצֶלְצְלִים
  and the six Aramaic occurrences in Daniel and Ezra. The finding
  `non_guttural_hataf_segol` distinguishes the source of גְּלִי in
  [דניאל ב ל](https://he.wikisource.org/wiki/דניאל_ב/הערות_נוסח#ל)
  from the ordinary sheva in דניאל ב יט. This is a reader convention.
  Keep the divine name's qere sign on yod even with a prefix. In
  [תהלים קמד טו](https://he.wikisource.org/wiki/תהלים_קמד/הערות_נוסח#טו)
  the preceding shin takes segol as in סימנים.
- `audit` aligns the site's qri by verse and exact consonants in every word.
  A spelling or segmentation mismatch blocks reference transfer for the
  entire verse. Missing and mismatched verses still get rule analysis on
  the site's reading. The two placeholders in יהושע כא לו-לז count as
  missing. Alignment and change counts measure agreement between editions.
  Accuracy against Simanim or a reviewed כסא רחמים corpus remains unmeasured.

## Print geayot

The local reader accepts ordered locations checked against the qri digest,
raw segment, letter index and expected consonant. It adds U+05BD only
after stress, sheva and dagesh analysis. Existing strokes, accented letters,
the name itself, short qamats, reduced vowels and adjacent alternatives
are protected. A full holam or shuruq may put the stroke on the preceding
consonant. A candidate in the last word must precede the existing silluq.
The finding rule is `letteris_print_1866`.

The scans were deskewed and split into columns and lines. A consonant
recognizer aligned the lines with the local qri. Vertical shapes in the
pointing band were checked for letter placement, competing marks and a
matching stroke in the second copy. The position list also includes
individually inspected Behar marks. A missing position supplies no
evidence for removing a local mark.

## Optional transcription comparison

`read` streams all 23,204 MAM readings as JSON lines in OSIS key order,
followed by a summary and attribution. Use the id to select a passage.
Add `--letteris <file>` to `verse`, `read` or `audit` to opt into supplemental
geayot. The library equivalent is `reading.with_geayot(witness)` with a
complete verse from the same coordinate. An audit enriches only verses
aligned to MAM. Omitting the option
keeps the original analysis and all existing marks.

The pass runs after the engine has decided sheva, dagesh and stress. It
adds U+05BD at specific letters, keeps all existing points and reports
each addition separately.

- `meteg_letteris` records a stroke supported by the
  [Letteris edition](https://github.com/benemanuel/letteris/tree/760fa9220b2a98a450da311139be3a7eb94293dd)
  (GPL-3.0). The CLI verifies the SHA-256 of the separately downloaded file.
  Its 23,202 mapped readings exclude שמות כ יג and דברים ה יז because of
  split verses and multiple cantillation systems. No reading is imported
  from a verse with a different word count or more than one consonantal
  mismatch. A single differing word is skipped. Each candidate requires
  matching consonants and a compatible vowel, accounting for holam and
  shuruq spelling. A silent or unresolved sheva, qamats qatan, an accented
  letter, the divine name and competing nearby strokes are protected.
  In the last word the two final U+05BD positions must agree. Only earlier
  strokes are eligible because silluq uses the same character.
- In ויקרא כה י-יא the evidence supports הַֽחֲמִשִּׁים with a meteg on he.
  The he of הַשְּׁבִיעִת stays unmarked in ויקרא כה ד and ויקרא כה כ,
  as does the he of the plene spelling הַשְּׁבִיעִית in יהושע ו טז.

The [MAM introduction](https://he.wikisource.org/wiki/ויקיטקסט:מבוא_למקרא_על_פי_המסורה/פרק_ג#נוסח_הגעיות_במהדורתנו)
explains the distinction between the base text and additional reading
aids. Keep the witness identifiable in review.

## Decisions and sources

[פרקי אליהו, פרק שירה](https://he.wikisource.org/wiki/פרקי_אליהו_(בחור)/פרק_שירה)
and the כסא רחמים discussions of [long vowels](https://ykr.org.il/question/7033/),
[primary stress](https://ykr.org.il/question/15934/),
[געיא](https://ykr.org.il/question/13919/),
[שתי](https://ykr.org.il/question/6114/) and
[דחיק and אתי מרחיק](https://ykr.org.il/question/שאלה-בדיקדוק/)
inform the rules. Stress, vowel length and cross-word gemination can require
interpretation. The engine withholds the Hebrew long-vowel rule in Aramaic
passages and treats ordinary qamats without a distinguishing edition cautiously.

For הַֽמְלֵאָה in עמוס ב יג, the [MAM note](https://he.wikisource.org/wiki/עמוס_ב/הערות_נוסח#יג)
records hataf patah on the mem. [Answer 13919](https://ykr.org.il/question/13919/)
applies the short-vowel rule and reads silent sheva. The same analysis of
הַֽמְנַשֶּׁה and וְהַֽמְאַסֵּף is an inference from that pattern.

In בראשית כז לא and נחמיה ט ה the local hataf patah after qamats in
תְּבָרֲכַנִּי and בָּרֲכוּ supports mobile sheva. Handle these from the
source vowel before discarding the hataf shape.

The local classifier follows כסא רחמים on an [audible coda](https://ykr.org.il/question/18748/),
[closed syllables](https://ykr.org.il/question/5135/) and
[unaccented כל](https://ykr.org.il/question/18066/). It distinguishes
מָלְכוּ from the suffixed [infinitive](https://biblehub.com/hebrew/4427.htm)
בְּמׇלְכוֹ and the [noun for food](https://biblehub.com/strongs/hebrew/402.htm)
לְאׇכְלָה from אָכְלָה. Other lexical readings include
[ירבעם](https://biblehub.com/strongs/hebrew/3379.htm),
[חפני](https://biblehub.com/strongs/hebrew/2652.htm),
[נכרי](https://biblehub.com/strongs/hebrew/5237.htm) and
[חפשי](https://biblehub.com/strongs/hebrew/2670.htm).
A possible sheva after an ordinary qamats is insufficient evidence by itself.
The display copy follows [Nazir 23a](https://www.sefaria.org/Nazir.23a)
for the extraordinary dot in בראשית יט לג and the first account in
Minhat Shai on תהלים כז יג for the dots above and below לולא.

When readings conflict, prefer a verified ruling of הרב מאיר מאזוז.
Keep exceptions in `rules.rs` with their narrowest applicable scope and a test.
[Answer 11713](https://ykr.org.il/question/11713/) specifies short qamats
and silent sheva in שיר השירים ז ג, ירמיהו ה ו, ירמיהו מט כח and תהלים ט יד.
[Answer 1595](https://ykr.org.il/question/1595/) supplies mobile sheva cases
in במדבר א יח and שמות יח כ-כא. [Answer 5648](https://ykr.org.il/question/5648/)
covers the final tav of אַתְּ. These references support the specific decisions,
not an endorsement of the complete output.

## Al Heperek display

Keep ordinary text for storage, search and copying. Use the following
display projections only with a verified font and shaping engine.

| Finding | Unicode 18 | Legacy Al Heperek with feature support |
| --- | --- | --- |
| שווא נע | U+05C8 | U+05B0 with ss04 |
| דגש חזק | U+05C9 | U+05BC with ss05 |
| קמץ קטן | U+05C7 | Same |
| חטף קמץ | U+05B3 | Same |
| שווא נח, דגש קל, שורוק, מפיק | Original | Original |
| קדמא | U+05A8 | Same |
| מתיגה | U+05A8 | Same |
| פשטא מלרע | Final U+0599 | Final U+0599 |
| פשטא מלעיל | Medial U+05A8 and final U+0599 | Same |

`Reading::display` projects the string. For the legacy path apply each
`Finding::feature()` across its base and marks only. The two switches can
coexist. Al Heperek recognizes the paired marks in a single shaping run.
If a renderer must split the word, use the `legacy_split_feature` values
on their projected base letters instead. These add ss06 on both parts of
a confirmed pair for Al Heperek 1.0.5. Never enable ss06 on a standalone
qadma or a single pashta. Use ordinary text if the renderer cannot position the
[Unicode 18 marks](https://www.unicode.org/versions/Unicode18.0.0/core-spec/chapter-9/)
or apply these per-letter features. A standalone qadma stays a qadma.
The second pashta of a pair marks the end of the word. Compare
אַתָּ֨ה (שמות לד י), אַתָּה֙ (בראשית ג יד) and אַ֙תָּה֙ (בראשית לב יח).

## Optional reference data

[Miqra according to the Masorah](https://bdenckla.github.io/MAM-basics/MAM-simple/reading-mam-simple.html)
is a modern edition informed by the Aleppo Codex. The reference loader pins
a revision and verifies the combined SHA-256 of the 24 MAM-simple files,
using Sefaria numbering. It selects qere, keeps combined cantillation,
and leaves commentary and repeated good endings out of the running text.

Credit for the text goes to [Hebrew Wikisource](https://en.wikisource.org/wiki/User:Dovi/Miqra_according_to_the_Masorah#beginning)
and in Hebrew to [ויקיטקסט](https://he.wikisource.org/wiki/מקרא_על_פי_המסורה#ראש).
Seth (Avi) Kadish prepared the edition with Erel Segal-Halevi and Benjamin
Denckla. Distribute adaptations of that text with attribution, a description
of the changes and the [CC BY-SA 4.0 license](https://creativecommons.org/licenses/by-sa/4.0/).
See the [source license](https://github.com/bdenckla/MAM-basics/blob/c3fbed30ec44877fb4707890c0c8a9b06aeaa8c7/MAM-simple/LICENSE.md).
The Rust code follows the workspace license.
