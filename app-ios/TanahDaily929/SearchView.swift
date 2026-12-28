import SwiftUI
import TanahFeatureState

struct SearchView: View {
    @ObservedObject var viewModel: ShellViewModel
    @State private var query = ""
    @State private var selected = Set(SearchKind.allCases)
    @State private var recent: [String] = []
    @State private var result = SearchResponse()
    @State private var completed: Request?
    @State private var limit = 10
    @FocusState private var inputFocused: Bool

    private struct Request: Equatable {
        let query: String
        let kinds: Set<SearchKind>
        let authors: [ReaderAuthor]
        let limit: Int
    }

    var body: some View {
        let request = Request(
            query: query,
            kinds: selected,
            authors: viewModel.starterSnapshot?.authors ?? [],
            limit: limit
        )
        VStack(spacing: 0) {
            searchInput
            filters
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    if SearchText.normalize(query).isEmpty {
                        suggestions
                    } else if completed == request {
                        results
                    } else {
                        ProgressView("מחפש...")
                    }
                }
                .padding(20)
                .frame(maxWidth: 760)
                .frame(maxWidth: .infinity)
            }
            .accessibilityIdentifier("HomeSearchResults")
        }
        .environment(\.layoutDirection, .rightToLeft)
        .onAppear { recent = viewModel.services.preferences.recentSearches.load() }
        .onChange(of: query) { _ in limit = 10 }
        .task(id: request) { await search(request) }
    }

    private var searchInput: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .accessibilityHidden(true)
            TextField("חיפוש בתנ\"ך...", text: $query)
                .submitLabel(.search)
                .focused($inputFocused)
                .accessibilityIdentifier("HomeSearchInput")
                .onSubmit {
                    rememberQuery()
                    inputFocused = false
                }
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .frame(minWidth: 44, minHeight: 44)
                }
                .accessibilityLabel("ניקוי חיפוש")
            }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
        .background(HomeColors.searchSurface, in: RoundedRectangle(cornerRadius: 12))
        .padding(.horizontal, 20)
        .padding(.vertical, 8)
    }

    private var filters: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(SearchKind.allCases, id: \.self) { kind in
                    Button {
                        if selected.contains(kind) {
                            selected.remove(kind)
                        } else {
                            selected.insert(kind)
                        }
                        limit = 10
                    } label: {
                        Label {
                            Text(kind.label).font(AppTypography.font(.subheadline))
                        } icon: {
                            Image(systemName: selected.contains(kind) ? "checkmark.circle.fill" : "circle")
                                .font(.subheadline)
                        }
                        .padding(.horizontal, 10)
                        .frame(minHeight: 44)
                        .background(HomeColors.cardSurface, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(kind.unavailableMessage != nil)
                    .accessibilityHint(kind.unavailableMessage ?? "")
                    .accessibilityAddTraits(selected.contains(kind) ? .isSelected : [])
                }
            }
            .padding(.horizontal, 20)
        }
    }

    @ViewBuilder
    private var suggestions: some View {
        if !recent.isEmpty {
            Text("חיפושים אחרונים").font(AppTypography.font(.headline))
            ForEach(recent, id: \.self) { phrase in
                Button {
                    query = phrase
                    rememberQuery()
                    inputFocused = false
                } label: {
                    Label(phrase, systemImage: "clock")
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }
                .buttonStyle(.plain)
            }
        }
        Text("מסכים מוצעים").font(AppTypography.font(.headline))
        ForEach(SearchService.suggestions) { hit in resultRow(hit) }
    }

    @ViewBuilder
    private var results: some View {
        ForEach(result.hits) { hit in resultRow(hit) }
        if result.hits.isEmpty {
            Text("לא נמצאו תוצאות").font(AppTypography.font(.headline))
        } else if result.hits.count == limit, limit < 50 {
            Button("תוצאות נוספות") { limit = min(limit + 10, 50) }
                .frame(minHeight: 44)
        }
        ForEach(result.notices, id: \.self) { notice in
            Text(notice)
                .font(AppTypography.font(.subheadline))
        }
        if result.scriptureUnavailable {
            Text("חיפוש בפרקים ובפסוקים אינו זמין כרגע")
                .font(AppTypography.font(.subheadline))
        }
    }

    private func resultRow(_ hit: SearchHit) -> some View {
        Button {
            rememberQuery()
            inputFocused = false
            viewModel.openSearchDestination(hit.destination)
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                Text(hit.kind.label)
                    .font(AppTypography.font(.caption, weight: .semibold))
                    .foregroundStyle(HomeColors.blue)
                Text(hit.title).font(AppTypography.font(.headline))
                if !hit.snippet.isEmpty {
                    snippet(hit.snippet)
                        .font(AppTypography.font(.subheadline))
                        .lineLimit(3)
                }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(HomeColors.cardSurface, in: RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("SearchResult-\(hit.id)")
    }

    private func snippet(_ text: String) -> Text {
        let phrase = SearchText.normalize(query)
        guard !phrase.isEmpty else { return Text(text) }
        let terms = [phrase] + phrase.split(separator: " ").map(String.init)
        let match = terms.lazy.compactMap { term in
            text.range(of: term, options: [.caseInsensitive, .diacriticInsensitive])
        }.first
        guard let match else { return Text(text) }
        let lead = text[..<match.lowerBound]
        let context = (lead.count > 40 ? "…" : "") + lead.suffix(40)
        var highlighted = AttributedString(String(text[match]))
        highlighted.font = AppTypography.font(.subheadline, weight: .bold)
        highlighted.foregroundColor = HomeColors.blue
        return Text(
            AttributedString(String(context)) + highlighted + AttributedString(String(text[match.upperBound...])))
    }

    private func rememberQuery() {
        guard !SearchText.normalize(query).isEmpty else { return }
        recent = viewModel.services.preferences.recentSearches.record(query)
    }

    private func search(_ request: Request) async {
        guard !SearchText.normalize(request.query).isEmpty else {
            completed = nil
            return
        }
        do {
            try await Task.sleep(nanoseconds: 250_000_000)
            let response = try await viewModel.services.searchService.search(
                request.query,
                kinds: request.kinds,
                authors: request.authors,
                todayDateNumber: viewModel.services.hebrewClock.todayDateNumber(),
                limit: request.limit
            )
            try Task.checkCancellation()
            result = response
            completed = request
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled else { return }
            result = SearchResponse()
            result.scriptureUnavailable = true
            completed = request
        }
    }
}
