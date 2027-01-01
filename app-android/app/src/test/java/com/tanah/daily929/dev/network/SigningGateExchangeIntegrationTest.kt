package com.tanah.daily929.dev.network

import java.io.IOException
import java.net.URI
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test

/**
 * data-contracts AC-2 wire evidence: the Android signing pipeline and the Rust
 * access gate meet end-to-end. The enforce-mode local gate
 * (`API_REQUIRE_SIGNATURE=enforce API_SIGNING_KEYS=lane-key-1:lane-secret PORT=3004`)
 * rejects an unsigned Android request with 401 and accepts the same request when
 * the Android client signs it — the exact production contract. Skipped when no
 * enforce-mode local API is running.
 */
class SigningGateExchangeIntegrationTest {
    private val endpoint = URI.create("http://127.0.0.1:3004/")

    /** Skips the whole class unless the enforce-mode gate is actually rejecting. */
    @Before
    fun assumeEnforceModeGate() {
        val probe = GraphQLRequestFactory.makeRequest(GetStarterRevisionOperation(), endpoint)
        var transportFailure: String? = null
        val rejecting = try {
            JavaNetApiTransport().execute(probe).statusCode == HTTP_UNAUTHORIZED
        } catch (error: IOException) {
            transportFailure = error.message ?: error.javaClass.simpleName
            false
        }
        // CI exports ANDROID_LIVE_API_INTEGRATION_REQUIRED=true so a missing or
        // misconfigured gate fails the lane instead of passing it through the
        // skip — see GraphQLSchemaContractIntegrationTest.
        val message =
            "no enforce-mode local API at 127.0.0.1:3004 (${transportFailure ?: "not rejecting unsigned"})" +
                " — start one with " +
                "API_REQUIRE_SIGNATURE=enforce API_SIGNING_KEYS=lane-key-1:lane-secret PORT=3004"
        if (System.getenv("ANDROID_LIVE_API_INTEGRATION_REQUIRED") == "true") {
            assertTrue(message, rejecting)
        } else {
            assumeTrue(message, rejecting)
        }
    }

    /** The unsigned development lane is refused server-side exactly as the production contract demands. */
    @Test
    fun unsignedRequestsAreRejectedServerSide() {
        try {
            unsignedService().getStarterRevision()
            fail("the enforce gate accepted an unsigned request")
        } catch (error: GraphQLOperationException.HttpStatus) {
            assertEquals(HTTP_UNAUTHORIZED, error.statusCode)
        }
    }

    /** The Android signing pipeline produces requests the production-shape gate validates. */
    @Test
    fun signedRequestsAreValidatedServerSide() {
        val signingTransport = SigningApiTransport(
            credentialProvider = ApiSigningCredentialProvider(
                packagedAssetReader = { LANE_CREDENTIAL },
                environment = { null },
            ),
            delegate = JavaNetApiTransport(),
        )
        val signedService = ReaderGraphQLService(GraphQLOperationClient(endpoint, signingTransport))
        val revision = signedService.getStarterRevision()
        assertNotNull("the gate did not validate the signed request", revision)
        assertTrue("the validated request returned an empty revision", !revision.isNullOrBlank())
    }

    private fun unsignedService() = ReaderGraphQLService(
        GraphQLOperationClient(endpoint, JavaNetApiTransport()),
    )

    private companion object {
        private const val LANE_CREDENTIAL = "lane-key-1:lane-secret"
        private const val HTTP_UNAUTHORIZED = 401
    }
}
