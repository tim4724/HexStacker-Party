import UIKit
import CoreImage
import CoreImage.CIFilterBuiltins

/// Generates a crisp QR code image for the controller join URL using CoreImage.
/// Matches the web display's EC level L. CoreImage adds its own quiet zone, so
/// the server's non-standard 1-module quiet zone is not replicated.
enum QRCode {
    // A CIContext is expensive to build (Apple: create as few as possible and
    // reuse them).
    private static let ciContext = CIContext()

    // Recent renders, keyed by payload+size. The lobby re-renders on every roster
    // change with an unchanged join URL, so without this each join/leave pays a
    // full CIFilter render + CGImage readback for an identical code. A small
    // dictionary (not a single entry): a card and the code inside it are two
    // keys. Main-thread only.
    private static var renderCache: [String: UIImage] = [:]

    private static func cached(_ key: String, make: () -> UIImage?) -> UIImage? {
        if let hit = renderCache[key] { return hit }
        guard let image = make() else { return nil }
        if renderCache.count > 8 { renderCache.removeAll() }   // tiny working set
        renderCache[key] = image
        return image
    }

    /// Black modules on CLEAR, for compositing onto an existing card as plain
    /// content. The lobby card needs this instead of blending a white-backed
    /// image: a `.blendMode(.multiply)` child must composite against the
    /// backdrop, so SwiftUI hoists it out of the entrance band's animating
    /// group and the pattern stops tracking the card's slide (it faded in at
    /// the settled position — user-visible bug).
    private static func maskImage(for string: String, sidePixels: CGFloat = 600) -> UIImage? {
        cached("\(sidePixels)|\(string)") { render(string, sidePixels: sidePixels) }
    }

    /// A join card: white rounded card + black modules baked into ONE bitmap,
    /// drawn by a single Image view. Composed as Shape + overlay(Image), the
    /// bitmap pattern stayed pinned at its layout position while the vector
    /// card rode the entrance band's animated offset (measured frame-by-frame);
    /// a .drawingGroup() instead made the whole card skip the entrance fade and
    /// pop in at the tail. A lone Image layer animates like any other leaf.
    /// The code is a `side` square; a taller `height` leaves equal white bands
    /// above and below it (the lobby card's heading and address). Empty
    /// payload = blank white card.
    static func cardImage(for string: String, side: CGFloat, height: CGFloat? = nil,
                          cornerRadius: CGFloat, padding: CGFloat) -> UIImage {
        let height = height ?? side
        let key = "card|\(side)|\(height)|\(cornerRadius)|\(padding)|\(string)"
        let image = cached(key) {
            UIGraphicsImageRenderer(size: CGSize(width: side, height: height)).image { ctx in
                UIColor.white.setFill()
                // Not UIBezierPath, whose corners are no CSS ones.
                ctx.cgContext.addPath(CGPath(roundedRect: CGRect(x: 0, y: 0, width: side, height: height),
                                             cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil))
                ctx.cgContext.fillPath()
                if !string.isEmpty, let qr = maskImage(for: string) {
                    ctx.cgContext.interpolationQuality = .none   // hard module edges
                    qr.draw(in: CGRect(x: 0, y: (height - side) / 2, width: side, height: side)
                        .insetBy(dx: padding, dy: padding))
                }
            }
        }
        return image ?? UIImage()
    }

    private static func generate(_ string: String) -> CIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(string.utf8)
        filter.correctionLevel = "L"
        return filter.outputImage
    }

    /// Black on white, one pixel per module, with a quiet zone of one module: what a
    /// board's rejoin code is drawn from.
    static func modules(for string: String) -> CGImage? {
        generate(string).flatMap { ciContext.createCGImage($0, from: $0.extent) }
    }

    private static func render(_ string: String, sidePixels: CGFloat) -> UIImage? {
        // black-on-white -> white-on-black -> alpha mask -> zero the RGB:
        // opaque BLACK modules, everything else fully transparent.
        let inverted = CIFilter.colorInvert()
        inverted.inputImage = generate(string)
        let masked = CIFilter.maskToAlpha()
        masked.inputImage = inverted.outputImage
        let blacked = CIFilter.colorMatrix()
        blacked.inputImage = masked.outputImage
        blacked.rVector = CIVector(x: 0, y: 0, z: 0, w: 0)
        blacked.gVector = CIVector(x: 0, y: 0, z: 0, w: 0)
        blacked.bVector = CIVector(x: 0, y: 0, z: 0, w: 0)
        blacked.aVector = CIVector(x: 0, y: 0, z: 0, w: 1)
        guard let output = blacked.outputImage else { return nil }

        // Scale the tiny module image up to the requested pixel size, nearest-neighbor.
        let scale = sidePixels / output.extent.width
        let scaled = output.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        guard let cg = ciContext.createCGImage(scaled, from: scaled.extent) else { return nil }
        return UIImage(cgImage: cg)
    }
}
