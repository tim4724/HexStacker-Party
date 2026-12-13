import Foundation
import QuartzCore
import SpriteKit
import UIKit

/// On-device render/input profiling (`HEXPERF=1`), the tvOS counterpart of the
/// Android `HexPerf` instrumentation. The Simulator's GPU numbers aren't
/// representative, so the only place these numbers mean anything is a real
/// Apple TV; read them off `devicectl device process launch --console`.
///
/// Reports are assembled on the main queue. Metal completion handlers post
/// scalar times back to it. All sampling is opt-in.
///
/// * **dt** measures scene updates. **present** measures drawable presentation
///   intervals on hardware. A gap over 1.5 refresh periods counts as late.
/// * **gpu** measures execution of the board's command buffer.
/// * **work** measures main-thread code in the scene update, including the
///   engine tick and sprite updates. Waiting for a drawable happens later.
/// * **render**, **packet** measure snapshot sync and WebRTC handling.
///   Gameplay sync runs inside the scene update and counts toward **work**.
/// * **in→frame** measures the wait from WebRTC delivery on the main thread
///   to the next scene update, including heartbeat packets.
final class PerfProbe {

    /// nil unless HEXPERF is set, so a shipped build carries no sampling at all.
    static let shared: PerfProbe? =
        ProcessInfo.processInfo.environment["HEXPERF"] != nil ? PerfProbe() : nil

    /// Report cadence. Long enough that a report is a few hundred frames, short
    /// enough to watch a state change (lobby → countdown → game) land.
    private static let reportInterval: Double = 2.0

    private var deltas: [Double] = []
    private var works: [Double] = []
    private var inputLatencies: [Double] = []
    private var inputPresents: [Double] = []
    private var pendingMove: Double?
    private var packetTimes: [Double] = []
    private var renderTimes: [Double] = []
    private var screen = "lobby"
    private var lastDrawableSize: CGSize?

    private var previousPresent: Double?
    private var intervals: [Double] = []
    private var gpuTimes: [Double] = []
    private var missedDrawables = 0

    /// Arrival of the oldest controller packet not yet carried by a frame. Only
    /// the oldest matters: a burst inside one frame all lands on that frame.
    private var pendingInput: Double?
    private var windowStart = CACurrentMediaTime()
    private var drops = 0
    private var vsyncMs = 1000.0 / 60.0

    /// Set by the shell when a WebRTC fastlane exists; appended to each report.
    var fastlaneSummary: (() -> String)?

    private init() {}

    func screenChanged(_ name: String) {
        pendingMove = nil
        screen = name
        print("[HEXPERF] screen=\(name)")
    }

    func packetProcessed(since start: Double) {
        packetTimes.append((CACurrentMediaTime() - start) * 1000)
    }

    func rendered(since start: Double) {
        renderTimes.append((CACurrentMediaTime() - start) * 1000)
    }

    /// Footprint includes memory charged to the process beyond its heap.
    /// Sample only once per report, away from the steady-state frame path.
    private func footprintMiB() -> Double? {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout.size(ofValue: info) / MemoryLayout<integer_t>.size)
        let result = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        guard result == KERN_SUCCESS else { return nil }
        return Double(info.phys_footprint) / 1_048_576
    }

    /// Screen metrics describe the output mode. SpriteKit can use a smaller
    /// render target, so check the Metal layer separately after presentation.
    func logEnvironment(sceneSize: CGSize) {
        let screen = UIScreen.main
        vsyncMs = 1000.0 / Double(max(1, screen.maximumFramesPerSecond))
        print("""
        [HEXPERF] bounds=\(Int(screen.bounds.width))x\(Int(screen.bounds.height)) \
        scale=\(screen.scale) nativeScale=\(screen.nativeScale) \
        native=\(Int(screen.nativeBounds.width))x\(Int(screen.nativeBounds.height)) \
        maxFps=\(screen.maximumFramesPerSecond) \
        scene=\(Int(sceneSize.width))x\(Int(sceneSize.height))
        """)
    }

    /// The relay confirmed a room. Logged because a headless device run has no
    /// way to read the on-screen QR, and profiling the LIVE input path needs a
    /// controller in the room.
    func logRoom(_ joinURL: String) {
        print("[HEXPERF] room joinURL=\(joinURL)")
    }

    func logLink(_ state: String) {
        print("[HEXPERF] relay=\(state)")
    }

    /// A controller packet just landed on the main thread.
    func inputArrived() {
        if pendingInput == nil { pendingInput = CACurrentMediaTime() }
    }

    /// Oldest fresh movement event before the next drawable. Excludes empty
    /// heartbeats and retransmits. Blocked moves still count as inputs.
    func moveArrived() {
        if screen == "game", pendingMove == nil { pendingMove = CACurrentMediaTime() }
    }

    /// One scene frame: `deltaMs` since the previous one, and the `frameStart`
    /// stamp taken before any of our per-frame code ran. Called at the END of the
    /// scene's update, so the work time is simply the span since that stamp.
    func frame(deltaMs: Double, frameStart: Double, scene: SKScene) {
        let now = CACurrentMediaTime()
        if deltaMs > 0 {
            deltas.append(deltaMs)
            if deltaMs > vsyncMs * 1.5 { drops += 1 }
        }
        works.append((now - frameStart) * 1000.0)
        if let arrived = pendingInput {
            inputLatencies.append((frameStart - arrived) * 1000.0)
            pendingInput = nil
        }
        let elapsed = now - windowStart
        guard elapsed >= PerfProbe.reportInterval, !deltas.isEmpty else { return }
        report(elapsed: elapsed, scene: scene)
        windowStart = now
        deltas.removeAll(keepingCapacity: true)
        works.removeAll(keepingCapacity: true)
        inputLatencies.removeAll(keepingCapacity: true)
        inputPresents.removeAll(keepingCapacity: true)
        packetTimes.removeAll(keepingCapacity: true)
        renderTimes.removeAll(keepingCapacity: true)
        intervals.removeAll(keepingCapacity: true)
        gpuTimes.removeAll(keepingCapacity: true)
        missedDrawables = 0
        drops = 0
    }

    private func report(elapsed: Double, scene: SKScene) {
        let fps = Double(deltas.count) / elapsed
        var line = String(format: "[HEXPERF] fps=%.1f frames=%d drops=%d nodes=%d",
                          fps, deltas.count, drops, nodeCount(scene))
        line += " screen=\(screen)"
        if let memory = footprintMiB() { line += String(format: " memoryMiB=%.1f", memory) }
        line += "  dt " + summary(deltas)
        line += "  work " + summary(works)
        if !intervals.isEmpty {
            let displayed = Double(intervals.count) * 1000 / intervals.reduce(0, +)
            let late = intervals.filter { $0 > vsyncMs * 1.5 }.count
            line += String(format: "  presented=%.1f late=%d unavailable=%d", displayed, late, missedDrawables)
            line += "  present " + summary(intervals)
        }
        if !gpuTimes.isEmpty { line += "  gpu " + summary(gpuTimes) }
        if !renderTimes.isEmpty { line += "  render " + summary(renderTimes) }
        if !packetTimes.isEmpty { line += "  packet " + summary(packetTimes) }
        if !inputLatencies.isEmpty {
            line += "  in→frame " + summary(inputLatencies) + String(format: " n=%d", inputLatencies.count)
        }
        if !inputPresents.isEmpty {
            line += "  move→present " + summary(inputPresents) + " n=\(inputPresents.count)"
        }
        if let fastlane = fastlaneSummary?(), fastlane != "none" { line += "  fastlane " + fastlane }
        print(line)
    }

    func drawableUnavailable() { missedDrawables += 1 }

    /// Scene updates and actual presents can diverge. Measure Metal's times
    /// directly and move only the scalar measurements onto the main queue.
    func track(_ drawable: CAMetalDrawable, buffer: MTLCommandBuffer, fps: Int) {
        let size = CGSize(width: drawable.texture.width, height: drawable.texture.height)
        if size != lastDrawableSize {
            lastDrawableSize = size
            print("[HEXPERF] drawable=\(Int(size.width))x\(Int(size.height)) targetFps=\(fps)")
        }
        buffer.addCompletedHandler { command in
            let cost = (command.gpuEndTime - command.gpuStartTime) * 1000
            DispatchQueue.main.async { if cost > 0 { self.gpuTimes.append(cost) } }
        }
        #if !targetEnvironment(simulator)
        let move = pendingMove
        pendingMove = nil
        drawable.addPresentedHandler { output in
            let now = output.presentedTime
            DispatchQueue.main.async {
                if let move, now >= move { self.inputPresents.append((now - move) * 1000) }
                guard now > (self.previousPresent ?? 0) else { return }
                if let last = self.previousPresent { self.intervals.append((now - last) * 1000) }
                self.previousPresent = now
            }
        }
        #endif
    }

    private func summary(_ samples: [Double]) -> String {
        guard !samples.isEmpty else { return "-" }
        let sorted = samples.sorted()
        func p(_ q: Double) -> Double {
            sorted[min(sorted.count - 1, max(0, Int((Double(sorted.count) * q).rounded(.down))))]
        }
        return String(format: "p50=%.2f p95=%.2f max=%.2f", p(0.5), p(0.95), sorted[sorted.count - 1])
    }

    /// Walked once per report, not per frame: the whole point is to catch node
    /// growth (leaked effect sprites) without paying for the walk at 60 Hz.
    private func nodeCount(_ node: SKNode) -> Int {
        node.children.reduce(node.children.count) { $0 + nodeCount($1) }
    }
}
