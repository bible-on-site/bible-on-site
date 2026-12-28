import CryptoKit
import Foundation

#if canImport(Darwin)
import Darwin
#elseif canImport(Glibc)
import Glibc
#endif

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

func writeStandardErrorDiagnostic(_ diagnostic: String) {
    // stderr is a best-effort diagnostic sink; there is no remaining reporting
    // path when the process closes it.
    try? FileHandle.standardError.write(contentsOf: Data(diagnostic.utf8))
}

private func closeFileHandle(_ handle: FileHandle, path: String) {
    do {
        try handle.close()
    } catch {
        let diagnostic = "Failed to close packaged database file '\(path)': \(error.localizedDescription)\n"
        writeStandardErrorDiagnostic(diagnostic)
    }
}

/// Publish only completed files. The temporary file and destination live in
/// the same directory, so the final POSIX rename atomically replaces any prior
/// copy without an intermediate missing-file window.
public enum AtomicFileReplacement {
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

    public static func write(_ data: Data, to destination: URL) throws {
        try replaceFile(at: destination) { temporary in
            try data.write(to: temporary, options: .withoutOverwriting)
        }
    }

    private static func replaceFile(
        at destination: URL,
        write: (URL) throws -> Void
    ) throws {
        let directory = destination.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let temporary = directory.appendingPathComponent(
            ".\(destination.lastPathComponent).\(UUID().uuidString.replacingOccurrences(of: "-", with: "")).tmp",
            isDirectory: false
        )
        do {
            try write(temporary)
            try renameAtomically(temporary, to: destination)
        } catch {
            removeIncompleteTemporaryFile(temporary)
            throw error
        }
    }

    private static func removeIncompleteTemporaryFile(_ temporary: URL) {
        guard FileManager.default.fileExists(atPath: temporary.path) else {
            return
        }
        do {
            try FileManager.default.removeItem(at: temporary)
        } catch {
            let diagnostic =
                "Atomic publication cleanup failed for '\(temporary.path)': " + "\(error.localizedDescription)\n"
            writeStandardErrorDiagnostic(diagnostic)
        }
    }

    private static func renameAtomically(_ source: URL, to destination: URL) throws {
        let result = source.path.withCString { sourcePath in
            destination.path.withCString { destinationPath in
                rename(sourcePath, destinationPath)
            }
        }
        guard result == 0 else {
            throw NSError(
                domain: NSPOSIXErrorDomain,
                code: Int(errno),
                userInfo: [NSLocalizedDescriptionKey: "Failed to publish \(destination.lastPathComponent) atomically"]
            )
        }
    }
}
