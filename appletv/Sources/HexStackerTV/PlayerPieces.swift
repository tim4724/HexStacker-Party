import SwiftUI

/// One piece per player colour (web PLAYER_PIECES, DisplayUI.js), so the art
/// stays with its owner: the mark on the lobby card and the winner's confetti.
/// Axial (q, r) cells of the engine's piece at the web's rotation.
enum PlayerPieces {
    static let cells: [[(q: CGFloat, r: CGFloat)]] = [
        [(1, 0), (0, 0), (-1, 0), (-1, 1)],     // d
        [(-1, 0), (0, 0), (0, -1), (1, -1)],    // o
        [(1, -1), (0, 0), (-1, 0)],             // V3
        [(1, 0), (0, 0), (0, 1)],               // T3
        [(-1, 1), (0, 0), (1, -1), (1, 0)],     // b
        [(-1, 0), (0, 0), (1, 0)],              // I3
        [(-1, 1), (0, 0), (1, 0)],              // V3, turned
        [(1, -1), (0, 0), (-1, 1)],             // I3, turned
    ]
}

/// A player's piece as the web's menu art (shared/HexArt.js centeredPieceArt):
/// rounded tiles in a `viewBox` centred on the piece, scaled to fit.
struct PieceShape: Shape {
    /// The solid tile, the lit top edge of its bevel, or the tile around that
    /// edge (fill it even-odd).
    enum Part { case face, highlight, body }

    let slot: Int
    let viewBox: CGSize
    var part = Part.face

    func path(in rect: CGRect) -> Path {
        let centers = PlayerPieces.cells[slot].map {
            CGPoint(x: 75 * $0.q, y: 50 * 3.0.squareRoot() * ($0.r + $0.q / 2))
        }
        let xs = centers.map(\.x), ys = centers.map(\.y)
        let mid = CGPoint(x: (xs.min()! + xs.max()!) / 2, y: (ys.min()! + ys.max()!) / 2)
        var piece = Path()
        for c in centers {
            let at = CGAffineTransform(translationX: c.x - mid.x, y: c.y - mid.y)
            if part != .highlight { piece.addPath(Self.face, transform: at) }
            if part != .face { piece.addPath(Self.highlight, transform: at) }
        }
        let scale = min(rect.width / viewBox.width, rect.height / viewBox.height)
        return piece.applying(CGAffineTransform(translationX: rect.midX, y: rect.midY).scaledBy(x: scale, y: scale))
    }

    // HexArt.js `outline`: M-15 -41H15Q23 -41 27 -34L43 -7Q47 0 43 7L27 34Q23 41 15 41
    // H-15Q-23 41 -27 34L-43 7Q-47 0 -43 -7L-27 -34Q-23 -41 -15 -41Z
    private static let face: Path = {
        var p = Path()
        p.move(to: CGPoint(x: -15, y: -41))
        p.addLine(to: CGPoint(x: 15, y: -41))
        p.addQuadCurve(to: CGPoint(x: 27, y: -34), control: CGPoint(x: 23, y: -41))
        p.addLine(to: CGPoint(x: 43, y: -7))
        p.addQuadCurve(to: CGPoint(x: 43, y: 7), control: CGPoint(x: 47, y: 0))
        p.addLine(to: CGPoint(x: 27, y: 34))
        p.addQuadCurve(to: CGPoint(x: 15, y: 41), control: CGPoint(x: 23, y: 41))
        p.addLine(to: CGPoint(x: -15, y: 41))
        p.addQuadCurve(to: CGPoint(x: -27, y: 34), control: CGPoint(x: -23, y: 41))
        p.addLine(to: CGPoint(x: -43, y: 7))
        p.addQuadCurve(to: CGPoint(x: -43, y: -7), control: CGPoint(x: -47, y: 0))
        p.addLine(to: CGPoint(x: -27, y: -34))
        p.addQuadCurve(to: CGPoint(x: -15, y: -41), control: CGPoint(x: -23, y: -41))
        p.closeSubpath()
        return p
    }()

    // HexArt.js: M-39 -12L-25 -35Q-21 -41 -14 -41H14Q21 -41 25 -35L39 -12L25 -30Q20 -36 13 -36
    // H-13Q-20 -36 -25 -30Z
    private static let highlight: Path = {
        var p = Path()
        p.move(to: CGPoint(x: -39, y: -12))
        p.addLine(to: CGPoint(x: -25, y: -35))
        p.addQuadCurve(to: CGPoint(x: -14, y: -41), control: CGPoint(x: -21, y: -41))
        p.addLine(to: CGPoint(x: 14, y: -41))
        p.addQuadCurve(to: CGPoint(x: 25, y: -35), control: CGPoint(x: 21, y: -41))
        p.addLine(to: CGPoint(x: 39, y: -12))
        p.addLine(to: CGPoint(x: 25, y: -30))
        p.addQuadCurve(to: CGPoint(x: 13, y: -36), control: CGPoint(x: 20, y: -36))
        p.addLine(to: CGPoint(x: -13, y: -36))
        p.addQuadCurve(to: CGPoint(x: -25, y: -30), control: CGPoint(x: -20, y: -36))
        p.closeSubpath()
        return p
    }()
}
