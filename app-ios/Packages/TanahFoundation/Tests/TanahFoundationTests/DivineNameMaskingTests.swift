import TanahFeatureState
import XCTest

final class DivineNameMaskingTests: XCTestCase {
    func testDefaultMaskingPreservesSeparatorsPrefixesAndTrailingPunctuation() {
        XCTAssertEqual(
            mask("  וַיהוָ֣ה־אֱלֹהֵיכֶם׃  שֶׁיְהוָה׀ וּבֵאל, שַׁדַּי  "),
            "  וַה֣'־אֱ-לֹהֵיכֶם׃  שֶׁה'׀ וּבֵא-ל, שַׁדַּי  "
        )
    }

    func testClosedElohimStemAndSuffixInventory() {
        let families = [
            ("אלהי", ["", "ם", "ו", "ך", "יך", "כם", "כן", "נו", "ה", "הו", "הם", "הן", "מו"]),
            ("אלוה", ["", "י", "יך", "יו", "יכם", "יכן", "ינו", "ה", "הו", "הם", "הן"]),
            ("אלה", ["א", "יא", "ה", "הם", "הון", "ין", "ך", "כם", "כון", "ו", "הו", "נא"])
        ]
        for (stem, suffixes) in families {
            for suffix in suffixes {
                XCTAssertEqual(mask("מה" + stem + suffix), "מהא-" + stem.dropFirst() + suffix)
            }
        }
        let nonNames = "אֵלֶּה אלה אלוהיםם אלהיךם האלהםם יהוהו אֱלֹהִימִית"
        XCTAssertEqual(mask(nonNames), nonNames)
    }

    func testElRequiresAnAllowedCliticAndTzeireOrNoVowel() {
        XCTAssertEqual(mask("אֵ֥ל אל וּלְאֵל כָּאֵל"), "אֵ֥-ל א-ל וּלְאֵ-ל כָּאֵ-ל")
        let nonNames = "אֶל אַל אֲל אׇל שאל ושאל הואל שמואל"
        XCTAssertEqual(mask(nonNames), nonNames)
    }

    func testCanonicalDemonstrativesKeepTheirPointingWhileDivineNamesAreMasked() {
        let demonstratives = [
            (19, 8, "הָאֵל֙"), (19, 25, "הָאֵ֔ל"), (26, 3, "הָאֵ֔ל"), (26, 4, "הָאֵ֑ל"),
            (108, 27, "הָאֵ֔ל"), (157, 42, "הָאֵ֖ל"), (160, 22, "הָאֵ֛ל"), (172, 11, "הָאֵֽל׃"),
            (846, 15, "אֵ֚ל"), (884, 8, "אֵ֛ל")
        ]
        for (perek, pasuk, word) in demonstratives {
            XCTAssertEqual(DivineNameMasking.maskText(word, enabled: true, verse: (perek, pasuk)), word)
        }
        XCTAssertEqual(DivineNameMasking.maskText("הָאֵל֙", enabled: true, verse: (31, 13)), "הָאֵ-ל֙")
        XCTAssertEqual(DivineNameMasking.maskText("לָאֵ֖ל", enabled: true, verse: (35, 3)), "לָאֵ֖-ל")
        XCTAssertEqual(
            DivineNameMasking.maskText("יְהוָה֙ אֱלֹהֶ֜יךָ אֶת־הַגּוֹיִ֥ם הָאֵ֛ל", enabled: true, verse: (160, 22)),
            "ה֙' אֱ-לֹהֶ֜יךָ אֶת־הַגּוֹיִ֥ם הָאֵ֛ל"
        )
    }

    func testCanonicalVerseFormattingPreservesDemonstrativesInReaderAndReadingUnits() throws {
        let text = "הָאֵ֔ל"
        let coordinate = ScriptureCoordinate(perekID: 19, pasuk: 25)
        let pasuk = PerekPasuk(number: 25, text: text)
        let unit = ReadingUnit(
            unitID: 1, slug: "vayera", seferID: 1, seferName: "בראשית", order: 1, heading: "וירא", closingBreak: nil,
            ranges: [ScriptureRange(start: coordinate, end: coordinate)], auxiliaryReadings: []
        )
        let preferences = ShellPreferenceSnapshot(divineNameMaskingEnabled: true)
        XCTAssertEqual(pasuk.displayText(preferences: preferences, perekID: 19), text)
        let sections = ReadingUnitTextFactory.sections(
            for: unit, pesukimByPerek: [19: [pasuk]], referenceResolver: ReadingReferenceResolver(catalog: nil)
        )
        let readingRow = try XCTUnwrap(sections.first?.blocks.first?.rows.first)
        XCTAssertEqual(readingRow.displayText(preferences: preferences), text)
        let segmented = SegmentedPerekPasuk(number: 25, segments: [TanahPasukSegment(type: .qri, value: text)])
        let masoraRow = try XCTUnwrap(MasoraUnitTextFactory.rows(for: unit, pesukimByPerek: [19: [segmented]]).first)
        XCTAssertEqual(masoraRow.displayText(preferences: preferences), text)
    }

    func testShaddaiOptionRecognizesDageshButRejectsSinDotAndPointedFieldForms() {
        var options = DivineNameMasking.Options()
        options.shaddai = .hyphen
        XCTAssertEqual(
            DivineNameMasking.maskText("בְּשַׁדַּי שדי שָׂדַּי שָׁדַי שַׁדַּי שׂדי", enabled: true, options: options),
            "בְּשַׁדַּ-י שד-י שָׂדַּי שָׁדַי שַׁדַּ-י שׂדי"
        )
    }

    func testPresentationFormsNormalizeOnlyForMatchingAndDisabledTextStaysExact() {
        let value = "בַּיהוה אֵלֶּה (יהוה ְיהוה יאיהוה xיהוה"
        XCTAssertEqual(mask(value), "בַּה' אֵלֶּה (יהוה ְיהוה יאיהוה xיהוה")
        XCTAssertEqual(Array(DivineNameMasking.maskText(value, enabled: false).utf8), Array(value.utf8))
        XCTAssertEqual(mask(""), "")
        XCTAssertEqual(mask("  ־ ׃"), "  ־ ׃")
    }

    func testAlternativeStylesReplaceOnlyTheStemAndBlankCustomLeavesTextUnchanged() {
        var options = DivineNameMasking.Options()
        options.yhwh = .dalet
        options.elohim = .elokim
        options.maskEl = false
        XCTAssertEqual(
            DivineNameMasking.maskText("ויהוה ואלוה אלהינו אל", enabled: true, options: options),
            "וד' ואלוקה אלקינו אל"
        )
        options.yhwh = .custom("  השם  ")
        options.elohim = .asIs
        options.shaddai = .custom(" ")
        XCTAssertEqual(
            DivineNameMasking.maskText("ויהוה אלהים שַׁדַּי", enabled: true, options: options),
            "והשם אלהים שַׁדַּי"
        )
        options.yhwh = .custom("")
        options.elohim = .custom("חלופה")
        options.shaddai = .custom("שם")
        XCTAssertEqual(
            DivineNameMasking.maskText("יהוה ואלהינו כשדי", enabled: true, options: options),
            "יהוה וחלופהנו כשם"
        )
    }

    func testHyphenationKeepsEveryNiqqudAndTaamOnTheStem() {
        var options = DivineNameMasking.Options()
        options.shaddai = .hyphen
        XCTAssertEqual(
            DivineNameMasking.maskText("אֱלֹהִ֑ים אֵ֑ל שַׁדַּ֥י", enabled: true, options: options),
            "אֱ-לֹהִ֑ים אֵ֑-ל שַׁדַּ֥-י"
        )
    }

    func testPrefixesAndSuffixesKeepTheirMarks() {
        XCTAssertEqual(
            mask("בַּֽיהוָ֔ה מֵהָאֱלֹהֵינוּ֙"),
            "בַּֽה֔' מֵהָאֱ-לֹהֵינוּ֙"
        )
    }

    func testWholeStemReplacementsDropVowelsAndCarryOnlyTaamim() {
        XCTAssertEqual(mask("יְהוָ֨ה֙"), "ה֨֙'")
        XCTAssertEqual(mask("יְהוָ֙ה֙"), "ה֙'")
        XCTAssertEqual(mask("יְהוָֽה"), "הֽ'")

        var options = DivineNameMasking.Options()
        options.yhwh = .dalet
        XCTAssertEqual(
            DivineNameMasking.maskText("יְהוָ֨ה֙", enabled: true, options: options),
            "ד֨֙'"
        )

        options.yhwh = .custom("השם!")
        XCTAssertEqual(
            DivineNameMasking.maskText("וַֽיהוָ֖ה", enabled: true, options: options),
            "וַֽהשם֖!"
        )

        options.shaddai = .custom("אל שדי")
        XCTAssertEqual(
            DivineNameMasking.maskText("לְשַׁדַּ֥י", enabled: true, options: options),
            "לְאל שדי֥"
        )

        options.yhwh = .custom("***")
        XCTAssertEqual(
            DivineNameMasking.maskText("יְהוָ֑ה", enabled: true, options: options),
            "***"
        )
    }

    func testElokimKeepsCompatibleMarksAndRestoresAStemFinalHehWithItsMappiq() {
        var options = DivineNameMasking.Options()
        options.elohim = .elokim
        XCTAssertEqual(
            DivineNameMasking.maskText("אֱלֹהִ֑ים אֱל֥וֹהַּ אֱלוֹהַ֥ אֱלָהָ֔א", enabled: true, options: options),
            "אֱלֹקִ֑ים אֱל֥וֹקַהּ אֱלוֹקַ֥ה אֱלָקָ֔הא"
        )
    }

    private func mask(_ text: String) -> String {
        DivineNameMasking.maskText(text, enabled: true)
    }
}
