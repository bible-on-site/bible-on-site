public enum ReadingAliyahSelection {
    public static let allCustoms = "all"
    public static let namedCustoms = ["חב\"ד", "עדות המזרח", "אשכנז"]

    public static func normalizedCustom(_ value: String?) -> String {
        guard let value, namedCustoms.contains(value) else { return allCustoms }
        return value
    }

    public static func visibleLayers(_ layers: [AliyahLayer], custom: String?) -> [AliyahLayer] {
        let custom = normalizedCustom(custom)
        guard custom != allCustoms else { return layers }
        let substituted = Set(layers.filter { $0.customID == custom }.map(\.key))
        return layers.filter { layer in
            layer.customID == custom || (layer.customID == nil && !substituted.contains(layer.key))
        }
    }
}

struct AliyahMarkerAddress: Hashable {
    let perekID: Int
    let pasuk: Int
}

private struct AliyahMarkerPart: Equatable {
    struct Kind: Equatable {
        let label: String
        let role: String
    }

    let kind: Kind
    let layerKey: AliyahLayer.Key
    let tag: String
    let isVariant: Bool
}

enum AliyahMarkers {
    static func byAddress(layers: [AliyahLayer], custom: String?) -> [AliyahMarkerAddress: [String]] {
        var parts: [AliyahMarkerAddress: [AliyahMarkerPart]] = [:]
        for layer in ReadingAliyahSelection.visibleLayers(layers, custom: custom) {
            let layerTag = tag(for: layer)
            for boundary in layer.boundaries {
                let address = AliyahMarkerAddress(perekID: boundary.start.perekID, pasuk: boundary.start.pasuk)
                parts[address, default: []].append(
                    AliyahMarkerPart(
                        kind: .init(label: boundary.label, role: boundary.role),
                        layerKey: layer.key, tag: layerTag, isVariant: layer.customID != nil
                    )
                )
            }
        }
        return parts.mapValues(mergedTexts)
    }

    private static func tag(for layer: AliyahLayer) -> String {
        var parts: [String] = []
        if let custom = layer.customID {
            parts.append(custom.hasPrefix("alt-") ? "חלוקה אחרת" : "מנהג \(custom)")
        }
        if let joinedReading = layer.joinedReadingLabel {
            if let applicability = layer.applicability, !applicability.isEmpty {
                parts.append("\(joinedReading) (\(applicability))")
            } else {
                parts.append(joinedReading)
            }
        }
        parts.append(layer.schemeLabel)
        return parts.joined(separator: " · ")
    }

    private static func mergedTexts(_ parts: [AliyahMarkerPart]) -> [String] {
        var kinds: [AliyahMarkerPart.Kind] = []
        var texts: [String] = []
        for part in parts where !kinds.contains(part.kind) {
            kinds.append(part.kind)
            let related = parts.filter { $0.kind == part.kind }
            let baseKeys = Set(related.filter { !$0.isVariant }.map(\.layerKey))
            var seen = Set<String>()
            let tags = related.filter { !$0.isVariant || !baseKeys.contains($0.layerKey) }
                .map(\.tag)
                .filter { seen.insert($0).inserted }
            let text = "\(part.kind.label) · \(tags.joined(separator: " + "))"
            if !texts.contains(text) { texts.append(text) }
        }
        return texts
    }
}
