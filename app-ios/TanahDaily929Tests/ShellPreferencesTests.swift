import Foundation
import TanahFeatureState
import XCTest

final class ShellPreferencesTests: XCTestCase {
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
    }

    func testHaftaraCustomPreferenceLoadsPublishedValueAndNormalizesInvalidValues() {
        func loadCustom(_ value: String) -> String {
            ShellPreferences(store: StaticPreferenceStore(strings: [ShellPreferences.haftaraCustomKey: value]))
                .load().haftaraCustom
        }

        XCTAssertEqual(loadCustom("temani"), "temani")
        XCTAssertEqual(loadCustom("unexpected"), "all")
    }
}
