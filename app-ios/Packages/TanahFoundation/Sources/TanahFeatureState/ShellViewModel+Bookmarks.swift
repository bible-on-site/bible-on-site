struct ShellBookmarkState {
    var entries: [BookmarkEntry]
    var catalog: PerekCatalog?
}

extension ShellViewModel {
    public var bookmarkRows: [BookmarkRow] {
        bookmarkState.entries.map { entry in
            BookmarkRow(
                perekID: entry.perekID,
                source: bookmarkState.catalog?.perek(entry.perekID)?.source ?? "פרק \(entry.perekID)",
                customName: entry.customName
            )
        }
    }

    public func loadBookmarkSources() async {
        guard bookmarkState.catalog == nil, !bookmarkState.entries.isEmpty else { return }
        bookmarkState.catalog = try? await services.catalogService.loadCatalog(
            todayDateNumber: services.hebrewClock.todayDateNumber()
        )
    }

    public func isBookmarked(_ perekID: Int) -> Bool {
        bookmarkState.entries.contains { $0.perekID == perekID }
    }

    @discardableResult
    public func toggleBookmark(_ perekID: Int) -> Bool {
        let store = services.preferences.bookmarks
        let added = store.toggleBookmark(perekID)
        bookmarkState.entries = store.load()
        return added
    }

    public func renameBookmark(_ perekID: Int, customName: String) {
        let store = services.preferences.bookmarks
        store.renameBookmark(perekID, customName: customName)
        bookmarkState.entries = store.load()
    }

    public func deleteBookmark(_ perekID: Int) {
        let store = services.preferences.bookmarks
        store.deleteBookmark(perekID)
        bookmarkState.entries = store.load()
    }
}
