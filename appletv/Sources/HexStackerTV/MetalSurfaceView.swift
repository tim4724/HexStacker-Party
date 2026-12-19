import SwiftUI
import UIKit

/// The Metal layer the shared renderer draws into, full screen beneath the
/// chrome. The HexHost owns it, not SwiftUI: the renderer keeps the layer for as
/// long as it is attached, so a view SwiftUI recreated would leave it drawing off
/// screen.
final class MetalSurfaceView: UIView {
    private let onChange: () -> Void

    override class var layerClass: AnyClass { CAMetalLayer.self }
    private var metalLayer: CAMetalLayer { layer as! CAMetalLayer }

    /// `onChange`: the surface exists, or its size, scale or safe area moved.
    init(onChange: @escaping () -> Void) {
        self.onChange = onChange
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        // Not the _sRGB variant: the quads already carry sRGB bytes. The renderer
        // sets the device itself.
        metalLayer.pixelFormat = .bgra8Unorm
        // Switching the TV's resolution moves the scale only, never the size in points.
        registerForTraitChanges([UITraitDisplayScale.self]) { (view: MetalSurfaceView, _: UITraitCollection) in
            view.sync()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() { super.layoutSubviews(); sync() }
    override func didMoveToWindow() { super.didMoveToWindow(); sync() }
    override func safeAreaInsetsDidChange() { super.safeAreaInsetsDidChange(); sync() }

    private func sync() {
        guard let screen = window?.screen, !bounds.isEmpty else { return }
        contentScaleFactor = screen.nativeScale
        // Before the renderer hears of it, which reads it off the layer.
        metalLayer.drawableSize = CGSize(width: (bounds.width * contentScaleFactor).rounded(),
                                         height: (bounds.height * contentScaleFactor).rounded())
        onChange()
    }

    /// Tells the core about the layer, which also makes it draw the next frame.
    /// False: the core took no surface.
    func attach() -> Bool {
        let size = metalLayer.drawableSize, scale = contentScaleFactor, safe = safeAreaInsets
        guard size.width > 0, size.height > 0 else { return false }
        return hex_surface(Unmanaged.passUnretained(metalLayer).toOpaque(),
                           UInt32(size.width), UInt32(size.height), Float(scale),
                           Float(safe.left * scale), Float(safe.top * scale),
                           Float(safe.right * scale), Float(safe.bottom * scale)) != 0
    }
}

struct MetalHostView: UIViewRepresentable {
    let host: HexHost

    func makeUIView(context: Context) -> MetalSurfaceView { host.surface }
    func updateUIView(_ view: MetalSurfaceView, context: Context) {}
}
