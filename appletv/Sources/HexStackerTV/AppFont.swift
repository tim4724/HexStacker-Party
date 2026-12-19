import UIKit

/// Outfit, the web's one face (theme.css --font-brand), as the static
/// instances scripts/gen-outfit-statics.sh bakes: PostScript name
/// "Outfit-<weight>". A web weight takes the nearest instance.
enum AppFont {
    static let medium = "Outfit-550"
    static let semibold = "Outfit-650"
    static let bold = "Outfit-700"
    static let extraBold = "Outfit-800"
    static let black = "Outfit-900"

    /// Ascent plus descent in em: the height of one line.
    static let lineHeight: CGFloat = 1.26

    // The board HUD's names for its two bold faces.
    static let name = bold
    static let brandBold = bold

    /// Width of `text` on one line (`tracking` in em).
    static func width(of text: String, font: String, size: CGFloat, tracking: CGFloat) -> CGFloat {
        let face = UIFont(name: font, size: size) ?? .systemFont(ofSize: size)
        return (text as NSString).size(withAttributes: [.font: face, .kern: size * tracking]).width
    }
}
