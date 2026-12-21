import CoreText
import Network
import UIKit

/// The launch hooks of README.md. Nothing sets them on an App Store launch.
let launchEnvironment = ProcessInfo.processInfo.environment

/// The tvOS half of the shared core (native/abi/hex.h): calls it once per display
/// frame, hands it what comes in and performs what it drains. Everything runs on
/// main.
final class HexHost: NSObject {

    var onChrome: ((ChromeDocument) -> Void)?

    private(set) lazy var surface = MetalSurfaceView { [weak self] in self?.attachSurface() }

    /// Silent test launches leave the audio session alone.
    private let music = launchEnvironment["HEXSILENT"] == nil ? MusicPlayer() : nil
    /// CI simulators crash inside the renderer: the chrome is all they can show.
    private let drawsBoards = launchEnvironment["HEXNOGPU"] == nil
    private let logsPerf = launchEnvironment["HEXPERF"] != nil

    private let socket = RelaySocket()
    private lazy var lanes = WebRTCFastlane(stunURL: Protocol.stunURL) { [socket] in socket.send($0) }
    private let network = NWPathMonitor()
    private let stored = UserDefaults.standard

    private var frames: CADisplayLink?
    private var pending = false
    private var quitting = false
    private var linkState = "connecting"
    private var perfAt: CFTimeInterval = 0
    private var loggedRoom = ""
    private var attached = false
    private var staged: [String: Any]?
    private var onReady: (() -> Void)?
    private var reply = [UInt8](repeating: 0, count: 4096)

    // MARK: - Boot

    func start() {
        var random = SystemRandomNumberGenerator()
        let config: [String: Any] = [
            "platform": "tvos",
            "relayUrl": launchEnvironment["HEXRELAY"] ?? Protocol.relayURL,
            "baseUrl": Protocol.normalizedBase(launchEnvironment["HEXHOST"]) ?? Protocol.controllerBaseURL,
            "entropy": (0..<4).map { _ in String(format: "%016llx", random.next() as UInt64) }.joined(),
            "reducedMotion": UIAccessibility.isReduceMotionEnabled,
            "stored": ["highscores": stored.string(forKey: "stacker_highscores") ?? "",
                       "muted": stored.bool(forKey: "stacker_muted")],
        ]
        guard hex_boot(Self.json(config)) != 0 else { fatalError(String(cString: hex_error())) }

        socket.onOpen = { [unowned self] in event(HEX_EV_SOCKET_OPEN) }
        socket.onClose = { [unowned self] in event(HEX_EV_SOCKET_CLOSED, $0) }
        socket.onText = { [unowned self] text in
            // A pong, to be written back at once.
            if let pong = input(HEX_SRC_RELAY, Data(text.utf8)) { socket.send(String(decoding: pong, as: UTF8.self)) }
        }
        lanes.onOpen = { [unowned self] in event(HEX_EV_LANE_RESET, $0) }
        lanes.onClose = { [unowned self] in event(HEX_EV_LANE_CLOSED, $0) }
        lanes.onPacket = { [unowned self] peer, packet in
            if let ack = input(HEX_SRC_LANE, packet, peer: peer) { lanes.send(ack, to: peer) }
        }

        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(background), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(foreground), name: UIApplication.willEnterForegroundNotification, object: nil)
        center.addObserver(self, selector: #selector(quit), name: UIApplication.willTerminateNotification, object: nil)
        center.addObserver(self, selector: #selector(motionChanged), name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
        watchNetwork()

        let link = CADisplayLink(target: self, selector: #selector(frame))
        link.add(to: .main, forMode: .common)
        frames = link
        // Not now: show(fixture:) may still take the session offline, and then no
        // socket may open.
        pending = true
    }

    /// Shows a fixture in place of the room, offline from here on. `ready`: it is
    /// on the screen.
    func show(fixture: [String: Any], ready: (() -> Void)? = nil) {
        staged = fixture
        onReady = ready
    }

    // MARK: - In

    func event(_ event: HexEvent, _ arg: Int = 0) {
        took(hex_event(Int32(event.rawValue), Int32(truncatingIfNeeded: arg), CACurrentMediaTime() * 1000))
    }

    /// The answer that goes back the same way, if there is one.
    private func input(_ source: HexSrc, _ bytes: Data, peer: Int = 0) -> Data? {
        let result = bytes.withUnsafeBytes {
            hex_in(Int32(source.rawValue), Int32(truncatingIfNeeded: peer), $0.bindMemory(to: UInt8.self).baseAddress,
                   UInt32(bytes.count), CACurrentMediaTime() * 1000, &reply, UInt32(reply.count))
        }
        let length = Int(result & 0xFFFF)   // HEX_REPLY_LEN
        let answer = length > 0 ? Data(reply[..<length]) : nil
        took(result)
        return answer
    }

    /// Outputs wait for this display frame, and go at once when none is coming.
    private func took(_ result: UInt32) {
        guard result & UInt32(HEX_OUT) != 0 else { return }
        pending = true
        if frames?.isPaused != false { drain() }
    }

    @objc private func frame(_ link: CADisplayLink) {
        if let fixture = staged {
            // It may begin in the middle of an effect, which only a surface can take.
            guard attached || !drawsBoards else { return }
            staged = nil
            if hex_fixture(Self.json(fixture)) == 0 {
                print("HexShot: \(String(cString: hex_error()))")
                onReady = nil
            }
            pending = true
        }
        took(hex_frame(link.timestamp * 1000))
        if pending { drain() }
        if let ready = onReady, !drawsBoards || isReady {
            onReady = nil
            ready()
        }
        if logsPerf, link.timestamp - perfAt >= 1 {
            perfAt = link.timestamp
            print("HexPerf \(String(cString: hex_perf()))")
        }
    }

    private var isReady: Bool {
        Self.object(String(cString: hex_state()))?["ready"] as? Bool == true
    }

    private func attachSurface() {
        guard drawsBoards else { return }
        attached = surface.attach()
        if !attached { print("HexHost: no surface") }
    }

    // MARK: - Lifecycle

    // No display frame follows these two, and the process may be gone soon after. With
    // the display link paused the outputs leave before the handler returns.
    @objc private func background() {
        frames?.isPaused = true
        event(HEX_EV_BACKGROUND)
    }

    @objc private func quit() {
        frames?.isPaused = true
        quitting = true
        event(HEX_EV_QUIT)
    }

    @objc private func foreground() {
        event(HEX_EV_FOREGROUND)
        attachSurface()   // whatever the layer still holds, it is drawn again
        frames?.isPaused = false
    }

    @objc private func motionChanged() {
        event(HEX_EV_REDUCED_MOTION, UIAccessibility.isReduceMotionEnabled ? 1 : 0)
    }

    /// A Wi-Fi drop outlasts the core's reconnect attempts easily. When the network
    /// is back there is no reason to wait for the next one, or for the button.
    private func watchNetwork() {
        var reachable = true
        network.pathUpdateHandler = { [unowned self] path in
            let back = path.status == .satisfied && !reachable
            reachable = path.status == .satisfied
            guard back else { return }
            switch linkState {
            case "connecting", "reconnecting", "gave_up": event(HEX_EV_RECONNECT)
            case "ok", "replaced": break   // healthy, or another display has the room
            default: break
            }
        }
        network.start(queue: .main)
    }

    // MARK: - Out

    /// Performs the outputs in the order of native/session/hex/outputs.h.
    private func drain() {
        pending = false
        let json = String(cString: hex_drain())
        guard let out = Self.object(json), !out.isEmpty else { return }

        for frame in out["send"] as? [String] ?? [] { socket.send(frame) }
        for link in out["link"] as? [[String: Any]] ?? [] {
            switch link["op"] as? String {
            case "open": if let url = (link["url"] as? String).flatMap(URL.init) { socket.open(url) }
            case "close": socket.close(flushing: quitting)
            default: break
            }
        }
        for rtc in out["rtc"] as? [[String: Any]] ?? [] {
            guard let peer = rtc["peer"] as? Int else { continue }
            if let signal = rtc["signal"] as? [String: Any] { lanes.handleSignal(signal, from: peer) }
            if rtc["close"] != nil { lanes.close(peer) }
        }
        for cue in out["audio"] as? [String] ?? [] {
            switch cue {
            case "beep": music?.playBeep(go: false)
            case "go": music?.playBeep(go: true)
            case "music_start": music?.start()
            case "music_pause": music?.pause()
            case "music_resume": music?.resume()
            case "music_stop": music?.stop()
            default: break
            }
        }
        for page in out["asset"] as? [String] ?? [] { loadAtlas(page) }
        for request in out["text"] as? [[String: Any]] ?? [] { rasterise(request) }
        if let store = out["store"] as? [String: Any] {
            if let highscores = store["highscores"] as? String { stored.set(highscores, forKey: "stacker_highscores") }
            if let muted = store["muted"] as? Bool { stored.set(muted, forKey: "stacker_muted") }
        }
        if out["chrome"] != nil { takeChrome(json) }
    }

    private func takeChrome(_ json: String) {
        struct Drained: Decodable { let chrome: ChromeDocument }
        do {
            let chrome = try JSONDecoder().decode(Drained.self, from: Data(json.utf8)).chrome
            linkState = chrome.link.state
            if logsPerf, let url = chrome.room?.joinUrl, url != loggedRoom {
                loggedRoom = url   // a headless device run cannot scan the code
                print("HexPerf room \(url)")
            }
            music?.setMuted(chrome.muted)
            onChrome?(chrome)
        } catch {
            assertionFailure("chrome: \(error)")
        }
    }

    private func loadAtlas(_ page: String) {
        guard let url = Bundle.main.url(forResource: page, withExtension: "zst", subdirectory: "art"),
              let data = try? Data(contentsOf: url) else { return print("HexHost: no atlas page \(page)") }
        let taken = data.withUnsafeBytes { hex_asset(page, $0.bindMemory(to: UInt8.self).baseAddress, UInt32(data.count)) }
        if taken == 0 { print("HexHost: \(page): \(String(cString: hex_error()))") }
    }

    private static func object(_ json: String) -> [String: Any]? {
        (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any]
    }

    static func json(_ object: [String: Any]) -> String {
        String(decoding: (try? JSONSerialization.data(withJSONObject: object)) ?? Data(), as: UTF8.self)
    }

    // MARK: - Text (the contract is in native/scene/hex/text_slots.h)

    private func rasterise(_ request: [String: Any]) {
        guard let id = request["id"] as? Int, let px = request["px"] as? Double else { return }
        let bitmap = (request["qr"] as? String).map { Self.drawQR($0, px: Int(px)) } ?? Self.drawText(request, px: px)
        guard let (context, baseline) = bitmap, let pixels = context.data else { return }
        hex_text(Int32(id), UInt32(context.width), UInt32(context.height), Int32(baseline),
                 pixels.assumingMemoryBound(to: UInt8.self))
    }

    private static func drawText(_ request: [String: Any], px: Double) -> (CGContext, Int)? {
        let text = (request["parts"] as? [[String: Any]] ?? []).map(resolve).joined()
        let outline = request["outline"] as? Double ?? 0, spacing = request["spacing"] as? Double ?? 0
        let font = CTFontCreateWithName("Outfit-\(request["weight"] as? Int ?? 550)" as CFString, px, nil)
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [
            .init(kCTFontAttributeName as String): font,
            .init(kCTKernAttributeName as String): spacing * px,
            .init(kCTForegroundColorFromContextAttributeName as String): true,
        ]))
        var up: CGFloat = 0, down: CGFloat = 0
        let width = CTLineGetTypographicBounds(line, &up, &down, nil)
        let margin = 2 + Int(outline.rounded(.up)), ascent = Int(up.rounded(.up)), descent = Int(down.rounded(.up))
        guard let context = bitmap(width: Int(width.rounded(.up)) + 2 * margin, height: ascent + descent + 2 * margin)
        else { return nil }

        func draw(_ mode: CGTextDrawingMode) {
            context.setTextDrawingMode(mode)
            context.textPosition = CGPoint(x: margin, y: margin + descent)   // y runs up
            CTLineDraw(line, context)
        }
        if outline > 0 {
            context.setStrokeColor(color("#090F20"))   // THEME.color.bg.board
            context.setLineWidth(2 * outline)
            context.setLineJoin(.round)
            draw(.stroke)
        }
        context.setFillColor(color(request["color"] as? String ?? ""))
        draw(.fill)
        return (context, margin + ascent)
    }

    /// The keys are spelled out for the catalog test, which collects the tr() calls.
    private static func resolve(_ part: [String: Any]) -> String {
        let n = part["n"] as? Int ?? 0
        switch part["key"] as? String {
        case "hud_hold": return tr("hud_hold")
        case "hud_next": return tr("hud_next")
        case "hud_empty": return tr("hud_empty")
        case "hud_level": return tr("hud_level", n)
        case "n_lines": return tr("n_lines", n)
        case "ko": return tr("ko")
        case "double": return tr("double")
        case "triple": return tr("triple")
        case "disconnected": return tr("disconnected")
        case "scan_to_rejoin": return tr("scan_to_rejoin")
        default: return part["lit"] as? String ?? ""
        }
    }

    /// Whole pixels per module, so the code stays crisp. The generator's image
    /// brings the quiet zone of one module.
    private static func drawQR(_ text: String, px: Int) -> (CGContext, Int)? {
        guard let code = QRCode.modules(for: text), let context = bitmap(width: px, height: px) else { return nil }
        let side = px / code.width * code.width, inset = (px - side) / 2
        context.setFillColor(color("#FFFFFF"))
        context.fill(CGRect(x: 0, y: 0, width: px, height: px))
        context.interpolationQuality = .none
        context.draw(code, in: CGRect(x: inset, y: inset, width: side, height: side))
        return (context, 0)
    }

    private static let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

    private static func bitmap(width: Int, height: Int) -> CGContext? {
        CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                  space: sRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    }

    /// "#B7C4DF"
    private static func color(_ hex: String) -> CGColor {
        let rgb = UInt32(hex.dropFirst(), radix: 16) ?? 0xFFFFFF
        return CGColor(colorSpace: sRGB, components: [16, 8, 0].map { CGFloat(rgb >> $0 & 0xFF) / 255 } + [1])!
    }
}
