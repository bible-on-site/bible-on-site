import Foundation
import TanahFoundation
import XCTest

private let packagedConfigTestInfoPlist = """
    <?xml version="1.0" encoding="UTF-8"?>
    <plist version="1.0">
    <dict>
        <key>CFBundleIdentifier</key>
        <string>com.tanah.daily929.dev.tests.packaged-config</string>
        <key>CFBundleName</key>
        <string>PackagedConfig</string>
        <key>CFBundleInfoDictionaryVersion</key>
        <string>6.0</string>
        <key>CFBundlePackageType</key>
        <string>BNDL</string>
        <key>CFBundleShortVersionString</key>
        <string>1.0</string>
        <key>CFBundleVersion</key>
        <string>1</string>
    </dict>
    </plist>
    """

private func makeTemporaryResource(
    named fileName: String,
    data: Data
) throws -> (temporary: TemporaryDirectory, url: URL) {
    let temporary = try TemporaryDirectory()
    let url = temporary.url.appendingPathComponent(fileName, isDirectory: false)
    try data.write(to: url, options: .withoutOverwriting)
    return (temporary: temporary, url: url)
}

final class PackagedAppConfigurationTests: XCTestCase {
    func testMissingResourceReturnsNilWithoutDiagnostics() {
        let recorder = DiagnosticWriteRecorder()

        let value = PackagedAppConfiguration.bundledValue(
            resourceURL: nil,
            diagnosticLogger: recorder.logger()
        )

        XCTAssertNil(value)
        XCTAssertEqual(recorder.writes(), [])
    }

    func testReadableResourceIsTrimmedWithoutDiagnostics() throws {
        let recorder = DiagnosticWriteRecorder()
        let fixture = try makeTemporaryResource(
            named: "api-config.txt",
            data: Data("  https://packaged.example.test/graphql\n".utf8)
        )

        let value = PackagedAppConfiguration.bundledValue(
            resourceURL: fixture.url,
            diagnosticLogger: recorder.logger()
        )

        XCTAssertEqual(value, "https://packaged.example.test/graphql")
        XCTAssertEqual(recorder.writes(), [])
    }

    func testNamedBundleResourcesUseBundleLookupAndDiagnosticLogger() throws {
        let recorder = DiagnosticWriteRecorder()
        let temporary = try TemporaryDirectory()
        let bundleURL = temporary.url.appendingPathComponent("PackagedConfig.bundle", isDirectory: true)
        let contentsURL = bundleURL.appendingPathComponent("Contents", isDirectory: true)
        let resourceDirectories = [
            bundleURL,
            contentsURL.appendingPathComponent("Resources", isDirectory: true)
        ]
        // iOS bundles keep resources at the root while macOS bundles use
        // Contents/Resources; writing both keeps the lookup seam portable.
        for directory in resourceDirectories {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try Data("  https://packaged.example.test/graphql\n".utf8).write(
                to: directory.appendingPathComponent("api-config.txt", isDirectory: false),
                options: .withoutOverwriting
            )
            try Data([0xFF, 0xFE]).write(
                to: directory.appendingPathComponent("api-signing-key.txt", isDirectory: false),
                options: .withoutOverwriting
            )
        }
        for infoPlistURL in [
            bundleURL.appendingPathComponent("Info.plist", isDirectory: false),
            contentsURL.appendingPathComponent("Info.plist", isDirectory: false)
        ] {
            try Data(packagedConfigTestInfoPlist.utf8).write(to: infoPlistURL, options: .withoutOverwriting)
        }
        let bundle = try XCTUnwrap(Bundle(url: bundleURL))

        let value = PackagedAppConfiguration.bundledValue(
            named: "api-config.txt",
            bundle: bundle,
            diagnosticLogger: recorder.logger()
        )

        XCTAssertEqual(value, "https://packaged.example.test/graphql")
        XCTAssertEqual(recorder.writes(), [])

        let invalidValue = PackagedAppConfiguration.bundledValue(
            named: "api-signing-key.txt",
            bundle: bundle,
            diagnosticLogger: recorder.logger()
        )

        XCTAssertNil(invalidValue)
        XCTAssertEqual(
            recorder.writes(),
            [
                "warning|TanahNative|packaged-config.read-trimmed detail=asset-unreadable"
            ]
        )
    }

    func testBlankResourceReturnsNilWithoutDiagnostics() throws {
        let recorder = DiagnosticWriteRecorder()

        for data in [Data(), Data(" \n\t".utf8)] {
            let fixture = try makeTemporaryResource(named: "mapbox-token.txt", data: data)
            let value = PackagedAppConfiguration.bundledValue(
                resourceURL: fixture.url,
                diagnosticLogger: recorder.logger()
            )
            XCTAssertNil(value)
        }
        XCTAssertEqual(recorder.writes(), [])
    }

    func testNonUTF8ResourceLogsOneStructuredWarningWithoutAssetContent() throws {
        let recorder = DiagnosticWriteRecorder()
        let assetContent = "credential-material"
        var data = Data([0xFF, 0xFE])
        data.append(contentsOf: assetContent.utf8)
        let fixture = try makeTemporaryResource(
            named: "api-signing-key.txt",
            data: data
        )

        let value = PackagedAppConfiguration.bundledValue(
            resourceURL: fixture.url,
            diagnosticLogger: recorder.logger()
        )

        XCTAssertNil(value)
        XCTAssertEqual(
            recorder.writes(),
            [
                "warning|TanahNative|packaged-config.read-trimmed detail=asset-unreadable"
            ]
        )
        let write = try XCTUnwrap(recorder.writes().first)
        XCTAssertFalse(write.contains("api-signing-key"), write)
        XCTAssertFalse(write.contains(assetContent), write)
    }

    func testUnreadableResourceLogsOnlyTheSanitizedErrorType() throws {
        let recorder = DiagnosticWriteRecorder()
        let temporary = try TemporaryDirectory()
        let missingAfterLocateURL = temporary.url.appendingPathComponent(
            "missing-after-locate.txt",
            isDirectory: false
        )

        let value = PackagedAppConfiguration.bundledValue(
            resourceURL: missingAfterLocateURL,
            diagnosticLogger: recorder.logger()
        )

        XCTAssertNil(value)
        let write = try XCTUnwrap(recorder.writes().first)
        let prefix = "warning|TanahNative|packaged-config.read-trimmed " + "detail=asset-unreadable errorType="
        XCTAssertTrue(write.hasPrefix(prefix), write)
        let errorType = write.dropFirst(prefix.count)
        XCTAssertFalse(errorType.isEmpty, write)
        XCTAssertTrue(
            errorType.allSatisfy { character in
                character.isASCII && (character.isLetter || character.isNumber || character == "_")
            },
            write
        )
        XCTAssertFalse(write.contains("missing-after-locate"), write)
        XCTAssertFalse(write.contains(missingAfterLocateURL.path), write)
        XCTAssertFalse(write.lowercased().contains("no such file"), write)
        XCTAssertEqual(recorder.writes().count, 1)
    }

    func testLayeredConfigurationCachesOneSanitizedReadDegradation() async throws {
        let recorder = DiagnosticWriteRecorder()
        let logger = recorder.logger()
        let temporary = try TemporaryDirectory()
        let missingAfterLocateURL = temporary.url.appendingPathComponent(
            "missing-after-locate.txt",
            isDirectory: false
        )
        let configuration = LayeredAppConfiguration(
            buildConfiguration: .debug,
            deviceKind: .virtual,
            environmentVariables: [:],
            packagedValueReader: { _ in
                PackagedAppConfiguration.bundledValue(
                    resourceURL: missingAfterLocateURL,
                    diagnosticLogger: logger
                )
            }
        )

        let firstToken = await configuration.mapboxAccessToken()
        let secondToken = await configuration.mapboxAccessToken()

        XCTAssertNil(firstToken)
        XCTAssertNil(secondToken)
        XCTAssertEqual(recorder.writes().count, 1)
        let write = try XCTUnwrap(recorder.writes().first)
        XCTAssertTrue(
            write.hasPrefix(
                "warning|TanahNative|packaged-config.read-trimmed detail=asset-unreadable errorType="
            ),
            write
        )
        XCTAssertFalse(write.contains("missing-after-locate"), write)
    }
}
