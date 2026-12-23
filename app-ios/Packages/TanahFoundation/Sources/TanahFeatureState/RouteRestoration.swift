import Foundation
import TanahPlatform

public protocol RouteSnapshotStoring: Sendable {
    func read() async throws -> Data?
    func write(_ data: Data) async throws
    func remove() async throws
}

/// Versioned persisted navigation state. The schema intentionally stores only
/// routes and a pending app-link target; scroll position and in-reader article
/// progress are reader-slice concerns and are not invented here.
public struct RestorableNavigationState: Codable, Equatable, Sendable {
    public let schema: Int
    public let stack: [ShellRoute]
    public let pendingAppLink: AppLinkTarget?

    public init(schema: Int, stack: [ShellRoute], pendingAppLink: AppLinkTarget?) {
        self.schema = schema
        self.stack = stack
        self.pendingAppLink = pendingAppLink
    }
}

public enum RouteRestorationPolicy {
    public static let schema = 1
    public static let maximumDepth = 20
    public static let maximumReaderInstances = 5

    public static func isValid(_ state: RestorableNavigationState) -> Bool {
        guard state.schema == schema,
            state.stack.count <= maximumDepth,
            state.stack.filter(\.isReader).count <= maximumReaderInstances,
            state.stack.allSatisfy(isValid(route:))
        else {
            return false
        }
        if let pending = state.pendingAppLink {
            return isValid(target: pending)
        }
        return true
    }

    private static func isValid(route: ShellRoute) -> Bool {
        guard let target = route.readerTarget else {
            return true
        }
        return isValid(target: target)
    }

    private static func isValid(target: AppLinkTarget) -> Bool {
        guard (1...929).contains(target.perekID) else {
            return false
        }
        if let articleID = target.articleID, articleID < 1 {
            return false
        }
        if let pasuk = target.pasukNumber, pasuk < 1 {
            return false
        }
        return target.articleID == nil || target.pasukNumber == nil
    }
}

public final class FileRouteSnapshotStore: RouteSnapshotStoring, @unchecked Sendable {
    private let fileURL: URL

    public init(fileURL: URL) {
        self.fileURL = fileURL
    }

    public func read() async throws -> Data? {
        guard FileManager.default.fileExists(atPath: fileURL.path) else {
            return nil
        }
        return try Data(contentsOf: fileURL)
    }

    public func write(_ data: Data) async throws {
        try AtomicFileReplacement.write(data, to: fileURL)
    }

    public func remove() async throws {
        guard FileManager.default.fileExists(atPath: fileURL.path) else {
            return
        }
        try FileManager.default.removeItem(at: fileURL)
    }
}

/// Restoration boundary. Corrupt, incompatible or semantically invalid state
/// is discarded rather than partially applied; persistence failures never
/// interrupt navigation.
public actor RouteRestorationController {
    private let store: any RouteSnapshotStoring
    private let diagnosticLogger: DiagnosticLogger

    public init(store: any RouteSnapshotStoring, diagnosticLogger: DiagnosticLogger = .noOp) {
        self.store = store
        self.diagnosticLogger = diagnosticLogger
    }

    public func restore() async -> RestorableNavigationState? {
        do {
            guard let data = try await store.read() else {
                return nil
            }
            let decoder = JSONDecoder()
            let state = try decoder.decode(RestorableNavigationState.self, from: data)
            guard RouteRestorationPolicy.isValid(state) else {
                try? await store.remove()
                FeatureDiagnostics.log(
                    logger: diagnosticLogger,
                    severity: .warning,
                    component: "route-restoration",
                    action: "discard",
                    detail: "invalid-state"
                )
                return nil
            }
            return state
        } catch {
            try? await store.remove()
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "route-restoration",
                action: "restore",
                detail: "discard-corrupt"
            )
            return nil
        }
    }

    public func save(state: ShellNavigationState) async {
        guard state.startupComplete else {
            return
        }
        let restorable = RestorableNavigationState(
            schema: RouteRestorationPolicy.schema,
            stack: state.stack,
            pendingAppLink: state.pendingAppLink
        )
        guard RouteRestorationPolicy.isValid(restorable) else {
            return
        }
        do {
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
            try await store.write(try encoder.encode(restorable))
        } catch {
            FeatureDiagnostics.logFailure(
                error,
                logger: diagnosticLogger,
                component: "route-restoration",
                action: "save",
                detail: "best-effort"
            )
        }
    }

    public func discard() async {
        try? await store.remove()
    }
}
