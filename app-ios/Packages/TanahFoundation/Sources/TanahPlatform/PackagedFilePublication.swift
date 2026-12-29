import CryptoKit
import Foundation

func sha256Hex(contentsOf url: URL) throws -> String {
    let input = try FileHandle(forReadingFrom: url)
    defer {
        closeFileHandle(input, path: url.path)
    }

    var hasher = SHA256()
    while true {
        let chunk = try input.read(upToCount: 1024 * 1024) ?? Data()
        if chunk.isEmpty {
            break
        }
        hasher.update(data: chunk)
    }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
}

private func closeFileHandle(_ handle: FileHandle, path: String) {
    do {
        try handle.close()
    } catch {
        let diagnostic = "Failed to close packaged database file '\(path)': \(error.localizedDescription)\n"
        writeStandardErrorDiagnostic(diagnostic)
    }
}

extension AtomicFileReplacement {
    static func copyItem(at source: URL, to destination: URL, expectedSha256Hex: String? = nil) throws {
        try replaceFile(at: destination) { temporary in
            try Data().write(to: temporary, options: .withoutOverwriting)
            let input = try FileHandle(forReadingFrom: source)
            let output = try FileHandle(forWritingTo: temporary)
            defer {
                closeFileHandle(input, path: source.path)
                closeFileHandle(output, path: temporary.path)
            }

            while true {
                let chunk = try input.read(upToCount: 1024 * 1024) ?? Data()
                if chunk.isEmpty {
                    break
                }
                try output.write(contentsOf: chunk)
            }
            try output.synchronize()
            if let expectedSha256Hex,
                try sha256Hex(contentsOf: temporary) != expectedSha256Hex
            {
                throw NSError(
                    domain: "TanahFoundation.BundledSQLiteDatabase",
                    code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "Packaged database changed while being copied"]
                )
            }
        }
    }

}
