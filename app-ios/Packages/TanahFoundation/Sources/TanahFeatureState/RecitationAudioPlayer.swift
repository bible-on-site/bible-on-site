import AVFoundation
import Foundation

@MainActor
public protocol RecitationAudioPlaying: AnyObject {
    var positionMs: Double { get }
    var failed: Bool { get }
    var speed: Double { get set }
    var volume: Double { get set }
    func load(_ url: URL)
    func position(at startMs: Double, endMs: Double) async -> Bool
    func limit(to endMs: Double)
    func play()
    func pause()
    func unload()
}

@MainActor
final class NativeRecitationAudioPlayer: RecitationAudioPlaying {
    private var player: AVPlayer?
    var speed: Double = 1 {
        didSet {
            if let player, player.rate != 0 { player.rate = Float(speed) }
        }
    }
    var volume: Double = 1 {
        didSet { player?.volume = Float(volume) }
    }

    var positionMs: Double { (player?.currentTime().seconds ?? 0) * 1000 }
    var failed: Bool { player?.currentItem?.status == .failed }

    func load(_ url: URL) {
        let item = AVPlayerItem(url: url)
        item.audioTimePitchAlgorithm = .timeDomain
        let player = AVPlayer(playerItem: item)
        player.volume = Float(volume)
        self.player = player
    }

    func position(at startMs: Double, endMs: Double) async -> Bool {
        limit(to: endMs)
        guard let player else { return false }
        if startMs == 0 || abs(positionMs - startMs) < 1 { return true }
        let time = CMTime(seconds: startMs / 1000, preferredTimescale: 600_000)
        return await player.seek(to: time, toleranceBefore: .zero, toleranceAfter: .zero)
    }

    func limit(to endMs: Double) {
        player?.currentItem?.forwardPlaybackEndTime = CMTime(seconds: endMs / 1000, preferredTimescale: 600_000)
    }

    func play() { player?.rate = Float(speed) }
    func pause() { player?.pause() }

    func unload() {
        pause()
        player?.replaceCurrentItem(with: nil)
        player = nil
    }
}

@MainActor
final class ClockRecitationAudioPlayer: RecitationAudioPlaying {
    private let now: () -> TimeInterval
    private var position = 0.0
    private var end = 0.0
    private var startedAt: TimeInterval?
    var speed: Double = 1 {
        willSet {
            if startedAt != nil {
                position = positionMs
                startedAt = now()
            }
        }
    }
    var volume: Double = 1
    var failed: Bool { false }
    var positionMs: Double {
        guard let startedAt else { return position }
        return min(end, position + (now() - startedAt) * 1000 * speed)
    }

    init(now: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) {
        self.now = now
    }

    func load(_ url: URL) { unload() }

    func position(at startMs: Double, endMs: Double) async -> Bool {
        position = startMs
        end = endMs
        return true
    }

    func limit(to endMs: Double) { end = endMs }

    func play() { startedAt = now() }

    func pause() {
        position = positionMs
        startedAt = nil
    }

    func unload() {
        startedAt = nil
        position = 0
        end = 0
    }
}
