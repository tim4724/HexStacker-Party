package com.hexstacker.core.net

/** The endpoints the host hands to the engine and to WebRTC. Mirror of public/shared/protocol.js. */
object RelayConfig {
    const val RELAY_URL = "wss://ws.hexstacker.com"
    const val STUN_URL = "stun:stun.hexstacker.com:3478"

    /** Where phones load the controller (QR target) in a shipped build. */
    const val DEFAULT_CONTROLLER_BASE_URL = "https://hexstacker.com"

    /**
     * The origin the QR / join URL actually points at. The web display reads this off
     * `window.location` for free, so a preview deploy retargets its own QR automatically;
     * a TV app has no origin to read, which is why the knob is explicit. Production
     * unless a debug launch calls [setControllerBase] (`--es hexHost`, see MainActivity),
     * which nothing in a shipped build does.
     */
    var controllerBaseUrl: String = DEFAULT_CONTROLLER_BASE_URL
        private set

    /**
     * Point the QR / join URL at another origin, e.g. a branch preview. Call before the
     * engine boots, which takes the origin. A null/blank/unusable value leaves production
     * in place, so the caller can hand the raw launch value straight through. Mirrored by
     * Protocol.setControllerBase (Swift).
     */
    fun setControllerBase(raw: String?) {
        normalizedBase(raw)?.let { controllerBaseUrl = it }
    }

    /**
     * [raw] as a bare origin: trimmed, scheme defaulted to https, any path or trailing
     * slash dropped ("preview-x.hexstacker.com" -> "https://preview-x.hexstacker.com").
     * null when it names no host or carries a scheme a phone can't open.
     */
    fun normalizedBase(raw: String?): String? {
        var s = raw?.trim().orEmpty()
        if (s.isEmpty()) return null
        if (!s.contains("://")) s = "https://$s"
        val scheme = s.substringBefore("://").lowercase()
        if (scheme != "http" && scheme != "https") return null
        val authority = s.substringAfter("://").takeWhile { it != '/' && it != '?' && it != '#' }
        if (authority.isEmpty()) return null
        return "$scheme://$authority"
    }
}
