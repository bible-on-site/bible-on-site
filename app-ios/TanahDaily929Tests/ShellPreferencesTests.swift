import Foundation
import TanahFeatureState
import TanahPlatform
import XCTest

final class ShellPreferencesTests: XCTestCase {
    func testLegacyFontKeysNormalizeWhileMissingKeysStayAbsent() throws {
        let suite = "ios-font-preferences-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let preferences = ShellPreferences(store: UserDefaultsPreferenceStore(defaults: defaults))
        let keys = ["FontName", "fontName", "fontFamily"]
        let baseline = preferences.load()
        for key in keys {
            XCTAssertNil(defaults.object(forKey: key))
            defaults.set("AlternativeFont", forKey: key)
        }
        XCTAssertEqual(preferences.load(), baseline)
        for key in keys {
            XCTAssertEqual(defaults.string(forKey: key), "AlHeperekUI")
            defaults.set("", forKey: key)
        }
        XCTAssertEqual(preferences.save(baseline), baseline)
        for key in keys {
            XCTAssertEqual(defaults.string(forKey: key), "AlHeperekUI")
        }
    }

    func testSavePersistsCanonicalKeysAndNormalizesNewValues() throws {
        let suite = "shell-preferences-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let preferences = ShellPreferences(store: UserDefaultsPreferenceStore(defaults: defaults))
        let saved = preferences.save(
            ShellPreferenceSnapshot(
                perekToLoad: .lastLearnt, lastLearntPerek: 300, masoraMenuEnabled: true, haftaraCustom: "temani",
                aliyahCustom: "invalid", taamimMode: 3, fontFactor: .infinity, pasukFontPercent: 40,
                perushFontPercent: 210,
                articleFontPercent: 125, readingLetterSpacing: -1, divineNameMaskingEnabled: false,
                qriynotEnabled: false,
                recitationSpeed: 3, recitationAutoScroll: false, recitationVolume: -1, recitationVersePauseMs: 6000
            ))
        XCTAssertEqual(preferences.load(), saved)
        XCTAssertEqual(defaults.integer(forKey: "perekToLoad"), 1)
        XCTAssertEqual(defaults.integer(forKey: "lastLearntPerek"), 300)
        XCTAssertEqual(defaults.string(forKey: "haftaraCustom"), "temani")
        XCTAssertEqual(saved.aliyahCustom, "all")
        XCTAssertEqual(saved.taamimMode, 0)
        XCTAssertEqual(saved.fontFactor, 1)
        XCTAssertEqual(saved.pasukFontPercent, 50)
        XCTAssertEqual(saved.perushFontPercent, 200)
        XCTAssertEqual(saved.articleFontPercent, 125)
        XCTAssertEqual(saved.readingLetterSpacing, 0)
        XCTAssertFalse(saved.divineNameMaskingEnabled)
        XCTAssertFalse(saved.qriynotEnabled)
        XCTAssertEqual(saved.recitationSpeed, 2)
        XCTAssertFalse(saved.recitationAutoScroll)
        XCTAssertEqual(saved.recitationVolume, 0)
        XCTAssertEqual(saved.recitationVersePauseMs, 5000)
        XCTAssertEqual(defaults.double(forKey: ShellPreferences.recitationVolumeKey), 0)
        XCTAssertEqual(defaults.integer(forKey: ShellPreferences.recitationVersePauseMsKey), 5000)
        preferences.save(ShellPreferenceSnapshot(lastLearntPerek: 930))
        XCTAssertNil(defaults.object(forKey: "lastLearntPerek"))
    }
    func testPreferencesNormalizeInvalidValuesAtTheBoundary() {
        let preferences = ShellPreferences(
            store: StaticPreferenceStore(
                integers: [
                    ShellPreferences.perekToLoadKey: 99,
                    ShellPreferences.lastLearntPerekKey: 930
                ],
                booleans: [ShellPreferences.masoraMenuEnabledKey: true]
            )
        )

        let snapshot = preferences.load()
        XCTAssertEqual(snapshot.perekToLoad, .todays)
        XCTAssertNil(snapshot.lastLearntPerek)
        XCTAssertTrue(snapshot.masoraMenuEnabled)
        XCTAssertEqual(snapshot.recitationVolume, 1)
        XCTAssertEqual(snapshot.recitationVersePauseMs, -1)
    }

    func testHaftaraCustomPreferenceLoadsPublishedValueAndNormalizesInvalidValues() {
        func loadCustom(_ value: String) -> String {
            ShellPreferences(store: StaticPreferenceStore(strings: [ShellPreferences.haftaraCustomKey: value]))
                .load().haftaraCustom
        }

        XCTAssertEqual(loadCustom("temani"), "temani")
        XCTAssertEqual(loadCustom("unexpected"), "all")
    }

    func testAliyahCustomRoundTripsUnderTheExistingKey() throws {
        let suite = "aliyah-preferences-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let preferences = ShellPreferences(store: UserDefaultsPreferenceStore(defaults: defaults))

        XCTAssertEqual(preferences.load().aliyahCustom, "all")
        for custom in ["חב\"ד", "עדות המזרח", "אשכנז", "all"] {
            preferences.save(ShellPreferenceSnapshot(aliyahCustom: custom))
            XCTAssertEqual(defaults.string(forKey: "aliyahCustom"), custom)
            XCTAssertEqual(preferences.load().aliyahCustom, custom)
        }
        defaults.set("unsupported", forKey: "aliyahCustom")
        XCTAssertEqual(preferences.load().aliyahCustom, "all")
    }
}
