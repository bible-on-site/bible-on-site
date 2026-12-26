# Text display, fonts, RTL, theming, and accessibility

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

Scripture typography is a core product feature of this app: the text carries
full niqqud and taamim, is justified, RTL, and user-scalable. This spec is
normative for every surface that renders scripture, commentary, or article
text, and defines the typeface for native app UI.

## 1. Fonts

### Native Android and iOS

Bundle Al Heperek Regular, SemiBold, and Bold from
`web/shared/branding/fonts` for offline use. Use Al Heperek for all app UI
and reading text, including scripture, commentary, articles, drawn text,
and decorative letters. Use the matching face for emphasis, retain text
scaling, and do not select Taamey D or another text family based on a
legacy preference. Icon glyphs and assets are separate from text.

### Historical MAUI reference

Evidence: [`Helpers/ScriptureFonts.cs`](../../../app/BibleOnSite/Helpers/ScriptureFonts.cs),
[`MauiProgram.cs`](../../../app/BibleOnSite/MauiProgram.cs) font registration.

| Face | Role | Registration |
| --- | --- | --- |
| **Al Heperek** (`AlHeperekUI-Regular.ttf`, alias `AlHeperekRegular`) | **the** scripture face — every pasuk glyph everywhere: all readers, focused-pasuk overlay, שניים מקרא rows, and the drawn תיקון קוראים flow. The bundled release at the pin is **v1.0.2** (`docs/branding/font-manifest.json`), using the Moreshet (`ss03`) Hebrew drawings with full niqqud + taamim coverage; it replaced Taamey D in #3685 | bundled from `web/shared/branding/fonts`; SemiBold/Bold variants registered for UI emphasis |
| **Taamey D** (`TaameyD-Regular.ttf`, alias `TaameyD`) | bundled alternative traditional taamim face, kept registered; license file ships alongside | bundled |
| **Fluent System Icons** (`FluentSystemIcons-Regular.ttf`, alias `FluentIcons`) | all iconography — glyphs referenced by name from `Resources/Fonts/FluentUI.cs` | bundled |

Contract points:

- The pasuk font is set as a **local value** on the pasuk label control so no
  implicit style can override it; spans without their own font family inherit
  it on every platform (qri/ktiv spans, reciting/selected word highlights,
  `{פ}`/`{ס}` markers). The pasuk-number marker is the deliberate exception —
  reader chrome uses the app's main UI face.
- Drawn presentations (the תיקון קוראים flow canvas) cannot use the registrar
  alias — each platform resolves the font through its own native loader
  (Android asset filename, iOS PostScript name `AlHeperekUI-Regular`, Windows
  `uri#family`). The drawn flow additionally shapes once through the embedded
  Regular TTF and paints pre-baked base/mark contours from
  `Resources/Fonts/AlHeperekUI-outlines.json`. That outline asset pins
  `FontSha256` to the packaged TTF and the app **fails asset loading** when
  they drift, rather than silently drawing contours for another font build;
  a font upgrade must regenerate the outline asset. This is how hiding
  marks preserves the exact shaped bases without substituting a stripped
  string. A reimplementation must reproduce the same visual identity,
  ideally by bundling the same font files (they are in the repo). Note the
  font is **not** open-licensed: `AlHeperek-license.txt` is a restricted
  proprietary DoradSoft license — the project's own apps/sites are
  authorized, but independent reuse or redistribution of the font files is
  not granted.
- Icons are font glyphs, not images — they must mirror with the RTL layout
  only where explicitly chosen (see [navigation.md](navigation.md) §5 capsule
  glyph rules).

## 2. Font scaling and spacing preferences

Evidence: `PreferencesService` font region (#2461),
[`Helpers/TextSpacing.cs`](../../../app/BibleOnSite/Helpers/TextSpacing.cs).

- **Master font factor** (`fontFactor`, default 1.0): global text scale.
- **Per-category percentages** (each 50-200%, default 100%):
  `pasukFontPercent` (pasuk text + number markers in every reader, including
  שניים מקרא/תיקון קוראים), `perushFontPercent` (perush name + content,
  inline and focused), `articleFontPercent` (article detail and Tanahpedia
  entries). Effective scale = master × percent / 100. There is deliberately
  **no** perush→pasuk coupling — each category is independent.
- **Reading letter spacing** (`readingLetterSpacing`, default 0.65
  device-independent units, range 0-2): extra character spacing applied by
  the text shaper to scripture text. Interface text uses a fixed 0.3.
  Platform conversions: Android em units, WinUI thousandths of an em, iOS
  point-based kerning applied as a single attribute across all runs to
  preserve shaping and highlight ranges.
- Changes apply live: the display-sync coordinator re-renders realized
  pesukim and re-checks commentary materialization on every preferences
  change — no restart, no navigation away.
- Font-size changes force a re-render of formatted spans (Android bakes span
  sizes at application time; recycled cells must re-convert at the resolved
  size — #2070 regression).

## 3. Text rendering rules

Evidence: [`Controls/PasukTextLabel.cs`](../../../app/BibleOnSite/Controls/PasukTextLabel.cs),
[`Controls/PasukUILabel.cs`](../../../app/BibleOnSite/Controls/PasukUILabel.cs).

- **Justification**: pasuk text is fully justified to both edges (#2402),
  using each platform's native justification (Android JustificationMode, iOS
  paragraph-style alignment, Windows TextAlignment.Justify); the last/short
  line keeps its natural edge.
- **Direction**: pasuk text is **pinned RTL on the control itself** (#2964)
  — never inherited from device locale. This matters because iOS resolves a
  "natural" base writing direction from the user's language preference, so
  on an English-locale device justified pasuk lines would flush left without
  the explicit pin. **A reimplementation must pin Hebrew directionality on
  the text, not the container or the system.**
- **Selectivity**: list rows are not text-selectable (the five-handler input
  chain owns the pointer stream); the focused-pasuk overlay opts into native
  selection/copy on Windows (#2766).
- **Pasuk numbers** render in Hebrew letters (geresh/gershayim conventions),
  including additional-letter notation for split books.
- **{פ}/{ס} markers** (parasha petucha/setuma) render inline in the
  scripture face.
- **Qri/ktiv**: the canonical text carries qri/ktiv segment types; the
  display renders the qri form (the read form) as scripture text — identity
  for search/recitation is always canonical-segment based, display is a
  transform (see [perek-reader.md](perek-reader.md) §5).
- **Highlighting**: during recitation the currently-spoken word is
  highlighted live, including in the focused-pasuk view; selected pesukim
  paint a selection background. Highlight spans must survive font/kerning
  application (iOS single-attribute kerning rule above).

## 4. Theming

- The app has **no manual theme preference** — it follows the system
  dark/light theme (`AppThemeBinding` throughout; `RequestedThemeChanged`
  listeners repaint realized rows, the tikkun canvas, and the bottom bar
  live).
- Palette: brand primary (light) / accent-on-dark pairs, surface/surface-dark,
  commentary text colors — concrete values in
  [`Resources/Styles/Colors.xaml`](../../../app/BibleOnSite/Resources/Styles/Colors.xaml).
  The status bar color follows the reader toolbar surface.
- Reader chrome band colors differ between navigation models (white/`#111C2C`
  in home builds) — see [navigation.md](navigation.md).

## 5. Accessibility

Evidence: `Services/AccessibilityStatement.cs`, semantic annotations across
the XAML inventory, platform handler customizations.

- The **accessibility statement** itself lives on the website (single source
  that cannot drift, #2396); the app opens it in the browser from
  Preferences → support, with a Hebrew error alert if the launch fails.
- **AutomationIds** are pervasive and stable — they double as the e2e hook
  surface; key ids are enumerated per screen in these specs. A
  reimplementation should treat the accessibility tree as contractual:
- **Semantic descriptions** exist for every icon-only button (Hebrew labels:
  חזרה, מסך הבית, השמעת הפסוק, כלי הקריאה, פרושים, מאמרים, מסך מלא…).
- Icon+label rows in menus keep their CheckBox and Label as **separate**
  accessibility elements — collapsing the subtree would strip the check
  state semantics on iOS (#3252).
- Only the displayed carousel page is in the accessibility tree; off-screen
  pages are excluded (`ExcludedWithChildren`), and the exclusion moves with
  the **displayed** page rather than the carousel's reported current item
  (which lags programmatic scrolls).
- Decorative/transient surfaces (overlays beneath focus, the carousel while
  a modal overlay is up) are excluded from the tree while covered.
- The reading-progress bar and badges are informational chrome.

## 6. HTML content rendering

Evidence: [`Controls/HtmlView.cs`](../../../app/BibleOnSite/Controls/HtmlView.cs).

- Commentary, articles, and Tanahpedia content render from HTML through the
  shared `HtmlView` control (HtmlAgilityPack parsing → native spans/links).
  It supports: bold/italic/underline formatting, headings, line breaks,
  RTL direction enforcement, justified alignment, line height, font scaling
  through the category factors, link taps routed through the content-link
  classifier ([navigation.md](navigation.md) §6), and lazy content loading
  (`ContentLoader` pattern — a spinner shows until the body materializes).
- HTML rendering is a **bounded** subset — it is not a browser. Unsupported
  markup degrades to text. Script/style/navigation-capable embedding is not
  part of the contract.

## Acceptance criteria

- AC-1: Every pasuk glyph renders in the bundled scripture face on all
  platforms, including drawn presentations, independent of system font or
  locale.
- AC-2: On an English-locale device, justified pasuk lines are flush-right
  (RTL), never flush-left.
- AC-3: Changing the master font factor or any category percent re-renders
  open readers live at the correct sizes — including recycled list rows.
- AC-4: Letter spacing applies to scripture text without breaking word
  highlighting ranges during playback.
- AC-5: Switching the system theme repaints all reading surfaces live with
  no restart.
- AC-6: A screen reader announces icon-only buttons by their Hebrew
  descriptions and never exposes off-screen carousel pages.
- AC-7: Links inside rendered commentary/article HTML obey the content-link
  classification (native navigation vs browser vs ignored).
- AC-8: Native Android and iOS use only the bundled Al Heperek Regular,
  SemiBold, and Bold for app UI and reading text, online or offline and
  after upgrade. Legacy MAUI font choices do not select an alternative
  native text face. Icon rendering is unchanged.

## Test mapping

- Unit: font/scaling normalization tests, `TextSpacing` conversion tests,
  pasuk marker/masking/taamim transform tests, `TikkunGlyphRun`/outline-hash
  tests, HTML-rendering tests — `app/BibleOnSite.Tests`.
- E2e: accessibility-tree assertions across the mobile e2e suites (semantic
  descriptions, exclusion rules).

## Gaps

- Exact color hex values live in `Colors.xaml`/`Styles.xaml`; they are brand
  assets catalogued by reference, not re-specified here.
- The full set of supported HTML tags/attributes in `HtmlView` is
  implementation-defined; the contract is the listed feature set plus
  graceful degradation.
- Platform text-shaping edge cases (niqqud rendering quality) depend on the
  bundled font + platform shaper combination; the spec can only require the
  bundled font.
