import SwiftUI
import TanahFeatureState

private enum MasoraListLoadState {
    case idle
    case loading
    case loaded
    case unavailable
    case failed
}

/// Bundled-data masora picker. A sefer-scoped list keeps thousands of sparse
/// units native and lazy without inventing chapter references that the masora
/// division does not carry.
struct MasoraListView: View {
    @ObservedObject var viewModel: ShellViewModel
    @State private var divisionCatalog: ReadingDivisionCatalog?
    @State private var loadState: MasoraListLoadState = .idle
    @State private var selectedSeferID: Int?

    private var sections: [ReadingUnitListSection] {
        ReadingUnitGrouping.sections(for: divisionCatalog?.units ?? [])
    }

    private var selectedSection: ReadingUnitListSection? {
        sections.first { $0.seferID == selectedSeferID } ?? sections.first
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
        .accessibilityIdentifier("MasoraList")
        .task {
            await loadContent()
        }
    }

    private var introduction: some View {
        VStack(alignment: .trailing, spacing: 7) {
            Text("חלוקת המסורה לקריאה רצופה")
                .font(AppTypography.font(.title3, weight: .bold))
                .foregroundStyle(HomeColors.primaryText)
            Text(
                "בחירת ספר מציגה את פרשות המסורה שלו לפי הסדר הקנוני, "
                    + "כולל גבולות בתוך פסוק במקומות שבהם המסורה מחלקת אותו."
            )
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
            ProgressView("טוען את חלוקת המסורה...")
                .frame(maxWidth: .infinity)
                .padding(.top, 50)
                .accessibilityIdentifier("MasoraListLoading")
        case .failed:
            failureContent
        case .unavailable:
            unavailableContent
        case .loaded:
            if sections.isEmpty {
                unavailableContent
            } else {
                VStack(alignment: .trailing, spacing: 14) {
                    seferPicker
                    if let selectedSection {
                        seferSection(selectedSection)
                    }
                }
            }
        }
    }

    private var seferPicker: some View {
        Menu {
            ForEach(sections, id: \.seferID) { section in
                Button(section.seferName) {
                    selectedSeferID = section.seferID
                }
            }
        } label: {
            HStack(spacing: 8) {
                Text(selectedSection?.seferName ?? "בחירת ספר")
                    .font(AppTypography.font(.headline))
                    .foregroundStyle(HomeColors.blue)
                Spacer(minLength: 12)
                Image(systemName: "chevron.down")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(HomeColors.blue)
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
            .frame(minHeight: 44)
            .padding(.horizontal, 16)
            .background(HomeColors.cardSurface)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .accessibilityLabel("בחירת ספר")
        .accessibilityIdentifier("MasoraSeferPicker")
    }

    private var unavailableContent: some View {
        Text("חלוקת המסורה אינה זמינה בחבילת התוכן המקומית")
            .font(AppTypography.font(.headline))
            .multilineTextAlignment(.trailing)
            .foregroundStyle(HomeColors.primaryText.opacity(0.76))
            .frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.top, 44)
            .accessibilityIdentifier("MasoraListUnavailable")
    }

    private var failureContent: some View {
        VStack(spacing: 12) {
            Text("טעינת חלוקת המסורה נכשלה")
                .font(AppTypography.font(.headline))
                .foregroundStyle(HomeColors.primaryText)
            Button("נסה שוב") {
                loadState = .loading
                Task {
                    await loadContent()
                }
            }
            .buttonStyle(.borderedProminent)
            .accessibilityIdentifier("MasoraListRetry")
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 44)
        .accessibilityIdentifier("MasoraListFailure")
    }

    private func seferSection(_ section: ReadingUnitListSection) -> some View {
        VStack(alignment: .trailing, spacing: 8) {
            Text(section.seferName)
                .font(AppTypography.font(.title3, weight: .bold))
                .foregroundStyle(HomeColors.blue)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.horizontal, 4)
                .accessibilityIdentifier("MasoraListSeferHeading")
            LazyVStack(spacing: 0) {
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
            viewModel.activate(route: .masoraReader(ReaderTarget(unitID: unit.unitID)))
        } label: {
            HStack(spacing: 12) {
                VStack(alignment: .trailing, spacing: 4) {
                    Text(unit.heading)
                        .font(AppTypography.font(.headline))
                        .multilineTextAlignment(.trailing)
                        .foregroundStyle(HomeColors.primaryText)
                    if let closingBreak = unit.closingBreak {
                        Text(closingBreak.displayLabel)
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
        .accessibilityLabel(unit.heading)
        .accessibilityHint("פתיחת יחידת המסורה")
        .accessibilityIdentifier("MasoraListUnit")
    }

    private func loadContent() async {
        guard divisionCatalog == nil else {
            return
        }
        loadState = .loading
        do {
            let loadedCatalog = try await viewModel.services.catalogService.readingDivisionCatalog(
                divisionID: .masora
            )
            divisionCatalog = loadedCatalog
            if selectedSeferID == nil || !loadedCatalog.units.contains(where: { $0.seferID == selectedSeferID }) {
                selectedSeferID = loadedCatalog.units.first?.seferID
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
