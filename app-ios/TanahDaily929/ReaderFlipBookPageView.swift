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
    let pasukLinkCommand: PasukLinkCommand?
    let onPasukLinkCommandDelivered: (PasukLinkCommand) -> Void
    let onVisiblePasukChange: (Int) -> Void
    @ObservedObject var viewModel: ShellViewModel
    @ObservedObject var recitation: ReaderRecitationController
    @ObservedObject var recitationSelection: ReaderRecitationSelection
    @State private var focusedPasuk: PerekPasuk?
    @State var sharePayload: ScriptureSharePayload?
    @State var pesukim: [PerekPasuk]?
    @State private var loadFailed = false
    @State private var canTrackVisiblePasuk: Bool
    @State private var deliveredPasukLinkCommandSequence: Int?
    @ScaledMetric(relativeTo: .body) private var scriptureFontSize = 17.0

    init(
        perekID: Int,
        pane: FlipBookPane,
        catalog: PerekCatalog?,
        isVisible: Bool,
        initialPasukNumber: Int?,
        highlightedPasukNumber: Int?,
        studyDateNumber: Int?,
        pasukLinkCommand: PasukLinkCommand?,
        recitationSelection: ReaderRecitationSelection,
        onPasukLinkCommandDelivered: @escaping (PasukLinkCommand) -> Void,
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
        self.pasukLinkCommand = pasukLinkCommand
        self.onPasukLinkCommandDelivered = onPasukLinkCommandDelivered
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

    var source: String {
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
            .onAppear {
                _ = deliverPasukLinkCommandIfPossible(proxy: proxy)
            }
            .onChange(of: isVisible && pesukim != nil) { ready in
                guard ready else {
                    return
                }
                if deliverPasukLinkCommandIfPossible(proxy: proxy) {
                    return
                }
                restoreInitialPasukIfNeeded(loaded: ready, proxy: proxy)
            }
            .onChange(of: pasukLinkCommand) { _ in
                _ = deliverPasukLinkCommandIfPossible(proxy: proxy)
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
                scriptureText(pasuk, size: UIFont.preferredFont(forTextStyle: .title2).pointSize)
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

    private func deliverPasukLinkCommandIfPossible(proxy: ScrollViewProxy) -> Bool {
        guard pane == .primary,
            isVisible,
            pesukim != nil,
            let command = pasukLinkCommand,
            command.perekID == perekID
        else {
            return false
        }
        guard deliveredPasukLinkCommandSequence != command.sequence else {
            return true
        }
        deliveredPasukLinkCommandSequence = command.sequence
        guard pesukim?.contains(where: { $0.number == command.pasukNumber }) == true else {
            canTrackVisiblePasuk = true
            onPasukLinkCommandDelivered(command)
            return true
        }
        canTrackVisiblePasuk = false
        DispatchQueue.main.async {
            proxy.scrollTo(command.pasukNumber, anchor: .top)
            canTrackVisiblePasuk = true
            onVisiblePasukChange(command.pasukNumber)
            onPasukLinkCommandDelivered(command)
        }
        return true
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
        return scriptureText(pasuk, size: fontSize)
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
                TapGesture().onEnded { toggleSelection(pasuk) },
                including: recitationSelection.pesukim == nil ? .none : .all
            )
            .onLongPressGesture { toggleSelection(pasuk) }
            .accessibilityAction(named: Text(recitationSelection.pesukim == nil ? "בחירת פסוק" : "שינוי בחירה")) {
                toggleSelection(pasuk)
            }
            .modifier(
                PlayPasukAccessibilityAction(enabled: viewModel.preferencesSnapshot.qriynotEnabled) {
                    activatePasuk(pasuk)
                }
            )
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
        TapGesture(count: 2).exclusively(before: TapGesture()).onEnded { gesture in
            guard isVisible, viewModel.preferencesSnapshot.qriynotEnabled else { return }
            switch gesture {
            case .first where recitationSelection.pesukim == nil:
                playPreview(pasuk)
                focusedPasuk = pasuk
            default:
                activatePasuk(pasuk)
            }
        }
    }

    private func activatePasuk(_ pasuk: PerekPasuk) {
        guard isVisible, viewModel.preferencesSnapshot.qriynotEnabled else { return }
        playPreview(pasuk)
    }

    private func playPreview(_ pasuk: PerekPasuk) {
        guard recitation.activePerekID != perekID || recitation.mode != .preview(pasuk.number) else {
            if recitation.state == .paused { recitation.resume() }
            return
        }
        recitation.start(perekID: perekID, mode: .preview(pasuk.number))
    }

    private func scriptureText(_ pasuk: PerekPasuk, size: CGFloat) -> Text {
        let reading = pasuk.reading(preferences: viewModel.preferencesSnapshot, perekID: perekID)
        let number = "\(HebrewNumerals.letters(for: pasuk.number))  "
        var highlight: Range<String.Index>?
        if recitation.activePerekID == perekID, let word = recitation.activeWord, word.pasuk == pasuk.number {
            highlight = highlightedRange(of: word, in: reading.text)
        }
        return AppTypography.scripture(reading, prefix: number, size: size, highlight: highlight)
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
