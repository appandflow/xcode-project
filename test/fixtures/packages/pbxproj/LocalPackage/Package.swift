// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "LocalPackage",
    products: [.library(name: "LocalPackage", targets: ["LocalPackage"])],
    targets: [.target(name: "LocalPackage")]
)
