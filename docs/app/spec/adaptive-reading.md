# Adaptive reading and native page-turn decisions (#4262)

This file is the shared tablet, foldable and resizable-desktop decision record
for the website and the native apps. It answers
[#4262](https://github.com/bible-on-site/bible-on-site/issues/4262) and is the
behavioral input to #4263 (website), #4264 (Android), #4265 (iOS) and #4266
(Windows). It coordinates with #2766, #4169, #4170 and #4171.

Unlike most files in this directory, this is a **target-state decision
record**, not an inventory of the pinned MAUI commit. It does not re-pin the
baseline in [README.md](README.md). Where it describes behavior that exists
only in an open pull-request branch, that behavior is evidence for the
decision, not shipped behavior.

## Evidence status and terms

Evidence snapshot:

For pull-request evidence, "head" means the head captured for this record. The
commit hash is the evidence source even if the open branch later advances.

| Evidence class | Exact source | How this record uses it |
| --- | --- | --- |
| Merged website behavior | master `5a7a7c35a7bd9e8f59b96c45b615fa2ceee7d98c`, including #4309 and #4333 | Current web reference behavior |
| Merged Android rewrite-shell behavior | master `5a7a7c35a7bd9e8f59b96c45b615fa2ceee7d98c`, including #4312 and the perushim reader slice #4335 | Current Android rewrite-shell reference behavior |
| Proposed iOS behavior | #4290 head `3bd72942538fbc6da200d3e49314c52ed0026363` | Prototype evidence only; not merged and not a shipping baseline |
| Proposed Windows behavior | #4311 head `6d1af378bbd1bda56a63bc6e521b99632fbf338b` | Prototype evidence only; not merged and not a shipping baseline |
| Browser library | [`doradsoft/flip-book` tag `v0.1.5`](https://github.com/doradsoft/flip-book/tree/v0.1.5) at `b43f42c2476b4a9e0fa3585c47f44abc643f446e` | Published React and vanilla packages pinned by the website |

Terms:

- **Reading unit**: a perek in the 929 reader, or the corresponding parasha,
  masora or moed unit in a division reader.
- **Scripture pane**: the primary reading pane for the current unit.
- **Companion pane**: perushim or articles paired with the same unit.
- **Active pane**: the scripture or companion surface that currently owns the
  user's reading interaction. In a compact layout only one surface may be
  visible, but the semantic active-pane choice can still be retained.
- **Spread**: a two-pane horizontal arrangement. **Tabletop split** is the
  analogous upper/lower arrangement across a horizontal hinge.
- **Usable width**: the width available to the reader after safe insets,
  persistent navigation rails/panes, window chrome and occluding hinge lanes.
  Transient overlays do not reduce it; an on-screen keyboard does when the
  platform resizes the content viewport. **Usable height** is the analogous
  vertical budget and matters for tabletop splits.
- **Anchor pasuk**: the pasuk that owns the top reading edge. If no realized
  pasuk intersects that edge, it is the first upcoming pasuk. This is the
  canonical reading position, not a pixel offset, and it is the continuity
  token for the active-pasuk requirement. Playback highlighting is recitation
  state, not a separate reading anchor.
- **Pesukim selection**: the app's logical editing selection for copy, share
  or recitation. It is not the ephemeral pointer text selection used while
  dragging across rendered letters. Pointer text selection is an input-conflict
  case in §4.2 and is not required to survive relayout or process death.

Normative language follows [README.md](README.md): *must/should/may* are
contract, recommendation and option.

## Lane coordination

- #4263 is closed and its merged website behavior is a reference input here.
  The remaining web/upstream gaps recorded here are follow-up work, not
  evidence that adaptive layout itself is undecided.
- #4264 consumes this contract in the Kotlin rewrite lane. The merged Android
  shell already proves several layout and pager primitives, and #4335 adds real
  compact perushim interaction/restoration evidence. The Kotlin lane now
  includes spread companion integration and substantial reader parity evidence,
  including device-verified keyboard turn ownership inside scripture focus,
  focused controls and transient overlays, and process-death restoration of the
  scripture anchor, intra-pasuk line, selection and paused playback position.
  Pointer text-selection parity remains lane work.
- #4265 consumes this contract in the Swift rewrite lane. #4290 is the
  prototype evidence for the preferred `UIPageViewController` wrapper, not
  the complete iOS reader.
- #4266 consumes this contract in the Windows MAUI lane. #4311 is the spread
  prototype; #2766 remains the broader Windows desktop-UX context.
- #4169 and #4170 are the native rewrite parents whose navigation/state
  ownership this record assumes. #4171 keeps MAUI as the Windows lane rather
  than making a shared browser engine the cross-platform runtime.
- Adaptive layout can ship without a realistic curl/fold animation. The
  animation is an optional rendering upgrade and must not block layout,
  restoration, input or accessibility work.

## 1. Decisions at a glance

| Decision | Result |
| --- | --- |
| D-1 Layout rule | Use a spread only when the usable space can keep both panes readable after text scaling, persistent navigation and hinge occlusion. Otherwise use one pane with a complete compact path to the same content. |
| D-2 Spread arrangement | In a Hebrew horizontal spread, scripture must be physically right and companion content physically left. Across a tabletop horizontal hinge, scripture must be above and companion content below when the split is used. |
| D-3 State continuity | Layout changes must not lose the logical unit, anchor pasuk, active pane, navigation open/pinned state, companion selection, pesukim selection, companion scroll/article state or active recitation. A completed turn has different semantics from a cancelled turn. |
| D-4 Direction | Keyboard and sliding-pager input follow Hebrew logical flow: Left is next and Right is previous. Direct manipulation of a physical RTL page leaf follows the leaf itself: next is a left-edge drag toward the right. |
| D-5 Reduced motion | Reduced-motion users must not receive a page-curl or rotating-fold animation. Use instant relocation or the platform's simple scroll/slide transition. |
| D-6 Native engines | Implement the page-turn **behavioral contract** with native controls. iOS uses a reusable Swift wrapper around `UIPageViewController`. Android uses the portable Kotlin `FlipBook` pager for Android Views. Windows keeps MAUI/WinUI carousel infrastructure. High-fidelity curl/fold polish on Android and Windows is optional and separable. |
| D-7 Reusable code placement | Keep the web packages, Swift library and Kotlin pager together in [doradsoft/flip-book](https://github.com/doradsoft/flip-book). Each platform has its own build, tests and releases. The apps own content and reading state. |

## 2. Single-pane versus spread rule

### 2.1 Normative rule

A reader **must** evaluate spread eligibility in this order:

1. Start with usable width and height, not the physical device class alone.
2. Subtract persistent navigation width before testing the reader. A pinned
   rail/sidebar must never be treated as reading width.
3. Exclude any separating or occluding hinge lane. Content and controls must
   not intersect that lane.
4. Apply text scale exactly once. Either measure the pane minima in the
   current scaled text metrics or scale the reference width budget before
   comparing it. Do not correct again when the platform already expresses the
   change as fewer logical units, as browser zoom does in CSS px. A platform
   accessibility layout that no longer exposes a linear text scale must force
   one pane.
5. Use a spread only if both panes meet their readable minima. Otherwise use
   one pane. A hinge-side pane that is too small must not be compressed just
   to preserve a spread.
6. Re-evaluate live on rotation, fold/unfold, split-window resize, sidebar
   pin/collapse, fullscreen, display scaling and text scaling. The transition
   must not require a navigation or reader reload.

A device-width class may be an input to this calculation but is never
sufficient by itself. A regular-width tablet in split-screen, a desktop window
with a pinned sidebar and a foldable with an occluding hinge can all have less
usable reading space than their device class suggests.

Navigation chrome must adapt with the reader instead of merely overlaying it.
A wide layout may pin a navigation rail or pane only when the space remaining
beside it still passes the reader rule. A compact layout must collapse that
navigation into the platform-appropriate transient or compact control.
Pinning, collapsing or resizing navigation is a layout input: it must trigger
the same live re-evaluation and state preservation as a window resize, never a
reader reload or loss of the current unit.

### 2.2 Current platform evidence

| Platform | Evidence | Status | Consequence for the shared rule |
| --- | --- | --- | --- |
| Website | `TABLET_MIN_WIDTH` is 768 CSS px and is tracked through a live `matchMedia` listener in [`useIsWideEnough.ts`](https://github.com/bible-on-site/bible-on-site/blob/5a7a7c35a7bd9e8f59b96c45b615fa2ceee7d98c/web/bible-on-site/src/hooks/useIsWideEnough.ts#L4-L25). Browser zoom naturally reduces CSS-pixel width. Foldable segment CSS keeps flat content and controls clear of a vertical hinge. | Merged | A live width query is the right web input. The 768 value is product calibration, not a cross-platform constant. |
| Android | `ShellAdaptive.readerLayout` uses a spread at 720 dp or more without a separating hinge, with a 24 dp gutter. A separating vertical hinge uses its two physical sides when each is at least 240 dp; a horizontal hinge uses upper/lower panes when each is at least 160 dp high. A non-separating hinge does not force a spread. The shell separately shows its navigation rail only outside compact width, with enough height and no separating hinge. See [`ShellAdaptive.kt`](https://github.com/bible-on-site/bible-on-site/blob/5a7a7c35a7bd9e8f59b96c45b615fa2ceee7d98c/app-android/app/src/main/java/com/tanah/daily929/dev/shell/ShellAdaptive.kt#L111-L246). | Merged | Hinge geometry outranks the flat width threshold. The same outcome rule applies even though Android uses dp. Navigation visibility is an explicit adaptive input. Since that evidence snapshot the post-rail correction has merged: reader spread activation now measures the reader content width beside the persistent physical-right rail against the 504 dp budget, scaled exactly once by the live font scale, and `ShellAdaptiveReaderWidthTest` pins the activation boundary on both sides. |
| iOS | The #4290 reader uses spread for regular horizontal size class unless Dynamic Type uses accessibility layout. Its home multi-column policy separately requires at least 800 pt. See [`ReaderFlipBookView.swift`](https://github.com/bible-on-site/bible-on-site/blob/3bd72942538fbc6da200d3e49314c52ed0026363/app-ios/TanahDaily929/ReaderFlipBookView.swift#L22-L35) and `HomeLayoutPolicy.swift` at the same head. | PR branch only | Size class plus an accessibility-text cutoff is acceptable on iOS, but the implementation still must account for actual usable width in multitasking. |
| Windows | `DesktopSpreadPlan` uses 1076 dip: at least 700 for scripture, 360-560 for companion at a 0.38 preferred ratio, and a 16 dip gap. The pinned navigation pane decision separately reserves at least 700 dip for reading. See [`DesktopLayout.cs`](https://github.com/bible-on-site/bible-on-site/blob/6d1af378bbd1bda56a63bc6e521b99632fbf338b/app/BibleOnSite/Helpers/DesktopLayout.cs#L38-L67) and [`DesktopSpreadPlan.cs`](https://github.com/bible-on-site/bible-on-site/blob/6d1af378bbd1bda56a63bc6e521b99632fbf338b/app/BibleOnSite/Helpers/DesktopSpreadPlan.cs#L16-L39). | PR branch only | Windows demonstrates the desired explicit formula. Full DPI/text-scaling validation remains open in #4266. |

The website viewport uses `interactive-widget=resizes-content` in
[`layout.tsx`](https://github.com/bible-on-site/bible-on-site/blob/5a7a7c35a7bd9e8f59b96c45b615fa2ceee7d98c/web/bible-on-site/src/app/layout.tsx#L40-L48),
so browser chrome on Android can shrink the content viewport when the keyboard
opens. That is the correct model for the usable-width calculation: chrome and
keyboard space are not reading space.

The numeric values are not unified because CSS px, Android dp, iOS pt and
Windows dip are similar but not identical inputs, and the panes do not yet host
identical content on every platform. The shared contract is the outcome:
both panes remain readable and operable. Platform constants may be calibrated
only through the regression matrix in §7.

The first implementation lanes adopt these evidence-backed calibrations at
reference text scale, adjusted by §2.1 when text scale changes:

| Platform | First-lane activation calibration |
| --- | --- |
| Website | Keep the 768 CSS px live width gate for the immersive Sefer spread, after viewport insets and hinge occlusion. Below it, use the flat one-pane reader with the mounted-state retention contract. |
| Android | Use 504 dp of remaining reader width after persistent navigation and insets, with the 24 dp gutter. On a separating vertical hinge require both sides to pass the 240 dp pane floor; on a tabletop hinge require both sides to pass the 160 dp height floor. Do not spread across a non-separating hinge merely because it exists. |
| iOS/iPadOS | Start from regular horizontal size class plus non-accessibility Dynamic Type, as in #4290. Treat that size class as the platform's multitasking-aware width proxy, but re-check actual pane geometry so a narrow regular-width window cannot produce clipped or overlapping panes. Compact width or accessibility layout always uses one pane. |
| Windows | Use the explicit 1076 dip plan: scripture at least 700 dip, companion 360-560 dip at the 0.38 preferred ratio, and a 16 dip separation, after navigation/pane allowances. Below the plan, use the existing single-pane compact surfaces. |

These are first-lane constants, not proof that every future form factor is
readable. If a lane changes one, it must demonstrate the same no-overlap,
no-clipping and state-preservation outcomes across AR-L1 through AR-L8.

### 2.3 Spread arrangement and compact fallback

- In a horizontal Hebrew spread, the scripture pane **must** be physically
  right and the companion pane physically left. This is unanimous across the
  website Sefer reference, the merged Android policy, the iOS prototype and
  the Windows prototype.
- Across a tabletop horizontal hinge, scripture **must** be above the hinge
  and companion content below it when both segments are large enough and the
  split is used.
- A completed turn **must** update both panes to the same logical unit. A
  transient drag may preview an adjacent unit, but after settle there must
  never be a mixed-unit spread.
- The compact presentation **must** provide a path to the same companion
  content. Acceptable compact presentations include a single-pane swap, a
  bottom sheet, or a sequentially presented companion. Hiding companion
  content with no path to it is not a valid compact fallback.
- When a wide spread becomes temporarily narrow, the user's companion choice
  **must** remain semantically selected. It may be hidden or converted to a
  compact surface while narrow, but widening must restore it without making
  the user reopen it.
- Division readers use the same rules with their own reading unit. A parasha,
  masora or moed unit with companion content arranges scripture and companion
  exactly as the 929 reader does. A unit without companion content must not
  invent an empty second pane; its single scripture column may use the
  platform's comfortable-width cap instead.

## 3. State ownership and continuity

### 3.1 Owners

- The reader navigation model owns the canonical logical unit. The page-turn
  engine is a projection and input mechanism, never an independent source of
  truth.
- A completed in-reader turn **must** retarget the existing reader state in
  place. It must not push a native shell navigation entry merely because
  animation moved between perakim. A browser history write is URL
  synchronization rather than a native shell push and remains governed by the
  website's route contract.
- The primary scripture pane owns the anchor-pasuk observation. Companion
  scrolling must not overwrite it.
- The reader owns companion mode, article/perush selection and per-pane
  scroll positions. The turn engine only exposes commit/cancel/restoration
  events.
- The recitation engine owns playback. It receives explicit committed-unit
  resets; a drag start or cancelled turn must not reset it.
- The outer lifecycle/navigation layer owns durable snapshots. Snapshots are
  versioned, validated before use and atomically discarded when corrupt or
  incompatible. The turn engine may expose serializable state but must not
  write storage directly.

The iOS prototype demonstrates the ownership boundary: a completed in-reader
turn calls `readerDidTurn`, which retargets the canonical route without
arming a shell transition, while `ReaderScrollAnchorPolicy` derives the anchor
pasuk from the primary pane. Its durable route snapshot explicitly does not
invent scroll or article progress. Those are reader-slice state and belong in
the reader restoration contract defined here.

The merged Android perushim slice is also useful evidence, with a narrower
boundary. Its process-death capture includes the navigation stack plus the
perushim sheet's open state, query and list scroll, the focused-pasuk overlay
and session-checked perushim in
[`ProductShellController.kt`](https://github.com/bible-on-site/bible-on-site/blob/5a7a7c35a7bd9e8f59b96c45b615fa2ceee7d98c/app-android/app/src/main/java/com/tanah/daily929/dev/shell/ProductShellController.kt#L98-L115).
[Restoration consumes that payload](https://github.com/bible-on-site/bible-on-site/blob/5a7a7c35a7bd9e8f59b96c45b615fa2ceee7d98c/app-android/app/src/main/java/com/tanah/daily929/dev/shell/ProductShellController.kt#L173-L196).
It does not yet capture the scripture anchor pasuk, pesukim selection or
playback. The merged-wide-companion evidence is deliberately narrower than the
merged compact evidence: #4335 added real compact sheet, inline and
focused-pasuk perushim interaction, but it did not implement docked wide
companion content. On the cited master, the wide adaptive companion pane still
renders only the placeholder `COMPANION_EMPTY_COPY` in
[`ScaffoldScreenView.kt`](https://github.com/bible-on-site/bible-on-site/blob/5a7a7c35a7bd9e8f59b96c45b615fa2ceee7d98c/app-android/app/src/main/java/com/tanah/daily929/dev/shell/ScaffoldScreenView.kt#L281-L310).
That evidence validates companion interaction ownership; it is not proof that
Android already satisfies the matrix below.

### 3.2 Continuity matrix

| Transition | Logical unit | Anchor pasuk and reading position | Active pane, navigation and companion state | Pesukim selection | Recitation |
| --- | --- | --- | --- | --- | --- |
| Completed turn | Commits exactly once to the target unit. | Moves to an explicitly requested landing pasuk when the turn carries one; otherwise to the target unit top. | Both panes settle on the same target unit. Companion mode/tab persists when still available. Perush selections carry forward according to their owning selection scope (for example website global/sefer storage or native reader-session state), filtered for target availability without silently discarding out-of-scope stored choices. A unit-scoped open article/perush detail closes unless the completed navigation explicitly targets compatible content. Stale source-unit content must never render under the new unit. | The app's editing selection for copy/share/recitation clears on a completed unit change, matching the existing reader contract. Commentary-scoping filters that are explicitly per-unit follow their own contract. | Stops or resets because the unit changed. Playback from the old unit must not continue into the new unit. |
| Cancelled turn | Unchanged. | Unchanged. | Unchanged; the source pair becomes fully visible again. | Unchanged. | Continues uninterrupted. A cancelled turn is not a unit switch. |
| Wide-to-narrow or narrow-to-wide resize, rotation, fold/unfold, split-screen or window resize without process death | Unchanged. | The same anchor pasuk must remain the restore target. Pixel offsets may be reused when the same view stays mounted, but they are not the canonical state across changed line layout. | The semantic active pane, navigation open/pinned choice, companion choice, article/perush selection, companion scroll and article position are retained even if a surface is hidden or compacted. Widening restores the same surfaces rather than returning unconditionally to scripture or closed navigation. | Unchanged. | Continues uninterrupted while the unit is unchanged. |
| Activity/view reconstruction or window-tree recreation in the same logical session | Unchanged. | Restores the same anchor pasuk. | Restores the active pane, open/pinned navigation and companion surface or their compact equivalents when lifecycle capture was available. | Unchanged when the platform lifecycle gives the app a save callback. | Playback must continue across layout-driven reconstruction. An unrelated OS audio-focus/call interruption follows the platform recitation contract; it is not an acceptable excuse for losing playback merely because geometry changed. |
| Orderly process death and relaunch | Restores the validated canonical unit. | Must restore the stored anchor pasuk when lifecycle capture was available. | Pinned navigation restores from its durable preference. A transient open navigation surface may restore only when it was captured in a valid lifecycle snapshot. Explicitly opened companion surface and selected article/perush should restore; deep-linked article/perush state must restore. | Should restore when it was included in a valid lifecycle snapshot; losing it after an abrupt kill is acceptable, but a partial corrupt selection must never restore. | Must never auto-start audible playback. A valid snapshot may restore a paused/resumable playback context and position; silence is the safe fallback. |
| Corrupt, unknown-schema or semantically invalid snapshot | Discard the whole snapshot. | Discard. | Discard. | Discard. | Discard. |

The website already implements the strong same-session narrow-fallback part
of this matrix: once the Sefer flipbook has been presented wide, it remains
mounted invisibly in the narrow fallback so rotation or a split-window resize
does not discard reader position, article state or audio. See
[`useSeferBookToggle.ts`](https://github.com/bible-on-site/bible-on-site/blob/5a7a7c35a7bd9e8f59b96c45b615fa2ceee7d98c/web/bible-on-site/src/hooks/useSeferBookToggle.ts#L89-L105)
and [`SeferComposite.tsx`](https://github.com/bible-on-site/bible-on-site/blob/5a7a7c35a7bd9e8f59b96c45b615fa2ceee7d98c/web/bible-on-site/src/app/929/%5Bnumber%5D/components/SeferComposite.tsx#L267-L326).
That implementation mechanism is web-specific; preserving state in a model or
recreating from a snapshot is equally valid when the observable contract is
met.

## 4. Input and direction contract

### 4.1 Logical direction

- Hebrew logical next is associated with the physical left in buttons,
  keyboard input and sliding carousels. Therefore ArrowLeft or a left chevron
  means next unit; ArrowRight or a right chevron means previous unit. PgDn
  means next and PgUp means previous where the platform uses page keys. This
  matches the upstream browser command behavior already consumed by the
  website toolbar.
- In a flat sliding pager, a leftward horizontal touch swipe advances to the
  next unit. This preserves the phone app's established gesture and the
  merged Android pager.
- In a realistic RTL page-leaf interaction, direct manipulation follows the
  leaf: grabbing the left free edge and dragging toward the right turns to
  the next unit, while the reverse edge/drag returns. This is the website
  flip-book behavior and the expected `UIPageViewController` physical
  metaphor. The leaf rule does not invert the keyboard/button rule.
- Implementations must not confuse these two metaphors. A sliding pager must
  not use the leaf direction merely because a page-turn animation exists
  elsewhere, and a leaf interaction must not invert visual physics merely to
  match a sliding pager.

### 4.2 Gesture ownership and conflicts

- Vertical scripture scrolling owns predominantly vertical drags. Horizontal
  unit turning may claim a touch only after clear horizontal dominance. The
  merged Android pager uses a 1.5 horizontal/vertical dominance ratio and a
  quarter-width commit threshold; those are useful reference values, not
  universal constants.
- Interactive content, scrollable companion panes, article media, illustration
  galleries, selection bars, buttons and text controls must be able to opt out
  of page turning. The website marks these regions with
  `data-flipbook-no-flip`; native implementations need the same ownership
  boundary even if the mechanism differs.
- Mouse/pointer dragging needs an explicit disambiguation between turning and
  text selection in immersive Sefer flipbook mode. The website exposes a
  persistent mouse text-selection mode; while that mode is active, holding
  Ctrl temporarily returns the drag to page turning. Native desktop
  implementations must provide an equivalent discoverable rule.
  A drag that begins as text selection must never commit a turn; a page-turn
  drag must never mutate text selection.
- Pen/stylus contact follows the same ownership rules as touch for direct
  manipulation. Hover must not start a turn, and pen barrel buttons or other
  hardware-specific chords must not be repurposed away from their platform
  meaning.
- Wheel input belongs to the scrollable pane under the pointer. Only edge
  overflow may step a unit: wheel toward the user steps next and wheel away
  steps previous, matching the Windows reader contract. One physical detent
  must produce at most one unit step. Horizontal wheel input and modified
  wheel chords are not repurposed.
- A platform-cancelled gesture (Android `ACTION_CANCEL`, browser
  `pointercancel`, an OS interruption or an equivalent lost capture) must
  resolve as a cancelled turn. It must not reuse accumulated drag distance or
  velocity as if the user deliberately released beyond the commit threshold.
- Keyboard unit navigation fires only when unclaimed. Focused text inputs,
  scrollable/item controls, transient surfaces, pickers, menus, search,
  selection and fullscreen media keep their native key behavior. One key
  press steps at most one unit.
- Corpus edges clamp. Edge resistance may communicate the boundary, but no
  wraparound or phantom unit is created.

### 4.3 Reduced motion

- Reduced-motion users **must not** receive page-curl, rotating-fold or large
  flipping motion. Use instant relocation or the platform's simple linear
  scroll/slide transition.
- Direct finger tracking may still follow the finger when it is rendered as
  the replacement pan/scroll/slide, because it is user-driven manipulation.
  It must not become a rotating fold merely because the finger drives it, and
  release/settle motion should be minimized when the system requests reduced
  motion.
- iOS prototype evidence uses `.scroll` instead of `.pageCurl` when
  `accessibilityReduceMotion` is set. The Android pager follows the system
  animation setting and skips the settle animation under reduced motion.
  The consumed upstream browser library already makes
  autonomous page-turn settle duration zero under `prefers-reduced-motion` in
  [`leaf.ts`](https://github.com/doradsoft/flip-book/blob/a95f046fe889a6864f24d4356d55fb900d7c1baf/base/src/leaf.ts#L275-L291),
  but its manual drag path still renders the fold while the finger moves.
  Remaining web/upstream work is the interactive substitution plus regression
  evidence for programmatic, button, interactive and cancelled turns.

## 5. Page-turn engine evaluation

### 5.1 What the website actually uses from flip-book

The website's `/929` Sefer view uses this subset of the upstream library:
RTL direction; fixed cover/leaf geometry; a two-page spread; initial turned
leaves for deep links; history mapping; semantic page names; imperative TOC
navigation; bookmark providers; download configuration; bounded leaf
visibility (`leavesBuffer=0`) with retained covered layout; mouse-mode
selection; no-flip content zones; default keyboard commands whose RTL arrows
follow logical Hebrew direction; and page flipping/flipped callbacks. The
integration is visible in
[`Sefer.tsx`](https://github.com/bible-on-site/bible-on-site/blob/5a7a7c35a7bd9e8f59b96c45b615fa2ceee7d98c/web/bible-on-site/src/app/929/%5Bnumber%5D/components/Sefer.tsx#L908-L933).
Web implementation and local-upstream workflow guidance lives in
[`.github/instructions/flipbook-integration.instructions.md`](../../../.github/instructions/flipbook-integration.instructions.md);
performance constraints are documented in
[`docs/website/sefer-turn-performance.md`](../../website/sefer-turn-performance.md).

The shared parasha/masora reader chrome in
[`UnitSeferBook.tsx`](https://github.com/bible-on-site/bible-on-site/blob/5a7a7c35a7bd9e8f59b96c45b615fa2ceee7d98c/web/bible-on-site/src/app/components/reading/UnitSeferBook.tsx)
uses the same RTL engine, covers, contents page, toolbar, bookshelf, route
restoration and mouse-mode boundary, but `leavesBuffer=7` and no
bookmark/download providers. That variation is useful evidence: even on the
website, the reusable contract is behavior and chrome composition rather than
one monolithic feature bundle.

The native subset is smaller and different:

| Needed natively | Not needed for the first native adaptive readers |
| --- | --- |
| Logical RTL ordering, spread pairing, drag/swipe commit and cancellation, programmatic turns, restoration state, completion/cancellation events, input-conflict boundaries, bounded realization, reduced-motion fallback | Browser DOM/CSS rendering, Browser History API/hash integration, library-owned bookmark/download providers, library-owned cover/TOC semantics, hover shadows, vertical spiral calendar mode, npm/React packaging |

The upstream library does **not** implement curved page edges today; its
current paper fold is a straight-crease planar reflection and its own roadmap
still lists curl animation. Therefore porting it would not provide a native
curl engine. It would port browser-specific layout and compositing problems
without their platform benefits. The performance record also shows that even
in its native browser environment, realistic folding requires careful bounded
visibility and main-thread scheduling. That evidence argues against treating
visual fidelity as a prerequisite for adaptive reading.

The cost comparison is asymmetric:

- A TypeScript/DOM port would have to replace the browser compositor, CSS
  transforms, DOM event hit-testing, browser history and React lifecycle before
  it could even reach native correctness. It would still need a new native
  virtualization/accessibility layer, so the difficult memory and input work
  would not be avoided.
- Native engines already provide the expensive platform integrations: touch
  slop/velocity, cancel and re-drag ownership, keyboard focus, accessibility
  trees, text selection, reduced-motion settings and windowing. The remaining
  work is to expose the shared outcomes consistently, not to recreate a browser.
- The smoothness risk is bounded realization and scheduling on every platform.
  The `/929` browser answer (`leavesBuffer=0` plus retained covered layout),
  Android's three-page pager, UIKit's neighbor realization and WinUI
  virtualization are different mechanisms that can meet the same
  bounded-memory outcome. None requires sharing browser implementation code.

The high-risk interaction evidence uses RTL reader content unevenly. The
merged `/929` website suites exercise real Hebrew perakim; #4290's consolidated
XCUITest requires reader content to render and covers spread placement,
cancellation and relaunch; #4311's FlaUI tests measure the real Windows reader
surface. Android's merged evidence is strong for pager geometry and posture but
thinner at full reader integration. §7 therefore turns the remaining risks
into required assertions instead of treating any prototype as complete.

### 5.2 Platform decision

| Platform | Decision | Evidence and rationale |
| --- | --- | --- |
| Website | Continue consuming `html-flip-book-react`/`html-flip-book-vanilla` from npm. Keep upstream browser fixes in `doradsoft/flip-book`. | The library supports RTL, touch, mouse, keyboard, velocity and progress flipping, bounded leaves and bookmarks. The [website lockfile](../../../web/bible-on-site/bun.lock) pins the pair for development and CI. |
| iOS/iPadOS | Consume the `FlipBook` Swift package from `doradsoft/flip-book`. | The #4290 prototype establishes that UIKit can handle page curl, centered spreads and reduced-motion scrolling. The library owns controller configuration, RTL navigation, paired panes, programmatic turns and completion or cancellation. The reader supplies SwiftUI content and observes the selected unit. |
| Android | Consume the Kotlin `FlipBook` pager from `doradsoft/flip-book`. | The library owns drag direction, velocity and distance thresholds, edge resistance, keyboard turns, reduced-motion settling and a window of at most three attached pages. The [perek reader](perek-reader.md) supplies Hebrew content and handles committed turns. |
| Windows MAUI/WinUI | Keep the MAUI `CarouselView`/WinUI infrastructure and the shared `ReaderCarousel` resilience layer. Port the behavior contract, not the TypeScript engine. | The Windows implementation already has virtualized unit navigation, resize resnap logic, keyboard/wheel input and the #4311 companion-spread prototype. A DOM fold engine has no useful runtime representation in WinUI. |

Both [React](https://registry.npmjs.org/html-flip-book-react/0.1.5)
and [vanilla](https://registry.npmjs.org/html-flip-book-vanilla/0.1.5)
identify the shared `doradsoft/flip-book` repository and the same tagged commit.
The [changes since the previous website pin](https://github.com/doradsoft/flip-book/compare/v0.0.0-alpha.142...v0.1.5)
flatten fully masked paper while retaining its layout and give the vertical
toolbar a transparent page field until the reader starts editing.

At the original assessment on 2026-12-25 UTC, the website pinned
`0.0.0-alpha.130` and both npm packages had `0.0.0-alpha.132` as `latest`. The
[React package registry document](https://registry.npmjs.org/html-flip-book-react)
records alpha.132 at 2026-12-24T12:15:12.740Z and alpha.131 at
2026-12-24T10:46:47.880Z, while the
[vanilla package registry document](https://registry.npmjs.org/html-flip-book-vanilla)
records alpha.132 at 2026-12-24T12:15:07.590Z and alpha.131 at
2026-12-24T10:48:04.498Z. The upstream
[`v0.0.0-alpha.130...v0.0.0-alpha.132` compare](https://github.com/doradsoft/flip-book/compare/v0.0.0-alpha.130...v0.0.0-alpha.132)
contains four commits and touches only `.github/workflows/ci.yml`,
`package.json`, `base/package.json`, `react/package.json`,
`react/example/package.json` and `bun.lock`; it contains no runtime source
file. Upstream master `a95f046fe889a6864f24d4356d55fb900d7c1baf` at that
assessment was the alpha.133 preparation commit.

Android's `FlipBook.PageAdapter` receives `onPositionCommitted` only after
a completed touch or keyboard turn changes the position. A cancelled drag
keeps the current perek and its playback state. The app can observe commits,
but the adapter does not distinguish a user cancellation from a platform
interruption. That distinction belongs in the upstream turn API. The app
must test selection, overlays and restoration with real reader content.

The Windows choice likewise accepts the known MAUI/WinUI cost: carousel
virtualization and resize realization need the existing careful resnap guards.
That cost is already understood and tested, while a ported DOM fold engine
would add a second layout/compositing system without removing those
platform constraints. Native work should therefore harden the carousel and
input contract first; any richer visual fold is a replaceable rendering layer
behind the same outcomes.

High-fidelity curl/fold rendering on Android and Windows is optional polish,
not a blocker for #4264 or #4266. If pursued, it must be prototyped as a
native rendering/gesture layer with real long Hebrew perakim and must pass
the same cancellation, selection, accessibility, memory and resize matrix.
A slide or simple native transition remains the acceptable baseline.

### 5.3 iOS UIKit findings

No blocking UIKit limitation was identified in the #4290 prototype evidence.
The important constraints are implementable boundary conditions:

- `.pageCurl` supports a centered double-sided spread through two child view
  controllers; `.scroll` accepts one controller, so reduced-motion spread
  content is composed into one logical leaf.
- Logical page order is consistent for page curl, but UIKit's scroll
  transition exposes physical edge vocabulary, so RTL reverses the data-source
  delta there.
- UIKit can omit the companion controller from `viewControllers` in a centered
  spread, so refresh logic must scan realized controllers rather than trusting
  that array alone.
- Interactive cancellation is reported only at the completion boundary; the
  wrapper must preserve the pending target and classify completion/cancel
  exactly once.
- Strong scroll pans can chain more than one logical leaf before settle;
  canonical restoration must reconcile the visible primary leaf, not the
  originally requested intermediate target.

These constraints validate wrapping UIKit in a small owned library. They do
not justify porting browser rendering code to iOS.

## 6. Repository, package and test placement

### 6.1 Decision

[doradsoft/flip-book](https://github.com/doradsoft/flip-book) is the upstream
repository for reusable browser, Swift and Kotlin page turns. One issue tracker keeps
direction, spread and cancellation behavior comparable. Each implementation
uses its platform's rendering stack. Separate builds and release paths let
the npm packages, Swift package and Android library ship independently.

| Placement | Trade-off | Decision |
| --- | --- | --- |
| One repository with platform packages | Shared maintenance and issue history require CI to identify which toolchains to run. | Use for the browser, Swift and Kotlin libraries. |
| Separate platform repositories | Independent permissions and tooling would duplicate release and issue management. | Keep a single upstream repository. |
| App-local adapters | Adapters can evolve with the content they display. | Keep the Android page adapter, Windows carousel, content and reading state in their app trees. |

The website consumes `html-flip-book-react` and `html-flip-book-vanilla`
through npm. Their names, imports and version relationship stay stable. The
[web integration guide](../../../.github/instructions/flipbook-integration.instructions.md)
covers local builds and registry pins. Use the
[demo](https://doradsoft.github.io/flip-book/) and configure both npm trusted
publishers for `doradsoft/flip-book` and its `cd.yml` workflow. GitHub
[redirects Git traffic but excludes project sites](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository).

Xcode consumes the `FlipBook` product from the repository's root
`Package.swift` at a verified commit. Swift release tags use the
`swift-v0.1.N` series. The package implements `UIPageViewController` data
source and delegate behavior. Its simulator tests cover both reading
directions, spread pairing, reduced motion, cancellation and restoration.
The app owns the selected perek, visible pasuk, companion content,
recitation and route persistence. Its integration tests exercise the
library with Hebrew reader content and the shared matrix in §7.

The Android dependency is [`io.github.doradsoft:flip-book:0.1.7`](https://repo.maven.apache.org/maven2/io/github/doradsoft/flip-book/0.1.7/).
Only adopt a new version once Maven Central serves the signed files. Pin the
version in [the Android version catalog](../../../app-android/gradle/libs.versions.toml)
and verify the resolved artifacts against Gradle's lockfile and verification
metadata. The upstream `kotlin` module owns the pager. Bible On Site owns
the perek range, Hebrew reading direction, page binding and route state.

### 6.2 Upstream and consumer work

1. **Turn outcome API**: the browser callbacks expose flipping/flipped events
   but do not expose a clear committed-versus-cancelled outcome. The consumer
   currently stops recitation on `onPageFlipping`, so a short drag that snaps
   back can still stop audio. Upstream should expose an explicit outcome or
   enough target/source information for the consumer to reset playback only
   after a committed unit change.
2. **Reduced-motion interactive substitution**: upstream already zeroes the
   autonomous settle duration when `prefers-reduced-motion` is set, but its
   manual drag path still renders the folding leaf while the finger moves.
   Provide the replacement pan/scroll/slide or instant interaction upstream,
   document it for consumers, and add direct upstream/bible-on-site coverage
   for programmatic, button, interactive and cancelled turns.
3. **Initial spread mount**: finish the open upstream work in
   [draft PR doradsoft/flip-book#438](https://github.com/doradsoft/flip-book/pull/438)
   before treating initial-spread rendering for bible-on-site deep links that
   must open already inside the Sefer as closed. That draft is a preserved,
   unvalidated work-in-progress state, not evidence that the behavior is
   complete.
4. **Regression preservation**: keep upstream RTL direction, no-flip native
   content, mouse selection, bounded-layout and performance tests green when
   changing the API. Published npm artifacts must precede a consumer version
   bump, as documented in the integration guide.
5. **Native behavior parity**: the Kotlin pager and Windows carousel need
   explicit cancellation outcomes alongside commit notifications. Exercise
   keyboard input, pointer conflicts and reduced motion in each reader.
   iOS needs simulator validation on the current head and broader reader
   feature parity.

## 7. Shared regression matrix

The matrix is platform-neutral. Each implementation maps the input to its
equivalent physical gesture/control and records exact geometry in its own
harness. "Next" and "previous" are logical Hebrew directions. A test may be
platform-specific when the input does not exist there, but the expected state
semantics are shared.

### 7.1 Layout and postures

| ID | Setup and input | Exact expected outcome |
| --- | --- | --- |
| AR-L1 | Open a wide spread and then open articles or perushim. Measure physical positions. | Companion is entirely left of scripture, with no overlap beyond the defined gap. Scripture is physically right. Both show the same logical unit. Reader actions align to the scripture lane. |
| AR-L2 | In spread, resize from comfortably wide to below the breakpoint and back. | Below the breakpoint the compact presentation appears without a reader reload. Widening restores the same companion surface, article/perush selection, companion scroll, scripture anchor pasuk and playback state. No duplicate reader instance is created. |
| AR-L3 | Repeat AR-L2 across the exact platform threshold in both directions. | At below-threshold the spread is inactive; at or above threshold it is active when both pane minima pass. No one-pixel oscillation loop or partially applied geometry occurs. |
| AR-L4 | Enable the largest accessibility text size, record the effective width and text-scale inputs, then evaluate width. | A platform accessibility-layout mode forces one pane. Otherwise spread is active exactly when the §2.1 scaled-width rule passes. Either way there is no clipped/overlapping text or control, and returning to normal text re-evaluates without losing state. |
| AR-L5 | Pin and collapse the persistent navigation rail/sidebar while wide. | The spread calculation uses only the remaining reader width. Navigation never overlaps scripture or companion. State survives pin/collapse. |
| AR-L6 | Emulate a separating vertical hinge with a narrow occluding lane. | No text, toolbar control, dialog content or hit target intersects the hinge lane. If both sides pass their minima, scripture is on the physical right segment and companion on the left. |
| AR-L7 | Emulate a separating horizontal tabletop hinge. | When both heights pass their minima, scripture is above and companion below. Otherwise the single-pane fallback is used. |
| AR-L8 | Emulate a flat/non-separating hinge and then remove it. | A non-separating hinge never forces a spread by itself. Removing the hinge re-evaluates from usable width exactly once. |
| AR-L9 | Change browser zoom or OS display scaling through the supported values (including 125% and 150% where the platform exposes them), then return. | The effective logical width and text metrics are each applied exactly once. No double-scaled clipping, unchanged physical-width-only decision or stale breakpoint occurs. State follows the same resize continuity rules. |

### 7.2 Touch, pointer, keyboard and reduced motion

| ID | Setup and input | Exact expected outcome |
| --- | --- | --- |
| AR-T1 | In a flat/sliding pager, perform a fast leftward horizontal touch swipe in the middle of the scripture pane. | Exactly one next unit commits. In spread both panes settle on that unit. No extra native shell navigation entry is pushed. |
| AR-T2 | In a physical RTL page-leaf surface, drag the left free edge toward the right through the commit region. | Exactly one next unit commits using leaf physics. The visual leaf, logical direction and final pair agree. |
| AR-T3 | Start the same drag, move less than the platform commit distance without a fling, reverse direction, and release. | The turn cancels. The source unit becomes fully visible; logical target, URL/route, history depth, selection, anchor pasuk and recitation are unchanged. No completion event fires. |
| AR-T4 | Fling leftward in a sliding pager with release distance below quarter width but velocity above the platform minimum. | Exactly one next unit commits. The reverse fling performs exactly one previous-unit turn. |
| AR-T5 | Cross the commit threshold and release to start the settle animation, then re-drag before the settle finishes. | The in-flight animation yields immediately at its current visual position. No input is swallowed and no double commit occurs. |
| AR-T6 | Drag diagonally down a long perek, with vertical displacement dominant. | Scripture scrolls vertically. No horizontal page turn starts. |
| AR-T7 | Drag horizontally inside an article control, media control, gallery, selection bar or other no-flip region. | The inner control owns the gesture. No page turn starts. |
| AR-T8 | In mouse text-selection mode, drag across real Hebrew words. | The selection contains the dragged text, no page-turn visual starts, the page indicator and URL/route are unchanged. Navigation still works afterward. |
| AR-T9 | In mouse turn mode, drag horizontally across scripture. Switch to mouse text-selection mode, drag the same text, then hold the required inverse override and drag again. | Turn mode commits/cancels as a turn without mutating selection. Selection mode selects text without turning. The inverse override temporarily turns without permanently changing mode or mutating the text selection. |
| AR-T10 | With focus on the reader but outside every editable/item control, press ArrowLeft, ArrowRight, PgDn and PgUp. Repeat with focus inside a text/input control and then inside a scrollable or item-owning control. | In the first case ArrowLeft/PgDn step exactly one next unit and ArrowRight/PgUp step exactly one previous unit. In the owned-control cases, caret, scrolling, selection or item behavior wins and no unit step occurs. |
| AR-T11 | Put a scrollable pane at its top or bottom edge and send one physical wheel detent. | A full overflow detent toward the user steps exactly one next unit; away from the user steps exactly one previous unit. While the pane can scroll, wheel input scrolls it and does not navigate. Horizontal/modified wheel input does not navigate. |
| AR-T12 | Enable reduced motion and perform programmatic, button and interactive turns. | No page-curl/rotating-fold animation appears. The transition is instant or a simple scroll/slide. Cancellation, final unit and state semantics match the animated cases. |
| AR-T13 | Perform a fast turn sequence at the first and last corpus edges. | Edges clamp with no wraparound. Boundary resistance may appear, but canonical position remains valid and no phantom blank unit is committed. |
| AR-T14 | Run the platform screen reader, then complete and cancel turns through button, keyboard and touch input. | Only the current page/pair is exposed. A completion announces the target unit once; focus stays on the activating control when it remains visible and otherwise moves to the target unit heading. A cancellation leaves focus and announcement state on the source unit. |
| AR-T15 | Start a horizontal turn, then inject the platform's lost-capture cancellation before release (`ACTION_CANCEL`, `pointercancel` or the closest available interruption). | The gesture resolves as cancelled regardless of accumulated distance or velocity. The source unit is restored once, no target commit or completion side effect runs, and the next gesture is accepted. |
| AR-T16 | On a pen-capable desktop/tablet, hover the pen, perform a horizontal contact drag, then repeat with a barrel button pressed. | Hover alone never turns. Contact drag follows the same commit/cancel contract as touch. The barrel-button chord keeps its platform meaning and does not create an extra or opposite unit step. |

### 7.3 State, playback, memory and restoration

| ID | Setup and input | Exact expected outcome |
| --- | --- | --- |
| AR-S1 | Scroll so a known middle pasuk owns the top reading edge. Resize wide-to-narrow and back. | The anchor observer reports the same pasuk after both transitions. It may not be pixel-identical because line layout changed; when the end-of-scroll clamp makes exact top alignment impossible, that pasuk is the first visible pasuk. |
| AR-S2 | Start perek playback, then resize, rotate and fold/unfold without changing unit. | Playback position continues advancing through every transition. Pause state remains pause; playing state remains playing. No second audio source is started. |
| AR-S3 | Start playback and select pesukim, then complete a turn. | Playback stops/resets because the unit changed. Editing selection clears. The target unit settles once in both panes. |
| AR-S4 | Start playback and select pesukim, then perform a cancelled turn. | Playback continues, selection remains, the source unit remains canonical and no turn-completion side effect runs. |
| AR-S5 | Open companion content, scroll it and the scripture pane to known positions, resize narrow and wide. | Both positions and the selected companion content survive. When narrow hides the companion, widening restores it without a fresh user action. |
| AR-S6 | Turn to a unit, scroll to a pasuk, place the app/browser in the platform lifecycle background or terminate after an orderly save, then relaunch. | The validated unit and anchor pasuk restore. Explicit companion/deep-link content restores. Audio does not auto-start; at most a paused/resumable context appears. |
| AR-S7 | Corrupt the snapshot bytes, then relaunch. Repeat with an unknown schema and with an out-of-range unit. | The entire snapshot is discarded atomically in all three cases. Startup uses the normal launch resolution and never applies a partial route, pasuk or selection. |
| AR-S8 | Complete a turn in spread mode and inspect automation/accessibility source labels. | Primary and companion labels/content identify the same unit. Scripture remains right and companion left. Exactly one logical turn is reported. |
| AR-S9 | Resize or fold while a turn animation is in flight. | The turn resolves exactly once against final geometry. A completed turn commits once; a cancelled turn restores the source. No stale intermediate target enters durable state. |
| AR-S10 | Perform 20 rapid adjacent turns across long perakim, then inspect realization/accessibility. | Memory and realized content stay bounded. Only the current page is exposed in single mode; only the current pair is exposed in spread. Android's three-view bound, the `/929` web `leavesBuffer=0`, UIKit neighbor realization and WinUI virtualization are acceptable implementations. |
| AR-S11 | Open a deep link to a specific unit/page after a cold start, reload or relaunch. | The initial spread/page is the requested one before user input. No initial default page flashes as an interactive state or writes a history entry that steals Back. |
| AR-S12 | Run AR-S2 with commentary or article audio/video instead of perek recitation where supported. | The same ownership rule applies: one media owner survives a same-unit layout transition and stops only on an explicit stop, surface close or committed unit change. |
| AR-S13 | Record frame pacing and input latency through ten rapid interactive turns on long Hebrew perakim, including the first cold turn. | The finger-driven position tracks within one frame of input, no input is swallowed, no more than one consecutive frame is missed during settle, and content loading never blocks the input thread. Platform harnesses record the exact frame budget; they may not hide a regression by widening the deadline. |
| AR-S14 | Open or pin navigation, then rotate, fold/unfold and resize across the navigation compact/pinned threshold. | The semantic navigation choice survives each transition in the appropriate compact or pinned presentation. Persistent navigation never overlaps reader content; a transient compact surface may overlay it only while open. Neither form reloads the reader or reopens a transient surface that was not captured as open. |
| AR-S15 | Open the companion perushim tab, choose perushim available on adjacent units, open a unit-scoped article or perush detail where supported, and complete a turn. | Both panes settle on the target unit. The perushim tab/mode remains active when available. Stored perush choices follow their owning scope and render only choices available in the target. The unit-scoped detail closes rather than rendering source-unit content under the target. |

## Acceptance criteria

- AC-1: Spread activation uses usable space, text scale, persistent navigation
  width and hinge separation/occlusion; content and controls never intersect
  an occluding hinge.
- AC-2: In every horizontal Hebrew spread, scripture is physically right and
  companion content physically left; after every completed turn both panes
  identify the same logical unit.
- AC-3: Every compact layout provides a complete path to the same scripture
  and companion content without requiring a wide viewport.
- AC-4: A same-process resize, rotation, fold/unfold or split-screen change
  preserves logical unit, anchor pasuk, active pane, navigation open/pinned
  state, companion selection/state, editing selection and active playback.
- AC-5: A cancelled turn changes none of the canonical state and does not
  interrupt playback; a completed turn commits exactly once and applies the
  unit-change reset rules.
- AC-6: Keyboard, sliding touch gestures and physical leaf gestures follow
  the direction rules in §4 without confusing the two metaphors.
- AC-7: Text selection, inner scrolling, galleries/media/controls and page
  turning have explicit ownership; none silently consumes another's gesture.
- AC-8: Reduced-motion users never receive page-curl or rotating-fold motion.
- AC-9: Realized pages and accessibility exposure remain bounded through rapid
  adjacent turns on 1-929 scale content.
- AC-10: Orderly relaunch restores a validated canonical unit and anchor
  pasuk; invalid snapshots discard atomically; audio never auto-starts.
- AC-11: iOS uses a reusable Swift wrapper around `UIPageViewController`.
  Android uses the upstream Kotlin `FlipBook` pager with an app-owned
  `PageAdapter`. Windows uses its native carousel.
- AC-12: The web packages keep their npm identities. The Swift reader
  consumes the upstream `FlipBook` product through its public API.
  Platform-specific changes run the corresponding tests and release jobs.

## Test mapping

Existing evidence suites:

- Website, merged: `web/bible-on-site/tests/e2e/929/foldable-viewport.test.ts`
  pins vertical-hinge geometry; `tests/e2e/929/sefer-view/sefer-view.test.ts`
  pins narrow-resize mounted-state preservation and text-selection conflicts;
  `tests/e2e/929/sefer-view/recitation.test.ts` pins playback through
  split-window, rotation and hinge transitions;
  `tests/perf/sefer-consecutive-turns.test.ts` pins first-turn and consecutive
  turn frame gaps; upstream `flip-book`
  direction/touch/keyboard-command/mouse-mode/native-content/retained-layout
  suites pin the browser engine primitives.
- Android pager behavior belongs in the upstream Kotlin module's
  `PageGestureTest`, `PageTurnsTest` and `PageWindowTest`. These cover
  gesture ownership, turn decisions and the bounded page window.
  In the app, `app-android/app/src/test/java/com/tanah/daily929/dev/shell/ShellAdaptiveTest.kt`
  and related adaptive host tests pin width/hinge outcomes.
  `restoration/ShellStateSnapshotTest.kt` and
  `restoration/ReaderRecreationSnapshotTest.kt` pin navigation/deep-link
  snapshot validation, legacy recreation payload compatibility, logical-selection
  encoding, and reader-article ownership; `DeepLinkContinuityUiAutomatorTest.kt`
  pins explicit-activity-recreation restoration of logical selection and reader
  article mode. The `reader/perushim` host tests pin pure selection,
  compatibility, payload and progress logic. Committed API 35 UiAutomator
  regression suites under `app-android/app/src/androidTest/java/com/tanah/daily929/dev/`
  now pin the device-level adaptive matrix rows:
  `AdaptiveRecreationUiAutomatorTest.kt` (AR-L1, AR-S5, AR-S6, AR-S15: RTL
  spread order, docked perushim reading/selector toggle, commentary scroll,
  docked articles scroll, hidden commentary preservation while articles are
  docked, and logical pasuk selection across Activity recreation),
  `AdaptiveResizeUiAutomatorTest.kt` (AR-L2, AR-L3, AR-S5, AR-S14: live
  compact fallback and wide RTL spread restore with persistent rail, docked
  articles, docked perushim reading, and selection without Activity reload),
  `AdaptiveFoldPostureUiAutomatorTest.kt` (AR-L6, AR-L7, AR-S14: unfolded flat,
  book-posture vertical hinge separation, tabletop horizontal split, rail
  suppression over separating hinges, and hinge-clear ordinary surfaces and
  transient dialogs), and `AdaptivePlaybackAndFontScaleUiAutomatorTest.kt`
  (AR-L4, AR-S2, AR-S6: live `fontScale` recreation with spread re-evaluation
  and selection preservation, plus on-device `MediaPlayer` recitation
  continuity across same-activity recreation with no autoplay on paused or
  relaunch restore). `AdaptiveCoverMultiWindowUiAutomatorTest.kt` pins the
  literal cover-display compaction/unfold restoration and WMShell split-screen
  resize between spread and compact widths without recreating the reader
  Activity or losing logical pasuk selection, and restores the docked companion
  article list with its scroll position across both round trips (AR-L1, AR-L2,
  AR-L5, AR-S5, AC-3, AC-4).
  `AdaptiveDockedArticleDetailUiAutomatorTest.kt` pins
  reader-hosted article-detail restoration, list Back return and unit-scoped
  closing (AR-S6, AR-S15). `ReaderPointerUiAutomatorTest.kt` pins wheel
  ownership and edge overflow in scripture, docked article lists and docked
  article detail (AR-T11). `ReaderPagerGestureParityUiAutomatorTest.kt` pins
  platform-cancelled turns, completed-turn resets, long-press selection
  ownership and reduced-motion flat slides (AR-T15, AR-T12, AC-5, AC-7, AC-8).
- iOS: run `xcodebuild test -scheme FlipBook -destination 'platform=iOS Simulator,name=iPhone 17'`
  in the upstream checkout for library behavior. The app's
  `HomeLayoutPolicyTests` and reader tests cover usable width and accessibility
  layout. Exercise Hebrew content, physical pane placement, cancellation,
  Dynamic Type, reduced motion, resizing and relaunch in app XCUITests.
- Windows, PR branch only: `DesktopLayoutTests` and `ReaderChromeTests` pin
  the pure spread geometry and resize recomputation; FlaUI
  `WindowsDesktopLayoutTests` pin physical companion-left/scripture-right
  placement, narrow collapse and wide restoration for articles/perushim.

Required implementation mapping:

- Each platform implementation issue must map every applicable AR-* row to at
  least one host/unit test or device/e2e test. Pure geometry and state-machine
  rows belong in host tests; physical gesture, hinge, accessibility-tree and
  audio-continuity rows belong in device/browser/e2e tests.
- A row may not be marked done merely because a visually similar manual check
  passed. The expected outcome in §7 is the assertion contract.
- The shared matrix itself remains documentation. There is no cross-language
  executable harness today; creating one is optional and must not delay the
  platform lanes.

## Gaps and open validation

- The website still lacks an explicit committed/cancelled turn outcome. Its
  upstream reduced-motion instant-settle implementation exists, but manual
  drag still renders the folding leaf and direct AR-T12 regression coverage
  is missing. Initial inside-Sefer deep-link spread mounting likewise remains
  unvalidated in the upstream draft. See §6.2.
- The website handles ordinary browser zoom through the live CSS-pixel width
  gate, but product evidence does not yet pin text-only font scaling or the
  AR-L4/AR-L9 exactly-once scaling cases for spread activation. Its merged
  foldable evidence covers the side-by-side vertical-hinge case only for
  content/control clearance; it does not yet pin hinge-lane subtraction and
  per-segment pane minima during spread activation, and tabletop
  horizontal-segment behavior remains unimplemented or unpinned.
- The website already enables the upstream default keyboard commands,
  including RTL-aware ArrowLeft/ArrowRight and page-key turns. Product-level
  AR-T10 evidence still needs to pin ownership inside tabs, scrollable/item
  controls and transient surfaces; the upstream generic exclusion covers
  editable targets, while local wrappers suppress only the conflicts they
  know about.
- Android now has persistent API 35 tablet/foldable UiAutomator regression
  coverage for spread RTL geometry, docked perushim reading/toggle and docked
  articles across Activity recreation, live compact/wide resize without reload,
  book/tabletop separating hinge clearance across reader, ordinary surfaces,
  and transient dialogs, live `fontScale` recreation, and on-device recitation
  restoration without autoplay. The foldable cover display and a literal
  split-screen task resize preserve the same reader Activity, logical pasuk
  selection and docked companion articles. Keyboard unit input is likewise
  device-verified: page and arrow keys turn exactly one perek from scripture
  focus, scroll rather than turn when a focused pasuk pane owns focus, and the
  reader search overlay owns turn keys until closed. Process-death validation
  restores the perek, anchor pasuk and rendered intra-pasuk line in a new
  process. Reader-hosted article detail remains inside the
  docked companion, preserves its scroll across lifecycle capture, returns to
  the article list through system Back and yields only edge wheel overflow to
  the pager. The remaining Android validation gap is full pointer
  text-selection/mouse-mode parity.
- iOS evidence is prototype-only in #4290. The prototype uses horizontal size
  class and the accessibility-layout Dynamic Type cutoff, but it neither
  re-checks actual post-navigation pane width nor scales the activation budget
  across non-accessibility text sizes before activating spread. Exact-head
  simulator validation, runtime keyboard/reduced-motion/accessibility-text
  coverage and full reader feature parity remain open. Compact access to
  companion content, selection and recitation are not yet implemented in that
  slice.
- Windows evidence is prototype-only in #4311. Full DPI/text-scaling, sidebar
  rechecks and audio/reading-position continuity tests remain open in #4266.
- Existing Windows and Android implementations use slide/carousel navigation,
  not realistic leaf rendering. This is accepted by D-6; optional curl/fold
  work needs its own prototype evidence before becoming contractual.
- The pinned MAUI inventory remains the compatibility baseline for shipping
  behavior. This record intentionally specifies the adaptive target and does
  not claim the legacy MAUI app already satisfies it.
