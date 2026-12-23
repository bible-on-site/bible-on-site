package com.tanah.daily929.dev.debugshell

import java.net.Inet6Address
import java.net.InetAddress
import java.net.URI
import java.net.URISyntaxException
import java.net.UnknownHostException

private const val MDNS_LOCAL_SUFFIX = ".local"
private const val IPV4_OCTET_COUNT = 4
private const val IPV4_OCTET_MAX = 255
private const val RFC1918_10_FIRST_OCTET = 10
private const val RFC1918_172_FIRST_OCTET = 172
private const val RFC1918_172_SECOND_START = 16
private const val RFC1918_172_SECOND_END = 31
private const val RFC1918_192_FIRST_OCTET = 192
private const val RFC1918_192_SECOND_OCTET = 168
private const val LINK_LOCAL_FIRST_OCTET = 169
private const val LINK_LOCAL_SECOND_OCTET = 254
private const val CGNAT_FIRST_OCTET = 100
private const val CGNAT_SECOND_START = 64
private const val CGNAT_SECOND_END = 127
private const val MULTICAST_FIRST_START = 224
private const val MULTICAST_FIRST_END = 239
private const val BROADCAST_OCTET = 255
private const val IPV6_BYTE_COUNT = 16
private const val IPV6_SEPARATOR = ':'
private const val IPV6_ZONE_SEPARATOR = '%'
private const val UNIQUE_LOCAL_MASK = 0xfe
private const val UNIQUE_LOCAL_PREFIX = 0xfc

internal data class LocalNetworkPermissionPlan(
    val immediateProbeKinds: List<DebugShellProbeKind>,
    val permissionGatedProbeKinds: List<DebugShellProbeKind>,
)

/**
 * Pure dispatch decision seam for Android's local-network runtime permission.
 * The Android runtime edge supplies the device SDK and current grant state;
 * host tests exercise every branch without a platform permission prompt.
 */
internal object LocalNetworkPermissionPlanner {
    fun plan(
        probeKinds: List<DebugShellProbeKind>,
        apiEndpoint: String,
        deviceSdkInt: Int,
        permissionGranted: Boolean,
        enforcementSdkInt: Int,
    ): LocalNetworkPermissionPlan {
        val requiresPermission = probeKinds.contains(DebugShellProbeKind.SIGNED_API) &&
            deviceSdkInt >= enforcementSdkInt &&
            !permissionGranted &&
            isLocalNetworkEndpoint(apiEndpoint)
        return if (requiresPermission) {
            LocalNetworkPermissionPlan(
                immediateProbeKinds = probeKinds.filterNot { kind -> kind == DebugShellProbeKind.SIGNED_API },
                permissionGatedProbeKinds = listOf(DebugShellProbeKind.SIGNED_API),
            )
        } else {
            LocalNetworkPermissionPlan(
                immediateProbeKinds = probeKinds,
                permissionGatedProbeKinds = emptyList(),
            )
        }
    }

    fun permissionDeniedResult(): DebugShellProbeResult = DebugShellProbeResult(
        kind = DebugShellProbeKind.SIGNED_API,
        status = DebugShellProbeStatus.DEGRADED,
        summary = "local network permission denied; signed API probe not dispatched",
        details = listOf("server availability was not tested"),
    )

    /**
     * Classifies IP-literal and mDNS endpoints against Android's documented local ranges.
     * Hostname resolution is deliberately outside this synchronous seam; non-IP hostnames
     * other than `.local` remain unclassified here rather than performing DNS on the UI thread.
     */
    fun isLocalNetworkEndpoint(endpointUrl: String): Boolean {
        val host = endpointHost(endpointUrl)?.let(::normalizeHost).orEmpty()
        val octets = ipv4Octets(host)
        return host.endsWith(MDNS_LOCAL_SUFFIX, ignoreCase = true) ||
            (octets != null && isLocalIpv4(octets)) ||
            isLocalIpv6(host)
    }

    private fun endpointHost(endpointUrl: String): String? = try {
        URI(endpointUrl).takeIf { uri -> uri.isAbsolute }?.host
    } catch (_: URISyntaxException) {
        null
    }

    private fun normalizeHost(host: String): String {
        val withoutBrackets = host.removePrefix("[").removeSuffix("]")
        return withoutBrackets.substringBefore(IPV6_ZONE_SEPARATOR).trimEnd('.')
    }

    private fun ipv4Octets(host: String): List<Int>? {
        val parts = host.split('.')
        val octets = parts.mapNotNull { part ->
            part.toIntOrNull()?.takeIf { octet ->
                part.length <= 3 && part.all { digit -> digit in '0'..'9' } && octet in 0..IPV4_OCTET_MAX
            }
        }
        return if (parts.size == IPV4_OCTET_COUNT && octets.size == IPV4_OCTET_COUNT) octets else null
    }

    private fun isLocalIpv4(octets: List<Int>): Boolean = when {
        octets[0] == RFC1918_10_FIRST_OCTET -> true
        octets[0] == RFC1918_172_FIRST_OCTET && octets[1] in RFC1918_172_SECOND_START..RFC1918_172_SECOND_END -> true
        octets[0] == RFC1918_192_FIRST_OCTET && octets[1] == RFC1918_192_SECOND_OCTET -> true
        octets[0] == LINK_LOCAL_FIRST_OCTET && octets[1] == LINK_LOCAL_SECOND_OCTET -> true
        octets[0] == CGNAT_FIRST_OCTET && octets[1] in CGNAT_SECOND_START..CGNAT_SECOND_END -> true
        octets[0] in MULTICAST_FIRST_START..MULTICAST_FIRST_END -> true
        octets.all { octet -> octet == BROADCAST_OCTET } -> true
        else -> false
    }

    private fun isLocalIpv6(host: String): Boolean {
        val address = if (host.contains(IPV6_SEPARATOR)) inet6Address(host) else null
        return address != null && (
            address.isLinkLocalAddress ||
                address.isSiteLocalAddress ||
                address.isMulticastAddress ||
                isUniqueLocalAddress(address)
            )
    }

    private fun inet6Address(host: String): Inet6Address? = try {
        InetAddress.getByName(host) as? Inet6Address
    } catch (_: UnknownHostException) {
        null
    }

    private fun isUniqueLocalAddress(address: Inet6Address): Boolean {
        val bytes = address.address
        return bytes.size == IPV6_BYTE_COUNT && (bytes[0].toInt() and UNIQUE_LOCAL_MASK) == UNIQUE_LOCAL_PREFIX
    }
}
