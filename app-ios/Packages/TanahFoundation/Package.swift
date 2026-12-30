// swift-tools-version: 5.9
import PackageDescription

#if os(Linux)
let featureDependencies: [Target.Dependency] = ["TanahCore"]
let featureExcludes = [
    "PerekCatalogService.swift",
    "PerekCatalogService+ReadingUnits.swift",
    "ReaderRecitationController.swift",
    "ReaderRecitationSelection.swift",
    "ReaderScrollAnchorPolicy.swift",
    "RecitationAudioPlayer.swift",
    "RecitationTrackSource.swift",
    "SearchService.swift",
    "ShellServices.swift",
    "ShellViewModel.swift",
    "ShellViewModel+Bookmarks.swift",
    "ShellViewModel+DailyReminders.swift",
    "SQLiteRowValueReading.swift",
    "UserNotificationDailyPerekScheduler.swift"
]
#else
let featureDependencies: [Target.Dependency] = ["TanahCore", "TanahPlatform"]
let featureExcludes: [String] = []
#endif

let package = Package(
    name: "TanahFoundation",
    platforms: [
        .iOS(.v15),
        .macOS(.v12)
    ],
    products: [
        .library(name: "TanahCore", targets: ["TanahCore"]),
        .library(
            name: "TanahFeatureState",
            targets: ["TanahFeatureState"]
        )
    ],
    targets: [
        .target(name: "TanahCore"),
        .target(
            name: "TanahFeatureState",
            dependencies: featureDependencies,
            exclude: featureExcludes,
            resources: [.process("Resources")]
        ),
        .testTarget(name: "TanahFoundationTests", dependencies: ["TanahCore", "TanahFeatureState"])
    ]
)

#if !os(Linux)
package.products.append(.library(name: "TanahPlatform", targets: ["TanahPlatform"]))
package.targets.append(.target(name: "TanahPlatform", dependencies: ["TanahCore"]))
#endif
