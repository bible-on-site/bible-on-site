import Foundation
import TanahFoundation
import XCTest

private actor PackagedConfigurationProbe {
    private let values: [String: String]
    private var readCounts: [String: Int] = [:]

    init(values: [String: String] = [:]) {
        self.values = values
    }

    func value(named fileName: String) -> String? {
        readCounts[fileName, default: 0] += 1
        return values[fileName]
    }

    func readCount(for fileName: String) -> Int {
        readCounts[fileName, default: 0]
    }
}

private func makeConfiguration(
    buildConfiguration: AppBuildConfiguration = .debug,
    deviceKind: AppDeviceKind = .virtual,
    environmentVariables: [String: String] = [:],
    probe: PackagedConfigurationProbe
) -> LayeredAppConfiguration {
    LayeredAppConfiguration(
        buildConfiguration: buildConfiguration,
        deviceKind: deviceKind,
        environmentVariables: environmentVariables,
        packagedValueReader: { fileName in
            await probe.value(named: fileName)
        }
    )
}

final class LayeredAppConfigurationEndpointTests: XCTestCase {
    func testEndpointConstantsMatchTheSharedDataContract() {
        XCTAssertEqual(LayeredAppConfiguration.productionAPIURL, "https://api.xn--febl3a.com")
        XCTAssertEqual(LayeredAppConfiguration.productionWebsiteURL, "https://xn--febl3a.com")
        XCTAssertEqual(LayeredAppConfiguration.developmentAPIURL, "http://localhost:3003")
        XCTAssertEqual(LayeredAppConfiguration.developmentWebsiteURL, "http://localhost:3001")
        XCTAssertEqual(
            LayeredAppConfiguration.productionAssetsBaseURL,
            "https://bible-on-site-assets.s3.il-central-1.amazonaws.com"
        )
    }

    func testDebugAPIURLUsesLoopbackOnlyOnVirtualDevices() async {
        let virtualProbe = PackagedConfigurationProbe()
        let virtualConfiguration = makeConfiguration(deviceKind: .virtual, probe: virtualProbe)
        let physicalProbe = PackagedConfigurationProbe()
        let physicalConfiguration = makeConfiguration(deviceKind: .physical, probe: physicalProbe)

        let virtualAPIURL = await virtualConfiguration.apiURL()
        let physicalAPIURL = await physicalConfiguration.apiURL()
        XCTAssertEqual(virtualAPIURL, LayeredAppConfiguration.developmentAPIURL)
        XCTAssertEqual(physicalAPIURL, LayeredAppConfiguration.productionAPIURL)
    }

    func testReleaseAPIURLIgnoresDeviceKindAndUsesProduction() async {
        let virtualProbe = PackagedConfigurationProbe()
        let virtualConfiguration = makeConfiguration(
            buildConfiguration: .release,
            deviceKind: .virtual,
            probe: virtualProbe
        )
        let physicalProbe = PackagedConfigurationProbe()
        let physicalConfiguration = makeConfiguration(
            buildConfiguration: .release,
            deviceKind: .physical,
            probe: physicalProbe
        )

        let virtualAPIURL = await virtualConfiguration.apiURL()
        let physicalAPIURL = await physicalConfiguration.apiURL()
        XCTAssertEqual(virtualAPIURL, LayeredAppConfiguration.productionAPIURL)
        XCTAssertEqual(physicalAPIURL, LayeredAppConfiguration.productionAPIURL)
    }

    func testPackagedAPIOverrideIsTrimmedAndWinsOverEnvironment() async {
        let probe = PackagedConfigurationProbe(values: [
            "api-config.txt": "  https://packaged.example.test/graphql\n"
        ])
        let configuration = makeConfiguration(
            environmentVariables: ["API_URL": "https://environment.example.test"],
            probe: probe
        )

        let apiURL = await configuration.apiURL()
        XCTAssertEqual(apiURL, "https://packaged.example.test/graphql")
    }

    func testEnvironmentAPIOverrideIsUsedWhenPackagedOverrideIsMissingOrBlank() async {
        for packagedValue in [nil, " \n"] {
            let values = packagedValue.map { ["api-config.txt": $0] } ?? [:]
            let probe = PackagedConfigurationProbe(values: values)
            let configuration = makeConfiguration(
                environmentVariables: ["API_URL": "http://127.0.0.1:9999"],
                probe: probe
            )

            let apiURL = await configuration.apiURL()
            XCTAssertEqual(apiURL, "http://127.0.0.1:9999")
        }
    }

    func testMissingPackagedAPIOverrideFallsBackToBuildDefault() async {
        let probe = PackagedConfigurationProbe()
        let configuration = makeConfiguration(environmentVariables: ["API_URL": ""], probe: probe)

        let apiURL = await configuration.apiURL()
        XCTAssertEqual(apiURL, LayeredAppConfiguration.developmentAPIURL)
    }

    func testInitializeReadsEachPackagedValueOnceIncludingAbsence() async {
        let probe = PackagedConfigurationProbe(values: [
            "mapbox-token.txt": "pk.packaged-token",
            "api-signing-key.txt": "k1:packaged-material"
        ])
        let configuration = makeConfiguration(probe: probe)

        await configuration.initialize()
        await configuration.initialize()
        _ = await configuration.apiURL()
        _ = await configuration.mapboxAccessToken()
        _ = await configuration.apiSigningCredential()

        let apiConfigReads = await probe.readCount(for: "api-config.txt")
        let mapboxTokenReads = await probe.readCount(for: "mapbox-token.txt")
        let signingKeyReads = await probe.readCount(for: "api-signing-key.txt")
        XCTAssertEqual(apiConfigReads, 1)
        XCTAssertEqual(mapboxTokenReads, 1)
        XCTAssertEqual(signingKeyReads, 1)
    }

    func testConcurrentAPIResolutionSharesThePackagedProbe() async {
        let probe = PackagedConfigurationProbe(values: [
            "api-config.txt": "https://packaged.example.test"
        ])
        let configuration = makeConfiguration(probe: probe)

        async let first = configuration.apiURL()
        async let second = configuration.apiURL()
        let resolved = await [first, second]

        XCTAssertEqual(resolved, ["https://packaged.example.test", "https://packaged.example.test"])
        let apiConfigReads = await probe.readCount(for: "api-config.txt")
        XCTAssertEqual(apiConfigReads, 1)
    }

    func testWebsiteURLsFollowTheBuildLane() {
        let debugProbe = PackagedConfigurationProbe()
        let debugConfiguration = makeConfiguration(probe: debugProbe)
        let releaseProbe = PackagedConfigurationProbe()
        let releaseConfiguration = makeConfiguration(buildConfiguration: .release, probe: releaseProbe)

        XCTAssertEqual(debugConfiguration.websiteURL(), LayeredAppConfiguration.developmentWebsiteURL)
        XCTAssertEqual(debugConfiguration.termsOfServiceURL(), "http://localhost:3001/tos")
        XCTAssertEqual(debugConfiguration.accessibilityURL(), "http://localhost:3001/accessibility")
        XCTAssertEqual(releaseConfiguration.websiteURL(), LayeredAppConfiguration.productionWebsiteURL)
        XCTAssertEqual(releaseConfiguration.termsOfServiceURL(), "https://xn--febl3a.com/tos")
        XCTAssertEqual(releaseConfiguration.accessibilityURL(), "https://xn--febl3a.com/accessibility")
    }

    func testAssetsBaseURLEnvironmentWinsAndTrimsTrailingSlashes() {
        let probe = PackagedConfigurationProbe()
        let configuration = makeConfiguration(
            environmentVariables: ["ASSETS_BASE_URL": "https://cdn.example.test//"],
            probe: probe
        )

        XCTAssertEqual(configuration.assetsBaseURL(), "https://cdn.example.test")
    }

    func testDebugAssetsBaseURLUsesLocalStackDefaultsAndOverrides() {
        let defaultProbe = PackagedConfigurationProbe()
        let defaultConfiguration = makeConfiguration(probe: defaultProbe)
        XCTAssertEqual(
            defaultConfiguration.assetsBaseURL(),
            "http://localhost:4566/bible-on-site-assets-dev"
        )

        let overrideProbe = PackagedConfigurationProbe()
        let overrideConfiguration = makeConfiguration(
            environmentVariables: [
                "S3_ENDPOINT": "http://192.0.2.9:9000/",
                "S3_BUCKET": "bucket-x"
            ],
            probe: overrideProbe
        )
        XCTAssertEqual(overrideConfiguration.assetsBaseURL(), "http://192.0.2.9:9000/bucket-x")
    }

    func testReleaseAssetsBaseURLIgnoresLocalStackVariables() {
        let probe = PackagedConfigurationProbe()
        let configuration = makeConfiguration(
            buildConfiguration: .release,
            environmentVariables: [
                "S3_ENDPOINT": "http://192.0.2.9:9000",
                "S3_BUCKET": "bucket-x"
            ],
            probe: probe
        )

        XCTAssertEqual(configuration.assetsBaseURL(), LayeredAppConfiguration.productionAssetsBaseURL)
    }
}

final class LayeredAppConfigurationValueTests: XCTestCase {
    func testMapboxEnvironmentTokenWinsWithoutReadingThePackage() async {
        let probe = PackagedConfigurationProbe(values: ["mapbox-token.txt": "pk.packaged-token"])
        let configuration = makeConfiguration(
            environmentVariables: ["MAPBOX_ACCESS_TOKEN": "pk.environment-token"],
            probe: probe
        )

        let token = await configuration.mapboxAccessToken()
        let tokenReads = await probe.readCount(for: "mapbox-token.txt")
        XCTAssertEqual(token, "pk.environment-token")
        XCTAssertEqual(tokenReads, 0)
    }

    func testMapboxPackagedTokenIsTrimmedCachedAndCanBeAbsent() async {
        let probe = PackagedConfigurationProbe(values: ["mapbox-token.txt": "  pk.packaged-token\n"])
        let configuration = makeConfiguration(probe: probe)

        let firstToken = await configuration.mapboxAccessToken()
        let secondToken = await configuration.mapboxAccessToken()
        let tokenReads = await probe.readCount(for: "mapbox-token.txt")
        XCTAssertEqual(firstToken, "pk.packaged-token")
        XCTAssertEqual(secondToken, "pk.packaged-token")
        XCTAssertEqual(tokenReads, 1)

        let missingProbe = PackagedConfigurationProbe()
        let missingConfiguration = makeConfiguration(probe: missingProbe)
        let missingToken = await missingConfiguration.mapboxAccessToken()
        XCTAssertNil(missingToken)
    }

    func testSigningEnvironmentCredentialWinsWithoutReadingThePackage() async {
        let probe = PackagedConfigurationProbe(values: ["api-signing-key.txt": "packaged:material"])
        let configuration = makeConfiguration(
            environmentVariables: ["API_SIGNING_KEY": "environment:material:with:colons"],
            probe: probe
        )

        let credential = await configuration.apiSigningCredential()

        XCTAssertEqual(credential?.keyID, "environment")
        XCTAssertEqual(credential?.secret, Data("material:with:colons".utf8))
        let signingKeyReads = await probe.readCount(for: "api-signing-key.txt")
        XCTAssertEqual(signingKeyReads, 0)
    }

    func testInvalidSigningEnvironmentCredentialFallsThroughToPackagedCredential() async {
        let probe = PackagedConfigurationProbe(values: ["api-signing-key.txt": " packaged:material\n"])
        let configuration = makeConfiguration(
            environmentVariables: ["API_SIGNING_KEY": "not-a-credential"],
            probe: probe
        )

        let credential = await configuration.apiSigningCredential()

        XCTAssertEqual(credential?.keyID, "packaged")
        XCTAssertEqual(credential?.secret, Data("material".utf8))
    }

    func testMissingSigningCredentialIsAnUnsignedDevelopmentState() async {
        let probe = PackagedConfigurationProbe()
        let configuration = makeConfiguration(probe: probe)

        let firstCredential = await configuration.apiSigningCredential()
        let secondCredential = await configuration.apiSigningCredential()
        let signingKeyReads = await probe.readCount(for: "api-signing-key.txt")
        XCTAssertNil(firstCredential)
        XCTAssertNil(secondCredential)
        XCTAssertEqual(signingKeyReads, 1)
    }
}
