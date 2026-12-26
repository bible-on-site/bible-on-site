import TanahFeatureState
import XCTest

final class DivineNameMaskingTests: XCTestCase {
    func testDefaultMaskingPreservesSeparatorsPrefixesAndTrailingPunctuation() {
        XCTAssertEqual(
            mask("  וַיהוָ֣ה־אֱלֹהֵיכֶם׃  שֶׁיְהוָה׀ וּבֵאל, שַׁדַּי  "),
            "  וה'־א-להיכם׃  שה'׀ ובא-ל, שַׁדַּי  "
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
        XCTAssertEqual(mask("אֵ֥ל אל וּלְאֵל כָּאֵל"), "א-ל א-ל ולא-ל כא-ל")
        let nonNames = "אֶל אַל אֲל אׇל שאל ושאל הואל שמואל"
        XCTAssertEqual(mask(nonNames), nonNames)
    }

    func testShaddaiOptionRecognizesDageshButRejectsSinDotAndPointedFieldForms() {
        var options = DivineNameMasking.Options()
        options.shaddai = .hyphen
        XCTAssertEqual(
            DivineNameMasking.maskText("בְּשַׁדַּי שדי שָׂדַּי שָׁדַי שַׁדַּי שׂדי", enabled: true, options: options),
            "בשד-י שד-י שָׂדַּי שָׁדַי שד-י שׂדי"
        )
    }

    func testPresentationFormsNormalizeOnlyForMatchingAndDisabledTextStaysExact() {
        let value = "בַּיהוה אֵלֶּה (יהוה ְיהוה יאיהוה xיהוה"
        XCTAssertEqual(mask(value), "בה' אֵלֶּה (יהוה ְיהוה יאיהוה xיהוה")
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

    private func mask(_ text: String) -> String {
        DivineNameMasking.maskText(text, enabled: true)
    }
}
