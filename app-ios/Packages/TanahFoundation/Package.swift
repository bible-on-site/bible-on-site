// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "TanahFoundation",
    platforms: [
        .iOS(.v15)
    ],
    products: [
        .library(
            name: "TanahPlatform",
            targets: ["TanahPlatform"]
        ),
        .library(
            name: "TanahFeatureState",
            targets: ["TanahFeatureState"]
        ),
        .library(
            name: "TanahFlipBook",
            targets: ["TanahFlipBook"]
        )
    ],
    targets: [
        .target(name: "TanahPlatform"),
        .target(
            name: "TanahFeatureState",
            dependencies: ["TanahPlatform"],
            resources: [.process("Resources")]
        ),
        .target(name: "TanahFlipBook")
    ]
)
