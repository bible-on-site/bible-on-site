import Foundation

extension AnalyticsScreens {
    /// Manual descriptor for a simple shell destination. Destinations with a
    /// shared website page receive its canonical path; app-only destinations
    /// retain the stable family as their class.
    public static func forPage(_ family: AnalyticsScreenFamily) -> AnalyticsScreen {
        let name: String
        switch family {
        case .homePage:
            name = "Home"
        case .homeSearchPage:
            name = "HomeSearch"
        default:
            name = family.rawValue
        }
        return create(
            name: name,
            family: family,
            path: sharedPath(for: family)
        )
    }

    /// Descriptor a shell-level navigation event may report. Readers,
    /// article details, Tanahpedia entries, and the loading screen own or
    /// suppress their events, so shell navigation must not double-count them.
    public static func shellScreen(for family: AnalyticsScreenFamily) -> AnalyticsScreen? {
        switch family {
        case .loadingPage, .perekPage, .parashaPage, .masoraPage, .moedPage,
            .articleDetailPage, .tanahpediaEntryPage:
            return nil
        default:
            return forPage(family)
        }
    }

    /// על הפרק reader: a readable Hebrew source when resolved, otherwise the
    /// legacy-stable `AlHaperek/{id}` label for a valid perek.
    public static func forPerek(perekID: Int, source: String?) -> AnalyticsScreen {
        let validPerek = isValidPerekID(perekID)
        return create(
            name: labelOrDefault(
                source,
                validPerek ? "AlHaperek/\(perekID)" : AnalyticsScreenFamily.perekPage.rawValue
            ),
            family: .perekPage,
            path: validPerek ? "/929/\(perekID)" : nil,
            parameters: parameters(
                ("perek_id", validPerek ? .integer(perekID) : nil),
                ("perek_source", validPerek ? optionalString(source) : nil)
            )
        )
    }

    /// פרשה על הפרק reader. `slug` is the decoded canonical Hebrew URL segment
    /// from the reading-division metadata, never a full URL or display title.
    public static func forParasha(unitID: Int, parashaName: String?, slug: String?) -> AnalyticsScreen {
        let validUnit = unitID > 0
        let fallback = validUnit ? "ParashaAlHaperek/\(unitID)" : AnalyticsScreenFamily.parashaPage.rawValue
        return create(
            name: scopedName(prefix: validUnit ? fallback : nil, label: parashaName, fallback: fallback),
            family: .parashaPage,
            path: validUnit ? canonicalSlugPath(root: "פרשה", slug: slug, requiresPlainDivisionSlug: true) : nil,
            parameters: parameters(
                ("parasha_id", validUnit ? .integer(unitID) : nil),
                ("parasha_name", validUnit ? optionalString(parashaName) : nil)
            )
        )
    }

    /// מסורה על הפרק reader. The public path remains the מסורה unit URL even
    /// when the website's SEO canonical link points at an equivalent perek.
    public static func forMasora(unitID: Int, unitName: String?) -> AnalyticsScreen {
        let validUnit = unitID > 0
        let fallback = validUnit ? "Masora/\(unitID)" : AnalyticsScreenFamily.masoraPage.rawValue
        return create(
            name: scopedName(prefix: validUnit ? fallback : nil, label: unitName, fallback: fallback),
            family: .masoraPage,
            path: validUnit ? canonicalPath(["מסורה", String(unitID)]) : nil,
            parameters: parameters(
                ("masora_unit_id", validUnit ? .integer(unitID) : nil),
                ("masora_unit_name", validUnit ? optionalString(unitName) : nil)
            )
        )
    }

    /// מועדים על הפרק reader. `slug` is the decoded canonical DB slug.
    public static func forMoed(moedID: Int, moedName: String?, slug: String?) -> AnalyticsScreen {
        let validMoed = moedID > 0
        let fallback = validMoed ? "Moed/\(moedID)" : AnalyticsScreenFamily.moedPage.rawValue
        return create(
            name: scopedName(prefix: validMoed ? fallback : nil, label: moedName, fallback: fallback),
            family: .moedPage,
            path: validMoed ? canonicalSlugPath(root: "מועדים", slug: slug, requiresPlainDivisionSlug: true) : nil,
            parameters: parameters(
                ("moed_id", validMoed ? .integer(moedID) : nil),
                ("moed_name", validMoed ? optionalString(moedName) : nil)
            )
        )
    }

    /// Article detail. The canonical path requires both the article's stable
    /// ID and the resolved parent perek; unresolved metadata falls back to the
    /// screen family instead of fabricating a shared website path.
    public static func forArticle(
        articleID: Int,
        articleTitle: String?,
        perekID: Int?,
        perekSource: String?
    ) -> AnalyticsScreen {
        let validArticle = articleID > 0
        let canonicalPerekID = perekID.flatMap { candidate in
            isValidPerekID(candidate) ? candidate : nil
        }
        let fallback = validArticle ? "Article/\(articleID)" : AnalyticsScreenFamily.articleDetailPage.rawValue
        let path = validArticle ? canonicalPerekID.map { "/929/\($0)/\(articleID)" } : nil
        return create(
            name: labelOrDefault(articleTitle, fallback),
            family: .articleDetailPage,
            path: path,
            parameters: parameters(
                ("article_id", validArticle ? .integer(articleID) : nil),
                ("article_title", optionalString(articleTitle)),
                ("perek_id", canonicalPerekID.map(AnalyticsParameterValue.integer)),
                ("perek_source", canonicalPerekID == nil ? nil : optionalString(perekSource))
            )
        )
    }

    /// Tanahpedia entry detail. `uniqueName` is the decoded canonical public
    /// path segment after entry metadata resolves.
    public static func forPediaEntry(uniqueName: String?, title: String?) -> AnalyticsScreen {
        create(
            name: labelOrDefault(title, AnalyticsScreenFamily.tanahpediaEntryPage.rawValue),
            family: .tanahpediaEntryPage,
            path: canonicalSlugPath(root: "pedia", slug: uniqueName)
        )
    }

    /// Tanahpedia category or subcategory listing, keyed by the website's
    /// stable English category key and emitted at its Hebrew public slug.
    public static func forPediaCategory(categoryKey: String?) -> AnalyticsScreen {
        create(
            name: AnalyticsScreenFamily.tanahpediaEntityTypePage.rawValue,
            family: .tanahpediaEntityTypePage,
            path: categoryKey.flatMap { pediaCategorySlugs[$0] }
                .flatMap { canonicalPath(["pedia", $0]) }
        )
    }

    /// Articles catalogue/list descriptor. The standalone author scope is the
    /// only list with a shared website detail path; every other list keeps its
    /// app family so it cannot masquerade as a perek or article detail visit.
    /// `scopeLabel` must be resolved public content metadata, never user-entered
    /// text or a spoofable navigation query value.
    public static func forArticlesList(
        family: AnalyticsScreenFamily,
        scope: AnalyticsArticlesListScope,
        scopeID: Int,
        scopeLabel: String?
    ) -> AnalyticsScreen {
        var parameterValues: [String: AnalyticsParameterValue] = [
            "list_scope": .string(scope.rawValue)
        ]
        let hasScopedIdentity = scope != .all && scopeID > 0
        if hasScopedIdentity, let scopeParameters = scopeParameterNames(for: scope) {
            parameterValues[scopeParameters.id] = .integer(scopeID)
            if let label = nonBlankLabel(scopeLabel) {
                parameterValues[scopeParameters.label] = .string(clampedToGA4Limit(label))
            }
        }

        var name = "Articles/\(scope.rawValue)"
        if hasScopedIdentity {
            name += "/\(scopeID)"
            if let label = nonBlankLabel(scopeLabel) {
                name += " \(label)"
            }
        }

        let path =
            family == .articlesPage && scope == .author && hasScopedIdentity
            ? authorPath(authorName: scopeLabel)
            : nil
        return create(name: name, family: family, path: path, parameters: parameterValues)
    }

    // MARK: - Names and parameters

    private static func create(
        name: String,
        family: AnalyticsScreenFamily,
        path: String?,
        parameters: [String: AnalyticsParameterValue] = [:]
    ) -> AnalyticsScreen {
        let screenClass = path.flatMap { $0.utf16.count <= maxValueLength ? $0 : nil } ?? family.rawValue
        return AnalyticsScreen(
            name: clampedToGA4Limit(name),
            screenClass: screenClass,
            screenType: family.rawValue,
            parameters: parameters
        )
    }

    private static func parameters(
        _ entries: (String, AnalyticsParameterValue?)...
    ) -> [String: AnalyticsParameterValue] {
        var result: [String: AnalyticsParameterValue] = [:]
        for (key, entry) in entries {
            guard let entry else {
                continue
            }
            switch entry {
            case .string(let text):
                if let nonBlank = nonBlankLabel(text) {
                    result[key] = .string(clampedToGA4Limit(nonBlank))
                }
            case .integer:
                result[key] = entry
            }
        }
        return result
    }

    private static func optionalString(_ value: String?) -> AnalyticsParameterValue? {
        nonBlankLabel(value).map(AnalyticsParameterValue.string)
    }

    private static func nonBlankLabel(_ value: String?) -> String? {
        guard let value, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return nil
        }
        return value
    }

    private static func labelOrDefault(_ label: String?, _ fallback: String) -> String {
        nonBlankLabel(label) ?? fallback
    }

    private static func scopedName(prefix: String?, label: String?, fallback: String) -> String {
        if let label = nonBlankLabel(label) {
            return prefix.map { "\($0) \(label)" } ?? label
        }
        return prefix ?? fallback
    }

    private static func isValidPerekID(_ perekID: Int) -> Bool {
        (1...929).contains(perekID)
    }

    private static func scopeParameterNames(
        for scope: AnalyticsArticlesListScope
    ) -> (id: String, label: String)? {
        switch scope {
        case .perek:
            return ("perek_id", "perek_source")
        case .author:
            return ("author_id", "author_name")
        case .parasha:
            return ("parasha_id", "parasha_name")
        case .masora:
            return ("masora_unit_id", "masora_unit_name")
        case .moed:
            return ("moed_id", "moed_name")
        case .all:
            return nil
        }
    }

    private static let pediaCategorySlugs: [String: String] = [
        "PERSON": "אישים",
        "PLACE": "מקומות",
        "EVENT": "אירועים",
        "WAR": "מלחמות",
        "ANIMAL": "בעלי-חיים",
        "OBJECT": "חפצים",
        "TEMPLE_TOOL": "כלי-מקדש",
        "PLANT": "צמחים",
        "ASTRONOMICAL_OBJECT": "גרמי-שמיים",
        "SAYING": "אמרות",
        "SEFER": "ספרים",
        "TANAH_SEFER": "ספרי-תנך",
        "PROPHECY": "נבואות",
        "NATION": "עמים",
        "PROPHET": "נביאים",
        "KING": "מלכים",
        "TANAH_COMMENTATOR": "מפרשי-התנך",
        "BEHEMA": "בהמות",
        "CHAYA": "חיות",
        "OF": "עופות",
        "SHERETZ": "שרצים",
        "TAHOR": "טהורים",
        "TAMEH": "טמאים"
    ]
}
