import Foundation

public enum HomeTileAction: Equatable, Sendable {
    case openIndex
    case route(ShellRoute)
}

public enum HomeTileVisualKind: Equatable, Sendable {
    case small
    case hero
}

public struct HomeTile: Equatable, Sendable {
    public let automationID: String
    public let semanticDescription: String
    public let title: String
    public let subtitle: String
    public let action: HomeTileAction
    public let visualKind: HomeTileVisualKind
    public let spansFullWidth: Bool

    public init(
        automationID: String,
        semanticDescription: String,
        title: String,
        subtitle: String,
        action: HomeTileAction,
        visualKind: HomeTileVisualKind = .small,
        spansFullWidth: Bool = false
    ) {
        self.automationID = automationID
        self.semanticDescription = semanticDescription
        self.title = title
        self.subtitle = subtitle
        self.action = action
        self.visualKind = visualKind
        self.spansFullWidth = spansFullWidth
    }
}

/// Ordered home tile contract. The masora preference removes only the masora
/// tile and makes Tanahpedia span the row; it does not reorder the remaining
/// destinations.
public enum HomeTileCatalog {
    public static func tiles(masoraMenuEnabled: Bool) -> [HomeTile] {
        var result = openingTiles(masoraMenuEnabled: masoraMenuEnabled)
        if masoraMenuEnabled {
            result.append(masoraTile())
        }
        result.append(contentsOf: trailingTiles())
        return result
    }

    private static func openingTiles(masoraMenuEnabled: Bool) -> [HomeTile] {
        [
            HomeTile(
                automationID: "HomeIndex",
                semanticDescription: "ניווט בתנ\"ך לפי ספר ופרק",
                title: "ניווט בתנ\"ך",
                subtitle: "לפי ספר ופרק",
                action: .openIndex
            ),
            HomeTile(
                automationID: "HomeCalendar",
                semanticDescription: "לוח לימוד יומי",
                title: ShellRoute.calendar.navigationTitle,
                subtitle: "בקצב של היום שלך",
                action: .route(.calendar)
            ),
            HomeTile(
                automationID: "HomeParasha",
                semanticDescription: "פרשה על הפרק - לכל פרשות התורה",
                title: "פרשה על הפרק",
                subtitle: "סיפורי התורה, לפי פרשות.\nעוד שבוע, עוד מבט.",
                action: .route(.parashaList),
                visualKind: .hero
            ),
            HomeTile(
                automationID: "HomeTanahpedia",
                semanticDescription: "תנכפדיה - אנשים, מקומות ומושגים",
                title: "תנכפדיה",
                subtitle: "אנשים, מקומות ומושגים",
                action: .route(.tanahpedia),
                spansFullWidth: !masoraMenuEnabled
            )
        ]
    }

    private static func masoraTile() -> HomeTile {
        HomeTile(
            automationID: "HomeMasora",
            semanticDescription: "מסורה על הפרק - חלוקה מסורתית",
            title: "מסורה על הפרק",
            subtitle: "חלוקה מסורתית",
            action: .route(.masora)
        )
    }

    private static func trailingTiles() -> [HomeTile] {
        [
            HomeTile(
                automationID: "HomeMoadim",
                semanticDescription: "מועדים על הפרק - לחגים ולמועדים",
                title: "מועדים על הפרק",
                subtitle: "קריאות החגים ומועדים, מקורותיהם בתנ\"ך ומאמרים",
                action: .route(.moadim),
                visualKind: .hero
            ),
            HomeTile(
                automationID: "HomeAuthors",
                semanticDescription: "הרבנים הכותבים - איתור מאמר לפי המחבר",
                title: "הרבנים הכותבים",
                subtitle: "איתור מאמר לפי המחבר",
                action: .route(.authors)
            ),
            HomeTile(
                automationID: "HomeBulletin",
                semanticDescription: "עלון יומי - גליון יומי אצלכם בתיבה",
                title: "עלון יומי",
                subtitle: "גליון יומי אצלכם בתיבה",
                action: .route(.dailyBulletin)
            ),
            HomeTile(
                automationID: "HomeContact",
                semanticDescription: "יצירת קשר עם צוות המיזם",
                title: "יצירת קשר",
                subtitle: "רעיונות, שאלות ומשוב",
                action: .route(.contact)
            ),
            HomeTile(
                automationID: "HomeDonations",
                semanticDescription: "תרומות - תמיכה במיזם",
                title: "תרומות",
                subtitle: "תמיכה בתוכנית",
                action: .route(.donations)
            ),
            HomeTile(
                automationID: "HomeTerms",
                semanticDescription: "תנאי שימוש ופרטיות",
                title: "תנאי שימוש ופרטיות",
                subtitle: "",
                action: .route(.terms)
            )
        ]
    }
}
