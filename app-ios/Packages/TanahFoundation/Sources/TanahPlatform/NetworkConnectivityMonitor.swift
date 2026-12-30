import Foundation

#if canImport(Network)
import Network

/// Platform connectivity edge. Every path update is emitted, including the
/// initial state and duplicate online reports; the feature recovery actor owns
/// transition deduplication.
public final class NetworkConnectivityMonitor: @unchecked Sendable {
    private let monitor = NWPathMonitor()
    private let queue = DispatchQueue(label: "com.tanah.daily929.connectivity")
    private let lock = NSLock()
    private var continuations: [UUID: AsyncStream<Bool>.Continuation] = [:]
    private var lastKnownStatus: Bool?
    private var started = false

    public init() {}

    public func updates() -> AsyncStream<Bool> {
        AsyncStream { continuation in
            let id = UUID()
            lock.lock()
            continuations[id] = continuation
            let status = lastKnownStatus
            lock.unlock()
            if let status {
                continuation.yield(status)
            }
            continuation.onTermination = { [weak self] _ in
                self?.removeContinuation(id)
            }
        }
    }

    public func start() {
        lock.lock()
        let alreadyStarted = started
        started = true
        lock.unlock()
        guard !alreadyStarted else {
            return
        }

        monitor.pathUpdateHandler = { [weak self] path in
            self?.publish(path.status == .satisfied)
        }
        monitor.start(queue: queue)
    }

    public func cancel() {
        monitor.cancel()
    }

    private func publish(_ isOnline: Bool) {
        lock.lock()
        lastKnownStatus = isOnline
        let activeContinuations = Array(continuations.values)
        lock.unlock()
        for continuation in activeContinuations {
            continuation.yield(isOnline)
        }
    }

    private func removeContinuation(_ id: UUID) {
        lock.lock()
        continuations.removeValue(forKey: id)
        lock.unlock()
    }
}
#endif
