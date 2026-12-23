import SwiftUI
import TanahFeatureState

struct HomeView: View {
    @ObservedObject var viewModel: ShellViewModel

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    hero
                    featuredSection
                    verse
                    HomeTileGrid(
                        tiles: HomeTileCatalog.tiles(
                            masoraMenuEnabled: viewModel.preferencesSnapshot.masoraMenuEnabled
                        ),
                        activate: { viewModel.activate(tile: $0) }
                    )
                }
                .padding(.horizontal, 22)
                .padding(.top, 8)
                .padding(.bottom, 30)
                .frame(maxWidth: 680)
                .frame(maxWidth: .infinity)
            }
            .accessibilityIdentifier("HomeScrollView")
            .background(HomeColors.background)
        }
        .background(HomeColors.background.ignoresSafeArea())
        .onAppear {
            viewModel.refreshHome()
        }
        .sheet(isPresented: $viewModel.indexPickerPresented) {
            IndexPickerView(viewModel: viewModel)
        }
    }

    private var header: some View {
        VStack(spacing: 10) {
            HStack(spacing: 12) {
                HStack(spacing: 9) {
                    Image(systemName: "book")
                        .font(.system(size: 19, weight: .semibold))
                        .foregroundStyle(Color.white)
                        .frame(width: 32, height: 32)
                        .background(HomeColors.blue)
                        .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                        .rotationEffect(.degrees(-8))
                        .accessibilityHidden(true)
                    Text("על הפרק")
                        .font(.system(size: 22, weight: .bold))
                        .foregroundStyle(HomeColors.primaryText)
                }
                Spacer()
                Button {
                    viewModel.activate(route: .preferences)
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "gearshape")
                            .font(.system(size: 20))
                        Text("העדפות")
                            .font(.system(size: 17, weight: .bold))
                    }
                    .foregroundStyle(HomeColors.blue)
                    .padding(.horizontal, 14)
                    .frame(minWidth: 118, minHeight: 56)
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(HomeColors.border, lineWidth: 1)
                    )
                }
                .accessibilityIdentifier("HomePreferences")
            }

            Button {
                viewModel.activate(route: .search)
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 22))
                        .foregroundStyle(HomeColors.blue)
                        .accessibilityHidden(true)
                    Text("חיפוש בתנ\"ך ובאפליקציה")
                        .font(.system(size: 16))
                        .foregroundStyle(HomeColors.primaryText)
                        .lineLimit(1)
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
        }
        .padding(.horizontal, 22)
        .padding(.top, 8)
        .padding(.bottom, 12)
        .frame(maxWidth: 680)
        .frame(maxWidth: .infinity)
        .background(HomeColors.background)
    }

    private var hero: some View {
        HStack(alignment: .bottom) {
            Text("פרק אחד.\nעולם שלם.")
                .font(.system(size: 43, weight: .bold))
                .foregroundStyle(HomeColors.primaryText)
                .lineSpacing(2)
            Spacer()
            VStack(alignment: .trailing, spacing: 4) {
                RoundedRectangle(cornerRadius: 2)
                    .fill(HomeColors.blue)
                    .frame(width: 35, height: 5)
                Text(viewModel.services.hebrewClock.learningWeekdayName())
                    .font(.system(size: 13))
                    .foregroundStyle(HomeColors.primaryText)
            }
            .padding(.bottom, 7)
        }
    }

    private var featuredSection: some View {
        VStack(spacing: 8) {
            featuredCard
            if case .failed = viewModel.homeState {
                Text("לא ניתן לטעון את הפרק כרגע")
                    .font(.system(size: 13))
                    .foregroundStyle(HomeColors.primaryText.opacity(0.72))
                Button("ניסיון נוסף") {
                    viewModel.retryFeaturedPerek()
                }
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(Color.white)
                .padding(.horizontal, 17)
                .padding(.vertical, 13)
                .background(HomeColors.blue)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
        }
    }

    @ViewBuilder
    private var featuredCard: some View {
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
                    actionTitle: presentation.actionTitle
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
                actionTitle: "לפרק של היום"
            )
            .accessibilityLabel("פתיחת הפרק היומי")
            .accessibilityIdentifier("HomeDailyPerek")
            .allowsHitTesting(false)
        }
    }

    private var verse: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("גַּל עֵינַי וְאַבִּיטָה נִפְלָאוֹת מִתּוֹרָתֶךָ")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(HomeColors.primaryText)
            Text("תהלים קיט יח")
                .font(.system(size: 13))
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

    var body: some View {
        ZStack {
            Text(glyph)
                .font(.system(size: 150, weight: .bold))
                .foregroundStyle(Color.white.opacity(0.13))
                .rotationEffect(.degrees(-12))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                .offset(x: 4, y: 18)
                .accessibilityHidden(true)
            VStack(spacing: 12) {
                HStack {
                    Text(heading)
                        .font(.system(size: 14, weight: .bold))
                    Spacer()
                    if let caption {
                        Text(caption)
                            .font(.system(size: 12))
                    }
                }
                Text(source)
                    .font(.system(size: 32, weight: .bold))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("HomeDailySource")
                if !title.isEmpty {
                    Text(title)
                        .font(.system(size: 14))
                        .lineLimit(2)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(verseCountText)
                            .font(.system(size: 13))
                            .accessibilityIdentifier("HomeVerseCount")
                        Text(articleCountText)
                            .font(.system(size: 13))
                            .accessibilityIdentifier("HomeArticleCount")
                    }
                    Spacer()
                    HStack(spacing: 16) {
                        Text(actionTitle)
                            .font(.system(size: 16, weight: .bold))
                        Image(systemName: "arrow.left")
                            .font(.system(size: 20, weight: .semibold))
                            .accessibilityHidden(true)
                    }
                    .padding(.horizontal, 17)
                    .padding(.vertical, 13)
                    .background(HomeColors.blue)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .padding(.top, 4)
            }
            .foregroundStyle(Color.white)
            .padding(22)
        }
        .background(HomeColors.navy)
        .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
    }
}
