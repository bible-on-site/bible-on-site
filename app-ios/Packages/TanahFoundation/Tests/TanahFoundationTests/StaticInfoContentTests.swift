import TanahFeatureState
import XCTest

final class StaticInfoContentTests: XCTestCase {
    func testContactChannelsPreserveMessagesDestinationsAndEmailSubject() throws {
        XCTAssertEqual(StaticInfoContent.contactTitle, "יצירת קשר")
        let channels = StaticInfoContent.contactChannels
        XCTAssertEqual(channels.map(\.title), ["ווטסאפ", "טלגרם", "דואר אלקטרוני"])
        XCTAssertEqual(
            channels.map(\.messages), [["דברו איתנו בווטסאפ", "מה המספר?"], ["אפשר לפנות בטלגרם?", "כן"], []])
        XCTAssertEqual(channels.map(\.action.title), ["לחצו כאן", "@BibleOnSite", "tanah.site@gmail.com"])
        XCTAssertEqual(channels.map(\.id), ["ContactWhatsApp", "ContactTelegram", "ContactEmail"])
        XCTAssertEqual(
            channels.prefix(2).map(\.action.url.absoluteString),
            [
                "https://wa.me/37257078640", "https://t.me/BibleOnSite"
            ])
        let email = try XCTUnwrap(channels.last)
        let url = try XCTUnwrap(URLComponents(url: email.action.url, resolvingAgainstBaseURL: false))
        XCTAssertEqual(url.scheme, "mailto")
        XCTAssertEqual(url.path, "tanah.site@gmail.com")
        XCTAssertEqual(url.queryItems, [URLQueryItem(name: "subject", value: "פניה מלומד")])
        XCTAssertEqual(
            channels.map(\.action.failureMessage),
            [
                "לא ניתן לפתוח את וואטסאפ. נסו שוב", "לא ניתן לפתוח את טלגרם. נסו שוב",
                "לא ניתן לפתוח את אפליקציית הדואר. נסו שוב"
            ])
    }

    func testDonationsCopyUsesInAppContactCallToAction() {
        XCTAssertEqual(StaticInfoContent.donationsTitle, "תרומות")
        XCTAssertEqual(
            StaticInfoContent.donationsIntroduction,
            """
            פיתוח ותחזוק התוכנית דורשים משאבים רבים.
            נשמח אם תוכלו להשתתף בנטל.
            איננו מציגים פרסומות.
            ההכנסות קודש ל'תנ"ך על הפרק'.

            ניתן להקדיש לימוד למטרות קדושות כגון:
            לעילוי נשמת יקירכם, לרפואה, לזיווג וכדומה.
            """)
        XCTAssertEqual(StaticInfoContent.donationsContactTitle, "צור קשר")
        XCTAssertEqual(StaticInfoContent.donationsContactContext, "למתן תרומה")
        XCTAssertEqual(StaticInfoContent.donationsThanks, "תודה רבה על תמיכתכם!")
    }

    func testTermsPreserveSectionOrderHeadingsAndCopy() {
        let sections = StaticInfoContent.termsSections
        XCTAssertEqual(StaticInfoContent.termsTitle, "תנאי שימוש")
        XCTAssertEqual(
            sections.map(\.title),
            [
                "מדיניות פרטיות", "הצהרת נגישות", "גופן המיתוג", "תנכפדיה", "תנ\"ך על הפרק",
                "זכויות יוצרים ופניות בנושא תוכן"
            ])
        XCTAssertEqual(sections.map(\.blocks.count), [5, 2, 4, 5, 11, 13])
        let headings = sections.map { section in
            section.blocks.compactMap { block -> String? in
                guard case .heading(let heading) = block else { return nil }
                return heading
            }
        }
        XCTAssertEqual(headings, [[], [], [], ["שימוש", "שימוש חוזר"], ["שימוש", "שימוש חוזר"], []])
        let openingPhrases = [
            "בתנ\"ך על הפרק אין הרשמה", "הצהרת הנגישות של התכנית", "גופן על הפרק (Al Heperek Font)",
            "השימוש בתנכפדיה הוא על אחריות המשתמש", "ניתן להשתמש לכל צורך אישי או לימודי",
            "פרויקט תנ\"ך על הפרק פועל לשם לימוד"
        ]
        XCTAssertEqual(sections.count, openingPhrases.count)
        for (section, phrase) in zip(sections, openingPhrases) {
            let paragraphs = section.blocks.compactMap { block -> String? in
                guard case .paragraph(let text) = block else { return nil }
                return text
            }
            XCTAssertTrue(paragraphs.first?.hasPrefix(phrase) == true, section.title)
            XCTAssertTrue(paragraphs.allSatisfy { !$0.isEmpty && !$0.contains("״") && !$0.contains("־") })
        }
    }

    func testTermsLinksUsePublicDestinationsAndCopyrightHasPlainEmailFallback() throws {
        let blocks = StaticInfoContent.termsSections.flatMap(\.blocks)
        let links = blocks.compactMap { block -> StaticInfoContent.ExternalAction? in
            if case .external(let link) = block { return link }
            return nil
        }
        XCTAssertEqual(
            links.map(\.id),
            [
                "TermsPrivacy", "TermsAccessibility", "TermsFontLicense", "TermsSefaria", "TermsDanBarry",
                "TermsCopyrightEmail"
            ])
        XCTAssertEqual(
            links.map(\.url.absoluteString),
            [
                "https://xn--febl3a.com/#privacyPolicy", "https://xn--febl3a.com/accessibility",
                "https://xn--febl3a.com/font-license.txt", "https://sefaria.org",
                "https://he.wikipedia.org/wiki/%D7%93%D7%9F_%D7%91%D7%90%D7%A8%D7%99", "mailto:tanah.site@gmail.com"
            ])
        XCTAssertEqual(
            links.map(\.title),
            [
                "למדיניות הפרטיות המלאה: יצירת קשר, זכויות עיון ותיקון, תקופות שמירה וקישורים למדיניות ספקי השירותים",
                "לצפייה בהצהרת הנגישות", "רישיון גופן על הפרק", "ספאריה", "הרב דן בארי", "tanah.site@gmail.com"
            ])
        XCTAssertTrue(links.allSatisfy { !$0.failureMessage.isEmpty })
        let copyright = try XCTUnwrap(links.last)
        XCTAssertTrue(copyright.failureMessage.contains(copyright.title))
    }
}
