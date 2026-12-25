import TanahPlatform

public enum PerekToLoadPreference: Int, Codable, Equatable, Sendable {
    case todays = 0
    case lastLearnt = 1
}

/// Normalized subset of the durable preference contract that the offline
/// shell consumes. Invalid or out-of-range values resolve at the service
/// boundary and can never become invalid feature state.
public struct ShellPreferenceSnapshot: Equatable, Sendable {
    public let perekToLoad: PerekToLoadPreference
    public let lastLearntPerek: Int?
    public let masoraMenuEnabled: Bool
    public let haftaraCustom: String

    public init(
        perekToLoad: PerekToLoadPreference = .todays,
        lastLearntPerek: Int? = nil,
        masoraMenuEnabled: Bool = false,
        haftaraCustom: String = ReadingHaftaraSelection.allCustoms
    ) {
        self.perekToLoad = perekToLoad
        self.lastLearntPerek = lastLearntPerek
        self.masoraMenuEnabled = masoraMenuEnabled
        self.haftaraCustom = haftaraCustom
    }
}

public struct ShellPreferences: Sendable {
    public static let perekToLoadKey = "perekToLoad"
    public static let lastLearntPerekKey = "lastLearntPerek"
    public static let masoraMenuEnabledKey = "masoraMenuEnabled"
    public static let haftaraCustomKey = "haftaraCustom"

    private let store: any KeyValuePreferenceStoring

    public init(store: any KeyValuePreferenceStoring) {
        self.store = store
    }

    public func load() -> ShellPreferenceSnapshot {
        let rawMode = store.integerIfPresent(forKey: Self.perekToLoadKey) ?? PerekToLoadPreference.todays.rawValue
        let mode = PerekToLoadPreference(rawValue: rawMode) ?? .todays
        let rawLastLearnt = store.integerIfPresent(forKey: Self.lastLearntPerekKey)
        let lastLearnt = rawLastLearnt.flatMap { (1...929).contains($0) ? $0 : nil }
        return ShellPreferenceSnapshot(
            perekToLoad: mode,
            lastLearntPerek: lastLearnt,
            masoraMenuEnabled: store.boolIfPresent(forKey: Self.masoraMenuEnabledKey) ?? false,
            haftaraCustom: ReadingHaftaraSelection.normalizedCustom(
                store.stringIfPresent(forKey: Self.haftaraCustomKey)
            )
        )
    }
}
