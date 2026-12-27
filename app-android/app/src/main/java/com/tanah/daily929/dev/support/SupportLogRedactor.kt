package com.tanah.daily929.dev.support

import java.net.InetAddress
import java.net.UnknownHostException

internal object SupportLogRedactor {
    private const val REDACTED = "[REDACTED]"
    private const val CREDENTIAL_KEY =
        """(?:authorization|proxy[-_]?authorization|[\w.-]*(?:api[-_]?key|token|secret|pass(?:word|wd)|credential)[\w.-]*)"""
    private val bearer = Regex("""(?i)\bbearer[ \t]+[\w./+=~%-]+""")
    private val header = Regex("""(?im)^([ \t]*(?:proxy-)?authorization[ \t]*:[ \t]*)[^\r\n]+""")
    private val authorization = Regex(
        """(?i)(\b(?:proxy[-_]?)?authorization[ \t]*[:=][ \t]*)(?:basic|bearer|digest)[ \t]+[^\r\n]+""",
    )
    private val credentials = Regex(
        """(?i)(?<![\w.-])(["']?$CREDENTIAL_KEY["']?[ \t]*[:=][ \t]*)""" +
            """(\[REDACTED\]|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s&,;}"']+)""",
    )
    private val email = Regex(
        """(?i)(\b(?:email|model)=)?[\p{L}\d.!#$%&'*+/=?^_`{|}~-]+(?:@|%40)(?:[\p{L}\d-]+\.)+[\p{L}\d-]+""",
    )
    private val ipv4 = Regex("""(?<![\w.])(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?!\w|\.[0-9])""")
    private val ipv6 = Regex(
        """(?i)(?<![\w:])[0-9a-f:]*:[0-9a-f:]*:[0-9a-f:]*(?:\.[0-9]{1,3}){0,3}(?:%[\w.-]+)?(?![\w:])""",
    )
    private val phone = Regex("""(?<![\w.:])(?:\+|\()?[0-9](?:[ \t().-]*[0-9]){8,14}(?![\w.:+-])""")
    private const val PERSONAL_ROOT = """(?:[a-z]:)?[/\\](?:users|home|storage|sdcard|mnt|data|var/folders)[/\\]"""
    private val personalPath = Regex(
        """(?i)"$PERSONAL_ROOT[^"\r\n]*"|'$PERSONAL_ROOT[^'\r\n]*'|$PERSONAL_ROOT[^\s"'<>|?&,;]*""",
    )

    fun redact(text: String): String {
        val withoutHeaders = header.replace(text) { it.groupValues[1] + REDACTED }
        val withoutAuthorization = authorization.replace(withoutHeaders) { it.groupValues[1] + REDACTED }
        val withoutBearer = bearer.replace(withoutAuthorization, REDACTED)
        val withoutCredentials = credentials.replace(withoutBearer) { it.groupValues[1] + REDACTED }
        val withoutIpv6 = ipv6.replace(withoutCredentials) {
            if (isIpv6Literal(it.value)) REDACTED else it.value
        }
        val withoutEmails = email.replace(withoutIpv6) { it.groupValues[1] + REDACTED }
        return listOf(personalPath, ipv4, phone).fold(withoutEmails) { value, pattern ->
            pattern.replace(value, REDACTED)
        }
    }

    private fun isIpv6Literal(candidate: String): Boolean = try {
        // The candidate contains colons and only literal-address characters, so no DNS lookup occurs.
        InetAddress.getByName(candidate.substringBefore('%'))
        true
    } catch (_: UnknownHostException) {
        false
    }
}
