import Foundation

#if canImport(CryptoKit)
import CryptoKit
#endif

public enum RecitationValidationError: Error {
    case invalidMetadata
    case invalidAlignment
    case textMismatch
}

public struct RecitationWord: Codable, Equatable, Sendable {
    public let pasuk: Int
    public let segment: Int
    public let text: String
    public var startMs: Double?
    public var endMs: Double?

    public init(pasuk: Int, segment: Int, text: String, startMs: Double?, endMs: Double?) {
        self.pasuk = pasuk
        self.segment = segment
        self.text = text
        self.startMs = startMs
        self.endMs = endMs
    }

    static func canonicalWords(_ pesukim: [SegmentedPerekPasuk]) -> [Self] {
        pesukim.flatMap { pasuk in
            pasuk.segments.enumerated().compactMap { index, segment in
                guard segment.type == .qri,
                    segment.value.unicodeScalars.contains(where: { (0x05D0...0x05EA).contains($0.value) })
                else { return nil }
                return Self(pasuk: pasuk.number, segment: index + 1, text: segment.value, startMs: nil, endMs: nil)
            }
        }
    }

    #if canImport(CryptoKit)
    static func textHash(_ words: [Self]) -> String {
        let stream = words.map { "\($0.pasuk):\($0.segment):\($0.text)" }.joined(separator: "\n")
        return SHA256.hash(data: Data(stream.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    func hasSameText(as word: Self) -> Bool {
        pasuk == word.pasuk && segment == word.segment && text.utf8.elementsEqual(word.text.utf8)
    }
    #endif
}

public struct RecitationPlaybackVariant: Codable, Equatable, Sendable {
    public let format: String
    public let sha256: String
    public let sizeBytes: Int64
    public let bitrate: Int
    public let sourceSha256: String
}

public struct RecitationTrack: Codable, Equatable, Sendable {
    public let perekId: Int
    public let audioUrl: URL
    public let audioSha256: String
    public let textSha256: String
    public let durationMs: Double
    public let alignmentStatus: String
    public let words: [RecitationWord]
    public var playback: RecitationPlaybackVariant?

    public static let mismatchHint = "ההקלטה אינה תואמת לטקסט המותקן"

    public var playbackFileName: String {
        playback.map { "\($0.sha256).ogg" } ?? "\(audioSha256).mp3"
    }

    #if canImport(CryptoKit)
    public func matches(pesukim: [SegmentedPerekPasuk]) -> Bool {
        let canonical = RecitationWord.canonicalWords(pesukim)
        return RecitationWord.textHash(canonical) == textSha256
            && (alignmentStatus != "ready" || canonical.elementsEqual(words, by: { $0.hasSameText(as: $1) }))
    }

    public func validate() throws {
        try validate(textHash: RecitationWord.textHash)
    }
    #endif

    func validate(textHash: ([RecitationWord]) -> String) throws {
        try validateMetadata()
        if alignmentStatus != "ready" {
            guard words.isEmpty else { throw RecitationValidationError.invalidAlignment }
            return
        }
        guard !words.isEmpty, textHash(words) == textSha256 else {
            throw RecitationValidationError.invalidAlignment
        }
        var previous = (0, 0)
        var previousEnd = 0.0
        for word in words {
            guard word.pasuk > 0, word.segment > 0, (word.pasuk, word.segment) > previous,
                !word.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                let start = word.startMs, let end = word.endMs,
                start >= previousEnd, end > start, end <= durationMs
            else { throw RecitationValidationError.invalidAlignment }
            previous = (word.pasuk, word.segment)
            previousEnd = end
        }
    }

    private func validateMetadata() throws {
        let url = URLComponents(url: audioUrl, resolvingAgainstBaseURL: false)
        let path = url?.percentEncodedPath ?? ""
        let file = "\(perekId)_record.mp3"
        guard (1...929).contains(perekId), ["http", "https"].contains(url?.scheme?.lowercased() ?? ""),
            url?.host?.isEmpty == false, url?.user == nil, url?.password == nil, url?.query == nil,
            url?.fragment == nil,
            path.hasSuffix("/recordings/\(file)") || path.hasSuffix("/recordings/corrected/\(audioSha256)/\(file)"),
            isRecitationHash(audioSha256), isRecitationHash(textSha256), durationMs.isFinite, durationMs > 0,
            ["ready", "pending", "needs_review"].contains(alignmentStatus)
        else { throw RecitationValidationError.invalidMetadata }
        if let playback {
            guard playback.format == "ogg-opus", isRecitationHash(playback.sha256), playback.bitrate == 24000,
                playback.sizeBytes > 0, playback.sourceSha256 == audioSha256
            else { throw RecitationValidationError.invalidMetadata }
        }
    }
}

public struct RecitationBookPack: Codable, Equatable, Sendable {
    public let seferId: Int
    public let sha256: String
    public let sizeBytes: Int64
    public let perekIds: [Int]

    public var packName: String { "recitation-\(seferId)" }
    public var fileName: String { "\(packName).zip" }
}

public struct RecitationExtensionCatalog: Codable, Equatable, Sendable {
    public struct Package: Codable, Equatable, Sendable {
        public let version: Int
        public let tracks: [RecitationTrack]
    }

    public static let fileName = "recitation-catalog.json"
    public let version: Int
    public let package: Package
    public let books: [RecitationBookPack]

    #if canImport(CryptoKit)
    public func validate() throws {
        try validate(textHash: RecitationWord.textHash)
    }
    #endif

    func validate(textHash: ([RecitationWord]) -> String) throws {
        let ids = package.tracks.map(\.perekId)
        let covered = books.flatMap(\.perekIds)
        guard version == 1, package.version == 1, !ids.isEmpty, !books.isEmpty,
            Set(ids).count == ids.count, Set(books.map(\.seferId)).count == books.count,
            ids.sorted() == covered.sorted(),
            books.allSatisfy({
                (1...39).contains($0.seferId) && (1...512_000_000).contains($0.sizeBytes)
                    && isRecitationHash($0.sha256) && !$0.perekIds.isEmpty
            })
        else { throw RecitationValidationError.invalidMetadata }
        for track in package.tracks { try track.validate(textHash: textHash) }
    }
}

private func isRecitationHash(_ value: String) -> Bool {
    value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
}
