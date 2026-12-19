import SwiftUI

@main
struct HexStackerApp: App {
    var body: some Scene {
        WindowGroup {
            RootHost()
                .ignoresSafeArea()
        }
    }
}

/// UIKit shim between the SwiftUI lifecycle and the chrome: the root view
/// controller owns the remote's focus-independent buttons (Play/Pause, Menu)
/// via pressesBegan. SwiftUI's onPlayPauseCommand/onExitCommand ride the focus
/// chain and are never delivered while nothing is focusable (countdown, live
/// gameplay), which is exactly when Play/Pause = pause and Menu = pause
/// matter. As the root, this controller sits in every responder chain, focused
/// or not. Select and the d-pad stay with the native focus engine.
private struct RootHost: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> PressHostController { PressHostController() }
    func updateUIViewController(_ controller: PressHostController, context: Context) {}
}

final class PressHostController: UIViewController {
    private let model = DisplayModel()

    override func viewDidLoad() {
        super.viewDidLoad()
        // Pin Dynamic Type: the chrome is a fixed proportional canvas (Dimens.swift's
        // Vp), so text that scales independently of it has nowhere to go. tvOS ships no
        // text-size control today, which makes this a no-op, and that is the point. It
        // states the constraint instead of leaving it to Apple's settings screen, and
        // matches the Android pin (MainActivity's LocalDensity). Font.custom(_:size:)
        // is Dynamic-Type-relative, so without this the sizes are not actually fixed.
        let host = UIHostingController(
            rootView: DisplayRootView(model: model).dynamicTypeSize(.large))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        // The brand colour instead of the default systemBackground: the hosting
        // view is visible for a beat between the launch screen and SwiftUI's
        // first frame, and systemBackground flashed light grey there.
        view.backgroundColor = UIColor(UITheme.bgPrimary)
        host.view.backgroundColor = view.backgroundColor
        view.addSubview(host.view)
        host.didMove(toParent: self)

        // Unplugging HDMI (or a TV renegotiating it) resigns the scene without
        // backgrounding it, and once it reactivates SwiftUI never advances an
        // animation again: every fade, join drop and pop stays at its first
        // frame until a background/foreground cycle. Moving the hosting view
        // through the window restarts it, in-flight animations included.
        let center = NotificationCenter.default
        center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.resignedInForeground = true
        }
        center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.resignedInForeground = false
        }
        center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self, weak host] _ in
            guard let self, let host, self.resignedInForeground else { return }
            self.resignedInForeground = false
            host.view.removeFromSuperview()
            self.view.addSubview(host.view)
        }
    }

    private var resignedInForeground = false

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        guard !model.galleryMode else {
            // Gallery: Play/Pause advances the carousel; everything else is
            // swallowed so a stray press can't disturb a frozen capture.
            for press in presses where press.type == .playPause { model.advanceGallery() }
            return
        }
        var handled = false
        for press in presses {
            switch press.type {
            case .playPause:
                model.playPause()
                handled = true
            case .menu:
                // Only the lobby root declines; the press then falls through
                // to super for the default exit to the home screen.
                handled = model.handleMenu()
            default:
                break
            }
        }
        if !handled { super.pressesBegan(presses, with: event) }
    }
}
