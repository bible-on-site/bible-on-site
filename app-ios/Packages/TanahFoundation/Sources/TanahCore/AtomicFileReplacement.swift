import Foundation

#if canImport(Darwin)
import Darwin
#elseif canImport(Glibc)
import Glibc
#endif

package func writeStandardErrorDiagnostic(_ diagnostic: String) {
    // stderr is a best-effort diagnostic sink; there is no remaining reporting
    // path when the process closes it.
    try? FileHandle.standardError.write(contentsOf: Data(diagnostic.utf8))
}

/// Publish only completed files. The temporary file and destination live in
/// the same directory, so the final POSIX rename atomically replaces any prior
/// copy without an intermediate missing-file window.
public enum AtomicFileReplacement {
    public static func write(_ data: Data, to destination: URL) throws {
        try replaceFile(at: destination) { temporary in
            try data.write(to: temporary, options: .withoutOverwriting)
        }
    }

    package static func replaceFile(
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
