import FlipBook
import SwiftUI
import TanahFeatureState
import UIKit

struct ReaderPasukFramePreferenceKey: PreferenceKey {
    static var defaultValue: [Int: CGRect] {
        [:]
    }

    static func reduce(value: inout [Int: CGRect], nextValue: () -> [Int: CGRect]) {
        value.merge(nextValue()) { _, new in new }
    }
}

struct ReaderFlipBookPageView: View {
    let perekID: Int
    let pane: FlipBookPane
    let catalog: PerekCatalog?
    let isVisible: Bool
    let initialPasukNumber: Int?
    let highlightedPasukNumber: Int?
    let studyDateNumber: Int?
    let onVisiblePasukChange: (Int) -> Void
    @ObservedObject var viewModel: ShellViewModel
    @ObservedObject private var recitation: ReaderRecitationController
    @ObservedObject private var recitationSelection: ReaderRecitationSelection
    @State private var focusedPasuk: PerekPasuk?
    @State private var sharePayload: ScriptureSharePayload?
    @State private var pesukim: [PerekPasuk]?
    @State private var loadFailed = false
    @State private var canTrackVisiblePasuk: Bool
    @ScaledMetric(relativeTo: .body) private var scriptureFontSize = 17.0

    init(
        perekID: Int,
        pane: FlipBookPane,
        catalog: PerekCatalog?,
        isVisible: Bool,
        initialPasukNumber: Int?,
        highlightedPasukNumber: Int?,
        studyDateNumber: Int?,
        recitationSelection: ReaderRecitationSelection,
        onVisiblePasukChange: @escaping (Int) -> Void,
        viewModel: ShellViewModel
    ) {
        self.perekID = perekID
        self.pane = pane
        self.catalog = catalog
        self.isVisible = isVisible
        self.initialPasukNumber = initialPasukNumber
        self.highlightedPasukNumber = highlightedPasukNumber
        self.studyDateNumber = studyDateNumber
        self.onVisiblePasukChange = onVisiblePasukChange
        self.viewModel = viewModel
        recitation = viewModel.recitation
        self.recitationSelection = recitationSelection
        _canTrackVisiblePasuk = State(
            initialValue: initialPasukNumber == nil || initialPasukNumber == ReaderScrollAnchorPolicy.headingAnchor)
    }

    private var entry: PerekCatalogEntry? {
        catalog?.perek(perekID)
    }

    private var starterSnapshot: GetStarterOperation.StarterSnapshot? {
        viewModel.starterSnapshot
    }

    private var source: String {
        entry?.source ?? "פרק \(HebrewNumerals.letters(for: perekID))"
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .trailing, spacing: 14) {
                    header
                    if pane == .primary {
                        scriptureContent
                    } else {
                        companionContent
                    }
                }
                .padding(.horizontal, 24)
                .padding(.vertical, 22)
                .frame(maxWidth: .infinity, alignment: .trailing)
            }
            .coordinateSpace(name: "ReaderPasukScroll")
            .onPreferenceChange(ReaderPasukFramePreferenceKey.self) { frames in
                guard isVisible,
                    canTrackVisiblePasuk,
                    let currentPasuk = ReaderScrollAnchorPolicy.calendarAnchor(frames: frames)
                else {
                    return
                }
                onVisiblePasukChange(currentPasuk)
            }
            .onChange(of: isVisible && pesukim != nil) { ready in
                restoreInitialPasukIfNeeded(loaded: ready, proxy: proxy)
            }
            .onChange(of: highlightedPasukNumber) { target in
                guard isVisible, let target, pesukim?.contains(where: { $0.number == target }) == true else {
                    return
                }
                DispatchQueue.main.async { proxy.scrollTo(target, anchor: .top) }
            }
            .onChange(of: recitationScrollTarget) { target in
                guard canTrackVisiblePasuk, let target else { return }
                DispatchQueue.main.async { proxy.scrollTo(target, anchor: .center) }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { selectionBar }
        .background(HomeColors.cardSurface)
        .environment(\.layoutDirection, .rightToLeft)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(pane == .primary ? "ReaderPrimaryPane" : "ReaderCompanionPane")
        .task(id: perekID) {
            await loadPesukimIfNeeded()
        }
        .sheet(item: $focusedPasuk) { pasuk in
            VStack(alignment: .trailing, spacing: 16) {
                scriptureText(pasuk, highlightFont: AppTypography.font(.title2, weight: .bold))
                    .font(AppTypography.font(.title2))
                    .multilineTextAlignment(.trailing)
                Button("נגן פסוק") { playPreview(pasuk) }
                Button("סגירה") { focusedPasuk = nil }
            }
            .padding(24)
            .environment(\.layoutDirection, .rightToLeft)
        }
        .sheet(item: $sharePayload) { ScriptureShareSheet(text: $0.text) }
    }

    private var recitationScrollTarget: Int? {
        guard isVisible, pesukim != nil, recitation.activePerekID == perekID else { return nil }
        return recitation.playingAutoScrollTarget
    }

    private func restoreInitialPasukIfNeeded(loaded: Bool, proxy: ScrollViewProxy) {
        guard pane == .primary,
            loaded,
            !canTrackVisiblePasuk,
            let initialPasukNumber
        else {
            return
        }
        guard pesukim?.contains(where: { $0.number == initialPasukNumber }) == true else {
            canTrackVisiblePasuk = true
            return
        }
        DispatchQueue.main.async {
            if highlightedPasukNumber != initialPasukNumber, let target = recitationScrollTarget {
                proxy.scrollTo(target, anchor: .center)
            } else {
                proxy.scrollTo(initialPasukNumber, anchor: .top)
            }
            canTrackVisiblePasuk = true
        }
    }

    private var header: some View {
        VStack(alignment: .trailing, spacing: 5) {
            HStack(spacing: 8) {
                if pane == .primary, let pesukim {
                    ReaderPerekShareButton {
                        sharePayload = shareContent.sharePayload(Set(pesukim.map(\.number)))
                    }
                    Spacer(minLength: 0)
                }
                Text(source)
                    .font(AppTypography.font(.title2, weight: .bold))
                    .foregroundStyle(HomeColors.primaryText)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier(pane == .primary ? "ReaderPerekSource" : "ReaderCompanionPerekSource")
            }
            if let hebrewDate = entry?.hebrewDate, !hebrewDate.isEmpty {
                Text(hebrewDate)
                    .font(AppTypography.font(.subheadline))
                    .foregroundStyle(HomeColors.primaryText.opacity(0.68))
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    @ViewBuilder
    private var scriptureContent: some View {
        if let pesukim {
            LazyVStack(alignment: .trailing, spacing: 11) {
                ForEach(pesukim) { pasuk in
                    scriptureRow(pasuk)
                }
            }
        } else if loadFailed {
            Text("טעינת הפרק נכשלה")
                .font(AppTypography.font(.body))
                .foregroundStyle(HomeColors.primaryText.opacity(0.75))
                .accessibilityIdentifier("ReaderPerekLoadFailure")
        } else {
            ProgressView("טוען את הפרק...")
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.top, 40)
                .accessibilityIdentifier("ReaderPerekLoading")
        }
    }

}

extension ReaderFlipBookPageView {
    private func scriptureRow(_ pasuk: PerekPasuk) -> some View {
        let spoken = recitation.activePerekID == perekID && recitation.activePasukNumber == pasuk.number
        let selected = isVisible && recitationSelection.pesukim?.contains(pasuk.number) == true
        let fontSize = scriptureFontSize * viewModel.preferencesSnapshot.pasukFontFactor
        return scriptureText(pasuk, highlightFont: AppTypography.fixedFont(size: fontSize, weight: .bold))
            .font(AppTypography.fixedFont(size: fontSize))
            .tracking(viewModel.preferencesSnapshot.readingLetterSpacing)
            .lineSpacing(7)
            .multilineTextAlignment(.trailing)
            .foregroundStyle(HomeColors.primaryText)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .background(
                HomeColors.blue.opacity(spoken || selected ? 0.24 : pasuk.number == highlightedPasukNumber ? 0.14 : 0)
            )
            .contentShape(Rectangle())
            .simultaneousGesture(pasukTapGesture(pasuk), including: recitationSelection.pesukim == nil ? .all : .none)
            .simultaneousGesture(
                selectionTapGesture(pasuk), including: recitationSelection.pesukim == nil ? .none : .all
            )
            .accessibilityAction(named: Text(recitationSelection.pesukim == nil ? "בחירת פסוק" : "שינוי בחירה")) {
                toggleSelection(pasuk)
            }
            .accessibilityAction(named: Text("נגן פסוק")) { activatePasuk(pasuk) }
            .accessibilityAddTraits(selected ? [.isStaticText, .isSelected] : .isStaticText)
            .accessibilityRemoveTraits(.isButton)
            .accessibilityIdentifier(pasuk.number == 1 ? "ReaderFirstPasuk" : "ReaderPasuk-\(pasuk.number)")
            .id(pasuk.number)
            .background(
                GeometryReader { geometry in
                    Color.clear.preference(
                        key: ReaderPasukFramePreferenceKey.self,
                        value: [pasuk.number: geometry.frame(in: .named("ReaderPasukScroll"))]
                    )
                }
            )
    }

    private func pasukTapGesture(_ pasuk: PerekPasuk) -> some Gesture {
        LongPressGesture()
            .exclusively(before: TapGesture(count: 2).exclusively(before: TapGesture()))
            .onEnded { gesture in
                switch gesture {
                case .first:
                    toggleSelection(pasuk)
                case .second(.first):
                    guard isVisible, viewModel.preferencesSnapshot.qriynotEnabled else { return }
                    playPreview(pasuk)
                    focusedPasuk = pasuk
                case .second(.second):
                    activatePasuk(pasuk)
                }
            }
    }

    private func selectionTapGesture(_ pasuk: PerekPasuk) -> some Gesture {
        LongPressGesture().exclusively(before: TapGesture()).onEnded { _ in toggleSelection(pasuk) }
    }

    private func activatePasuk(_ pasuk: PerekPasuk) {
        guard isVisible, viewModel.preferencesSnapshot.qriynotEnabled else { return }
        playPreview(pasuk)
    }

    private func toggleSelection(_ pasuk: PerekPasuk) {
        guard isVisible else { return }
        if recitationSelection.pesukim == nil {
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        }
        var selection = recitationSelection.pesukim ?? []
        if selection.remove(pasuk.number) == nil { selection.insert(pasuk.number) }
        // Without the recitation bar, an empty selection has no control that could end it.
        let keepsEmptySelection = viewModel.preferencesSnapshot.qriynotEnabled
        recitationSelection.pesukim = selection.isEmpty && !keepsEmptySelection ? nil : selection
    }

    @ViewBuilder
    private var selectionBar: some View {
        if pane == .primary, isVisible, let selected = recitationSelection.pesukim, !selected.isEmpty {
            ReaderSelectionBar(
                selected: selected,
                content: shareContent,
                share: { sharePayload = $0 },
                clear: { recitationSelection.toggle(recitation: recitation) }
            )
        }
    }

    private var shareContent: ReaderScriptureContent {
        ReaderScriptureContent(
            source: source, perekID: perekID, pesukim: pesukim ?? [], preferences: viewModel.preferencesSnapshot)
    }

    private func playPreview(_ pasuk: PerekPasuk) {
        guard recitation.activePerekID != perekID || recitation.mode != .preview(pasuk.number) else {
            if recitation.state == .paused { recitation.resume() }
            return
        }
        recitation.start(perekID: perekID, mode: .preview(pasuk.number))
    }

    private func scriptureText(_ pasuk: PerekPasuk, highlightFont: Font) -> Text {
        let text = pasuk.displayText(preferences: viewModel.preferencesSnapshot, perekID: perekID)
        let number = "\(HebrewNumerals.letters(for: pasuk.number))  "
        guard recitation.activePerekID == perekID, let word = recitation.activeWord, word.pasuk == pasuk.number,
            let range = highlightedRange(of: word, in: text)
        else { return Text(number + text) }
        var highlighted = AttributedString(String(text[range]))
        highlighted.foregroundColor = HomeColors.blue
        highlighted.font = highlightFont
        var result = AttributedString(number + text[..<range.lowerBound])
        result += highlighted
        result += AttributedString(String(text[range.upperBound...]))
        return Text(result)
    }

    private func highlightedRange(of word: RecitationWord, in text: String) -> Range<String.Index>? {
        let preferences = viewModel.preferencesSnapshot
        let mode = TaamimMode(rawValue: preferences.taamimMode) ?? .meshulav
        let words = recitation.spokenWords(in: word.pasuk)
        var start = text.startIndex
        for candidate in words {
            let display = TaamimVariants.displayValue(
                perekID: perekID, pasuk: candidate.pasuk, segmentIndex: candidate.segment, canonical: candidate.text,
                mode: mode
            )
            let masked = DivineNameMasking.maskText(
                display, enabled: preferences.divineNameMaskingEnabled, verse: (perekID, candidate.pasuk)
            )
            guard let range = text.range(of: masked, range: start..<text.endIndex) else { continue }
            if candidate.segment == word.segment { return range }
            start = range.upperBound
        }
        return nil
    }

    private var companionArticles: [GetStarterOperation.StarterArticle] {
        StarterArticleCounting.articles(
            snapshot: starterSnapshot,
            perekID: perekID,
            activeHebrewDateNumber: viewModel.services.hebrewClock.todayDateNumber(),
            schedule: catalog?.schedule,
            selectedHebrewDateNumber: studyDateNumber
        )
    }

    private var companionContent: some View {
        VStack(alignment: .trailing, spacing: 14) {
            Text("לימוד נלווה")
                .font(AppTypography.font(.title3, weight: .bold))
                .foregroundStyle(HomeColors.blue)
            if companionArticles.isEmpty {
                Text("הפירושים והמאמרים של הפרק נשארים מזווגים לדף הקריאה בחלון רחב.")
                    .font(AppTypography.font(.body))
                    .lineSpacing(6)
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(HomeColors.primaryText.opacity(0.78))
                if let header = entry?.header, !header.isEmpty {
                    Text(header)
                        .font(AppTypography.font(.subheadline))
                        .multilineTextAlignment(.trailing)
                        .foregroundStyle(HomeColors.primaryText.opacity(0.66))
                }
            } else {
                ForEach(companionArticles.prefix(4), id: \.id) { article in
                    ReaderCompanionArticleCard(article: article, viewModel: viewModel)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .accessibilityIdentifier("ReaderCompanionContent")
    }

    private func loadPesukimIfNeeded() async {
        guard pane == .primary, pesukim == nil, !loadFailed else {
            return
        }
        do {
            pesukim = try await viewModel.services.catalogService.pesukim(perekID: perekID)
        } catch {
            loadFailed = true
        }
    }
}
