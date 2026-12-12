import MetalKit
import SpriteKit
import SwiftUI
import HexStackerKit

/// Keep SpriteKit's scene and actions, but give MetalKit control of drawable
/// acquisition and presentation. SKView stalled for multiple refreshes during
/// intermittent lock bursts on Apple TV 4K even with short GPU command times.
struct BoardSurface: UIViewRepresentable {
    let scene: BoardScene
    let idle: Bool

    private var fps: Int {
        idle ? DisplayModel.idleFramesPerSecond : UIScreen.main.maximumFramesPerSecond
    }

    func makeUIView(context: Context) -> UIView {
        let debug = ProcessInfo.processInfo.environment["HEXFPS"] != nil
        if let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() {
            return MetalBoardView(scene: scene, queue: queue, fps: fps, debug: debug)
        }
        // Keep the scene ticking if queue allocation fails. Transparency lets
        // the plum background show through until SKView's first scene frame.
        let view = SKView(frame: UIScreen.main.bounds)
        view.allowsTransparency = true
        view.ignoresSiblingOrder = true
        view.preferredFramesPerSecond = fps
        view.showsFPS = debug
        view.showsNodeCount = debug
        view.presentScene(scene)
        return view
    }

    func updateUIView(_ view: UIView, context: Context) {
        if let metal = view as? MTKView, metal.preferredFramesPerSecond != fps {
            metal.preferredFramesPerSecond = fps
        } else if let sprite = view as? SKView, sprite.preferredFramesPerSecond != fps {
            sprite.preferredFramesPerSecond = fps
        }
    }
}

private final class MetalBoardView: MTKView {
    private let board: BoardScene
    private let renderer: SKRenderer
    private let queue: MTLCommandQueue
    private var counter: UILabel?
    private var frameCount = 0
    private var countStart = CACurrentMediaTime()

    init(scene: BoardScene, queue: MTLCommandQueue, fps: Int, debug: Bool) {
        self.queue = queue
        renderer = SKRenderer(device: queue.device)
        board = scene
        super.init(frame: UIScreen.main.bounds, device: queue.device)
        presentsWithTransaction = true
        backgroundColor = SKTheme.bgPrimary
        let bg = Theme.bgPrimary
        clearColor = MTLClearColorMake(Double(bg.r) / 255, Double(bg.g) / 255, Double(bg.b) / 255, 1)
        preferredFramesPerSecond = fps
        renderer.ignoresSiblingOrder = true
        renderer.scene = scene
        if debug {
            renderer.showsNodeCount = true
            let label = UILabel()
            label.font = .monospacedDigitSystemFont(ofSize: 22, weight: .medium)
            label.textColor = .white
            label.backgroundColor = .black
            addSubview(label)
            counter = label
        }
    }

    @available(*, unavailable)
    required init(coder: NSCoder) { fatalError() }

    override func draw(_ rect: CGRect) {
        guard window != nil, !bounds.isEmpty, UIApplication.shared.applicationState != .background else { return }
        board.attach(size: bounds.size, insets: safeAreaInsets)
        // The scene drives the engine clock and presence checks. Tick even
        // when a transition temporarily leaves us without a drawable.
        let now = CACurrentMediaTime()
        renderer.update(atTime: now)
        guard let buffer = queue.makeCommandBuffer(),
              let pass = currentRenderPassDescriptor, let drawable = currentDrawable else {
            PerfProbe.shared?.drawableUnavailable()
            return
        }
        renderer.render(withViewport: CGRect(origin: .zero, size: drawableSize),
                        commandBuffer: buffer, renderPassDescriptor: pass)
        PerfProbe.shared?.track(drawable, buffer: buffer, fps: preferredFramesPerSecond)
        // Join the same Core Animation transaction as the SwiftUI overlays.
        // Schedule the GPU work before presenting, without waiting for it to finish.
        buffer.commit()
        buffer.waitUntilScheduled()
        drawable.present()
        if let counter {
            frameCount += 1
            if now - countStart >= 0.5 {
                counter.text = String(format: " %.1f fps ", Double(frameCount) / (now - countStart))
                counter.sizeToFit()
                counter.frame.origin = CGPoint(x: safeAreaInsets.left, y: safeAreaInsets.top)
                frameCount = 0
                countStart = now
            }
        }
    }
}
