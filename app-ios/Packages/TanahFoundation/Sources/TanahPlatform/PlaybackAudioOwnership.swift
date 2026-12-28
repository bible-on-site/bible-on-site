import Foundation
import OSLog

#if os(iOS)
import AVFoundation
#endif

@MainActor
public protocol AudioSessionControlling {
    func activate() throws
    func deactivate() throws
}

@MainActor
public final class PlaybackAudioOwnership {
    public static let shared = PlaybackAudioOwnership(session: PlatformPlaybackAudioSession())

    private let session: any AudioSessionControlling
    private let quietWindow: UInt64
    private var lease: UUID?
    private var revoke: (() -> Void)?
    private var idleTask: Task<Void, Never>?

    public init(session: any AudioSessionControlling, quietWindow: UInt64 = 500_000_000) {
        self.session = session
        self.quietWindow = quietWindow
    }

    public func claim(_ owner: UUID, onRevoked: @escaping () -> Void) throws {
        idleTask?.cancel()
        idleTask = nil
        if lease == nil {
            try session.activate()
        }
        let previous = lease == owner ? nil : revoke
        lease = owner
        revoke = onRevoked
        previous?()
    }

    public func markIdle(_ owner: UUID) {
        guard lease == owner else { return }
        idleTask?.cancel()
        idleTask = Task { [weak self, quietWindow] in
            do {
                try await Task.sleep(nanoseconds: quietWindow)
                self?.release(owner)
            } catch is CancellationError {
                return
            } catch {
                assertionFailure(error.localizedDescription)
            }
        }
    }

    private func release(_ owner: UUID) {
        guard lease == owner else { return }
        idleTask = nil
        do {
            try session.deactivate()
            lease = nil
            revoke = nil
        } catch {
            Logger(subsystem: "TanahDaily929", category: "PlaybackAudioOwnership")
                .error("Audio session deactivation failed: \(error.localizedDescription, privacy: .public)")
        }
    }
}

private struct PlatformPlaybackAudioSession: AudioSessionControlling {
    func activate() throws {
        #if os(iOS)
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback)
        try session.setActive(true)
        #endif
    }

    func deactivate() throws {
        #if os(iOS)
        try AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        #endif
    }
}
