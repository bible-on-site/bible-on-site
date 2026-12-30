import Foundation
import TanahCore

#if canImport(OSLog)
import OSLog
#endif

public enum TaamimMode: Int, Sendable {
    case meshulav = 0
    case tachton = 1
    case elyon = 2
}

public enum TaamimVariants {
    private struct Mapping: Decodable {
        let passages: [Passage]
    }

    private struct Passage: Decodable {
        let perekId: Int
        let segments: [VariantSegment]
    }

    private struct VariantSegment: Decodable {
        let coordinate: String
        let tachton: String
        let elyon: String
    }

    private static let segments: [String: VariantSegment] = {
        do {
            guard let url = Bundle.module.url(forResource: "aseret-hadibrot", withExtension: "json") else {
                throw CocoaError(.fileNoSuchFile)
            }
            let mapping = try JSONDecoder().decode(Mapping.self, from: Data(contentsOf: url))
            var segments: [String: VariantSegment] = [:]
            for passage in mapping.passages {
                for segment in passage.segments {
                    segments["\(passage.perekId):\(segment.coordinate)"] = segment
                }
            }
            return segments
        } catch {
            #if canImport(OSLog)
            Logger(subsystem: "TanahDaily929", category: "TaamimVariants")
                .error("Unable to load Taamim variants: \(error.localizedDescription, privacy: .public)")
            #else
            writeStandardErrorDiagnostic("Unable to load Taamim variants: \(error.localizedDescription)\n")
            #endif
            return [:]
        }
    }()

    public static func isPassagePerek(_ perekID: Int) -> Bool {
        perekID == 70 || perekID == 158
    }

    public static func displayValue(
        perekID: Int,
        pasuk: Int,
        segmentIndex: Int,
        canonical: String,
        mode: TaamimMode
    ) -> String {
        reading(perekID: perekID, pasuk: pasuk, segmentIndex: segmentIndex, canonical: canonical, mode: mode).text
    }

    static func reading(
        perekID: Int, pasuk: Int, segmentIndex: Int, canonical: String, mode: TaamimMode, qri: Bool = true
    ) -> NiqqudReading {
        if mode != .meshulav, isPassagePerek(perekID),
            let variant = segments["\(perekID):\(pasuk):\(segmentIndex)"]
        {
            return NiqqudReading(mode == .tachton ? variant.tachton : variant.elyon)
        }
        guard qri else { return NiqqudReading(canonical) }
        return NiqqudReading.at(perekID: perekID, pasuk: pasuk, segment: segmentIndex, canonical: canonical)
    }
}

struct PasukDisplayText: Equatable, Sendable {
    let combined: NiqqudReading
    var canonical: String { combined.text }
    private let tachton: NiqqudReading?
    private let elyon: NiqqudReading?

    init(canonical: String) {
        combined = NiqqudReading(canonical)
        tachton = nil
        elyon = nil
    }

    init(perekID: Int, render: (TaamimMode) -> NiqqudReading) {
        combined = render(.meshulav)
        if TaamimVariants.isPassagePerek(perekID) {
            tachton = render(.tachton)
            elyon = render(.elyon)
        } else {
            tachton = nil
            elyon = nil
        }
    }

    func formatted(
        preferences: ShellPreferenceSnapshot, verse: (perekID: Int, pasukNumber: Int)?
    ) -> NiqqudReading {
        let reading: NiqqudReading
        switch TaamimMode(rawValue: preferences.taamimMode) ?? .meshulav {
        case .meshulav: reading = combined
        case .tachton: reading = tachton ?? combined
        case .elyon: reading = elyon ?? combined
        }
        return reading.masked(enabled: preferences.divineNameMaskingEnabled, verse: verse)
    }
}
