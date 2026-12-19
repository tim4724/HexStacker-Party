import SwiftUI

/// The web viewport in points: the chrome sizes with CSS vh/vw/vmin and
/// clamp(), and mirrors them against the whole screen so it renders the web's
/// proportions. Layout still happens inside the title-safe area, so a web
/// position measured from a screen edge subtracts that edge's `safe` inset.
struct Vp {
    let w: CGFloat
    let h: CGFloat
    let safe: EdgeInsets

    init(fullScreenOf geo: GeometryProxy) {
        safe = geo.safeAreaInsets
        w = max(geo.size.width + safe.leading + safe.trailing, 1)
        h = max(geo.size.height + safe.top + safe.bottom, 1)
    }

    var vmin: CGFloat { min(w, h) }

    /// clamp(lo, pct·vh, hi) in points.
    func vh(_ lo: CGFloat, _ pct: CGFloat, _ hi: CGFloat) -> CGFloat {
        min(max(lo, h * pct / 100), hi)
    }

    /// clamp(lo, pct·vw, hi) in points.
    func vw(_ lo: CGFloat, _ pct: CGFloat, _ hi: CGFloat) -> CGFloat {
        min(max(lo, w * pct / 100), hi)
    }

    /// web #start-btn.
    var startButton: ButtonMetrics {
        let font = min(h * 0.0355, w * 0.032)
        return ButtonMetrics(font: font, height: min(h * 0.094, w * 0.08), hPad: font * 1.65,
                             minWidth: min(h * 0.47, w * 0.41), tracking: 0)
    }

    /// The web's overlay action buttons (pause, reconnect, results).
    var overlayButton: ButtonMetrics {
        .padded(font: vh(17.6, 2.4, 27.2), vPad: vh(14.4, 2, 27.2), hPad: vw(24, 3, 48),
                minWidth: vh(260, 34, 420))
    }

    /// The results buttons beside the highscores (web .has-global).
    var slimButton: ButtonMetrics {
        .padded(font: max(12, h * 0.029), vPad: h * 0.017, hPad: w * 0.02, minWidth: w * 0.16)
    }
}

/// A pill button's size (web .btn).
struct ButtonMetrics {
    let font: CGFloat
    let height: CGFloat
    let hPad: CGFloat
    let minWidth: CGFloat
    /// Letter-spacing in em.
    let tracking: CGFloat

    /// A button sized by its padding around one line of text.
    static func padded(font: CGFloat, vPad: CGFloat, hPad: CGFloat, minWidth: CGFloat) -> ButtonMetrics {
        ButtonMetrics(font: font, height: font * AppFont.lineHeight + vPad * 2, hPad: hPad,
                      minWidth: minWidth, tracking: 0.06)
    }
}
