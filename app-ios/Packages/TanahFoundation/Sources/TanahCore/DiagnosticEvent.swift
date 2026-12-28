import Foundation

/// Severity passed through to the platform logging edge.
public enum DiagnosticSeverity: Equatable, Sendable {
    /// Routine lifecycle or migration evidence useful while debugging.
    case info
    /// A feature degraded without blocking startup or reading.
    case warning
    /// A boundary failed in a way that requires investigation.
    case error
}

/// Validation failure for structured diagnostic input.
public enum DiagnosticEventValidationError: Error, Equatable, Sendable {
    case invalidComponentToken
    case invalidActionToken
    case invalidDetailToken
    case invalidSubjectToken
}

/// Structured low-cardinality diagnostic event.
///
/// Token fields deliberately reject prose, whitespace, paths, Hebrew user
/// content, and arbitrary runtime values. Error messages are never part of the
/// event because they can contain paths, server input, or credential material.
public struct DiagnosticEvent: Equatable, Sendable {
    /// Severity passed through to the platform logging edge.
    public let severity: DiagnosticSeverity
    /// Stable lowercase machine token identifying the owning boundary.
    public let component: String
    /// Stable lowercase machine token identifying the attempted operation.
    public let action: String
    /// Stable lowercase machine token classifying the outcome or degradation.
    public let detail: String
    /// Optional lowercase machine token identifying the entity operated on.
    public let subject: String?
    /// Sanitized error type, without its message.
    public let errorType: String?

    package init(
        severity: DiagnosticSeverity,
        component: String,
        action: String,
        detail: String,
        subject: String?,
        errorType: String?
    ) {
        self.severity = severity
        self.component = component
        self.action = action
        self.detail = detail
        self.subject = subject
        self.errorType = errorType
    }

    /// Formats the stable single-line message passed to platform logging.
    public var logMessage: String {
        var message = "\(component).\(action)"
        if let subject {
            message += " subject=\(subject)"
        }
        message += " detail=\(detail)"
        if let errorType {
            message += " errorType=\(errorType)"
        }
        return message
    }

    /// Returns whether `value` is a bounded lowercase ASCII machine token.
    public static func isMachineToken(_ value: String) -> Bool {
        let bytes = Array(value.utf8)
        guard let first = bytes.first,
            bytes.count <= 96,
            isLowercaseASCIIAlphanumeric(first)
        else {
            return false
        }
        return bytes.allSatisfy { byte in
            isLowercaseASCIIAlphanumeric(byte) || isMachineTokenSeparator(byte)
        }
    }
}

extension DiagnosticEvent {
    /// Creates an event without optional context after validating its machine tokens.
    public init(
        severity: DiagnosticSeverity,
        component: String,
        action: String,
        detail: String
    ) throws {
        guard Self.isMachineToken(component) else {
            throw DiagnosticEventValidationError.invalidComponentToken
        }
        guard Self.isMachineToken(action) else {
            throw DiagnosticEventValidationError.invalidActionToken
        }
        guard Self.isMachineToken(detail) else {
            throw DiagnosticEventValidationError.invalidDetailToken
        }
        self.init(
            severity: severity,
            component: component,
            action: action,
            detail: detail,
            subject: nil,
            errorType: nil
        )
    }

    /// Returns a copy with a validated subject token.
    public func withSubject(_ subject: String) throws -> DiagnosticEvent {
        guard Self.isMachineToken(subject) else {
            throw DiagnosticEventValidationError.invalidSubjectToken
        }
        return DiagnosticEvent(
            severity: severity,
            component: component,
            action: action,
            detail: detail,
            subject: subject,
            errorType: errorType
        )
    }

    /// Creates an event for `error` using only its sanitized type name.
    /// The error message is deliberately unavailable to the platform log.
    public static func forError(
        severity: DiagnosticSeverity,
        component: String,
        action: String,
        detail: String,
        error: Error
    ) throws -> DiagnosticEvent {
        let base = try DiagnosticEvent(
            severity: severity,
            component: component,
            action: action,
            detail: detail
        )
        return DiagnosticEvent(
            severity: base.severity,
            component: base.component,
            action: base.action,
            detail: base.detail,
            subject: nil,
            errorType: errorTypeToken(for: error)
        )
    }

    private static func errorTypeToken(for error: Error) -> String {
        let typeName = String(describing: type(of: error))
        let bytes = typeName.utf8
            .prefix(96)
            .filter(isValidErrorTypeByte)
        let sanitized = String(bytes: bytes, encoding: .utf8) ?? ""
        return sanitized.isEmpty ? "Error" : sanitized
    }

    private static func isValidErrorTypeByte(_ byte: UInt8) -> Bool {
        switch byte {
        case 48...57, 65...90, 95, 97...122:
            return true
        default:
            return false
        }
    }

    private static func isLowercaseASCIIAlphanumeric(_ byte: UInt8) -> Bool {
        switch byte {
        case 48...57, 97...122:
            return true
        default:
            return false
        }
    }

    private static func isMachineTokenSeparator(_ byte: UInt8) -> Bool {
        byte == 45 || byte == 46 || byte == 95
    }
}
