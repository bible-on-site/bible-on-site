/// Copy and share payloads for scripture selected in the perek reader.
public enum ScriptureShare {
    public static let siteOrigin = "https://תנך.co.il"

    /// A selection covering the whole perek is the perek share and carries no anchor.
    public static func perekURL(perekID: Int, selected: Set<Int>, pasukCount: Int) -> String {
        let url = "\(siteOrigin)/929/\(perekID)"
        guard let first = selected.min() else { return url }
        let coversWholePerek = selected.count == pasukCount && first == 1 && selected.max() == pasukCount
        return coversWholePerek ? url : "\(url)#pasuk-\(first)"
    }

    /// The selected pesukim in ascending order, as displayed under `preferences`.
    public static func copyText(
        source: String,
        perekID: Int,
        pesukim: [PerekPasuk],
        selected: Set<Int>,
        preferences: ShellPreferenceSnapshot
    ) -> String? {
        let lines =
            pesukim
            .filter { selected.contains($0.number) }
            .sorted { $0.number < $1.number }
            .map { pasuk in
                let text = pasuk.displayText(preferences: preferences, perekID: perekID)
                return "\(HebrewNumerals.letters(for: pasuk.number)). \(text)"
            }
        return lines.isEmpty ? nil : "\(source)\n\n\(lines.joined(separator: "\n"))"
    }

    public static func sharedText(
        source: String,
        perekID: Int,
        pesukim: [PerekPasuk],
        selected: Set<Int>,
        preferences: ShellPreferenceSnapshot
    ) -> String? {
        copyText(
            source: source, perekID: perekID, pesukim: pesukim, selected: selected, preferences: preferences
        ).map { "\($0)\n\(perekURL(perekID: perekID, selected: selected, pasukCount: pesukim.count))" }
    }
}
