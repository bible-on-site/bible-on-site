# Articles and authors

> Part of the [app specification](README.md) at pinned commit
> `7fccbac28a28a37c6749e79935a64f31a487c683`.

Articles are the rabbinic-literal content layer: written by authors,
attached to perakim, readable in the reader's articles mode, browsable in
dedicated pages, and searchable. This spec covers authors, article lists,
the article detail reading experience, and the metadata contracts.

Evidence: [`Services/ArticleService.cs`](../../../app/BibleOnSite/Services/ArticleService.cs),
[`Models/Article.cs`](../../../app/BibleOnSite/Models/Article.cs),
[`Pages/ArticlesPage.xaml`](../../../app/BibleOnSite/Pages/ArticlesPage.xaml),
[`Pages/ArticleDetailPage.xaml.cs`](../../../app/BibleOnSite/Pages/ArticleDetailPage.xaml.cs),
[`Pages/AuthorsPage.xaml`](../../../app/BibleOnSite/Pages/AuthorsPage.xaml),
[`ViewModels/ArticleDetailViewModel.cs`](../../../app/BibleOnSite/ViewModels/ArticleDetailViewModel.cs).

## 1. Data model

- **Article**: id, perekId, authorId, name, abstract (HTML — the lead),
  full content (HTML, fetched separately), priority, reading metric
  (word count / estimated seconds / words-per-minute / calc version /
  source hash), coverage verification flag, covering sources (perekId+pasuk
  list — where the article's coverage of the perek begins).
- **Author**: id, name, details, image URL, articles count — delivered in
  the starter snapshot ([startup-and-connectivity.md](startup-and-connectivity.md) §2).
- **Reading metrics** are server-computed and ride the starter snapshot so
  reading-time badges render offline.
- List previews: the article's search excerpt wins over the opening preview
  when present. The short abstract strips HTML (including a leading H1
  extraction) for list display.

## 2. Hebrew-date article overrides

The starter snapshot carries `articleHebrewDateOverrides`: recurring
(month, day) → article assignments. When the reader's context date — the
calendar-selected date **or** today — is a date whose scheduled perek is
the open perek, the override article is surfaced. Month numbering is the
uniform scheme with 13/14 = Adar I/II. Contract details in
`StarterService.ResolveHebrewDateOverride`; user-facing effect: holidays
and special dates surface their thematic article inside the reader's
article panel.

## 3. Authors page (הרבנים)

- Lists all authors from the starter snapshot with images, names, details,
  article counts.
- Search field (`AuthorsSearchInput`, placeholder `חיפוש רבנים...`) with
  clear button — filters locally.
- Tapping an author pushes `ArticlesPage?authorId=&authorName=` — the
  author's article list.

## 4. Articles page

- Scoped browsing: all articles, per-perek, per-author, or per-division
  (parasha/masora/moed scopes) — the scope is a navigation parameter.
- Grouped lists (`ArticleListGroup`); rows show name, abstract preview,
  reading-time badge, author, coverage markers.
- Articles open `articleDetail?articleId=&perekId=`.

## 5. Article detail page

- **Chrome**: shared top bar, article-name title, share button
  ([sharing.md](sharing.md)), reading-progress hairline
  (`ArticleReadingProgressBar`).
- **Content**: author name line, reading-time badge
  (`ArticleDetailReadingTimeBadge`), the abstract styled as a lead, then the
  full HTML body rendered through the shared `HtmlView`
  ([text-display.md](text-display.md) §6), scaled by the article font
  factor.
- **Search landing**: `searchExcerpt`/`searchPhrase` query parameters — the
  match is highlighted in the rendered HTML and the scroll view lands it
  below the top chrome.
- **Reading progress**: word-weighted fraction through the same
  `ReadingProgressEngine` contract as the perek reader
  ([perek-reader.md](perek-reader.md) §8), driven by the article's stored
  progress regions.
- **Loading/error states**: a status message line (`LoadStatusMessage`)
  covers loading and failure — the fetch failures degrade to the cached
  abstract-only rendering where possible.
- Article content is fetched by id (`ArticleById`) on opening; list-level
  data comes from per-perek/per-author queries or the starter snapshot.

## 6. In-reader articles mode

The perek reader's מאמרים mode (and the division readers' equivalents)
lists the unit's articles — see [perek-reader.md](perek-reader.md) §10.
Badge counts come from the starter per-perek counters indexed by
`perekId - 1` (0 or unloaded = no badge).

## 7. Dedications

`DedicationService` resolves dedication lines for reader surfaces:
dedication scopes apply directly or through the perek → sefer → helek
ancestor chain; expired rows are excluded server-side. Dedication lines
render under the perek reader's header when present
(`GetDedications(context)` operation — [data-contracts.md](data-contracts.md)).

## 8. Offline behavior

- Article lists render from the starter snapshot offline; article **bodies**
  require connectivity unless previously viewed in-session (no durable
  article-body cache exists at the pinned commit — explicit gap).
- Failures keep rendered content; refresh is lazy per open.

## Acceptance criteria

- AC-1: Airplane mode: authors list with counts renders; opening an article
  body fails gracefully with a retryable status.
- AC-2: A search-hit article opens with the phrase highlighted and scrolled
  into view.
- AC-3: Reading-time badges render offline once the starter snapshot exists.
- AC-4: The article reading-progress hairline reflects word-weighted
  position and reaches full at the end of the article.
- AC-5: On a date with a Hebrew-date override, the reader's article panel
  surfaces the assigned article for the daily perek.
- AC-6: Tapping an author in an article detail or list navigates to the
  author's scoped article list.

## Test mapping

- Unit: `ArticleService` tests, article model preview/abstract tests,
  reading-progress engine tests, override resolution tests in
  `StarterService` tests.
- E2e: article browsing and search-landing scenarios.

## Gaps

- No durable offline cache of article bodies at the pinned commit — a
  reimplementation may add one but must not regress the online-first
  freshness behavior.
- The exact grouping/ordering rules of the articles list page per scope
  live in `ArticlesViewModel`; the contract is scope fidelity and stable
  ordering by priority/name.
- Rich content embedded in article HTML (images, video lessons) renders
  through the bounded HTML subset; lesson playback itself is
  [recitation.md](recitation.md) §5.
