import SwiftUI
import TanahFeatureState

private enum ParashaListLoadState {
    case idle
    case loading
    case loaded
    case unavailable
    case failed
}

/// Native parasha division index backed by the bundled reading-division
/// tables. Rows open unit-based reader routes rather than pretending that a
/// parasha is a single canonical perek.
struct ParashaListView: View {
    @ObservedObject var viewModel: ShellViewModel
    @State private var divisionCatalog: ReadingDivisionCatalog?
    @State private var perekCatalog: PerekCatalog?
    @State private var loadState: ParashaListLoadState = .idle

    private var referenceResolver: ReadingReferenceResolver {
        ReadingReferenceResolver(catalog: perekCatalog)
    }

    private var sections: [ReadingUnitListSection] {
        ReadingUnitGrouping.sections(for: divisionCatalog?.units ?? [])
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .trailing, spacing: 18) {
                introduction
                content
            }
            .padding(.horizontal, 22)
            .padding(.vertical, 20)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .background(HomeColors.background)
        .environment(\.layoutDirection, .rightToLeft)
        .accessibilityIdentifier("ParashaList")
        .task {
            await loadContent()
        }
    }

    private var introduction: some View {
        VStack(alignment: .trailing, spacing: 7) {
            Text("קריאת התורה והפטרות לכל פרשה")
                .font(AppTypography.font(.title3, weight: .bold))
                .foregroundStyle(HomeColors.primaryText)
            Text("החלוקה, גבולות הקריאה ומנהגי ההפטרה נטענים מחבילת התוכן המקומית ולכן זמינים גם ללא חיבור.")
                .font(AppTypography.font(.subheadline))
                .lineSpacing(4)
                .multilineTextAlignment(.trailing)
                .foregroundStyle(HomeColors.primaryText.opacity(0.7))
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(16)
        .background(HomeColors.cardSurface)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    @ViewBuilder
    private var content: some View {
        switch loadState {
        case .idle, .loading:
            ProgressView("טוען את רשימת הפרשות...")
                .frame(maxWidth: .infinity)
                .padding(.top, 50)
                .accessibilityIdentifier("ParashaListLoading")
        case .failed:
            failureContent
        case .unavailable:
            unavailableContent
        case .loaded:
            if sections.isEmpty {
                unavailableContent
            } else {
                LazyVStack(alignment: .trailing, spacing: 18) {
                    ForEach(sections, id: \.seferID) { section in
                        seferSection(section)
                    }
                }
            }
        }
    }

    private var unavailableContent: some View {
        Text("חלוקת הפרשות אינה זמינה בחבילת התוכן המקומית")
            .font(AppTypography.font(.headline))
            .multilineTextAlignment(.trailing)
            .foregroundStyle(HomeColors.primaryText.opacity(0.76))
            .frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.top, 44)
            .accessibilityIdentifier("ParashaListUnavailable")
    }

    private var failureContent: some View {
        VStack(spacing: 12) {
            Text("טעינת רשימת הפרשות נכשלה")
                .font(AppTypography.font(.headline))
                .foregroundStyle(HomeColors.primaryText)
            Button("נסה שוב") {
                loadState = .loading
                Task {
                    await loadContent()
                }
            }
            .buttonStyle(.borderedProminent)
            .accessibilityIdentifier("ParashaListRetry")
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 44)
        .accessibilityIdentifier("ParashaListFailure")
    }

    private func seferSection(_ section: ReadingUnitListSection) -> some View {
        VStack(alignment: .trailing, spacing: 8) {
            Text(section.seferName)
                .font(AppTypography.font(.title3, weight: .bold))
                .foregroundStyle(HomeColors.blue)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.horizontal, 4)
                .accessibilityIdentifier("ParashaListSeferHeading")
            VStack(spacing: 0) {
                ForEach(section.units, id: \.unitID) { unit in
                    unitRow(unit)
                    if unit.unitID != section.units.last?.unitID {
                        Divider()
                            .padding(.leading, 16)
                    }
                }
            }
            .background(HomeColors.cardSurface)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
    }

    private func unitRow(_ unit: ReadingUnit) -> some View {
        Button {
            viewModel.activate(route: .parashaReader(ReaderTarget(unitID: unit.unitID)))
        } label: {
            HStack(spacing: 12) {
                VStack(alignment: .trailing, spacing: 4) {
                    Text("פרשת \(unit.heading)")
                        .font(AppTypography.font(.headline))
                        .multilineTextAlignment(.trailing)
                        .foregroundStyle(HomeColors.primaryText)
                    let reference = referenceResolver.reference(for: unit.ranges)
                    if !reference.isEmpty {
                        Text(reference)
                            .font(AppTypography.font(.subheadline))
                            .multilineTextAlignment(.trailing)
                            .foregroundStyle(HomeColors.primaryText.opacity(0.64))
                    }
                }
                Spacer(minLength: 12)
                Image(systemName: "chevron.left")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(HomeColors.blue)
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
            .frame(minHeight: 44)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("פרשת \(unit.heading)")
        .accessibilityHint("פתיחת קריאת התורה וההפטרות של הפרשה")
        .accessibilityIdentifier("ParashaListUnit")
    }

    private func loadContent() async {
        guard divisionCatalog == nil else {
            return
        }
        loadState = .loading
        do {
            let loadedCatalog = try await viewModel.services.catalogService.readingDivisionCatalog(
                divisionID: .parasha
            )
            divisionCatalog = loadedCatalog
            do {
                perekCatalog = try await viewModel.services.catalogService.loadCatalog(
                    todayDateNumber: viewModel.services.hebrewClock.todayDateNumber()
                )
            } catch {
                perekCatalog = nil
            }
            loadState = loadedCatalog.units.isEmpty ? .unavailable : .loaded
        } catch let error as PerekCatalogServiceError {
            switch error {
            case .contentUnavailable, .catalogMissing:
                loadState = .unavailable
            case .malformedPasukContent:
                loadState = .failed
            }
        } catch {
            loadState = .failed
        }
    }
}
