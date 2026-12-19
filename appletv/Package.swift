// swift-tools-version:5.9
import PackageDescription

// The part of the app that needs no tvOS SDK, for `swift test` on macOS. The app
// compiles the same sources itself (project.yml).
let package = Package(
    name: "HexStacker",
    platforms: [.macOS(.v13)],
    targets: [
        .target(name: "HexStackerKit", path: "Sources/HexStackerKit"),
        .testTarget(name: "HexStackerKitTests", dependencies: ["HexStackerKit"], path: "Tests/HexStackerKitTests"),
    ]
)
