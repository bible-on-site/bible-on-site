public enum ReaderPasukLinkDeliveryVerification: Equatable, Sendable {
    case confirmed
    case waitingForScrollToSettle
    case retry
    case completeUnconfirmed
}

/// Bounded confirmation state for one explicit pasuk-link scroll. SwiftUI
/// does not report scroll completion, so the reader compares the settled
/// reading anchor with the command before acknowledging it.
public struct ReaderPasukLinkDelivery: Equatable, Sendable {
    public static let maximumScrollAttempts = 3

    public let command: PasukLinkCommand
    public private(set) var scrollAttempts = 0
    public private(set) var observedAnchor: Int?
    private var observationVersion = 0
    private var scrollIssuedObservationVersion = 0
    private var userInterrupted = false

    public init(command: PasukLinkCommand) {
        self.command = command
    }

    public var confirmed: Bool {
        observedAnchor == command.pasukNumber
    }

    public mutating func observe(anchor: Int?) {
        observedAnchor = anchor
        observationVersion += 1
    }

    public mutating func markScrollIssued() {
        scrollAttempts += 1
        scrollIssuedObservationVersion = observationVersion
    }

    public mutating func interruptForUserScroll() -> Bool {
        userInterrupted = true
        return confirmed
    }

    public mutating func verification() -> ReaderPasukLinkDeliveryVerification {
        if confirmed { return .confirmed }
        if userInterrupted { return .completeUnconfirmed }
        if observationVersion != scrollIssuedObservationVersion {
            scrollIssuedObservationVersion = observationVersion
            return .waitingForScrollToSettle
        }
        if scrollAttempts < Self.maximumScrollAttempts { return .retry }
        return .completeUnconfirmed
    }
}
