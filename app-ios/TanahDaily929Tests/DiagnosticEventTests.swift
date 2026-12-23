import Foundation
import TanahFoundation
import XCTest

private struct SensitiveLocalizedError: LocalizedError {
    var errorDescription: String? {
        "credential=value with whitespace"
    }
}

private func assertDiagnosticValidationError(
    _ expected: DiagnosticEventValidationError,
    file: StaticString = #filePath,
    line: UInt = #line,
    operation: () throws -> Void
) {
    do {
        try operation()
        XCTFail("Expected \(expected)", file: file, line: line)
    } catch let error as DiagnosticEventValidationError {
        XCTAssertEqual(error, expected, file: file, line: line)
    } catch {
        XCTFail("Unexpected error: \(error)", file: file, line: line)
    }
}

final class DiagnosticEventTests: XCTestCase {
    func testLogMessageFormatsStableMachineTokens() throws {
        let event = try DiagnosticEvent(
            severity: .warning,
            component: "content-database",
            action: "open",
            detail: "schema_mismatch"
        ).withSubject("tanah-view")

        XCTAssertEqual(
            "content-database.open subject=tanah-view detail=schema_mismatch",
            event.logMessage
        )
    }

    func testForErrorRecordsOnlyTheSanitizedErrorType() throws {
        let event = try DiagnosticEvent.forError(
            severity: .warning,
            component: "packaged-config",
            action: "read-trimmed",
            detail: "asset-unreadable",
            error: SensitiveLocalizedError()
        ).withSubject("packaged-asset")

        XCTAssertEqual(event.errorType, "SensitiveLocalizedError")
        XCTAssertEqual(
            "packaged-config.read-trimmed subject=packaged-asset "
                + "detail=asset-unreadable errorType=SensitiveLocalizedError",
            event.logMessage
        )
        XCTAssertFalse(event.logMessage.contains("credential=value"))
        XCTAssertFalse(event.logMessage.contains("whitespace"))
    }

    func testMachineTokensRejectProsePathsUserTextAndMultilineValues() {
        let invalidValues = [
            "contains whitespace",
            "/tmp/database.sqlite",
            "תוכן משתמש",
            "line-one\nline-two",
            "UPPERCASE",
            "value:with:runtime-input"
        ]

        for invalid in invalidValues {
            assertDiagnosticValidationError(.invalidComponentToken) {
                _ = try DiagnosticEvent(
                    severity: .warning,
                    component: invalid,
                    action: "open",
                    detail: "failed"
                )
            }
            assertDiagnosticValidationError(.invalidDetailToken) {
                _ = try DiagnosticEvent(
                    severity: .warning,
                    component: "content-database",
                    action: "open",
                    detail: invalid
                )
            }
        }
    }

    func testMachineTokensRejectInvalidLeadingCharactersAndUnboundedLength() {
        let tooLong = String(repeating: "a", count: 97)
        for invalid in [".leading", "-leading", "_leading", tooLong] {
            XCTAssertFalse(DiagnosticEvent.isMachineToken(invalid), invalid)
        }

        assertDiagnosticValidationError(.invalidDetailToken) {
            _ = try DiagnosticEvent(
                severity: .warning,
                component: "content-database",
                action: "open",
                detail: tooLong
            )
        }
    }

    func testMachineTokensAcceptLowercaseAsciiSeparatorsAtTheBoundaryLength() {
        let token = "a0._-" + String(repeating: "z", count: 91)

        XCTAssertEqual(token.count, 96)
        XCTAssertTrue(DiagnosticEvent.isMachineToken(token))
    }

    func testSubjectRejectsInvalidRuntimeValues() throws {
        let event = try DiagnosticEvent(
            severity: .warning,
            component: "content-database",
            action: "open",
            detail: "failed"
        )

        assertDiagnosticValidationError(.invalidSubjectToken) {
            _ = try event.withSubject("user content")
        }
    }
}
