# Recitation (קריינות), media playback, and audio ownership

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

קריינות is the app's signature audio feature: word-aligned recordings of all
929 perakim with live word highlighting. Delivery of the audio files is an
extension-pack concern ([extension-packs.md](extension-packs.md)); this spec
covers playback behavior, alignment integrity, and media in general.

Evidence: [`Services/RecitationService.cs`](../../../app/BibleOnSite/Services/RecitationService.cs),
[`Helpers/ReaderRecitationEngine.cs`](../../../app/BibleOnSite/Helpers/ReaderRecitationEngine.cs),
[`Services/PlaybackAudioOwnership.cs`](../../../app/BibleOnSite/Services/PlaybackAudioOwnership.cs),
[`Models/Recitation.cs`](../../../app/BibleOnSite/Models/Recitation.cs),
[`Pages/PerekPage.Recitation.cs`](../../../app/BibleOnSite/Pages/PerekPage.Recitation.cs).

## 1. Data model and integrity contract

### The catalog

`recitation-catalog.json` (generated, bundled — release builds require it):

- `RecitationExtensionCatalog`: version 1, a package of per-perek tracks
  plus a per-sefer book-pack list.
- `RecitationTrack` per perek: `perekId` (1-929), an absolute HTTPS/HTTP
  audio URL with no user-info/query/fragment in one of two accepted object
  forms — the archival `/recordings/{perekId}_record.mp3` or a corrected
  edition pinned by content hash at
  `/recordings/corrected/{audioSha256}/{perekId}_record.mp3` —
  `audioSha256` of the alignment MP3, `textSha256` of the canonical word
  stream, duration, alignment status (`ready` / `pending` / `needs_review`),
  and the word list (pasuk, segment, text, start/end ms). A corrected URL
  whose path hash does not equal the manifest's `audioSha256` is invalid.
- `RecitationPlayback`: optional derived **ogg-opus** playback variant
  (24 kbps) with its own hash/size; playback prefers it when present —
  playback file name is `{playbackHash}.ogg` or `{audioHash}.mp3`.
- `RecitationBookPack` per sefer: zip of the sefer's tracks, SHA-256, size —
  pack names `recitation_{seferId}` (Android underscores) /
  `recitation-{seferId}` (Apple/Windows hyphens). Validation enforces:
  unique sefer ids 1-39, disjoint perek coverage whose union exactly matches
  the package's track list, size ≤ 512 MB.

### Text-match validation (normative)

A track is playable for a perek only when `track.Matches(pasukim)` holds:

1. The canonical word stream is built from the installed pasukim — qri
   segments containing Hebrew letters, keyed by (pasuk, segment).
2. Its SHA-256 must equal the track's `textSha256`.
3. When alignment status is `ready`, the words themselves must additionally
   sequence-equal the track's word list.

**Rationale**: a recording aligned to a different text edition must never
play against the installed text — the mismatch hint (`ההקלטה אינה תואמת
לטקסט המותקן`) is a correctness feature, not an error. `PrepareAudioAsync`
similarly rejects clip requests whose word boundaries are inconsistent
(word-boundary epsilon 1e-6). The verdict is memoized per (pasukim, words)
reference pair.

### Install state

Install state (NotInstalled/Partial/Installed) is computed **only from
verified on-disk audio** — never from pack-delivery bookkeeping. Files live
under app-data `extensions/recitation`; every candidate file is SHA-256
verified before counting. See [extension-packs.md](extension-packs.md).

## 2. Playback modes

| Mode | Trigger | Behavior |
| --- | --- | --- |
| Pasuk preview | single tap on a pasuk (qriynot on) | plays just that pasuk; a second tap (double-tap) upgrades to the focused view while playback continues |
| Whole-pasuk from focus | play button in the focused-pasuk view | same clip, with the overlay's words highlighting live |
| Chapter playback | selection-bar recitation button (nothing selected) | the whole chapter from the top |
| Selection playback | selection-bar button with pesukim selected | the selected pesukim as one clip sequence |
| Multi-perek queue | division readers (parasha/masora/moed) chain perakim | clip queue chains across perek boundaries with deliberate silent gaps |

Playback details:

- **Word highlighting** ticks at 25 ms cadence mapping playback time → word
  ranges → the visible row highlight, including inside the focused view.
- **Auto-scroll** (`recitationAutoScroll`, default on — missing legacy
  settings default on, #3890): the spoken pasuk is kept in view during
  chapter playback.
- **Speed** (`recitationSpeed`, default 1.0, clamp 0.5-2.0).
- **Verse pause** (`recitationVersePauseMs`, default -1 = original
  recording's gaps; custom values are wall-clock milliseconds inserted
  between pesukim, clamp ≤ 5000).
- **Volume** (`recitationVolume` 0-1) — independent from lesson/effect
  volumes (see §5).
- The selection-bar button state machine: Play / Pause / Resume /
  Downloading, with Hebrew hint text covering every unavailable reason
  (no recording, mismatch, alignment pending, download-in-place). Only
  bar-issued playback shows Pause — a word preview still playing shows Play,
  because pressing it starts the chapter at the bookmark (matching the
  website's preview semantics).
- A published-but-not-installed recording keeps the button tappable: the tap
  downloads the sefer's pack **in place** and then plays (#3704); the button
  swaps to a spinner during the download. A download the focused view itself
  started is cancelled if the focus is dismissed before completion; a
  bar-owned request survives.
- Chapter playback needs no word alignment; word/pasuk-level recitation
  requires alignment `ready`. The exact enablement predicate lives in
  `UpdateSelectionBar` ([perek-reader.md](perek-reader.md) §6).

### Decode path

Playback uses the platform media player (CommunityToolkit MediaElement
surface) fed by clip files the decoder produces: `RecitationDecoderHost` is
a WebView running the bundled decoder HTML/JS (`MpegRecitationAudioDecoder`)
that slices word/pasuk clip ranges out of the sefer audio. The decoder is
only materialized inside an explicit playback request — browsing never
activates audio infrastructure.

## 3. Audio session ownership (normative, #2642)

`PlaybackAudioOwnership` serializes exclusive device audio across every
in-app player:

- A lease per page instance; the player and decoder materialize lazily only
  through explicit playback.
- The platform audio session is **active exactly while the app is audible**:
  claimed before a source loads, held across deliberate silent gaps while
  clips chain, marked idle on pause/stop/end/fail, released after a 500 ms
  quiet window so intentional transitions don't churn the session.
- On iOS this governs the shared AVAudioSession: external music (e.g. the
  user's other audio app) is interrupted only while this app is audible and
  is told it may resume afterwards. Android/Windows handle focus natively,
  so the lease is bookkeeping there.
- **A reimplementation must reproduce this contract**: users must never lose
  their background music merely by opening the reader, and must get it back
  when playback ends.

## 4. Recitation context resets

Switching perakim, clearing selection, or leaving the reader resets the
recitation session — **except** the deliberate continuations: entering
selection never kills in-flight playback or its word marker (#2473), and
closing the focused pasuk keeps playback going (its controls move back to
the selection bar).

## 5. Other media

- **Lesson audio/video** (recorded lessons attached to articles) plays
  through the same ownership coordinator with its own volume
  (`lessonsVolume`).
- **Sound effects** (e.g. celebration/feedback sounds) use `effectsVolume`.
- Fullscreen video is a transient surface owning Back before navigation
  (`MediaFullscreen.TryExit` — [navigation.md](navigation.md) §5).
- Media elements are deferred (`DeferredMediaElement`) so pages never
  construct native players until the media is actually presented.

## 6. Preference keys summary

See [preferences-and-sync.md](preferences-and-sync.md) for the full contract:
`qriynotEnabled` (master toggle, default on), `recitationSpeed`, `recitationVolume`,
`lessonsVolume`, `effectsVolume`, `recitationVersePauseMs`,
`recitationAutoScroll`. All are cloud-synced.

## Acceptance criteria

- AC-1: With music playing in another app, opening the reader and browsing
  perakim never interrupts it; starting playback interrupts it; ending
  playback lets it resume (iOS).
- AC-2: A track whose text hash mismatches the installed text never plays;
  the UI explains the mismatch.
- AC-3: Tapping a pasuk plays just it; double-tapping opens the focused view
  without restarting the audio.
- AC-4: Chapter playback with auto-scroll keeps the spoken pasuk visible and
  highlights words at playback cadence.
- AC-5: Selecting pesukim and pressing play recites exactly the selection.
- AC-6: Playing an uninstalled perek downloads the sefer pack in place with
  visible progress state, then plays.
- AC-7: Speed/volume/pause preferences apply live and persist across
  restarts (and sync across devices — [preferences-and-sync.md](preferences-and-sync.md)).
- AC-8: Leaving the reader or switching perakim stops playback; entering
  selection does not.
- AC-9: Lesson audio/video embedded in article HTML renders in document
  order, and the platform player is not constructed before its explicit play
  affordance is tapped.

## Test mapping

- Unit: `RecitationTrack.Matches` validation, catalog validation, install-
  state computation, engine cursor/queue tests, ownership lease tests and
  lesson-media segmentation tests — `app/BibleOnSite.Tests` (`Recitation*`,
  `Playback*`, `*AudioOwnership*`, `HtmlMediaExtractorTests`).
- E2e: playback scenarios use bundled test audio; see
  `app/BibleOnSite.Tests.MobileE2E` recitation suites.

## Gaps

- Exact decoder implementation (WebView + JS slicing) is a platform
  workaround for precise clip boundaries; a native rewrite may implement
  clipping natively — the contract is boundary precision within the word-
  boundary epsilon, gapless-enough chaining, and the latency users
  experience today, not the WebView itself.
- Recording content itself (voice, mastering) is content, not app behavior.
