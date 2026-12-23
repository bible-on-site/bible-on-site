# Sharing and copy behavior

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

Every share produces canonical public URLs on the Hebrew-spelled origin
**`https://תנך.co.il`** — the website is the public face, and shared links
must land correctly for recipients who don't have the app.

Evidence: [`Helpers/ScriptureShareLinkBuilder.cs`](../../../app/BibleOnSite/Helpers/ScriptureShareLinkBuilder.cs),
share call sites in `Pages/PerekPage.xaml.cs`, `ParashaPage.Selection.cs`,
`MasoraPage.Recitation.cs`, `MoedPage.Recitation.cs`,
[`ViewModels/ArticleDetailViewModel.cs`](../../../app/BibleOnSite/ViewModels/ArticleDetailViewModel.cs).

## 1. Scripture sharing (normative)

### URL grammar

| Context | URL |
| --- | --- |
| Whole perek | `/929/{perekId}` |
| Perek + pasuk anchor | `/929/{perekId}#pasuk-{n}` |
| Selection within a perek | anchored at the **first selected pasuk in ascending order** — **unless the selection covers the whole perek** (count == pasuk count, first == 1, max == count), in which case it is the whole-perek share with no anchor |
| Division-reader selection | anchored at the **first selected pasuk in rendered reading order** as `/{divisionRoot}/{unitSlug}#pasuk-{perekId}-{pasukNumber}[-{anchorScope}]` — canonical coordinates in the anchor, so a unit crossing perakim or a Haftarah jumping sefarim still lands on the shared pasuk itself. `anchorScope` is appended only when the selected occurrence has one (for example an auxiliary/custom reading or repeat); the primary reading occurrence omits it |
| Division fallback | missing unit slug or invalid coordinates → the precise canonical `/929/{perekId}#pasuk-{n}` URL — never a broken link |
| Empty selection | no share at all (empty string, nothing shared) |

### Text format

The shared/copied scripture body (`FormatPerekText`):

```
{source line — e.g. בראשית א}

{pasukNumHeb}. {pasuk display text}
{pasukNumHeb}. {pasuk display text}
…
```

- Pesukim are ordered ascending by pasuk number regardless of selection
  order.
- Pasuk text is the **display text** — with masking/taamim transforms as
  the user sees them (copy shares what the user reads).
- Exactly one URL copy is appended on its own line at the end for shares
  (`AppendToSharedText`); copy-to-clipboard uses the plain text format.

### Entry points

- Chapter share: the home-build reader menu's שיתוף action shares the whole
  chapter.
- Selection share: the selection-bar share action — visible whenever pesukim
  are selected in any reader.
- Copy: the selection-bar copy action writes the same text format (without
  depending on a share sheet).
- All use the platform share sheet (`Share.RequestAsync`); share failures
  are caught and logged — never crash.

## 2. Article sharing

- Share button in the article detail chrome.
- Shared content: text `{articleName} - {authorName}`, uri
  `https://תנך.co.il/929/{perekId}/{articleId}`, share-sheet title
  `שתף מאמר`.

## 3. Platform notes

- The share sheet is the platform-native one on all platforms.
- URL encoding: Hebrew characters in the origin/slug remain in Unicode in
  the user-visible string (the Hebrew-spelled origin is the brand);
  unit slugs are percent-encoded where required by the path grammar.
- There is no copy-to-clipboard fallback UI beyond the copy action —
  share-sheet cancellation is a no-op.

## Acceptance criteria

- AC-1: Sharing a whole perek produces `/929/{id}` with no anchor.
- AC-2: Sharing pesukim 2-4 of perek 1 anchors `#pasuk-2`; selecting every
  pasuk of the perek produces no anchor.
- AC-3: Sharing from a parasha reader produces a `/{division}/{unit}` URL
  whose anchor carries canonical coordinates that open correctly on the
  website.
- AC-4: A Haftarah selection spanning into another sefer still produces a
  URL that lands on the shared pasuk.
- AC-5: Copied text matches exactly what the user sees (masking applied).
- AC-6: Sharing an article produces the `/929/{perekId}/{articleId}` link
  with the name-author text.
- AC-7: Airplane mode does not prevent sharing (URLs are constructed
  locally).

## Test mapping

- Unit: `ScriptureShareLinkBuilder` tests (selection grammar, whole-perek
  degradation, division fallbacks, scope anchors, formatting).
- E2e: share-sheet invocation is platform UI — covered by button-wire
  assertions rather than end-to-end sheet interaction.

## Gaps

- The exact share-sheet titles per platform are OS-rendered; the contract
  is the content payload.
- No sharing of perushim content as a distinct feature at the pinned commit
  (commentary is shared only as part of what the user copies manually).
