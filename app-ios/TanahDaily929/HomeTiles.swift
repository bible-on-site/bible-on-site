import SwiftUI
import TanahFeatureState
import UIKit

struct HomeTileButton: View {
    let tile: HomeTile
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            tileContent
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tile.semanticDescription)
        .accessibilityIdentifier(tile.automationID)
    }

    @ViewBuilder
    private var tileContent: some View {
        if tile.visualKind == .hero {
            heroContent
        } else {
            smallContent
        }
    }

    private var smallContent: some View {
        VStack(alignment: .leading, spacing: 12) {
            Image(systemName: iconName)
                .font(.title2)
                .foregroundStyle(iconColor)
                .accessibilityHidden(true)
            Spacer(minLength: 8)
            Text(tile.title)
                .font(AppTypography.font(tile.title.count > 14 ? .title3 : .title2, weight: .bold))
                .foregroundStyle(titleColor)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            if !tile.subtitle.isEmpty {
                Text(tile.subtitle)
                    .font(AppTypography.font(.footnote))
                    .foregroundStyle(titleColor.opacity(0.72))
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(18)
        .frame(minHeight: 164, alignment: .top)
        .frame(maxWidth: .infinity)
        .background(backgroundColor)
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    private var heroContent: some View {
        ZStack(alignment: .bottomLeading) {
            ZStack {
                Image(systemName: iconName)
                    .font(.system(size: 145))
                if tile.automationID == "HomeMoadim" {
                    Text("ט\"ו")
                        .font(AppTypography.font(size: 38, relativeTo: .largeTitle, weight: .bold))
                        .offset(y: 13)
                }
            }
            .foregroundStyle(Color.white.opacity(0.12))
            .rotationEffect(.degrees(-12))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
            .offset(x: 28, y: 12)
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 12) {
                Text(heroEyebrow)
                    .font(AppTypography.font(.subheadline, weight: .bold))
                    .foregroundStyle(Color.white)
                Text(tile.title)
                    .font(AppTypography.font(.title, weight: .bold))
                    .foregroundStyle(Color.white)
                Text(tile.subtitle)
                    .font(AppTypography.font(.subheadline))
                    .foregroundStyle(Color.white)
                    .multilineTextAlignment(.leading)
                HStack(spacing: 18) {
                    Text(heroActionTitle)
                        .font(AppTypography.font(.headline))
                    Image(systemName: "arrow.left")
                        .font(.headline)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(tile.automationID == "HomeMoadim" ? HomeColors.navy : Color.white)
                .padding(.horizontal, 17)
                .padding(.vertical, 13)
                .background(tile.automationID == "HomeMoadim" ? Color.white : HomeColors.blue)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(22)
        }
        .frame(minHeight: 222)
        .background(backgroundColor)
        .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
    }

    private var heroEyebrow: String {
        switch tile.automationID {
        case "HomeParasha": return "פרשות התורה"
        case "HomeMoadim": return "לימוד התנ\"ך במעגל השנה"
        default: return tile.title
        }
    }

    private var heroActionTitle: String {
        tile.automationID == "HomeParasha" ? "לכל הפרשות" : "לחגים ולמועדים"
    }

    private var iconName: String {
        switch tile.automationID {
        case "HomeIndex": return "books.vertical"
        case "HomeCalendar": return "calendar"
        case "HomeParasha": return "book"
        case "HomeTanahpedia": return "text.book.closed"
        case "HomeMasora": return "book.closed"
        case "HomeMoadim": return "calendar.badge.clock"
        case "HomeAuthors": return "person.2"
        case "HomeBulletin": return "doc.plaintext"
        case "HomeContact": return "envelope"
        case "HomeDonations": return "heart"
        case "HomeTerms": return "doc.text"
        default: return "square"
        }
    }

    private var backgroundColor: Color {
        switch tile.automationID {
        case "HomeCalendar", "HomeTanahpedia", "HomeBulletin", "HomeContact", "HomeMoadim":
            return HomeColors.blue
        case "HomeParasha":
            return HomeColors.navy
        default:
            return HomeColors.cardSurface
        }
    }

    private var usesBlueBackground: Bool {
        switch tile.automationID {
        case "HomeCalendar", "HomeTanahpedia", "HomeBulletin", "HomeContact", "HomeMoadim":
            return true
        default:
            return false
        }
    }

    private var titleColor: Color {
        usesBlueBackground ? Color.white : HomeColors.primaryText
    }

    private var iconColor: Color {
        usesBlueBackground ? Color.white : HomeColors.blue
    }
}

struct HomeTileGrid: View {
    let tiles: [HomeTile]
    let activate: (HomeTile) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(spacing: 12) {
            smallRow("HomeIndex", "HomeCalendar")
            hero("HomeParasha")
            if let masora = tile("HomeMasora") {
                smallRow("HomeTanahpedia", masora.automationID)
            } else if let tanahpedia = tile("HomeTanahpedia") {
                HomeTileButton(tile: tanahpedia, action: { activate(tanahpedia) })
            }
            hero("HomeMoadim")
            smallRow("HomeAuthors", "HomeBulletin")
            smallRow("HomeContact", "HomeDonations")
            HStack(spacing: 12) {
                if let terms = tile("HomeTerms") {
                    HomeTileButton(tile: terms, action: { activate(terms) })
                }
                Spacer(minLength: 0)
            }
        }
    }

    @ViewBuilder
    private func smallRow(_ firstID: String, _ secondID: String) -> some View {
        if dynamicTypeSize.usesAccessibilityLayout {
            VStack(spacing: 12) {
                rowButtons(firstID, secondID)
            }
        } else {
            HStack(spacing: 12) {
                rowButtons(firstID, secondID)
            }
        }
    }

    @ViewBuilder
    private func rowButtons(_ firstID: String, _ secondID: String) -> some View {
        if let first = tile(firstID) {
            HomeTileButton(tile: first, action: { activate(first) })
        }
        if let second = tile(secondID) {
            HomeTileButton(tile: second, action: { activate(second) })
        }
    }

    @ViewBuilder
    private func hero(_ id: String) -> some View {
        if let heroTile = tile(id) {
            HomeTileButton(tile: heroTile, action: { activate(heroTile) })
        }
    }

    private func tile(_ id: String) -> HomeTile? {
        tiles.first { $0.automationID == id }
    }
}

enum HomeColors {
    static let navy = Color(red: 16 / 255, green: 38 / 255, blue: 72 / 255)
    static let blue = Color(red: 40 / 255, green: 102 / 255, blue: 231 / 255)
    static let readerControlTint = dynamic(
        light: UIColor(red: 29 / 255, green: 76 / 255, blue: 177 / 255, alpha: 1),
        dark: UIColor(red: 153 / 255, green: 185 / 255, blue: 255 / 255, alpha: 1)
    )
    static let background = dynamic(
        light: UIColor.white,
        dark: UIColor(red: 17 / 255, green: 28 / 255, blue: 44 / 255, alpha: 1)
    )
    static let cardSurface = dynamic(
        light: UIColor.white,
        dark: UIColor(red: 16 / 255, green: 38 / 255, blue: 72 / 255, alpha: 1)
    )
    static let searchSurface = dynamic(
        light: UIColor.white,
        dark: UIColor(red: 29 / 255, green: 45 / 255, blue: 67 / 255, alpha: 1)
    )
    static let border = dynamic(
        light: UIColor(red: 215 / 255, green: 225 / 255, blue: 242 / 255, alpha: 1),
        dark: UIColor(red: 51 / 255, green: 75 / 255, blue: 108 / 255, alpha: 1)
    )
    static let primaryText = dynamic(
        light: UIColor(red: 16 / 255, green: 38 / 255, blue: 72 / 255, alpha: 1),
        dark: UIColor.white
    )

    private static func dynamic(light: UIColor, dark: UIColor) -> Color {
        Color(
            uiColor: UIColor { traits in
                traits.userInterfaceStyle == .dark ? dark : light
            })
    }
}

extension DynamicTypeSize {
    var usesAccessibilityLayout: Bool {
        switch self {
        case .accessibility1, .accessibility2, .accessibility3, .accessibility4, .accessibility5:
            return true
        default:
            return false
        }
    }
}
