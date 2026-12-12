// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Manuscript",
    platforms: [.macOS(.v14), .iOS(.v17)],
    targets: [
        .target(name: "Manuscript", path: "Core"),
        .testTarget(name: "ManuscriptTests", dependencies: ["Manuscript"], path: "Tests")
    ]
)
