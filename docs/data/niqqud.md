# Default Tanakh reading

The website, MAUI, Kotlin and Swift readers share
`web/shared/niqqud/reading.json`. It contains only edits to combining marks
and OpenType settings. The existing database supplies every consonant.
The spoken segment and its punctuation stay byte-identical for audio hashes,
timing, links, selection and printed Torah scroll coordinates.

## Editorial policy

- Use the internal niqqud engine's MAM qere with combined cantillation and
  supplemental Letteris meteg positions when every spoken word agrees in
  spelling and order. On a mismatch or a missing reference the engine
  analyzes the existing local reading. This includes יהושע כא לו-לז.
- Preserve local maqaf, paseq, sof pasuq, section markers and ketiv offsets.
  The separate upper and lower Decalogue melodies take priority at their
  mapped coordinates. See [the cantillation mapping](taamim-sources.md).
- In ויקרא כה ד and ויקרא כה כ the he of הַשְּׁבִיעִת carries no meteg.
  In ויקרא כה י-יא read הַֽחֲמִשִּׁים.
- The projected text uses ordinary Hebrew points. In Al Heperek UI 1.0.8,
  ss04 selects mobile sheva and ss05 selects strong dagesh. Preserve whole
  words where possible. On a split double pashta apply ss06 to both the
  medial U+05A8 and the final U+0599. Alternative fonts, copied text and
  text-only exports retain standard Unicode points without custom glyphs.

## Regeneration

Run from the repository root. The fetch commands require new destination
paths, internet access and curl. Reuse the verified local files for later
runs. Keep downloaded editions and intermediate readings out of Git.

```sh
cargo build --release --locked --manifest-path data/Cargo.toml -p niqqud
data/target/release/niqqud fetch data/target/mam
data/target/release/niqqud fetch-letteris data/target/letteris.txt
engine=data/target/release/niqqud
source=web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json
(
  "$engine" read data/target/mam --letteris data/target/letteris.txt &&
  "$engine" audit data/target/mam "$source" --jsonl --letteris data/target/letteris.txt
) | python data/niqqud/compile_reading.py
python -B -m unittest discover -s data/niqqud -p test_compile_reading.py
```

The compiler reads both engine outputs from standard input and verifies both
summaries before writing. Append `--check` to the compiler invocation to compare
without writing.
The test checks all coordinates and the source fingerprint without downloads.
Regenerate after an editorial change or a change to any qri or raw position.
A stale word falls back to its existing standard text.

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

## Attribution

The adapted reading credits [Hebrew Wikisource](https://he.wikisource.org/wiki/מקרא_על_פי_המסורה)
and [Miqra according to the Masorah](https://en.wikisource.org/wiki/User:Dovi/Miqra_according_to_the_Masorah#beginning)
by Seth (Avi) Kadish with Erel Segal-Halevi and Benjamin Denckla under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
[Letteris](https://github.com/benemanuel/letteris) supplies secondary
evidence for meteg positions. The data records the source revisions,
licenses and adaptation. See the [engine notes](../../data/niqqud/README.md)
for the underlying decisions.
