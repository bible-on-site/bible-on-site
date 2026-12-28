import Foundation
import TanahPlatform

public struct BookmarkEntry: Equatable, Sendable {
    public let perekID: Int
    public let customName: String
}

public struct BookmarkRow: Identifiable, Equatable, Sendable {
    public let perekID: Int
    public let source: String
    public let customName: String

    public var id: Int { perekID }
    public var hasCustomName: Bool { !customName.isEmpty }
    public var displayTitle: String { hasCustomName ? customName : source }
}

public struct BookmarksStore: Sendable {
    public static let key = "Bookmarks.v1"
    private let store: any KeyValuePreferenceStoring

    public init(store: any KeyValuePreferenceStoring) {
        self.store = store
    }

    public func load() -> [BookmarkEntry] {
        loadNames().sorted { $0.key < $1.key }.map {
            BookmarkEntry(perekID: $0.key, customName: $0.value)
        }
    }

    public func isBookmarked(_ perekID: Int) -> Bool {
        loadNames()[perekID] != nil
    }

    @discardableResult
    public func toggleBookmark(_ perekID: Int) -> Bool {
        guard (1...929).contains(perekID) else { return false }
        var names = loadNames()
        let added = names.removeValue(forKey: perekID) == nil
        if added { names[perekID] = "" }
        save(names)
        return added
    }

    public func renameBookmark(_ perekID: Int, customName: String) {
        var names = loadNames()
        guard names[perekID] != nil else { return }
        names[perekID] = customName.trimmingCharacters(in: .whitespacesAndNewlines)
        save(names)
    }

    public func deleteBookmark(_ perekID: Int) {
        var names = loadNames()
        guard names.removeValue(forKey: perekID) != nil else { return }
        save(names)
    }

    private func loadNames() -> [Int: String] {
        guard let raw = store.stringIfPresent(forKey: Self.key),
            let names = try? JSONDecoder().decode([Int: String].self, from: Data(raw.utf8))
        else { return [:] }
        return names.filter { (1...929).contains($0.key) }
            .mapValues { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
    }

    private func save(_ names: [Int: String]) {
        if let data = try? JSONEncoder().encode(names), let text = String(bytes: data, encoding: .utf8) {
            store.setString(text, forKey: Self.key)
        }
    }
}
