import Foundation
import Testing
@testable import HexStackerKit

/// The real socket over loopback (`MockRelayServer`). Serialized: on a cold CI
/// runner, concurrent URLSession connects to parallel listeners have taken more
/// than 10 s to open.
@MainActor @Suite(.serialized) struct RelaySocketTests {

    private final class Log { var opened = 0, texts: [String] = [], closed: [Int] = [] }

    private func connected(to server: MockRelayServer) async throws -> (RelaySocket, Log) {
        let socket = RelaySocket(), log = Log()
        socket.onOpen = { log.opened += 1 }
        socket.onText = { log.texts.append($0) }
        socket.onClose = { log.closed.append($0) }
        socket.open(try #require(URL(string: server.baseURL)))
        try #require(await eventually { log.opened == 1 })
        return (socket, log)
    }

    private func eventually(_ seconds: Double = 15, _ condition: () -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline, !condition() { try? await Task.sleep(nanoseconds: 10_000_000) }
        return condition()
    }

    @Test func carriesTextBothWays() async throws {
        let server = try MockRelayServer(); try server.start()
        defer { server.stop() }
        let (socket, log) = try await connected(to: server)
        socket.send(#"{"type":"create"}"#)
        #expect(await eventually { log.texts.count == 1 })
        // Every message has to arm the next receive.
        for i in 1...20 { server.pushPeerJoined(i) }
        #expect(await eventually { log.texts.count == 21 })
        let indices = log.texts.dropFirst().compactMap {
            ((try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any])?["index"] as? Int
        }
        #expect(indices == Array(1...20), "in order")
    }

    @Test(arguments: [4000, 4001]) func reportsTheCloseCodeOnce(_ code: Int) async throws {
        let server = try MockRelayServer(); try server.start()
        defer { server.stop() }
        let (_, log) = try await connected(to: server)
        server.closeCurrentConnection(code: UInt16(code))
        #expect(await eventually { !log.closed.isEmpty })
        try await Task.sleep(nanoseconds: 200_000_000)
        #expect(log.closed == [code])
    }

    @Test func reportsADropAndARefusedConnection() async throws {
        let server = try MockRelayServer(); try server.start()
        let (socket, log) = try await connected(to: server)
        let url = try #require(URL(string: server.baseURL))
        server.stop()
        #expect(await eventually { log.closed.count == 1 })
        socket.open(url)
        #expect(await eventually { log.closed.count == 2 })
        #expect(log.opened == 1)
    }

    /// What quitting relies on: the core sends close_room and closes in one drain.
    @Test(arguments: [0, 32], [false, true])
    func whatWasSentBeforeACloseStillArrives(_ queued: Int, _ relayCloses: Bool) async throws {
        let server = try MockRelayServer()
        if relayCloses {
            // A real relay closes every member, including the display.
            server.onEnvelope = { [weak server] frame in
                if frame["type"] as? String == "close_room" { server?.closeCurrentConnection(code: 4001) }
            }
        }
        try server.start()
        defer { server.stop() }
        let (socket, log) = try await connected(to: server)
        // The last drain may have other frames ahead of the goodbye.
        for i in 0..<queued { socket.send(#"{"type":"set_state","data":{"i":\#(i)}}"#) }
        socket.send(#"{"type":"close_room"}"#)
        let start = Date()
        socket.close(flushing: true)
        #expect(Date().timeIntervalSince(start) < 0.4, "the write was waited for, not the timeout")
        #expect(await eventually { server.receivedEnvelopes(type: "close_room").count == 1 })
        #expect(await eventually { server.openConnections == 0 }, "the relay sees the close")
        #expect(server.receivedEnvelopes(type: "set_state").count == queued)
        #expect(server.received.last?["type"] as? String == "close_room")
        #expect(log.closed.isEmpty, "our own close is no news")
    }

    @Test func aReplacedSocketIsSilent() async throws {
        let old = try MockRelayServer(), new = try MockRelayServer()
        try old.start(); try new.start()
        defer { old.stop(); new.stop() }
        let (socket, log) = try await connected(to: old)
        old.pushPeerJoined(1)   // on its way while the new one opens
        socket.open(try #require(URL(string: new.baseURL)))
        #expect(await eventually { log.opened == 2 })
        old.dropCurrentConnection()
        new.pushPeerJoined(2)
        #expect(await eventually { !log.texts.isEmpty })
        #expect(log.texts.count == 1 && log.texts[0].contains("2") && log.closed.isEmpty)
    }
}
