// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "TanahFoundation",
    platforms: [
        .iOS(.v15)
    ],
    products: [
        .library(
            name: "TanahFoundation",
            targets: ["TanahFoundation"]
        )
    ],
    targets: [
        .target(name: "TanahFoundation")
    ]
)
