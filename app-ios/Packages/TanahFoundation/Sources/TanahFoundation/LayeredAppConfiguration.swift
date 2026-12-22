import Foundation

/// Build lane whose configuration defaults differ in the MAUI contract.
public enum AppBuildConfiguration: Equatable, Sendable {
    case debug
    case release

    public static var current: AppBuildConfiguration {
        #if DEBUG
        return .debug
        #else
        return .release
        #endif
    }
}

/// Device lane whose debug API endpoint differs in the MAUI contract.
public enum AppDeviceKind: Equatable, Sendable {
    case physical
    case virtual

    public static var current: AppDeviceKind {
        #if targetEnvironment(simulator)
        return .virtual
        #else
        return .physical
        #endif
    }
}

private enum PackagedConfigurationDiagnosticTokens {
    static let component = "packaged-config"
    static let action = "read-trimmed"
    static let unreadableDetail = "asset-unreadable"
}

/// Runtime edge that reads optional UTF-8 configuration files packaged in the
/// application bundle. Missing and blank files degrade to nil silently;
/// unreadable and non-UTF-8 files degrade to nil through one structured
/// warning that never carries asset contents, paths, or error messages.
public enum PackagedAppConfiguration {
    public static func bundledValue(
        named fileName: String,
        bundle: Bundle = .main,
        diagnosticLogger: DiagnosticLogger = ApplePlatformDiagnostics.makeLogger()
    ) -> String? {
        let path = fileName as NSString
        let pathExtension = path.pathExtension
        let resourceName = pathExtension.isEmpty ? fileName : path.deletingPathExtension
        let resourceURL = bundle.url(
            forResource: resourceName,
            withExtension: pathExtension.isEmpty ? nil : pathExtension
        )
        return bundledValue(resourceURL: resourceURL, diagnosticLogger: diagnosticLogger)
    }

    /// Reads one already-located packaged value. A nil URL means absence, not
    /// a read failure; a non-nil URL whose bytes cannot be read as UTF-8 is
    /// the crash-free degradation boundary shared with the MAUI contract.
    public static func bundledValue(
        resourceURL: URL?,
        diagnosticLogger: DiagnosticLogger = ApplePlatformDiagnostics.makeLogger()
    ) -> String? {
        // `Data(contentsOf:)` is the operation's only throwing edge, so every
        // thrown failure belongs to this blocking file-I/O boundary. The
        // optional result is the packaged-configuration fallback contract,
        // not a general error-suppression mechanism.
        try? diagnosticLogger.captureIODegradation(
            component: PackagedConfigurationDiagnosticTokens.component,
            action: PackagedConfigurationDiagnosticTokens.action,
            detail: PackagedConfigurationDiagnosticTokens.unreadableDetail,
            fallback: { nil },
            operation: {
                guard let resourceURL else {
                    return nil
                }
                let data = try Data(contentsOf: resourceURL)
                guard let rawValue = String(data: data, encoding: .utf8) else {
                    // Fixed tokens already satisfy the shared diagnostic-event
                    // contract; no error object exists for invalid UTF-8.
                    diagnosticLogger.log(
                        event: DiagnosticEvent(
                            severity: .warning,
                            component: PackagedConfigurationDiagnosticTokens.component,
                            action: PackagedConfigurationDiagnosticTokens.action,
                            detail: PackagedConfigurationDiagnosticTokens.unreadableDetail,
                            subject: nil,
                            errorType: nil
                        ))
                    return nil
                }
                let trimmed = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
                return trimmed.isEmpty ? nil : trimmed
            }
        )
    }
}

private actor PackagedConfigurationValues {
    typealias Reader = @Sendable (String) async -> String?

    private let reader: Reader
    private var tasks: [String: Task<String?, Never>] = [:]

    init(reader: @escaping Reader) {
        self.reader = reader
    }

    func value(named fileName: String) async -> String? {
        if let task = tasks[fileName] {
            return await task.value
        }
        let reader = reader
        let task: Task<String?, Never> = Task.detached {
            guard let rawValue = await reader(fileName) else {
                return nil
            }
            let trimmed = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : trimmed
        }
        tasks[fileName] = task
        return await task.value
    }
}

/// Layered application configuration boundary matching the MAUI endpoint and
/// packaged-asset contract. Environment values are injected for deterministic
/// tests; packaged values are cached once, including cache misses.
public struct LayeredAppConfiguration: Sendable {
    public typealias PackagedValueReader = @Sendable (String) async -> String?

    public static let productionAPIURL = "https://api.xn--febl3a.com"
    public static let productionWebsiteURL = "https://xn--febl3a.com"
    public static let developmentAPIURL = "http://localhost:3003"
    public static let developmentWebsiteURL = "http://localhost:3001"
    public static let productionAssetsBaseURL = "https://bible-on-site-assets.s3.il-central-1.amazonaws.com"
    public static let developmentAssetsEndpoint = "http://localhost:4566"
    public static let developmentAssetsBucket = "bible-on-site-assets-dev"

    private let buildConfiguration: AppBuildConfiguration
    private let deviceKind: AppDeviceKind
    private let environmentVariables: [String: String]
    private let packagedValues: PackagedConfigurationValues

    public init(
        buildConfiguration: AppBuildConfiguration = .current,
        deviceKind: AppDeviceKind = .current,
        environmentVariables: [String: String] = ProcessInfo.processInfo.environment,
        packagedValueReader: @escaping PackagedValueReader = { fileName in
            PackagedAppConfiguration.bundledValue(named: fileName)
        }
    ) {
        self.buildConfiguration = buildConfiguration
        self.deviceKind = deviceKind
        self.environmentVariables = environmentVariables
        packagedValues = PackagedConfigurationValues(reader: packagedValueReader)
    }

    /// Preloads every packaged value before feature networking resolves URLs,
    /// matching the startup initialization boundary. Repeated calls reuse the
    /// same completed probes.
    public func initialize() async {
        _ = await packagedAPIURLOverride()
        _ = await mapboxAccessToken()
        _ = await apiSigningCredential()
    }

    /// Resolves the GraphQL endpoint in the MAUI precedence order: packaged
    /// `api-config.txt`, `API_URL`, then the build/device default.
    public func apiURL() async -> String {
        if let packagedOverride = await packagedAPIURLOverride() {
            return packagedOverride
        }
        if let environmentOverride = environmentValue("API_URL") {
            return environmentOverride
        }
        guard buildConfiguration == .debug else {
            return Self.productionAPIURL
        }
        return deviceKind == .virtual ? Self.developmentAPIURL : Self.productionAPIURL
    }

    /// Resolves the public Mapbox token. A non-empty environment token wins
    /// over the packaged token; without either source callers keep the
    /// OpenStreetMap fallback.
    public func mapboxAccessToken() async -> String? {
        if let environmentToken = environmentValue("MAPBOX_ACCESS_TOKEN") {
            return environmentToken
        }
        return await packagedValue(named: "mapbox-token.txt")
    }

    /// Resolves the optional API-signing credential. An invalid environment
    /// pair falls through to the packaged pair, and absence remains a valid
    /// unsigned development state.
    public func apiSigningCredential() async -> ApiSigningCredential? {
        if let environmentCredential = ApiSigningCredential(rawValue: environmentVariables["API_SIGNING_KEY"]) {
            return environmentCredential
        }
        guard let packagedValue = await packagedValue(named: "api-signing-key.txt") else {
            return nil
        }
        return ApiSigningCredential(rawValue: packagedValue)
    }

    public func websiteURL() -> String {
        buildConfiguration == .debug ? Self.developmentWebsiteURL : Self.productionWebsiteURL
    }

    public func termsOfServiceURL() -> String {
        "\(websiteURL())/tos"
    }

    public func accessibilityURL() -> String {
        "\(websiteURL())/accessibility"
    }

    /// Resolves the shared public-assets origin in the MAUI precedence order:
    /// `ASSETS_BASE_URL`, then debug local-stack endpoint/bucket, then the
    /// production bucket. Release builds ignore local-stack variables.
    public func assetsBaseURL() -> String {
        if let environmentBaseURL = environmentValue("ASSETS_BASE_URL") {
            return trimmingTrailingSlashes(environmentBaseURL)
        }
        guard buildConfiguration == .debug else {
            return Self.productionAssetsBaseURL
        }
        let endpoint = environmentValue("S3_ENDPOINT").map(trimmingTrailingSlashes) ?? Self.developmentAssetsEndpoint
        let bucket = environmentValue("S3_BUCKET") ?? Self.developmentAssetsBucket
        return "\(endpoint)/\(bucket)"
    }

    private func packagedAPIURLOverride() async -> String? {
        await packagedValue(named: "api-config.txt")
    }

    private func packagedValue(named fileName: String) async -> String? {
        await packagedValues.value(named: fileName)
    }

    private func environmentValue(_ name: String) -> String? {
        guard let value = environmentVariables[name], !value.isEmpty else {
            return nil
        }
        return value
    }

    private func trimmingTrailingSlashes(_ value: String) -> String {
        var trimmed = value
        while trimmed.last == "/" {
            trimmed.removeLast()
        }
        return trimmed
    }
}
