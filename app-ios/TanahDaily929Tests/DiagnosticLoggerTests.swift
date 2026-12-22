import Foundation
import TanahFoundation
import XCTest

private struct ProgrammingError: Error {}

private let packagedConfigComponent = "packaged-config"
private let readTrimmedAction = "read-trimmed"
private let assetUnreadableDetail = "asset-unreadable"

final class DiagnosticLoggerTests: XCTestCase {
    func testCaptureIODegradationReturnsSuccessfulValuesWithoutLogging() throws {
        let recorder = DiagnosticWriteRecorder()

        let result = try recorder.logger().captureIODegradation(
            component: packagedConfigComponent,
            action: readTrimmedAction,
            detail: assetUnreadableDetail,
            fallback: { "fallback" },
            operation: {
                "value"
            }
        )

        XCTAssertEqual(result, "value")
        XCTAssertEqual(recorder.writes(), [])
    }

    func testCaptureIODegradationLogsTheErrorTypeAndReturnsTheFallback() throws {
        let recorder = DiagnosticWriteRecorder()
        let fileReadError = NSError(
            domain: NSCocoaErrorDomain,
            code: CocoaError.Code.fileReadNoSuchFile.rawValue
        )

        let result: String? = try recorder.logger().captureIODegradation(
            component: packagedConfigComponent,
            action: readTrimmedAction,
            detail: assetUnreadableDetail,
            fallback: { nil },
            operation: {
                throw fileReadError
            }
        )

        XCTAssertNil(result)
        XCTAssertEqual(
            recorder.writes(),
            [
                "warning|TanahNative|packaged-config.read-trimmed " +
                "detail=asset-unreadable errorType=NSError"
            ]
        )
    }

    func testCaptureIODegradationDegradesPosixIOFailures() throws {
        let recorder = DiagnosticWriteRecorder()

        let result: String? = try recorder.logger().captureIODegradation(
            component: packagedConfigComponent,
            action: readTrimmedAction,
            detail: assetUnreadableDetail,
            fallback: { nil },
            operation: {
                throw POSIXError(.ENOENT)
            }
        )

        XCTAssertNil(result)
        XCTAssertEqual(
            recorder.writes(),
            [
                "warning|TanahNative|packaged-config.read-trimmed " +
                "detail=asset-unreadable errorType=POSIXError"
            ]
        )
    }

    func testCaptureIODegradationRethrowsNonIOFailuresWithoutLogging() {
        let recorder = DiagnosticWriteRecorder()
        let formattingError = NSError(
            domain: NSCocoaErrorDomain,
            code: CocoaError.Code.formatting.rawValue
        )

        assertCaptureRethrows(formattingError, recorder: recorder)
        assertCaptureRethrows(ProgrammingError(), recorder: recorder)
        XCTAssertEqual(recorder.writes(), [])
    }

    func testCaptureIODegradationRethrowsCancellationWithoutLogging() {
        let recorder = DiagnosticWriteRecorder()

        do {
            _ = try recorder.logger().captureIODegradation(
                component: packagedConfigComponent,
                action: readTrimmedAction,
                detail: assetUnreadableDetail,
                fallback: { "fallback" },
                operation: {
                    throw CancellationError()
                }
            )
            XCTFail("Expected cancellation to propagate")
        } catch is CancellationError {
            // Expected.
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
        XCTAssertEqual(recorder.writes(), [])
    }

    func testNoOpLoggerAcceptsEventsWithoutAPlatformRuntime() throws {
        let event = try DiagnosticEvent(
            severity: .info,
            component: "contract-test",
            action: "log",
            detail: "no_op"
        )

        DiagnosticLogger.noOp.log(event: event)
    }

    private func assertCaptureRethrows(
        _ expectedError: Error,
        recorder: DiagnosticWriteRecorder,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        do {
            _ = try recorder.logger().captureIODegradation(
                component: packagedConfigComponent,
                action: readTrimmedAction,
                detail: assetUnreadableDetail,
                fallback: { "fallback" },
                operation: {
                    throw expectedError
                }
            )
            XCTFail("Expected the error to propagate", file: file, line: line)
        } catch {
            XCTAssertEqual(
                String(describing: type(of: error)),
                String(describing: type(of: expectedError)),
                file: file,
                line: line
            )
        }
    }
}
