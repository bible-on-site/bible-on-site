import Foundation

#if SWIFT_PACKAGE
import TanahCore
#else
import TanahPlatform
#endif

final class DiagnosticWriteRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var storage = [String]()

    func write(severity: DiagnosticSeverity, tag: String, message: String) {
        lock.lock()
        storage.append("\(severity)|\(tag)|\(message)")
        lock.unlock()
    }

    func writes() -> [String] {
        lock.lock()
        defer {
            lock.unlock()
        }
        return storage
    }

    func logger() -> DiagnosticLogger {
        DiagnosticLogger { severity, tag, message in
            self.write(severity: severity, tag: tag, message: message)
        }
    }
}
