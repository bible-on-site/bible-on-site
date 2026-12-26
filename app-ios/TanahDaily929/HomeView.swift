import SwiftUI
import TanahFeatureState

struct HomeView: View {
    @ObservedObject var viewModel: ShellViewModel
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private func layoutPolicy(availableWidth: Double) -> HomeLayoutPolicy {
        HomeLayoutPolicy(
            widthClass: horizontalSizeClass == .regular ? .regular : .compact,
            usesAccessibilityLayout: dynamicTypeSize.usesAccessibilityLayout,
            availableWidth: availableWidth
        )
    }

    private var homeTiles: [HomeTile] {
        HomeTileCatalog.tiles(masoraMenuEnabled: viewModel.preferencesSnapshot.masoraMenuEnabled)
    }

    var body: some View {
        GeometryReader { geometry in
            homeContent(layoutPolicy: layoutPolicy(availableWidth: geometry.size.width))
        }
    }

    private func homeContent(layoutPolicy: HomeLayoutPolicy) -> some View {
        VStack(spacing: 0) {
            searchEntry(layoutPolicy: layoutPolicy)
            ScrollView {
                homeLayout(layoutPolicy: layoutPolicy)
                    .padding(.horizontal, 22)
                    .padding(.top, 8)
                    .padding(.bottom, 30)
                    .frame(maxWidth: CGFloat(layoutPolicy.maximumContentWidth))
                    .frame(maxWidth: .infinity)
            }
            .accessibilityIdentifier("HomeScrollView")
            .background(HomeColors.background)
        }
        .background(HomeColors.background.ignoresSafeArea())
        .onAppear {
            viewModel.refreshHome()
        }
    }

    @ViewBuilder
    private func homeLayout(layoutPolicy: HomeLayoutPolicy) -> some View {
        if layoutPolicy.usesMultiColumn {
            HStack(alignment: .top, spacing: 20) {
                VStack(alignment: .leading, spacing: 20) {
                    hero
                    featuredSection(layoutPolicy: layoutPolicy)
                    verse
                }
                .frame(maxWidth: CGFloat(layoutPolicy.featureColumnWidth))
                HomeTileGrid(
                    tiles: homeTiles,
                    activate: { viewModel.activate(tile: $0) }
                )
                .frame(maxWidth: .infinity)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("HomeMultiColumnLayout")
        } else {
            VStack(alignment: .leading, spacing: 20) {
                hero
                featuredSection(layoutPolicy: layoutPolicy)
                verse
                HomeTileGrid(
                    tiles: homeTiles,
                    activate: { viewModel.activate(tile: $0) }
                )
            }
        }
    }

    private func searchEntry(layoutPolicy: HomeLayoutPolicy) -> some View {
        Button {
            viewModel.activate(route: .search)
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "magnifyingglass")
                    .font(.title3)
                    .foregroundStyle(HomeColors.blue)
                    .accessibilityHidden(true)
                Text("חיפוש בתנ\"ך ובאפליקציה")
                    .font(AppTypography.font(.body))
                    .foregroundStyle(HomeColors.primaryText)
                Spacer()
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 13)
            .background(HomeColors.searchSurface)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .stroke(HomeColors.border, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel("חיפוש בתנ\"ך ובפריטי הניווט באפליקציה")
        .accessibilityIdentifier("HomeGlobalSearch")
        .padding(.horizontal, 22)
        .padding(.top, 8)
        .padding(.bottom, 12)
        .frame(maxWidth: CGFloat(layoutPolicy.maximumContentWidth))
        .frame(maxWidth: .infinity)
        .background(HomeColors.background)
    }

    private var hero: some View {
        HStack(alignment: .bottom) {
            Text("פרק אחד.\nעולם שלם.")
                .font(AppTypography.font(.largeTitle, weight: .bold))
                .foregroundStyle(HomeColors.primaryText)
                .lineSpacing(2)
            Spacer()
            VStack(alignment: .trailing, spacing: 4) {
                RoundedRectangle(cornerRadius: 2)
                    .fill(HomeColors.blue)
                    .frame(width: 35, height: 5)
                Text(viewModel.services.hebrewClock.learningWeekdayName())
                    .font(AppTypography.font(.footnote))
                    .foregroundStyle(HomeColors.primaryText)
            }
            .padding(.bottom, 7)
        }
    }

    private func featuredSection(layoutPolicy: HomeLayoutPolicy) -> some View {
        VStack(spacing: 8) {
            featuredCard(layoutPolicy: layoutPolicy)
            if case .failed = viewModel.homeState {
                Text("לא ניתן לטעון את הפרק כרגע")
                    .font(AppTypography.font(.footnote))
                    .foregroundStyle(HomeColors.primaryText.opacity(0.72))
                Button("ניסיון נוסף") {
                    viewModel.retryFeaturedPerek()
                }
                .font(AppTypography.font(.headline))
                .foregroundStyle(Color.white)
                .padding(.horizontal, 17)
                .padding(.vertical, 13)
                .background(HomeColors.blue)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
        }
    }

    @ViewBuilder
    private func featuredCard(layoutPolicy: HomeLayoutPolicy) -> some View {
        if case .resolved(let presentation) = viewModel.homeState {
            Button(action: viewModel.openFeaturedPerek) {
                FeaturedPerekCardContent(
                    heading: presentation.heading,
                    caption: presentation.caption,
                    source: presentation.source,
                    glyph: presentation.glyph,
                    title: presentation.title,
                    verseCountText: presentation.verseCountText,
                    articleCountText: presentation.articleCountText,
                    actionTitle: presentation.actionTitle,
                    usesStackedAction: layoutPolicy.usesMultiColumn
                )
            }
            .buttonStyle(.plain)
            .accessibilityLabel(presentation.accessibilityDescription)
            .accessibilityIdentifier("HomeDailyPerek")
        } else {
            let failed = viewModel.homeState == .failed
            FeaturedPerekCardContent(
                heading: "הפרק היומי",
                caption: "פותחים היום",
                source: failed ? "הפרק אינו זמין" : "טוען את הפרק...",
                glyph: failed ? "" : "א",
                title: "",
                verseCountText: "פסוקים",
                articleCountText: "מאמרים",
                actionTitle: "לפרק של היום",
                usesStackedAction: layoutPolicy.usesMultiColumn
            )
            .accessibilityLabel("פתיחת הפרק היומי")
            .accessibilityIdentifier("HomeDailyPerek")
            .allowsHitTesting(false)
        }
    }

    private var verse: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("גַּל עֵינַי וְאַבִּיטָה נִפְלָאוֹת מִתּוֹרָתֶךָ")
                .font(AppTypography.font(.headline))
                .foregroundStyle(HomeColors.primaryText)
            Text("תהלים קיט יח")
                .font(AppTypography.font(.footnote))
                .foregroundStyle(HomeColors.primaryText.opacity(0.72))
        }
    }
}

struct FeaturedPerekCardContent: View {
    let heading: String
    let caption: String?
    let source: String
    let glyph: String
    let title: String
    let verseCountText: String
    let articleCountText: String
    let actionTitle: String
    var usesStackedAction = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        ZStack {
            Text(glyph)
                .font(AppTypography.font(size: 150, relativeTo: .largeTitle, weight: .bold))
                .foregroundStyle(Color.white.opacity(0.13))
                .rotationEffect(.degrees(-12))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                .offset(x: 4, y: 18)
                .accessibilityHidden(true)
            VStack(spacing: 12) {
                HStack {
                    Text(heading)
                        .font(AppTypography.font(.subheadline, weight: .bold))
                    Spacer()
                    if let caption {
                        Text(caption)
                            .font(AppTypography.font(.caption))
                    }
                }
                Text(source)
                    .font(AppTypography.font(.title, weight: .bold))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("HomeDailySource")
                if !title.isEmpty {
                    Text(title)
                        .font(AppTypography.font(.subheadline))
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                Group {
                    if dynamicTypeSize.usesAccessibilityLayout || usesStackedAction {
                        VStack(alignment: .leading, spacing: 12) {
                            counts
                            actionContent
                        }
                    } else {
                        HStack(spacing: 12) {
                            counts
                            Spacer()
                            actionContent
                        }
                    }
                }
                .padding(.top, 4)
            }
            .foregroundStyle(Color.white)
            .padding(22)
        }
        .background(HomeColors.navy)
        .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
        .fixedSize(horizontal: false, vertical: true)
    }

    private var counts: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(verseCountText)
                .font(AppTypography.font(.footnote))
                .accessibilityIdentifier("HomeVerseCount")
            Text(articleCountText)
                .font(AppTypography.font(.footnote))
                .accessibilityIdentifier("HomeArticleCount")
        }
    }

    private var actionContent: some View {
        HStack(spacing: 16) {
            Text(actionTitle)
                .font(AppTypography.font(.headline))
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            Image(systemName: "arrow.left")
                .font(.headline)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, 17)
        .padding(.vertical, 13)
        .background(HomeColors.blue)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}
