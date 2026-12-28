// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "TanahFoundation",
    platforms: [
        .iOS(.v15)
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
            dependencies: ["TanahCore"]
        ),
        .testTarget(name: "TanahFoundationTests", dependencies: ["TanahCore", "TanahFeatureState"])
    ]
)

#if !os(Linux)
package.products.append(.library(name: "TanahPlatform", targets: ["TanahPlatform"]))
package.targets.append(.target(name: "TanahPlatform", dependencies: ["TanahCore"]))
#endif
