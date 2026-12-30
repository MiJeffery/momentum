// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "MomentumMac",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .executable(name: "Momentum", targets: ["MomentumMac"])
    ],
    targets: [
        .executableTarget(
            name: "MomentumMac",
            path: "Sources/MomentumMac",
            linkerSettings: [
                .linkedLibrary("sqlite3")
            ]
        )
    ]
)
