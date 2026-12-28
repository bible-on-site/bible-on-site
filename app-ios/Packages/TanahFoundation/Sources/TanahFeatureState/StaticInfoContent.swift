import Foundation
import TanahPlatform

public enum StaticInfoContent {
    public struct ExternalAction: Identifiable, Sendable {
        public let id: String
        public let title: String
        public let url: URL
        public let failureMessage: String
    }

    public struct ContactChannel: Identifiable, Sendable {
        public var id: String { action.id }
        public let title: String
        public let messages: [String]
        public let action: ExternalAction
    }

    public enum TermsBlock: Sendable {
        case heading(String)
        case paragraph(String)
        case external(ExternalAction)
    }

    public struct TermsSection: Identifiable, Sendable {
        public let id: String
        public let title: String
        public let blocks: [TermsBlock]
    }

    public static var contactTitle: String { ShellRoute.contact.navigationTitle }
    public static var donationsTitle: String { ShellRoute.donations.navigationTitle }
    public static let termsTitle = "תנאי שימוש"

    private static let emailAddress = "tanah.site@gmail.com"

    public static let contactChannels = [
        ContactChannel(
            title: "ווטסאפ", messages: ["דברו איתנו בווטסאפ", "מה המספר?"],
            action: ExternalAction(
                id: "ContactWhatsApp", title: "לחצו כאן", url: URL(string: "https://wa.me/37257078640")!,
                failureMessage: "לא ניתן לפתוח את וואטסאפ. נסו שוב"
            )
        ),
        ContactChannel(
            title: "טלגרם", messages: ["אפשר לפנות בטלגרם?", "כן"],
            action: ExternalAction(
                id: "ContactTelegram", title: "@BibleOnSite", url: URL(string: "https://t.me/BibleOnSite")!,
                failureMessage: "לא ניתן לפתוח את טלגרם. נסו שוב"
            )
        ),
        ContactChannel(
            title: "דואר אלקטרוני", messages: [],
            action: ExternalAction(
                id: "ContactEmail", title: emailAddress, url: emailURL(subject: "פניה מלומד"),
                failureMessage: "לא ניתן לפתוח את אפליקציית הדואר. נסו שוב"
            )
        )
    ]

    public static let donationsIntroduction = """
        פיתוח ותחזוק התוכנית דורשים משאבים רבים.
        נשמח אם תוכלו להשתתף בנטל.
        איננו מציגים פרסומות.
        ההכנסות קודש ל'תנ"ך על הפרק'.

        ניתן להקדיש לימוד למטרות קדושות כגון:
        לעילוי נשמת יקירכם, לרפואה, לזיווג וכדומה.
        """
    public static let donationsContactTitle = "צור קשר"
    public static let donationsContactContext = "למתן תרומה"
    public static let donationsThanks = "תודה רבה על תמיכתכם!"
}

extension StaticInfoContent {
    private static let website = LayeredAppConfiguration.productionWebsiteURL
    private static let privacyLink = ExternalAction(
        id: "TermsPrivacy",
        title: """
            למדיניות הפרטיות המלאה: יצירת קשר, זכויות עיון ותיקון, תקופות שמירה וקישורים למדיניות ספקי השירותים
            """,
        url: URL(string: "\(website)/#privacyPolicy")!,
        failureMessage: "לא ניתן לפתוח את מדיניות הפרטיות"
    )
    private static let accessibilityLink = ExternalAction(
        id: "TermsAccessibility", title: "לצפייה בהצהרת הנגישות",
        url: URL(string: "\(website)/accessibility")!,
        failureMessage: "לא ניתן לפתוח את הצהרת הנגישות"
    )
    private static let fontLink = ExternalAction(
        id: "TermsFontLicense", title: "רישיון גופן על הפרק",
        url: URL(string: "\(website)/font-license.txt")!,
        failureMessage: "לא ניתן לפתוח את רישיון גופן על הפרק"
    )
    private static let sefariaLink = ExternalAction(
        id: "TermsSefaria", title: "ספאריה", url: URL(string: "https://sefaria.org")!,
        failureMessage: "לא ניתן לפתוח את אתר ספאריה"
    )
    private static let danBarryLink = ExternalAction(
        id: "TermsDanBarry", title: "הרב דן בארי",
        url: URL(string: "https://he.wikipedia.org/wiki/%D7%93%D7%9F_%D7%91%D7%90%D7%A8%D7%99")!,
        failureMessage: "לא ניתן לפתוח את אתר הרב דן בארי"
    )
    private static let copyrightLink = ExternalAction(
        id: "TermsCopyrightEmail", title: emailAddress, url: emailURL(),
        failureMessage: "לא ניתן לפתוח את אפליקציית הדואר. ניתן לשלוח דיווח לכתובת \(emailAddress)"
    )

    public static let termsSections = [
        TermsSection(
            id: "privacy",
            title: "מדיניות פרטיות",
            blocks: [
                .paragraph(
                    """
                    בתנ"ך על הפרק אין הרשמה או חשבונות משתמשים. עם זאת, שימוש באתר או בישומון עשוי למסור נתונים \
                    טכניים, ובהם כתובת IP, פרטי מכשיר ומזהי מדידה, וכן מידע שתשלחו בפנייה אלינו. היעדר חשבון אינו \
                    הופך את כל הנתונים לאנונימיים. בישומון איסוף מזהי פרסום והתאמה אישית של פרסום מושבתים.
                    """),
                .paragraph(
                    """
                    לצורכי סטטיסטיקת שימוש ושיפור חוויית הלימוד היומי אנו משתמשים בשירותי אנליטיקה חיצוניים: Google \
                    Analytics באתר ו-Firebase Analytics בישומון (שניהם מסופקים על ידי Google), וכן Ahrefs באתר \
                    (מדידה ללא עוגיות). שירותים אלה עשויים לקבל מזהים טכניים ונתוני שימוש בהתאם למדיניות הפרטיות \
                    שלהם. המפות עשויות לטעון תוכן של Mapbox או OpenStreetMap; מוצגים בהן מקומות מקראיים ולא נאסף \
                    מיקום המכשיר.
                    """),
                .paragraph(
                    """
                    השירות מיועד לציבור בישראל. השירות פועל ללא מטרת רווח ואינו מציג פרסומות. נתוני שימוש נמדדים \
                    לשיפור הלימוד כחלק מפעילות השירות. העדפות הלימוד נשמרות במכשיר. פרטי יצירת קשר לבקשות הנוגעות \
                    לפרטיות מופיעים במדיניות הפרטיות המלאה.
                    """),
                .paragraph(
                    """
                    תשתית AWS של הפרויקט נמצאת באזור ישראל. שירותים חיצוניים, ובהם Google ו-Ahrefs, עשויים לעבד \
                    נתונים גם מחוץ לישראל בהתאם למדיניות שלהם. אין התחייבות שכל נתוני המדידה נשמרים בישראל.
                    """),
                .external(privacyLink)
            ]
        ),
        TermsSection(
            id: "accessibility",
            title: "הצהרת נגישות",
            blocks: [
                .paragraph("הצהרת הנגישות של התכנית מתוחזקת באתר ומכסה את האתר ואת היישומון."),
                .external(accessibilityLink)
            ]
        ),
        TermsSection(
            id: "font",
            title: "גופן המיתוג",
            blocks: [
                .paragraph(
                    """
                    גופן על הפרק (Al Heperek Font) וקובצי המקור שלו כפופים לרישיון נפרד ומוגבל. צפייה בתוכן ושימוש \
                    רגיל באתר וביישומון מותרים בהתאם לתנאי השימוש. הצגת הגופן כחלק מהאתר או מהיישומון אינה מעניקה \
                    רישיון לשימוש עצמאי בקובצי הגופן.
                    """),
                .paragraph(
                    """
                    שימוש עצמאי בקובצי הגופן, לרבות העתקה, הפצה, אירוח מחדש, שינוי או הטמעה בפרויקט אחר, מחייב הרשאה \
                    מראש ובכתב מבעל הזכויות, בהתאם לרישיון גופן על הפרק.
                    """),
                .external(fontLink),
                .paragraph(
                    """
                    גופן Taamey D הכלול באפליקציה כחלופה וגופני צד שלישי אחרים ממשיכים להיות כפופים לרישיונותיהם. \
                    סעיף זה אינו מגביל זכויות המוקנות לפי רישיונות אלה, לרבות רישיון GPL של Taamey D.
                    """)
            ]
        ),
        TermsSection(
            id: "tanahpedia",
            title: "תנכפדיה",
            blocks: [
                .heading("שימוש"),
                .paragraph(
                    """
                    השימוש בתנכפדיה הוא על אחריות המשתמש, אין בעלי האתר והעורכים נושאים בשום נזק ישיר או עקיף מכל \
                    סוג שהוא שייגרמו משימוש במידע, שכן הוא מוגש 'כמות שהוא'.
                    """),
                .paragraph(
                    """
                    אנו מתפללים שלא תצא תקלה מתחת ידינו, עם זאת לפעמים נופלות טעויות בתחומים שונים, ביניהם כאלו \
                    שיכולות להזיק או לפגוע, אם הבחנתם בכאלה אתם יותר ממוזמנים לפנות ובע"ה הנושא ייבחן ובמידת הצורך \
                    יטופל בהקדם.
                    """),
                .heading("שימוש חוזר"),
                .paragraph("תנכפדיה אינה אנציקלופדיה חופשית כמו ויקיפדיה, ויקישיבה ודומיהם.")
            ]
        ),
        TermsSection(
            id: "program",
            title: "תנ\"ך על הפרק",
            blocks: [
                .heading("שימוש"),
                .paragraph("ניתן להשתמש לכל צורך אישי או לימודי שאינם מסחריים."),
                .paragraph("כמו כן ניתן להפנות אלינו שאלות ונעביר לרבנים הכותבים."),
                .heading("שימוש חוזר"),
                .paragraph(
                    """
                    מצווה להפיץ הפניות למאמרים אל מכריכם, אך אין להעתיק את המאמרים לאתר אחר או ספר וכד' ללא הסכמה \
                    מפורשת מהרב המחבר.
                    """),
                .paragraph("המפרשים על הפרק באדיבות:"),
                .external(sefariaLink),
                .paragraph("שימוש חוזר על פי תנאי השימוש שלהם."),
                .paragraph("הפרקים המוקלטים באדיבות:"),
                .external(danBarryLink),
                .paragraph("שימוש חוזר על פי תנאי השימוש שיציב.")
            ]
        ),
        TermsSection(
            id: "copyright",
            title: "זכויות יוצרים ופניות בנושא תוכן",
            blocks: [
                .paragraph(
                    """
                    פרויקט תנ"ך על הפרק פועל לשם לימוד וזיכוי הרבים, ללא מטרת רווח. אנו פועלים בתום לב ונוקטים \
                    מאמצים סבירים לכבד זכויות יוצרים ולשמור על ייחוס מתאים ליוצרים ולבעלי הזכויות.
                    """),
                .paragraph("למיטב ידיעתנו ועל יסוד המידע המצוי בידינו:"),
                .paragraph(
                    """
                    • המאמרים מוצגים על סמך אישורים שקיבלנו מהרבנים המחברים או מההוצאה לאור, \
                    ובכפוף להיקף ההרשאה ולתנאיה.
                    """),
                .paragraph(
                    """
                    • התמונות צולמו על ידינו, סופקו לנו על ידי המצלמים, נוצרו באמצעות בינה מלאכותית, או מוצגות על \
                    בסיס שימוש הוגן או שימוש אחר המותר על פי דין, בהתאם לנסיבות העניין.
                    """),
                .paragraph("• הערכים בתנכפדיה נכתבו במלואם על ידינו באופן מקורי ולא הועתקו מערכים במקורות קיימים."),
                .paragraph(
                    """
                    המידע בדבר מקור התכנים וההרשאות לשימוש בהם נמסר לפי המידע שבידינו, ואינו התחייבות לכך שלא תתעורר \
                    מחלוקת בנוגע לזכויות בפריט מסוים. אין בפרסום תוכן כדי להקנות זכויות שאין בידינו להקנותן, ואין בו \
                    לגרוע מזכויות היוצרים ובעלי הזכויות לפי דין.
                    """),
                .paragraph("אם זיהיתם פריט שקיים לגביו חשש להפרת זכויות יוצרים, אנא פנו אלינו בכתובת:"),
                .external(copyrightLink),
                .paragraph(
                    """
                    לצורך בירור הפנייה, נא לצרף פרטי קשר למענה, קישור או זיהוי ברור של הפריט, תיאור החשש ואסמכתאות \
                    ככל שהן מצויות ברשותכם.
                    """),
                .paragraph(
                    """
                    נבחן את הפנייה ונפעל לטיפול בה בהקדם האפשרי, בהתאם לנסיבותיה ולמידע שיתקבל. ככל שיתברר שיש להסיר \
                    פריט, לתקן ייחוס או לנקוט פתרון אחר, נפעל לכך בהקדם האפשרי ובהתאם לדין.
                    """),
                .paragraph(
                    """
                    המדווח יקבל מידע שקוף לאורך כל תהליך הטיפול: אישור על קבלת הפנייה, עדכונים על הטיפול ועל כל \
                    שינוי בסטטוס, ועדכון עם סיום הטיפול. עדכון הסיום יפרט את התוצאה, לרבות השארת הפריט, הסרתו או כל \
                    סיום אחר, ואת ההסבר המתאים. העדכונים יישלחו לפי פרטי הקשר שנמסרו בפנייה.
                    """),
                .paragraph(
                    """
                    עצם קבלת הפנייה, בירורה, מסירת עדכון, שינוי תוכן או הסרתו אינם מהווים, כשלעצמם, הודאה בהפרת \
                    זכויות או בחבות כלשהי, או ויתור על טענה, זכות או הגנה העומדות לנו על פי דין.
                    """),
                .paragraph("הוראות סעיף זה כפופות לדין, ואין בהן כדי לגרוע מהוראות דין שאין להתנות עליהן.")
            ]
        )
    ]

    private static func emailURL(subject: String? = nil) -> URL {
        var components = URLComponents()
        components.scheme = "mailto"
        components.path = emailAddress
        components.queryItems = subject.map { [URLQueryItem(name: "subject", value: $0)] }
        return components.url!
    }
}
