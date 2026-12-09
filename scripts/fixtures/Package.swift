// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "FixtureTools",
    platforms: [.macOS(.v14)],
    dependencies: [
        .package(url: "https://github.com/tuist/XcodeProj", exact: "9.17.8"),
        .package(url: "https://github.com/kylef/PathKit.git", exact: "1.0.1"),
    ],
    targets: [
        .executableTarget(name: "gen", dependencies: [
            .product(name: "XcodeProj", package: "XcodeProj"),
            .product(name: "PathKit", package: "PathKit"),
        ]),
    ]
)
