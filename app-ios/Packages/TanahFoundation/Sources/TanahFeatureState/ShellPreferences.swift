import TanahPlatform

public enum PerekToLoadPreference: Int, Codable, Equatable, Sendable {
    case todays = 0
    case lastLearnt = 1
}

public struct ShellPreferenceSnapshot: Equatable, Sendable {
    public var perekToLoad: PerekToLoadPreference
    public var lastLearntPerek: Int?
    public var masoraMenuEnabled: Bool
    public var haftaraCustom: String

    public var aliyahCustom: String
    public var taamimMode: Int
    public var fontFactor: Double
    public var pasukFontPercent: Double
    public var perushFontPercent: Double
    public var articleFontPercent: Double
    public var readingLetterSpacing: Double
    public var divineNameMaskingEnabled: Bool
    public var qriynotEnabled: Bool
    public var recitationSpeed: Double
    public var recitationAutoScroll: Bool
    public var recitationVolume: Double
    public var recitationVersePauseMs: Int
    public var dailyPerekReminderEnabled: Bool

    public var pasukFontFactor: Double { fontFactor * pasukFontPercent / 100 }

    public init(
        perekToLoad: PerekToLoadPreference = .todays,
        lastLearntPerek: Int? = nil,
        masoraMenuEnabled: Bool = false,
        haftaraCustom: String = ReadingHaftaraSelection.allCustoms,
        aliyahCustom: String = ReadingAliyahSelection.allCustoms,
        taamimMode: Int = 0,
        fontFactor: Double = 1,
        pasukFontPercent: Double = 100,
        perushFontPercent: Double = 100,
        articleFontPercent: Double = 100,
        readingLetterSpacing: Double = 0.65,
        divineNameMaskingEnabled: Bool = true,
        qriynotEnabled: Bool = true,
        recitationSpeed: Double = 1,
        recitationAutoScroll: Bool = true,
        recitationVolume: Double = 1,
        recitationVersePauseMs: Int = -1,
        dailyPerekReminderEnabled: Bool = false
    ) {
        self.perekToLoad = perekToLoad
        self.lastLearntPerek = lastLearntPerek
        self.masoraMenuEnabled = masoraMenuEnabled
        self.haftaraCustom = haftaraCustom
        self.aliyahCustom = aliyahCustom
        self.taamimMode = taamimMode
        self.fontFactor = fontFactor
        self.pasukFontPercent = pasukFontPercent
        self.perushFontPercent = perushFontPercent
        self.articleFontPercent = articleFontPercent
        self.readingLetterSpacing = readingLetterSpacing
        self.divineNameMaskingEnabled = divineNameMaskingEnabled
        self.qriynotEnabled = qriynotEnabled
        self.recitationSpeed = recitationSpeed
        self.recitationAutoScroll = recitationAutoScroll
        self.recitationVolume = recitationVolume
        self.recitationVersePauseMs = recitationVersePauseMs
        self.dailyPerekReminderEnabled = dailyPerekReminderEnabled
    }
}

public struct ShellPreferences: Sendable {
    public static let perekToLoadKey = "perekToLoad"
    public static let lastLearntPerekKey = "lastLearntPerek"
    public static let masoraMenuEnabledKey = "masoraMenuEnabled"
    public static let haftaraCustomKey = "haftaraCustom"

    public static let aliyahCustomKey = "aliyahCustom"
    public static let taamimModeKey = "taamimMode"
    public static let fontFactorKey = "fontFactor"
    private static let legacyFontKeys = ["FontName", "fontName", "fontFamily"]
    public static let pasukFontPercentKey = "pasukFontPercent"
    public static let perushFontPercentKey = "perushFontPercent"
    public static let articleFontPercentKey = "articleFontPercent"
    public static let readingLetterSpacingKey = "readingLetterSpacing"
    public static let divineNameMaskingEnabledKey = "divineNameMaskingEnabled"
    public static let qriynotEnabledKey = "qriynotEnabled"
    public static let recitationSpeedKey = "recitationSpeed"
    public static let recitationAutoScrollKey = "recitationAutoScroll"
    public static let recitationVolumeKey = "recitationVolume"
    public static let recitationVersePauseMsKey = "recitationVersePauseMs"
    public static let dailyPerekReminderEnabledKey = "dailyPerekPushEnabled"

    private let store: any KeyValuePreferenceStoring
    public var bookmarks: BookmarksStore { BookmarksStore(store: store) }

    public init(store: any KeyValuePreferenceStoring) {
        self.store = store
    }

    public func load() -> ShellPreferenceSnapshot {
        migrateLegacyFontPreferences()
        let rawMode = store.integerIfPresent(forKey: Self.perekToLoadKey) ?? PerekToLoadPreference.todays.rawValue
        let mode = PerekToLoadPreference(rawValue: rawMode) ?? .todays
        let rawLastLearnt = store.integerIfPresent(forKey: Self.lastLearntPerekKey)
        let lastLearnt = rawLastLearnt.flatMap { (1...929).contains($0) ? $0 : nil }
        return normalized(
            ShellPreferenceSnapshot(
                perekToLoad: mode,
                lastLearntPerek: lastLearnt,
                masoraMenuEnabled: store.boolIfPresent(forKey: Self.masoraMenuEnabledKey) ?? false,
                haftaraCustom: store.stringIfPresent(forKey: Self.haftaraCustomKey) ?? "all",
                aliyahCustom: store.stringIfPresent(forKey: Self.aliyahCustomKey) ?? ReadingAliyahSelection.allCustoms,
                taamimMode: store.integerIfPresent(forKey: Self.taamimModeKey) ?? 0,
                fontFactor: store.doubleIfPresent(forKey: Self.fontFactorKey) ?? 1,
                pasukFontPercent: store.doubleIfPresent(forKey: Self.pasukFontPercentKey) ?? 100,
                perushFontPercent: store.doubleIfPresent(forKey: Self.perushFontPercentKey) ?? 100,
                articleFontPercent: store.doubleIfPresent(forKey: Self.articleFontPercentKey) ?? 100,
                readingLetterSpacing: store.doubleIfPresent(forKey: Self.readingLetterSpacingKey) ?? 0.65,
                divineNameMaskingEnabled: store.boolIfPresent(forKey: Self.divineNameMaskingEnabledKey) ?? true,
                qriynotEnabled: store.boolIfPresent(forKey: Self.qriynotEnabledKey) ?? true,
                recitationSpeed: store.doubleIfPresent(forKey: Self.recitationSpeedKey) ?? 1,
                recitationAutoScroll: store.boolIfPresent(forKey: Self.recitationAutoScrollKey) ?? true,
                recitationVolume: store.doubleIfPresent(forKey: Self.recitationVolumeKey) ?? 1,
                recitationVersePauseMs: store.integerIfPresent(forKey: Self.recitationVersePauseMsKey) ?? -1,
                dailyPerekReminderEnabled: store.boolIfPresent(forKey: Self.dailyPerekReminderEnabledKey) ?? false
            ))
    }

    @discardableResult
    public func save(_ snapshot: ShellPreferenceSnapshot) -> ShellPreferenceSnapshot {
        save(snapshot, preserveDailyReminder: false)
    }

    @discardableResult
    func save(_ snapshot: ShellPreferenceSnapshot, preserveDailyReminder: Bool) -> ShellPreferenceSnapshot {
        migrateLegacyFontPreferences()
        let value = normalized(snapshot)
        store.setInteger(value.perekToLoad.rawValue, forKey: Self.perekToLoadKey)
        store.setInteger(value.lastLearntPerek, forKey: Self.lastLearntPerekKey)
        store.setBool(value.masoraMenuEnabled, forKey: Self.masoraMenuEnabledKey)
        store.setString(value.haftaraCustom, forKey: Self.haftaraCustomKey)
        store.setString(value.aliyahCustom, forKey: Self.aliyahCustomKey)
        store.setInteger(value.taamimMode, forKey: Self.taamimModeKey)
        store.setDouble(value.fontFactor, forKey: Self.fontFactorKey)
        store.setDouble(value.pasukFontPercent, forKey: Self.pasukFontPercentKey)
        store.setDouble(value.perushFontPercent, forKey: Self.perushFontPercentKey)
        store.setDouble(value.articleFontPercent, forKey: Self.articleFontPercentKey)
        store.setDouble(value.readingLetterSpacing, forKey: Self.readingLetterSpacingKey)
        store.setBool(value.divineNameMaskingEnabled, forKey: Self.divineNameMaskingEnabledKey)
        store.setBool(value.qriynotEnabled, forKey: Self.qriynotEnabledKey)
        store.setDouble(value.recitationSpeed, forKey: Self.recitationSpeedKey)
        store.setBool(value.recitationAutoScroll, forKey: Self.recitationAutoScrollKey)
        store.setDouble(value.recitationVolume, forKey: Self.recitationVolumeKey)
        store.setInteger(value.recitationVersePauseMs, forKey: Self.recitationVersePauseMsKey)
        if !preserveDailyReminder { setDailyPerekReminderEnabled(value.dailyPerekReminderEnabled) }
        return value
    }

    private func migrateLegacyFontPreferences() {
        for key in Self.legacyFontKeys {
            if let value = store.stringIfPresent(forKey: key), value != "AlHeperekUI" {
                store.setString("AlHeperekUI", forKey: key)
            }
        }
    }

    func setDailyPerekReminderEnabled(_ enabled: Bool) {
        store.setBool(enabled, forKey: Self.dailyPerekReminderEnabledKey)
    }

    public var recentSearches: RecentSearches { RecentSearches(store: store) }

    private func normalized(_ snapshot: ShellPreferenceSnapshot) -> ShellPreferenceSnapshot {
        var value = snapshot
        value.lastLearntPerek = value.lastLearntPerek.flatMap { (1...929).contains($0) ? $0 : nil }
        value.haftaraCustom = ReadingHaftaraSelection.normalizedCustom(value.haftaraCustom)
        value.aliyahCustom = ReadingAliyahSelection.normalizedCustom(value.aliyahCustom)
        if !(0...2).contains(value.taamimMode) { value.taamimMode = 0 }
        value.fontFactor = clamp(value.fontFactor, to: 0.5...2, fallback: 1)
        value.pasukFontPercent = clamp(value.pasukFontPercent, to: 50...200, fallback: 100)
        value.perushFontPercent = clamp(value.perushFontPercent, to: 50...200, fallback: 100)
        value.articleFontPercent = clamp(value.articleFontPercent, to: 50...200, fallback: 100)
        value.readingLetterSpacing = clamp(value.readingLetterSpacing, to: 0...2, fallback: 0.65)
        value.recitationSpeed = clamp(value.recitationSpeed, to: 0.5...2, fallback: 1)
        value.recitationVolume = clamp(value.recitationVolume, to: 0...1, fallback: 1)
        value.recitationVersePauseMs = min(max(value.recitationVersePauseMs, -1), 5000)
        return value
    }

    private func clamp(_ value: Double, to range: ClosedRange<Double>, fallback: Double) -> Double {
        value.isFinite ? min(max(value, range.lowerBound), range.upperBound) : fallback
    }
}
