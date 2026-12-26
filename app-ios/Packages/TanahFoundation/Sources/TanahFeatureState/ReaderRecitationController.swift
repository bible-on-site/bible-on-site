import Combine
import Foundation
import TanahPlatform

@MainActor
public final class ReaderRecitationController: ObservableObject {
    public enum State: Equatable {
        case idle
        case loading
        case playing
        case paused
    }

    public typealias Source = (Int, [SegmentedPerekPasuk]) async throws -> RecitationTrack?

    @Published public private(set) var state: State = .idle
    @Published public private(set) var activePerekID: Int?
    @Published public private(set) var activePasukNumber: Int?
    @Published public private(set) var activeWordIndex: Int?
    @Published public private(set) var autoScrollTarget: Int?
    @Published public private(set) var speed = 1.0
    @Published public private(set) var hint: String?
    public private(set) var mode: ReaderRecitationMode?

    public var activeWord: RecitationWord? { activeWordIndex.flatMap { track?.words[$0] } }
    public var playingAutoScrollTarget: Int? { state == .playing ? autoScrollTarget : nil }

    public func spokenWords(in pasuk: Int) -> [RecitationWord] {
        guard let track, clips.indices.contains(clipIndex) else { return [] }
        return track.words[clips[clipIndex].wordIndices].filter { $0.pasuk == pasuk }
    }

    private let source: Source
    private let pesukim: (Int) async throws -> [SegmentedPerekPasuk]
    private let player: any RecitationAudioPlaying
    private let ownership: PlaybackAudioOwnership?
    private let owner = UUID()
    private let now: () -> TimeInterval
    private let audioURL: (RecitationTrack) async throws -> URL
    private var track: RecitationTrack?
    private var clips: [ReaderRecitationClip] = []
    private var clipIndex = 0
    private var delayElapsed: Double?
    private var delayStartedAt: TimeInterval?
    private var settings = ShellPreferenceSnapshot()
    private var work: Task<Void, Never>?
    private var generation = UUID()

    public init(
        source: @escaping Source,
        pesukim: @escaping (Int) async throws -> [SegmentedPerekPasuk],
        player: any RecitationAudioPlaying,
        ownership: PlaybackAudioOwnership?,
        now: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime },
        audioURL: @escaping (RecitationTrack) async throws -> URL = { $0.audioUrl }
    ) {
        self.source = source
        self.pesukim = pesukim
        self.player = player
        self.ownership = ownership
        self.now = now
        self.audioURL = audioURL
    }

    public func applyPreferences(_ preferences: ShellPreferenceSnapshot) {
        settings = preferences
        if speed != preferences.recitationSpeed { speed = preferences.recitationSpeed }
        player.speed = speed
        player.volume = preferences.recitationVolume
        if let mode, clips.indices.contains(clipIndex) {
            player.limit(to: playbackEnd(for: mode))
        }
        publishAutoScroll()
        if !preferences.qriynotEnabled { stop() }
    }

    public func start(perekID: Int, mode: ReaderRecitationMode = .chapter) {
        start(perekID: perekID, mode: mode, firstPasuk: nil)
    }

    public func startChapterFromPreview(perekID: Int) {
        let firstPasuk = activePerekID == perekID && mode?.isPreview == true ? activePasukNumber : nil
        start(perekID: perekID, mode: .chapter, firstPasuk: firstPasuk)
    }

    private func start(perekID: Int, mode: ReaderRecitationMode, firstPasuk: Int?) {
        guard settings.qriynotEnabled else { return }
        stop()
        activePerekID = perekID
        self.mode = mode
        state = .loading
        let request = generation
        work = Task { [weak self] in
            await self?.prepare(perekID: perekID, mode: mode, firstPasuk: firstPasuk, request: request)
        }
    }

    public func pause() {
        guard state == .playing else { return }
        player.pause()
        if let started = delayStartedAt {
            delayElapsed = (delayElapsed ?? 0) + (now() - started) * 1000
            delayStartedAt = nil
        }
        ownership?.markIdle(owner)
        state = .paused
    }

    public func resume() {
        guard state == .paused else { return }
        do {
            try claimAudio()
            if delayElapsed == nil { player.play() } else { delayStartedAt = now() }
            state = .playing
        } catch {
            fail("לא ניתן להשמיע את ההקלטה")
        }
    }

    public func stop() {
        generation = UUID()
        work?.cancel()
        work = nil
        if state != .idle {
            player.unload()
            ownership?.markIdle(owner)
        }
        state = .idle
        activePerekID = nil
        activePasukNumber = nil
        activeWordIndex = nil
        autoScrollTarget = nil
        mode = nil
        track = nil
        clips = []
        clipIndex = 0
        delayElapsed = nil
        delayStartedAt = nil
        hint = nil
    }

    private func prepare(perekID: Int, mode: ReaderRecitationMode, firstPasuk: Int?, request: UUID) async {
        do {
            let text = try await pesukim(perekID)
            let recording = try await source(perekID, text)
            guard request == generation else { return }
            guard let recording else {
                fail("אין הקלטה לפרק זה")
                return
            }
            try validate(recording, perekID: perekID, text: text)
            if mode != .chapter, recording.alignmentStatus != "ready" {
                fail("ההקלטה עדיין אינה מסונכרנת לטקסט")
                return
            }
            let prepared = recording.clips(for: mode)
            guard !prepared.isEmpty else {
                fail("אין הקלטה לפסוקים אלו")
                return
            }
            let url = try await audioURL(recording)
            guard request == generation else { return }
            try claimAudio()
            track = recording
            clips = prepared
            clipIndex =
                firstPasuk.flatMap { pasuk in
                    prepared.firstIndex { $0.wordIndices.first.map { recording.words[$0].pasuk } == pasuk }
                } ?? 0
            player.load(url)
            guard await positionClip(mode: mode, request: request) else { return }
            state = .playing
            await runPlayback(mode: mode, request: request)
        } catch RecitationValidationError.textMismatch {
            if request == generation { fail(RecitationTrack.mismatchHint) }
        } catch {
            if request == generation { fail("לא ניתן להשמיע את ההקלטה") }
        }
    }

    private func validate(_ recording: RecitationTrack, perekID: Int, text: [SegmentedPerekPasuk]) throws {
        try recording.validate()
        guard recording.perekId == perekID, recording.matches(pesukim: text) else {
            throw RecitationValidationError.textMismatch
        }
    }

    private func positionClip(mode: ReaderRecitationMode, request: UUID) async -> Bool {
        let clip = clips[clipIndex]
        let positioned = await player.position(at: clip.startMs, endMs: playbackEnd(for: mode))
        guard request == generation else { return false }
        guard positioned else {
            fail("לא ניתן להשמיע את ההקלטה")
            return false
        }
        if state != .paused { player.play() }
        updateCursor(clip: clip)
        return true
    }

    private func runPlayback(mode: ReaderRecitationMode, request: UUID) async {
        while !Task.isCancelled, request == generation {
            do { try await Task.sleep(nanoseconds: 25_000_000) } catch { return }
            guard request == generation, state == .playing else { continue }
            if player.failed {
                fail("לא ניתן להשמיע את ההקלטה")
                return
            }
            if let started = delayStartedAt {
                let elapsed = (delayElapsed ?? 0) + (now() - started) * 1000
                if elapsed >= Double(settings.recitationVersePauseMs) {
                    delayStartedAt = nil
                    delayElapsed = nil
                    guard await positionClip(mode: mode, request: request) else { return }
                }
                continue
            }
            let position = player.positionMs
            followPlaybackPosition(position, mode: mode)
            updateCursor(clip: clips[clipIndex])
            if position >= playbackEnd(for: mode) - 1 {
                guard await advance(mode: mode, request: request) else { return }
            }
        }
    }

    private func advance(mode: ReaderRecitationMode, request: UUID) async -> Bool {
        guard clipIndex + 1 < clips.count else {
            stop()
            return false
        }
        player.pause()
        clipIndex += 1
        if settings.recitationVersePauseMs > 0 {
            delayElapsed = 0
            delayStartedAt = now()
            return true
        }
        return await positionClip(mode: mode, request: request)
    }

    private func updateCursor(clip: ReaderRecitationClip) {
        guard let track else { return }
        let position = player.positionMs
        let wordIndex = clip.wordIndices.first { index in
            let word = track.words[index]
            return position >= (word.startMs ?? .infinity) && position < (word.endMs ?? 0)
        }
        let pasuk = clip.wordIndices.first.map { track.words[$0].pasuk }
        if activePasukNumber != pasuk { activePasukNumber = pasuk }
        if activeWordIndex != wordIndex { activeWordIndex = wordIndex }
        publishAutoScroll()
    }

    private func publishAutoScroll() {
        let target = settings.recitationAutoScroll && mode != nil && state != .idle ? activePasukNumber : nil
        if autoScrollTarget != target { autoScrollTarget = target }
    }

    private func claimAudio() throws {
        try ownership?.claim(owner) { [weak self] in self?.stop() }
    }

    private func fail(_ message: String) {
        stop()
        hint = message
    }
}

extension ReaderRecitationController {
    private func followPlaybackPosition(_ position: Double, mode: ReaderRecitationMode) {
        guard playsContinuously(mode) else { return }
        while clips.indices.contains(clipIndex + 1), position >= clips[clipIndex + 1].startMs {
            clipIndex += 1
        }
    }

    private func playsContinuously(_ mode: ReaderRecitationMode) -> Bool {
        mode == .chapter && settings.recitationVersePauseMs < 0
    }

    private func playbackEnd(for mode: ReaderRecitationMode) -> Double {
        if playsContinuously(mode), let last = clips.last { return last.endMs }
        return clips[clipIndex].endMs
    }
}

extension ReaderRecitationController {
    public static func live(catalog: PerekCatalogService, useFixture: Bool = false) -> ReaderRecitationController {
        let tracks = BundledRecitationTracks()
        return ReaderRecitationController(
            source: { perekID, pesukim in
                if useFixture { return Self.fixture(perekID: perekID, pesukim: pesukim) }
                return try await tracks.track(perekID: perekID, pesukim: pesukim)
            },
            pesukim: { try await catalog.segmentedPesukim(perekID: $0) },
            player: useFixture ? ClockRecitationAudioPlayer() : NativeRecitationAudioPlayer(),
            ownership: useFixture ? nil : .shared,
            audioURL: { try await tracks.playbackURL(for: $0) }
        )
    }

    private static func fixture(perekID: Int, pesukim: [SegmentedPerekPasuk]) -> RecitationTrack? {
        guard let url = URL(string: "https://example.invalid/recordings/\(perekID)_record.mp3") else { return nil }
        let words = RecitationWord.canonicalWords(pesukim).enumerated().map { index, word in
            var word = word
            word.startMs = Double(index) * 4000
            word.endMs = Double(index + 1) * 4000
            return word
        }
        return RecitationTrack(
            perekId: perekID, audioUrl: url, audioSha256: String(repeating: "0", count: 64),
            textSha256: RecitationWord.textHash(words), durationMs: Double(words.count) * 4000,
            alignmentStatus: "ready", words: words
        )
    }
}
