import XCTest

extension TanahDaily929UITests {
    @MainActor
    func testParashaCustomsPersistAndChangeReaderOutput() {
        let app = launchIsolatedApp()
        let aliyah = app.buttons["AliyahMinhagPicker"]
        let haftara = app.buttons["HaftaraMinhagPicker"]
        let chabad = "חב\"ד"

        openParasha("ויגש", in: app)
        let firstMarker = app.staticTexts.matching(identifier: "ReadingUnitAliyahMarker-44-18").firstMatch
        XCTAssertTrue(firstMarker.waitForExistence(timeout: 8))
        XCTAssertTrue(firstMarker.label.contains("שבת"))
        XCTAssertFalse(firstMarker.label.contains(chabad))
        captureScreenshot(name: "parasha-aliyah-all")

        openCustomPreferences(in: app)
        XCTAssertEqual(aliyah.value as? String, "כל המנהגים")
        XCTAssertEqual(haftara.value as? String, "כל המנהגים")
        selectCustom(chabad, from: aliyah, in: app)
        selectCustom("ספרדים", from: haftara, in: app)
        goToCustomsHome(in: app)
        app.terminate()
        app.launch()

        openCustomPreferences(in: app)
        XCTAssertEqual(aliyah.value as? String, chabad)
        XCTAssertEqual(haftara.value as? String, "ספרדים")
        captureScreenshot(name: "parasha-customs-persisted")

        goToCustomsHome(in: app)
        openParasha("ויגש", in: app)
        XCTAssertTrue(firstMarker.waitForExistence(timeout: 8))
        XCTAssertTrue(firstMarker.label.contains("מנהג \(chabad)"))
        captureScreenshot(name: "parasha-aliyah-chabad")

        goToCustomsHome(in: app)
        openParasha("בראשית", in: app)
        verifyHaftara("ספרדים", excluding: "אשכנזים", in: app)
        captureScreenshot(name: "parasha-haftara-sefaradi")

        openCustomPreferences(in: app)
        selectCustom("אשכנזים", from: haftara, in: app)
        goToCustomsHome(in: app)
        openParasha("בראשית", in: app)
        verifyHaftara("אשכנזים", excluding: "ספרדים", in: app)
        captureScreenshot(name: "parasha-haftara-ashkenazi")
    }

    @MainActor
    func testTiqqunOpensFromTheParashaInBothCasings() {
        let app = launchIsolatedApp(reduceMotion: true)
        openParasha("נח", in: app)
        app.buttons["ReadingUnitTiqqun"].firstMatch.tap()

        let verticalScroll = app.scrollViews["TiqqunVerticalScroll"]
        let next = app.buttons["TiqqunNextColumn"]
        XCTAssertTrue(verticalScroll.waitForExistence(timeout: 10))
        XCTAssertTrue(next.waitForExistence(timeout: 10))
        app.buttons["ספר תורה"].firstMatch.tap()
        app.buttons["עצי חיים"].firstMatch.tap()

        let startRow = app.staticTexts["TiqqunRow-6-31"].firstMatch
        XCTAssertTrue(startRow.waitForExistence(timeout: 5))
        waitForTiqqunRowVisible(startRow)
        let rowTop = startRow.frame.minY
        let openingWritten = startRow.label
        XCTAssertFalse(hasNiqqud(openingWritten))
        captureScreenshot(name: "tiqqun-rollers")

        startRow.tap()
        waitForTiqqunRowNiqqud(startRow, pointed: true)
        waitForTiqqunRowTop(startRow, rowTop)
        captureScreenshot(name: "tiqqun-row-peek")

        verifyTiqqunPeekSurvivesCasing(startRow, rowTop: rowTop, in: app)

        startRow.tap()
        waitForTiqqunRowNiqqud(startRow, pointed: false)
        waitForTiqqunRowTop(startRow, rowTop)
        XCTAssertEqual(startRow.label, openingWritten)

        next.tap()
        let secondRow = app.staticTexts["TiqqunRow-7-31"].firstMatch
        XCTAssertTrue(secondRow.waitForExistence(timeout: 5))
        waitForTiqqunRowTop(secondRow, rowTop)
        let written = secondRow.label
        XCTAssertFalse(hasNiqqud(written))

        app.buttons["תיק"].firstMatch.tap()
        waitForTiqqunRowTop(secondRow, rowTop)
        captureScreenshot(name: "tiqqun-tik")

        app.buttons["ניקוד וטעמים"].firstMatch.tap()
        // Display rescaling shifts the scroll clamp; visibility is the exact contract.
        waitForTiqqunRowVisible(secondRow)
        XCTAssertTrue(hasNiqqud(secondRow.label))
        captureScreenshot(name: "tiqqun-pointed-second-column")

        secondRow.tap()
        waitForTiqqunRowNiqqud(secondRow, pointed: false)
        waitForTiqqunRowVisible(secondRow)
        XCTAssertEqual(secondRow.label, written)
        captureScreenshot(name: "tiqqun-row-press-returned")

        verifyTiqqunViewChangeClosesPeek(secondRow, rowTop: rowTop, written: written, in: app)

        app.buttons["TiqqunClose"].tap()
        XCTAssertTrue(app.staticTexts["ReadingUnitFirstPasuk"].firstMatch.waitForExistence(timeout: 10))
    }

    @MainActor
    private func waitForTiqqunRowVisible(_ row: XCUIElement) {
        let visible = NSPredicate { _, _ in row.exists && row.isHittable }
        expectation(for: visible, evaluatedWith: row)
        waitForExpectations(timeout: 5)
    }

    @MainActor
    private func verifyTiqqunPeekSurvivesCasing(_ row: XCUIElement, rowTop: CGFloat, in app: XCUIApplication) {
        app.buttons["תיק"].firstMatch.tap()
        waitForTiqqunRowTop(row, rowTop)
        XCTAssertTrue(hasNiqqud(row.label))
        app.buttons["עצי חיים"].firstMatch.tap()
        waitForTiqqunRowTop(row, rowTop)
        XCTAssertTrue(hasNiqqud(row.label))
    }

    @MainActor
    private func verifyTiqqunViewChangeClosesPeek(
        _ row: XCUIElement, rowTop: CGFloat, written: String, in app: XCUIApplication
    ) {
        row.tap()
        waitForTiqqunRowNiqqud(row, pointed: true)
        app.buttons["ניקוד וטעמים"].firstMatch.tap()
        waitForTiqqunRowVisible(row)
        app.buttons["ספר תורה"].firstMatch.tap()
        waitForTiqqunRowNiqqud(row, pointed: false)
        waitForTiqqunRowVisible(row)
        XCTAssertEqual(row.label, written)
    }

    @MainActor
    private func waitForTiqqunRowTop(_ row: XCUIElement, _ top: CGFloat) {
        // Scroll clamping and display rescaling rule out exact positions for late
        // rows; continuity only has to hold within one row height of the capture.
        let aligned = NSPredicate { _, _ in
            row.exists && row.isHittable && abs(row.frame.minY - top) <= max(row.frame.height, 1.5)
        }
        expectation(for: aligned, evaluatedWith: row)
        waitForExpectations(timeout: 5)
    }

    @MainActor
    private func waitForTiqqunRowNiqqud(_ row: XCUIElement, pointed: Bool) {
        let matches = NSPredicate { _, _ in
            row.exists && hasNiqqud(row.label) == pointed
        }
        expectation(for: matches, evaluatedWith: row)
        waitForExpectations(timeout: 5)
    }

    @MainActor
    func testDailyNotificationPreferencesTogglePersistsAndHandlesDeniedPermission() {
        let grantedApp = launchReminderPreferences(permission: "granted")
        let toggle = dailyReminderSwitch(in: grantedApp)
        XCTAssertEqual(toggle.value as? String, "0")
        captureScreenshot(name: "daily-reminders-off")

        tapRTLSwitch(toggle)
        XCTAssertTrue(
            waitForSwitchValue("1", on: toggle),
            "Reminder did not enable. \(toggle.debugDescription) Alerts: \(grantedApp.alerts.debugDescription)"
        )
        captureScreenshot(name: "daily-reminders-on")

        grantedApp.terminate()
        grantedApp.launch()
        let reloadedToggle = dailyReminderSwitch(in: grantedApp)
        XCTAssertEqual(reloadedToggle.value as? String, "1")

        tapRTLSwitch(reloadedToggle)
        XCTAssertTrue(waitForSwitchValue("0", on: reloadedToggle))
        grantedApp.terminate()

        let deniedApp = launchReminderPreferences(permission: "denied")
        let deniedToggle = dailyReminderSwitch(in: deniedApp)
        XCTAssertEqual(deniedToggle.value as? String, "0")

        tapRTLSwitch(deniedToggle)
        let blockedAlert = deniedApp.alerts["התראות חסומות"]
        XCTAssertTrue(blockedAlert.waitForExistence(timeout: 5))
        XCTAssertTrue(blockedAlert.buttons["פתח הגדרות"].exists)
        XCTAssertTrue(blockedAlert.buttons["ביטול"].exists)
        captureScreenshot(name: "daily-reminders-denied-alert")

        blockedAlert.buttons["ביטול"].tap()
        XCTAssertTrue(waitForSwitchValue("0", on: deniedToggle))
    }

    @MainActor
    private func launchReminderPreferences(permission: String) -> XCUIApplication {
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchEnvironment["TANAH_UI_TEST_STATE_ID"] = UUID().uuidString
        app.launchEnvironment["TANAH_UI_TEST_OFFLINE"] = "1"
        app.launchEnvironment["TANAH_UI_TEST_REMINDER_PERMISSION"] = permission
        app.launch()
        let preferences = app.buttons["HomePreferences"]
        XCTAssertTrue(preferences.waitForExistence(timeout: 15))
        preferences.tap()
        return app
    }

    @MainActor
    private func dailyReminderSwitch(in app: XCUIApplication) -> XCUIElement {
        // Relaunching with the same state ID restores Preferences after a transient Home screen.
        XCTAssertTrue(app.buttons["AliyahMinhagPicker"].waitForExistence(timeout: 15))
        let form =
            app.collectionViews["PreferencesForm"].exists
            ? app.collectionViews["PreferencesForm"]
            : app.tables["PreferencesForm"]
        let toggle = app.switches["DailyPerekPushSwitch"]
        // XCTest exposes the whole RTL row as the switch. A sliver of the label can
        // be hittable while the switch at the row's left edge is still clipped.
        let viewport = form.frame.intersection(app.frame)
        for attempt in 0...8 {
            if toggle.exists, toggle.isEnabled, toggle.isHittable, viewport.contains(toggle.frame) {
                return toggle
            }
            if attempt < 8 { form.swipeUp(velocity: .fast) }
        }
        XCTFail("Expected the entire daily reminder switch row inside \(viewport). \(toggle.debugDescription)")
        return toggle
    }

    @MainActor
    func tapRTLSwitch(_ toggle: XCUIElement) {
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5))
            .withOffset(CGVector(dx: 40, dy: 0))
            .tap()
    }

    @MainActor
    func waitForSwitchValue(_ expected: String, on toggle: XCUIElement) -> Bool {
        let predicate = NSPredicate(format: "value == %@", expected)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: toggle)
        return XCTWaiter().wait(for: [expectation], timeout: 5) == .completed
    }

    @MainActor
    private func waitForPickerValue(_ expected: String, on picker: XCUIElement) -> Bool {
        let predicate = NSPredicate(format: "value == %@", expected)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: picker)
        return XCTWaiter().wait(for: [expectation], timeout: 5) == .completed
    }

    @MainActor
    private func openCustomPreferences(in app: XCUIApplication) {
        goToCustomsHome(in: app)
        app.buttons["HomePreferences"].tap()
        XCTAssertTrue(app.buttons["AliyahMinhagPicker"].waitForExistence(timeout: 8))
    }

    @MainActor
    private func goToCustomsHome(in app: XCUIApplication) {
        let home = app.buttons["HomePreferences"]
        if !home.exists {
            let homeButton = app.buttons["TopBarHomeButton"]
            XCTAssertTrue(homeButton.waitForExistence(timeout: 8))
            homeButton.tap()
        }
        XCTAssertTrue(home.waitForExistence(timeout: 8))
    }

    @MainActor
    private func selectCustom(_ name: String, from picker: XCUIElement, in app: XCUIApplication) {
        XCTAssertTrue(picker.isHittable)
        picker.tap()
        let option = app.buttons[name]
        XCTAssertTrue(option.waitForExistence(timeout: 5))
        option.tap()
        XCTAssertEqual(picker.value as? String, name)
    }

    @MainActor
    private func openParasha(_ heading: String, in app: XCUIApplication) {
        let home = app.buttons["HomeParasha"]
        XCTAssertTrue(home.waitForExistence(timeout: 15))
        if !home.isHittable { app.scrollViews["HomeScrollView"].swipeUp() }
        XCTAssertTrue(home.isHittable)
        home.tap()
        let units = app.buttons.matching(identifier: "ParashaListUnit")
        let unit = units.matching(NSPredicate(format: "label CONTAINS %@", heading)).firstMatch
        let list = app.scrollViews["ParashaList"]
        XCTAssertTrue(units.firstMatch.waitForExistence(timeout: 10))
        for _ in 0..<5 where !unit.isHittable { list.swipeUp() }
        XCTAssertTrue(
            unit.isHittable, "Could not reach \(heading). Available rows: \(units.allElementsBoundByIndex.map(\.label))"
        )
        unit.tap()
        XCTAssertTrue(app.staticTexts["ReadingUnitFirstPasuk"].firstMatch.waitForExistence(timeout: 10))
    }

    @MainActor
    private func verifyHaftara(_ custom: String, excluding otherCustom: String, in app: XCUIApplication) {
        let heading = app.staticTexts["הפטרה - \(custom)"]
        let scripture = app.scrollViews["ReadingUnitPrimaryPane"]
        XCTAssertTrue(scripture.waitForExistence(timeout: 8))
        for _ in 0..<18 where !heading.exists || !heading.isHittable { scrollScripture(scripture, toward: heading) }
        XCTAssertTrue(
            heading.isHittable,
            "Expected the Haftarah heading inside \(scripture.frame); actual frame \(heading.frame)"
        )
        XCTAssertFalse(app.staticTexts["הפטרה - \(otherCustom)"].exists)
    }

    @MainActor
    private func scrollScripture(_ scripture: XCUIElement, toward target: XCUIElement) {
        guard target.exists else {
            scripture.swipeUp(velocity: .fast)
            return
        }

        // Fast swipes can jump past a lazy row. Once XCTest materializes the row,
        // use its frame to move back toward the viewport center in either direction.
        let viewport = scripture.frame
        let targetFrame = target.frame
        let centerOffset = targetFrame.midY - viewport.midY
        let dragDistance = min(
            max(abs(centerOffset) + targetFrame.height / 2, viewport.height * 0.08),
            viewport.height * 0.36
        )
        let start = scripture.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let end = start.withOffset(CGVector(dx: 0, dy: centerOffset >= 0 ? -dragDistance : dragDistance))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.1)
    }

    @MainActor
    func verifyPreferencesUpdateMasoraTile(app: XCUIApplication) {
        let preferences = app.buttons["HomePreferences"]
        let masora = app.buttons["HomeMasora"]
        let back = app.buttons["TopBarBackButton"]
        let toggle = app.switches["MasoraMenuEnabled"]
        // XCTest reports the whole RTL Form row; the switch is inset from its left edge.
        let switchControl = toggle.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5))
            .withOffset(CGVector(dx: 40, dy: 0))

        tapWhenNavigationIdle(preferences, in: app)
        XCTAssertTrue(toggle.waitForExistence(timeout: 5))
        waitForNavigationIdle(in: app)
        XCTAssertEqual(toggle.value as? String, "0")
        switchControl.tap()
        XCTAssertTrue(waitForSwitchValue("1", on: toggle))
        captureScreenshot(name: "after-preferences-masora-enabled")
        verifyScripturePreferences(app: app)
        tapWhenNavigationIdle(back, in: app)
        XCTAssertTrue(masora.waitForExistence(timeout: 5))
        waitForNavigationIdle(in: app)

        tapWhenNavigationIdle(preferences, in: app)
        XCTAssertTrue(toggle.waitForExistence(timeout: 5))
        waitForNavigationIdle(in: app)
        switchControl.tap()
        XCTAssertTrue(waitForSwitchValue("0", on: toggle))
        tapWhenNavigationIdle(back, in: app)
        XCTAssertTrue(preferences.waitForExistence(timeout: 5))
        waitForNavigationIdle(in: app)
        XCTAssertFalse(masora.exists)
    }

    @MainActor
    func verifyScripturePreferences(app: XCUIApplication) {
        let picker = app.buttons["TaamimModePicker"]
        let masking = app.switches["DivineNameMaskingEnabled"]
        let switchControl = masking.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5))
            .withOffset(CGVector(dx: 40, dy: 0))

        XCTAssertTrue(picker.waitForExistence(timeout: 5))
        XCTAssertEqual(picker.value as? String, "משולב")
        XCTAssertTrue(masking.exists)
        XCTAssertEqual(masking.value as? String, "1")
        picker.tap()
        XCTAssertTrue(app.buttons["תחתון"].waitForExistence(timeout: 5))
        app.buttons["תחתון"].tap()
        XCTAssertTrue(waitForPickerValue("תחתון", on: picker))
        switchControl.tap()
        XCTAssertTrue(waitForSwitchValue("0", on: masking))
        captureScreenshot(name: "after-scripture-preferences-tachton-unmasked")
        picker.tap()
        XCTAssertTrue(app.buttons["עליון"].waitForExistence(timeout: 5))
        app.buttons["עליון"].tap()
        XCTAssertTrue(waitForPickerValue("עליון", on: picker))
    }
}

private func hasNiqqud(_ text: String) -> Bool {
    text.unicodeScalars.contains { scalar in (UInt32(0x0591)...UInt32(0x05C7)).contains(scalar.value) }
}
