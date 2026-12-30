import AVFoundation
import CryptoKit
import Foundation
import TanahPlatform

public actor BundledRecitationTracks {
    private let bundle: Bundle
    private var catalog: RecitationExtensionCatalog?
    private var database: SQLiteDatabase?

    public init(bundle: Bundle = .main) {
        self.bundle = bundle
    }

    func playbackURL(for track: RecitationTrack) async throws -> URL {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else {
            return track.audioUrl
        }
        let directory = support.appendingPathComponent("extensions/recitation", isDirectory: true)
        if let variant = track.playback {
            let url = directory.appendingPathComponent(track.playbackFileName)
            if try matchesDigest(of: url, expected: variant.sha256), try await AVURLAsset(url: url).load(.isPlayable) {
                return url
            }
        }
        let original = directory.appendingPathComponent("\(track.audioSha256).mp3")
        return try matchesDigest(of: original, expected: track.audioSha256) ? original : track.audioUrl
    }

    private func matchesDigest(of url: URL, expected: String) throws -> Bool {
        guard FileManager.default.fileExists(atPath: url.path) else { return false }
        let file = try FileHandle(forReadingFrom: url)
        defer { file.closeFile() }
        var hash = SHA256()
        while let data = try file.read(upToCount: 1_048_576), !data.isEmpty {
            try Task.checkCancellation()
            hash.update(data: data)
        }
        return hash.finalize().map { String(format: "%02x", $0) }.joined() == expected
    }

    public func track(perekID: Int, pesukim: [SegmentedPerekPasuk]) async throws -> RecitationTrack? {
        if let url = bundle.url(forResource: "recitation-catalog", withExtension: "json") {
            if catalog == nil {
                let decoded = try JSONDecoder().decode(RecitationExtensionCatalog.self, from: Data(contentsOf: url))
                try decoded.validate()
                catalog = decoded
            }
            return catalog?.package.tracks.first { $0.perekId == perekID }
        }
        if database == nil, let url = bundle.url(forResource: "recitation", withExtension: "sqlite") {
            database = try SQLiteDatabase(path: url)
        }
        guard let database else { return nil }
        let parameter = [SQLiteValue.integer(Int64(perekID))]
        guard
            let row = try await database.query(
                "SELECT audio_url, audio_sha256, text_sha256, duration_ms, alignment_status "
                    + "FROM recitation_track WHERE perek_id = ?",
                parameters: parameter
            ).first
        else { return nil }
        guard case .text(let path) = row["audio_url"], let url = URL(string: path),
            case .text(let audioHash) = row["audio_sha256"], case .text(let textHash) = row["text_sha256"],
            case .integer(let duration) = row["duration_ms"], case .text(let alignment) = row["alignment_status"]
        else { throw RecitationValidationError.invalidMetadata }

        var words: [RecitationWord] = []
        if alignment == "ready" {
            let canonical = RecitationWord.canonicalWords(pesukim)
            guard RecitationWord.textHash(canonical) == textHash else { throw RecitationValidationError.textMismatch }
            let intervals = try await database.query(
                "SELECT pasuk, segment, start_ms, end_ms FROM recitation_word "
                    + "WHERE perek_id = ? ORDER BY pasuk, segment",
                parameters: parameter
            )
            guard canonical.count == intervals.count else { throw RecitationValidationError.invalidAlignment }
            words = try zip(canonical, intervals).map { word, interval in
                guard interval["pasuk"] == .integer(Int64(word.pasuk)),
                    interval["segment"] == .integer(Int64(word.segment)),
                    case .integer(let start) = interval["start_ms"], case .integer(let end) = interval["end_ms"]
                else { throw RecitationValidationError.invalidAlignment }
                var word = word
                word.startMs = Double(start)
                word.endMs = Double(end)
                return word
            }
        }
        return RecitationTrack(
            perekId: perekID, audioUrl: url, audioSha256: audioHash, textSha256: textHash,
            durationMs: Double(duration), alignmentStatus: alignment, words: words
        )
    }
}
