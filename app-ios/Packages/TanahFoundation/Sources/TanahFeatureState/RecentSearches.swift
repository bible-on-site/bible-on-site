import Foundation
import TanahPlatform

public struct RecentSearches: Sendable {
    public static let key = "RecentSearches.v1"
    private let store: any KeyValuePreferenceStoring

    public init(store: any KeyValuePreferenceStoring) {
        self.store = store
    }

    public func load() -> [String] {
        guard let value = store.stringIfPresent(forKey: Self.key),
            let entries = try? JSONDecoder().decode([String].self, from: Data(value.utf8))
        else { return [] }
        return cleaned(entries)
    }

    @discardableResult
    public func record(_ phrase: String) -> [String] {
        let entries = cleaned([phrase] + load())
        if let data = try? JSONEncoder().encode(entries), let text = String(data: data, encoding: .utf8) {
            store.setString(text, forKey: Self.key)
        }
        return entries
    }

    private func cleaned(_ entries: [String]) -> [String] {
        var seen: Set<String> = []
        var result: [String] = []
        for entry in entries {
            let trimmed = entry.trimmingCharacters(in: .whitespacesAndNewlines)
            let bounded = String(trimmed.prefix(512)).trimmingCharacters(in: .whitespacesAndNewlines)
            let key = SearchText.normalize(bounded)
            guard !key.isEmpty, seen.insert(key).inserted else { continue }
            result.append(bounded)
            if result.count == 20 { break }
        }
        return result
    }
}
