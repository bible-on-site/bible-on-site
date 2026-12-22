import Foundation
#if canImport(OSLog)
import OSLog
#endif

/// Apple runtime edge for structured diagnostics.
public enum ApplePlatformDiagnostics {
    /// Development application subsystem used until the production cutover.
    public static let subsystem = "com.tanah.daily929.dev"
    /// Stable category for native-scaffold contract diagnostics.
    public static let category = "native"

    /**
     * Creates a logger backed by Apple's unified logging system when available.
     * Non-Apple validation platforms do not emulate the runtime edge.
     */
    public static func makeLogger() -> DiagnosticLogger {
        #if canImport(OSLog)
        let logger = Logger(subsystem: subsystem, category: category)
        return DiagnosticLogger { severity, tag, message in
            let line = "\(tag) \(message)"
            switch severity {
            case .info:
                logger.info("\(line, privacy: .public)")
            case .warning:
                logger.warning("\(line, privacy: .public)")
            case .error:
                logger.error("\(line, privacy: .public)")
            }
        }
        #else
        return .noOp
        #endif
    }
}
