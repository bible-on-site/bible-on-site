import Foundation

/// Reason analytics must stay silent for the current build, launch, or runtime state.
public enum AnalyticsSuppressionReason: Equatable, Sendable {
    case disabledBuild
    case endToEndTestLaunch
    case initializationFailed
}

/// Platform-neutral suppression decision. The iOS target supplies the first
/// two inputs from its build configuration and e2e process marker; the third
/// is set when Firebase initialization deliberately degrades without crashing.
public struct AnalyticsSuppressionPolicy: Equatable, Sendable {
    public let isDisabledBuild: Bool
    public let isEndToEndTestLaunch: Bool
    public let didInitializationFail: Bool

    public init(
        isDisabledBuild: Bool,
        isEndToEndTestLaunch: Bool,
        didInitializationFail: Bool
    ) {
        self.isDisabledBuild = isDisabledBuild
        self.isEndToEndTestLaunch = isEndToEndTestLaunch
        self.didInitializationFail = didInitializationFail
    }

    public var suppressionReason: AnalyticsSuppressionReason? {
        if isDisabledBuild {
            return .disabledBuild
        }
        if isEndToEndTestLaunch {
            return .endToEndTestLaunch
        }
        if didInitializationFail {
            return .initializationFailed
        }
        return nil
    }

    public var allowsAnalytics: Bool {
        suppressionReason == nil
    }
}

/// Exactly-once decision state for one visible logical visit.
///
/// A swipe, articles panel, or metadata refresh can nominate a new key during
/// the same visit. Re-nominating the visible key does not emit again. Once a
/// different key has been reported, returning to the earlier key is a new
/// visible nomination; leaving and beginning a new visit also resets the
/// dedupe state. A nil descriptor (for example a loading or error state) does
/// not consume the key, so a later retry can still emit its canonical screen
/// once.
public struct AnalyticsVisit<Key: Equatable & Sendable>: Equatable, Sendable {
    private var visible = false
    private var generation = 0
    private var reportedKey: Key?

    public init() {}

    /// Starts a fresh visible visit and returns its cancellation generation.
    @discardableResult
    public mutating func begin() -> Int {
        visible = true
        generation += 1
        reportedKey = nil
        return generation
    }

    /// Ends visibility. Delayed metadata for this visit can no longer emit.
    public mutating func end() {
        visible = false
    }

    public func isCurrent(_ visitGeneration: Int) -> Bool {
        visible && visitGeneration == generation
    }

    /// Returns the descriptor when this nomination should emit, or nil when
    /// the visit is hidden, the key was already reported, or no descriptor is
    /// yet available.
    public mutating func screenToReport(for key: Key, describe: () -> AnalyticsScreen?) -> AnalyticsScreen? {
        guard visible, key != reportedKey, let screen = describe() else {
            return nil
        }
        reportedKey = key
        return screen
    }
}

/// Crash-free screen event boundary. The sink is the only platform dependency;
/// production wiring can adapt it to Firebase while package tests use an
/// in-memory recorder. Sink failures are logged as low-cardinality diagnostics
/// and never propagate into reading or navigation code.
public struct AnalyticsScreenReporter: Sendable {
    public typealias EventSink = @Sendable (String, [String: AnalyticsParameterValue]) throws -> Void

    private let suppressionPolicy: AnalyticsSuppressionPolicy
    private let sink: EventSink
    private let logger: DiagnosticLogger

    public init(
        suppressionPolicy: AnalyticsSuppressionPolicy,
        sink: @escaping EventSink,
        logger: DiagnosticLogger = .noOp
    ) {
        self.suppressionPolicy = suppressionPolicy
        self.sink = sink
        self.logger = logger
    }

    /// Emits one manual GA4 `screen_view` unless suppressed. Returns whether
    /// the event reached the platform sink; a false result is a deliberate
    /// no-op or degraded analytics state, never an app failure.
    @discardableResult
    public func emitScreenView(_ screen: AnalyticsScreen) -> Bool {
        guard suppressionPolicy.allowsAnalytics else {
            return false
        }
        do {
            try sink("screen_view", Self.parameters(for: screen))
            return true
        } catch {
            // These fixed tokens satisfy DiagnosticEvent's machine-token contract.
            logger.log(
                event: DiagnosticEvent(
                    severity: .warning,
                    component: "analytics",
                    action: "screen_view",
                    detail: "emit_failed",
                    subject: nil,
                    errorType: nil
                ))
            return false
        }
    }

    /// Merges content identity with the reserved GA4 screen keys. Caller-
    /// supplied parameters can never overwrite `screen_name`, `screen_class`,
    /// or `screen_type`; string values are clamped at the UTF-16 GA4 boundary.
    public static func parameters(for screen: AnalyticsScreen) -> [String: AnalyticsParameterValue] {
        var merged: [String: AnalyticsParameterValue] = [:]
        for (key, value) in screen.parameters where !isReservedScreenKey(key) {
            merged[key] = clampedParameterValue(value)
        }
        merged["screen_name"] = .string(AnalyticsScreens.clampedToGA4Limit(screen.name))
        merged["screen_class"] = .string(AnalyticsScreens.clampedToGA4Limit(screen.screenClass))
        merged["screen_type"] = .string(AnalyticsScreens.clampedToGA4Limit(screen.screenType))
        return merged
    }

    private static func isReservedScreenKey(_ key: String) -> Bool {
        key == "screen_name" || key == "screen_class" || key == "screen_type"
    }

    private static func clampedParameterValue(_ value: AnalyticsParameterValue) -> AnalyticsParameterValue {
        switch value {
        case .string(let text):
            return .string(AnalyticsScreens.clampedToGA4Limit(text))
        case .integer:
            return value
        }
    }
}
