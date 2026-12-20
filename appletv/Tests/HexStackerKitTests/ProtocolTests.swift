import Testing
@testable import HexStackerKit

@Suite struct ProtocolTests {
    @Test func controllerBaseOverrideNormalizes() {
        #expect(Protocol.normalizedBase("preview-x.hexstacker.com") == "https://preview-x.hexstacker.com")
        #expect(Protocol.normalizedBase("  preview-x.hexstacker.com/  ") == "https://preview-x.hexstacker.com")
        #expect(Protocol.normalizedBase("https://preview-x.hexstacker.com") == "https://preview-x.hexstacker.com")
        // A pasted join URL keeps only the origin (the room code is appended per room).
        #expect(Protocol.normalizedBase("https://preview-x.hexstacker.com/ABCD#eu") == "https://preview-x.hexstacker.com")
        // LAN dev server: explicit http and a port survive.
        #expect(Protocol.normalizedBase("http://192.168.1.20:4000") == "http://192.168.1.20:4000")
        // Nothing usable -> nil, so the caller keeps production.
        #expect(Protocol.normalizedBase(nil) == nil)
        #expect(Protocol.normalizedBase("   ") == nil)
        #expect(Protocol.normalizedBase("https://") == nil)
        #expect(Protocol.normalizedBase("ftp://example.com") == nil)
    }
}
