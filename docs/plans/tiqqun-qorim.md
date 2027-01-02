# Plan: תיקון קוראים in scroll layout

**Status:** the website view and first native iOS and Android readers are implemented, and the offline content pack exports the scroll layout. Android also renders the special-day readings and their Torah-scroll divisions from the bundled content database. The native readers still use the shared JSON asset for the scroll layout; moving them to the pack and deeper parity with the website remain planned.

The scroll layout ([torah-scroll-layout.md](../data/torah-scroll-layout.md))
is one shared source. Every client renders the same 245 columns of 42 rows and
never wraps rows on its own.

## Website

`/תיקון-קוראים` lists the 54 parashot, and `/תיקון-קוראים/{parasha}` shows the
columns each one is written on: the scroll spelling facing the vocalized text,
row against row, both in Al Heperek. It opens on the scroll side alone, drawn
as a Sefer Torah: rollers whose thickness follows the place in the Torah,
scored lines, and a stitched seam every four columns, a common sheet length
rather than sourced data. The reader can show both sides or the vocalized one,
and choose bare rollers (עצי חיים) or an upright case (תיק). The case
follows Mizrahi custom: one body of carved silver around the scroll, on a single
base and under one large cone, with a lining, rimonim, browner parchment and a
crimson cloth. Ornament keeps to vines, beads and pomegranates, and avoids any
cross-like shape.

The bare rollers follow Ashkenazi custom: turned wooden staves with crowned
handles, and silver-hooped discs engraved with Mishlei 3:18. A pointer lies on
the blue cloth above the parchment.

The silver and the wood are not drawn but rendered in Blender:
`scripts/tik/render.py` models the case for three screen widths and
`scripts/tik/render_rollers.py` the staves and the pointer. The pictures are
committed beside the page, which repeats the scripts' measures, so change both
together. The scroll
stays live text between the pictures, its staves standing on the case's floor.

A parasha opens on its first row, which is usually far down a column, and
changing the view keeps the column and row in place. On the scroll side,
pressing a row shows it vocalized; from the keyboard Enter walks down the rows
and Escape closes. A phone has no room for two columns, so there each scroll
row stands under its vocalized row. Both pages lie on a velvet cloth,
and the parchment is unrolled when a page opens.

The list of parashot is itself one open scroll with a sefer on each column.
Above it hangs a silver shield (טס) whose plate names the parasha of the coming
Shabbat, and a pointer (יד) marks it in the list. The schedule is Israel's,
computed as in the MAUI app and pinned to the same published schedule.

Special days have pages of the same kind, with one scroll for each Sefer Torah
taken out. The reader picks the division of the aliyot (Shabbat, weekday,
custom or joined parasha), starting from the custom saved in the reader
settings.

The haftarah lies below on a scroll of its own, in the same casing and views.
No tradition says where its columns and rows begin, so `haftarah-scroll.ts`
breaks them for even rows and keeps the open and closed sections. It shows one
custom at a time, starting from the saved one.

Possible later additions: the second festival days of the diaspora, joined
parashot on one page, and recitation that follows the rows.

## Native apps

### 1. Offline content pack

The bundled scripture SQLite carries the layout next to the aliyah tables:

- `tanah_scroll_row`: column, row, whether an open section ends it.
- `tanah_scroll_block`: column, row, block, separator, and the first and last
  word coordinates.
- `tanah_scroll_word`: coordinate, written letters where they differ from the
  corpus, special letter index and form.
- `tanah_scroll_source`: provenance and license.

The schema lives in `data/sqlite/tanah_structure.sql` and the writer in
`data/sefaria/pipelines/tanah-view/src/reading_units.rs`, called from
`commands/sqlite.rs`. The layout JSON is a `perushim_pipeline` input in
`devops/github/ci/determine-changes.ts`; the regenerated pack is committed and
verified against the canonical corpus. Rust tests repeat the word coverage and
letter-count checks. Pinning the tables in the bundled database contracts of
both apps and moving the native readers from the shared JSON asset to these
tables are the remaining parts of this step.

### 2. Android

The Parasha reader opens a unit as scroll columns: one line per scroll row,
scaled so the longest row fits, with the section and song spaces from the
blocks. It opens on the parasha's first row, keeps the open column and row when
the view changes, and lets a scroll row peek at its vocalized text in place.
A phone in portrait shows one side at a time, and tapping a vocalized row
returns to the scroll spelling in the same place. Tablets and landscape can
show both sides. The reader remembers whether the scroll sits on bare rollers
or in a תיק. Its Haftarah lies below on a computed scroll of its own, one
custom at a time starting from the saved custom. `TikkunFlowView` keeps its
greedy flow for books outside the Torah and for the chapter reader.

The Android catalog also lists the website's Eretz-Yisrael special days. Each
occasion opens in the tiqqun reader with one surface per Sefer Torah taken
out, the documented division of its aliyot, the editorial notes, and its
Haftarah variants. Days without a Torah reading open directly on the Haftarah.

Still to bring forward from the website: the Blender-rendered casing, pointer
and cloth; and the remaining aliyah division choices of the weekly parashot.

### 3. iOS

The Parasha unit pages have a first tikkun mode: one scroll column per page,
with the same texts, scaling, casing choice, toggle and opening-row scroll as
the website. It still needs the exported content pack instead of the JSON
asset; richer casing imagery and special-day coverage can follow in both apps.

### 4. Existing MAUI app

It receives the regenerated pack only. Its tikkun mode stays as it is.

### Order

Move both native readers from the shared JSON asset to the content pack next.
Then deepen native parity with the website in separate Android and iOS pull
requests.
