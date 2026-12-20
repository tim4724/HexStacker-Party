import Foundation

/// The addresses the display is configured with. Everything on the wire itself
/// is the shared core's (native/session).
enum Protocol {
    static let relayURL = "wss://ws.hexstacker.com"
    static let stunURL = "stun:stun.hexstacker.com:3478"

    /// Where phone controllers load the web controller (the QR target). The web
    /// display reads this off `window.location`; a TV app has no origin to read.
    static let controllerBaseURL = "https://hexstacker.com"

    /// `raw` as a bare origin: trimmed, scheme defaulted to https, any path or
    /// trailing slash dropped ("preview-x.hexstacker.com" -> "https://preview-x.hexstacker.com").
    /// nil when it names no host or carries a scheme a phone can't open.
    static func normalizedBase(_ raw: String?) -> String? {
        guard var s = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty else { return nil }
        if !s.contains("://") { s = "https://" + s }
        guard let sep = s.range(of: "://") else { return nil }
        let scheme = String(s[s.startIndex..<sep.lowerBound]).lowercased()
        guard scheme == "http" || scheme == "https" else { return nil }
        let authority = s[sep.upperBound...].prefix { $0 != "/" && $0 != "?" && $0 != "#" }
        guard !authority.isEmpty else { return nil }
        return "\(scheme)://\(authority)"
    }
}
