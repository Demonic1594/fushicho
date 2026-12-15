package dev.fushicho.loader.logic

/**
 * The same rule as the core's noTrack tweak: Discord's analytics endpoints are
 * `/api[/vN]/science`, `/metrics` and `/track` on discord.com or discordapp.com (and subdomains).
 */
object AnalyticsUrl {
    private val HOSTS = listOf("discord.com", "discordapp.com")
    private val PATH = Regex("^/api(?:/v\\d+)?/(?:science|metrics|track)(?:/|$)", RegexOption.IGNORE_CASE)
    private val PORT = Regex(":\\d*$")
    private val PARTS = Regex("^(?:([a-z][a-z0-9+.-]*):)?(?://([^/?#]*))?([^?#]*)", RegexOption.IGNORE_CASE)

    fun isAnalytics(url: String?): Boolean {
        val m = PARTS.find(url?.trim() ?: return false) ?: return false
        val scheme = m.groupValues[1]
        val authority = m.groups[2]?.value ?: return false
        if (scheme.isNotEmpty() && !scheme.equals("http", true) && !scheme.equals("https", true)) return false
        var host = authority.substringAfterLast('@').replace(PORT, "").lowercase().removeSuffix(".")
        if (host.isEmpty()) return false
        if (HOSTS.none { host == it || host.endsWith(".$it") }) return false
        return PATH.containsMatchIn(m.groupValues[3])
    }

    /** Host and path only, so a logged URL never carries query parameters. */
    fun describe(url: String): String {
        val m = PARTS.find(url.trim()) ?: return "?"
        return (m.groups[2]?.value?.substringAfterLast('@') ?: "") + m.groupValues[3]
    }
}
