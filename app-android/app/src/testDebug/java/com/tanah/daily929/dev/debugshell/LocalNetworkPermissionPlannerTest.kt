package com.tanah.daily929.dev.debugshell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val EMULATOR_API_ENDPOINT = "http://10.0.2.2:3003"
private const val PUBLIC_API_ENDPOINT = "https://api.xn--febl3a.com"
private const val ANDROID_16_SDK = 36
private const val ANDROID_17_SDK = 37

/** Host coverage for the debug shell's local-network permission dispatch decisions. */
class LocalNetworkPermissionPlannerTest {
    /** Verifies Android 17's emulator host-loopback alias gates only the signed-API probe. */
    @Test
    fun plannerGatesOnlySignedApiForAndroid17LocalEndpoint() {
        val plan = plan(probeKinds = DebugShellProbeKind.entries.toList())

        assertEquals(
            listOf(
                DebugShellProbeKind.BUNDLED_SQLITE,
                DebugShellProbeKind.STORAGE_ROUND_TRIP,
                DebugShellProbeKind.LEGACY_MIGRATION,
                DebugShellProbeKind.FIREBASE_CONTINUITY,
                DebugShellProbeKind.CONTENT_REFERENCES,
                DebugShellProbeKind.DIAGNOSTICS_DEGRADATION,
            ),
            plan.immediateProbeKinds,
        )
        assertEquals(listOf(DebugShellProbeKind.SIGNED_API), plan.permissionGatedProbeKinds)
    }

    /** Verifies an existing grant lets the signed-API probe dispatch without another prompt. */
    @Test
    fun plannerDispatchesSignedApiWhenPermissionAlreadyGranted() {
        val plan = plan(
            probeKinds = listOf(DebugShellProbeKind.SIGNED_API),
            permissionGranted = true,
        )

        assertEquals(listOf(DebugShellProbeKind.SIGNED_API), plan.immediateProbeKinds)
        assertTrue(plan.permissionGatedProbeKinds.isEmpty())
    }

    /** Verifies pre-enforcement platform versions keep the legacy implicit local-network access path. */
    @Test
    fun plannerDispatchesSignedApiBeforeAndroid17() {
        val plan = plan(
            probeKinds = listOf(DebugShellProbeKind.SIGNED_API),
            deviceSdkInt = ANDROID_16_SDK,
        )

        assertEquals(listOf(DebugShellProbeKind.SIGNED_API), plan.immediateProbeKinds)
        assertTrue(plan.permissionGatedProbeKinds.isEmpty())
    }

    /** Verifies public API endpoints are never gated by the local-network permission flow. */
    @Test
    fun plannerDispatchesSignedApiForPublicEndpoint() {
        val plan = plan(
            probeKinds = listOf(DebugShellProbeKind.SIGNED_API),
            apiEndpoint = PUBLIC_API_ENDPOINT,
        )

        assertEquals(listOf(DebugShellProbeKind.SIGNED_API), plan.immediateProbeKinds)
        assertTrue(plan.permissionGatedProbeKinds.isEmpty())
    }

    /** Verifies non-network probes are never delayed when a batch does not use the signed API. */
    @Test
    fun plannerDoesNotGateBatchWithoutSignedApi() {
        val probeKinds = listOf(
            DebugShellProbeKind.BUNDLED_SQLITE,
            DebugShellProbeKind.STORAGE_ROUND_TRIP,
        )

        val plan = plan(probeKinds = probeKinds)

        assertEquals(probeKinds, plan.immediateProbeKinds)
        assertTrue(plan.permissionGatedProbeKinds.isEmpty())
    }

    /** Verifies the classifier covers Android's documented IPv4, multicast, broadcast, and mDNS local shapes. */
    @Test
    fun endpointClassificationMatchesDocumentedLocalNetworkShapes() {
        val localEndpoints = listOf(
            EMULATOR_API_ENDPOINT,
            "http://10.255.255.255",
            "http://172.16.0.1",
            "http://172.31.255.255",
            "http://192.168.1.1",
            "http://169.254.0.1",
            "http://100.64.0.1",
            "http://100.127.255.255",
            "http://224.0.0.1",
            "http://239.255.255.255",
            "http://255.255.255.255",
            "http://printer.local",
            "http://printer.LOCAL.",
        )

        for (endpoint in localEndpoints) {
            assertTrue(endpoint, LocalNetworkPermissionPlanner.isLocalNetworkEndpoint(endpoint))
        }
    }

    /** Verifies deterministic local IPv6 literals are gated without resolving hostnames. */
    @Test
    fun endpointClassificationMatchesLocalIpv6LiteralShapes() {
        val localEndpoints = listOf(
            "http://[fe80::1]",
            "http://[fc00::1]",
            "http://[fd00::1]",
            "http://[fec0::1]",
            "http://[ff02::1]",
        )

        for (endpoint in localEndpoints) {
            assertTrue(endpoint, LocalNetworkPermissionPlanner.isLocalNetworkEndpoint(endpoint))
        }
    }

    /** Verifies loopback, public endpoints, range boundaries, and malformed input stay outside the prompt path. */
    @Test
    fun endpointClassificationRejectsNonLocalEndpoints() {
        val nonLocalEndpoints = listOf(
            PUBLIC_API_ENDPOINT,
            "http://127.0.0.1:3003",
            "http://localhost:3003",
            "http://172.15.255.255",
            "http://172.32.0.0",
            "http://100.63.255.255",
            "http://100.128.0.0",
            "http://223.255.255.255",
            "http://240.0.0.1",
            "http://[::1]",
            "http://[2001:4860:4860::8888]",
            "not absolute",
        )

        for (endpoint in nonLocalEndpoints) {
            assertFalse(endpoint, LocalNetworkPermissionPlanner.isLocalNetworkEndpoint(endpoint))
        }
    }

    /** Verifies denial is reported as an undispatched permission state rather than transport unavailability. */
    @Test
    fun permissionDeniedResultIsDistinctFromTransportUnavailability() {
        val result = LocalNetworkPermissionPlanner.permissionDeniedResult()

        assertEquals(DebugShellProbeKind.SIGNED_API, result.kind)
        assertEquals(DebugShellProbeStatus.DEGRADED, result.status)
        assertEquals("local network permission denied; signed API probe not dispatched", result.summary)
        assertEquals(listOf("server availability was not tested"), result.details)
    }

    private fun plan(
        probeKinds: List<DebugShellProbeKind>,
        apiEndpoint: String = EMULATOR_API_ENDPOINT,
        deviceSdkInt: Int = ANDROID_17_SDK,
        permissionGranted: Boolean = false,
    ): LocalNetworkPermissionPlan = LocalNetworkPermissionPlanner.plan(
        probeKinds = probeKinds,
        apiEndpoint = apiEndpoint,
        deviceSdkInt = deviceSdkInt,
        permissionGranted = permissionGranted,
        enforcementSdkInt = ANDROID_17_SDK,
    )
}
