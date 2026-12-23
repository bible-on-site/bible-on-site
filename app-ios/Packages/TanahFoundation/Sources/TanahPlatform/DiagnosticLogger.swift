import Foundation

/// Platform-neutral output edge for structured diagnostic events.
public typealias DiagnosticLogSink = @Sendable (DiagnosticSeverity, String, String) -> Void

/// Host-testable logging and crash-free degradation boundary.
///
/// `captureIODegradation` is for blocking platform input/output edges where the
/// MAUI app deliberately converts failure into a reduced feature state. It is
/// not a general error-hiding mechanism: successful values flow through
/// unchanged, cancellation and non-I/O failures propagate, and fallback
/// behavior stays in the caller.
public struct DiagnosticLogger: Sendable {
    /// Stable native-rewrite log tag for platform edges that support tags.
    public static let logTag = "TanahNative"

    /// Logger used by host-testable contracts until a runtime edge is wired.
    public static let noOp = DiagnosticLogger { _, _, _ in }

    private let sink: DiagnosticLogSink

    public init(sink: @escaping DiagnosticLogSink) {
        self.sink = sink
    }

    /// Emits `event` through the platform output edge.
    public func log(event: DiagnosticEvent) {
        sink(event.severity, Self.logTag, event.logMessage)
    }

    /// Runs `operation` and degrades to `fallback` only for a recognized
    /// blocking platform file-I/O failure. Cancellation, programming errors,
    /// and non-I/O failures propagate unchanged. The logged diagnostic contains
    /// the error type, never its message.
    public func captureIODegradation<Value>(
        component: String,
        action: String,
        detail: String,
        fallback: () -> Value,
        operation: () throws -> Value
    ) throws -> Value {
        do {
            return try operation()
        } catch let error as CancellationError {
            throw error
        } catch {
            guard Self.isPlatformIOError(error) else {
                throw error
            }
            log(
                event: try DiagnosticEvent.forError(
                    severity: .warning,
                    component: component,
                    action: action,
                    detail: detail,
                    error: error
                ))
            return fallback()
        }
    }

    private static func isPlatformIOError(_ error: Error) -> Bool {
        // POSIX failures can arrive either as typed POSIXError values or in
        // the stable NSError domain; recognize both representations.
        if error is POSIXError {
            return true
        }
        let nsError = error as NSError
        if nsError.domain == NSPOSIXErrorDomain {
            return true
        }
        guard nsError.domain == NSCocoaErrorDomain else {
            return false
        }
        return cocoaFileIOErrorCodes.contains(nsError.code)
    }

    private static let cocoaFileIOErrorCodes: Set<Int> = [
        CocoaError.Code.fileNoSuchFile.rawValue,
        CocoaError.Code.fileLocking.rawValue,
        CocoaError.Code.fileReadUnknown.rawValue,
        CocoaError.Code.fileReadNoPermission.rawValue,
        CocoaError.Code.fileReadInvalidFileName.rawValue,
        CocoaError.Code.fileReadCorruptFile.rawValue,
        CocoaError.Code.fileReadNoSuchFile.rawValue,
        CocoaError.Code.fileReadInapplicableStringEncoding.rawValue,
        CocoaError.Code.fileReadUnsupportedScheme.rawValue,
        CocoaError.Code.fileReadTooLarge.rawValue,
        CocoaError.Code.fileReadUnknownStringEncoding.rawValue,
        CocoaError.Code.fileWriteUnknown.rawValue,
        CocoaError.Code.fileWriteNoPermission.rawValue,
        CocoaError.Code.fileWriteInvalidFileName.rawValue,
        CocoaError.Code.fileWriteFileExists.rawValue,
        CocoaError.Code.fileWriteInapplicableStringEncoding.rawValue,
        CocoaError.Code.fileWriteUnsupportedScheme.rawValue,
        CocoaError.Code.fileWriteOutOfSpace.rawValue,
        CocoaError.Code.fileWriteVolumeReadOnly.rawValue
    ]
}
