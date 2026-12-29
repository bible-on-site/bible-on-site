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
        guard mode != .meshulav, isPassagePerek(perekID),
            let variant = segments["\(perekID):\(pasuk):\(segmentIndex)"]
        else {
            return canonical
        }
        return mode == .tachton ? variant.tachton : variant.elyon
    }
}

struct PasukDisplayText: Equatable, Sendable {
    let canonical: String
    private let tachton: String?
    private let elyon: String?

    init(canonical: String) {
        self.canonical = canonical
        tachton = nil
        elyon = nil
    }

    init(perekID: Int, render: (TaamimMode) -> String) {
        canonical = render(.meshulav)
        if TaamimVariants.isPassagePerek(perekID) {
            tachton = render(.tachton)
            elyon = render(.elyon)
        } else {
            tachton = nil
            elyon = nil
        }
    }

    func formatted(preferences: ShellPreferenceSnapshot, verse: (perekID: Int, pasukNumber: Int)?) -> String {
        let text: String
        switch TaamimMode(rawValue: preferences.taamimMode) ?? .meshulav {
        case .meshulav: text = canonical
        case .tachton: text = tachton ?? canonical
        case .elyon: text = elyon ?? canonical
        }
        return DivineNameMasking.maskText(text, enabled: preferences.divineNameMaskingEnabled, verse: verse)
    }
}
