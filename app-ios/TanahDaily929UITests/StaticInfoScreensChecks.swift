import XCTest

extension TanahDaily929UITests {
    @MainActor
    func testContactShowsWhatsAppTelegramAndEmailActions() {
        let app = launchIsolatedApp()
        openStaticInfoTile("HomeContact", in: app)

        XCTAssertTrue(app.navigationBars["יצירת קשר"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.buttons["ContactWhatsApp"].label, "לחצו כאן")
        XCTAssertEqual(app.buttons["ContactTelegram"].label, "@BibleOnSite")
        XCTAssertEqual(app.buttons["ContactEmail"].label, "tanah.site@gmail.com")
        captureScreenshot(name: "static-info-contact")
    }

    @MainActor
    func testDonationsContactOpensContactAndReturnsToDonations() {
        let app = launchIsolatedApp()
        openStaticInfoTile("HomeDonations", in: app)

        let donationsBar = app.navigationBars["תרומות"]
        XCTAssertTrue(donationsBar.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["DonationsIntroduction"].exists)
        XCTAssertTrue(app.staticTexts["תודה רבה על תמיכתכם!"].exists)
        let contact = app.buttons["DonationsContact"]
        XCTAssertEqual(contact.label, "צור קשר")
        captureScreenshot(name: "static-info-donations")
        contact.tap()
        XCTAssertTrue(app.navigationBars["יצירת קשר"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["ContactWhatsApp"].exists)
        app.buttons["TopBarBackButton"].tap()
        XCTAssertTrue(donationsBar.waitForExistence(timeout: 5))
        XCTAssertTrue(contact.exists)
    }

    @MainActor
    func testTermsShowsPolicyLicensesAttributionAndCopyrightLinks() {
        let app = launchIsolatedApp()
        openStaticInfoTile("HomeTerms", in: app)

        XCTAssertTrue(app.navigationBars["תנאי שימוש ופרטיות"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["מדיניות פרטיות"].exists)
        XCTAssertTrue(app.buttons["TermsPrivacy"].exists)
        XCTAssertTrue(app.buttons["TermsAccessibility"].exists)
        XCTAssertTrue(app.buttons["TermsFontLicense"].exists)
        captureScreenshot(name: "static-info-terms")
        XCTAssertTrue(app.buttons["TermsSefaria"].exists)
        XCTAssertTrue(app.buttons["TermsDanBarry"].exists)
        XCTAssertTrue(app.staticTexts["זכויות יוצרים ופניות בנושא תוכן"].exists)
        XCTAssertEqual(app.buttons["TermsCopyrightEmail"].label, "tanah.site@gmail.com")
    }

    @MainActor
    private func openStaticInfoTile(_ identifier: String, in app: XCUIApplication) {
        XCTAssertTrue(app.buttons["HomeGlobalSearch"].waitForExistence(timeout: 15))
        let tile = app.buttons[identifier]
        for _ in 0..<3 where !tile.isHittable {
            app.scrollViews["HomeScrollView"].swipeUp()
        }
        XCTAssertTrue(tile.isHittable)
        tile.tap()
    }
}
