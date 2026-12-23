package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.composition.ReaderGraphQLServiceFactory
import com.tanah.daily929.dev.config.LayeredAppConfiguration
import com.tanah.daily929.dev.contract.ApiRequestSigner
import com.tanah.daily929.dev.network.ApiSigningCredentialProvider
import com.tanah.daily929.dev.network.ApiTransport
import com.tanah.daily929.dev.network.CapturingLoopbackServer
import com.tanah.daily929.dev.network.JavaNetApiTransport
import com.tanah.daily929.dev.network.LOOPBACK_SERVER_PATH
import com.tanah.daily929.dev.network.RecordingReaderTransport
import com.tanah.daily929.dev.network.SigningApiTransport
import com.tanah.daily929.dev.network.operationName
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val HTTP_UNAVAILABLE = 503

/** Host coverage for the debug shell's signed-API probe interaction layer. */
class SignedApiProbeTest {
    /** Verifies the probe executes the composed reader operation through the signing transport over loopback HTTP. */
    @Test
    fun signedApiProbeExecutesSignedReaderOperationOverLoopbackHttp() {
        CapturingLoopbackServer(responseText = STARTER_REVISION_RESPONSE).use { server ->
            val credentialProvider = ApiSigningCredentialProvider(
                packagedAssetReader = { syntheticSigningCredential() },
                environment = { null },
            )
            val transport = SigningApiTransport(
                credentialProvider = credentialProvider,
                delegate = JavaNetApiTransport(),
            )
            val probe = probe(
                transport = transport,
                endpoint = server.origin + LOOPBACK_SERVER_PATH,
                credentialProvider = credentialProvider,
            )

            val result = probe.run()

            assertEquals(DebugShellProbeStatus.SUCCESS, result.status)
            assertTrue(result.summary.contains("signed credential channel"))
            assertTrue(result.summary.contains("starter revision present"))
            assertEquals("GetStarterRevision", operationName(server.body))
            assertEquals(SYNTHETIC_KEY_ID, server.firstHeader(ApiRequestSigner.KEY_ID_HEADER))
            assertFalse(server.firstHeader(ApiRequestSigner.TIMESTAMP_HEADER).isNullOrEmpty())
            assertFalse(server.firstHeader(ApiRequestSigner.NONCE_HEADER).isNullOrEmpty())
            assertFalse(server.firstHeader(ApiRequestSigner.SIGNATURE_HEADER).isNullOrEmpty())
        }
    }

    /** Verifies transport unavailability is surfaced as degradation rather than a shell crash. */
    @Test
    fun signedApiProbeDegradesTransportIoFailure() {
        val probe = probe(
            transport = RecordingReaderTransport(failure = IOException("fixture transport failure")),
        )

        val result = probe.run()

        assertEquals(DebugShellProbeStatus.DEGRADED, result.status)
        assertTrue(result.summary.contains("unsigned pass-through credential channel"))
        assertTrue(result.summary.contains("transport I/O failure"))
    }

    /** Verifies an HTTP failure is surfaced without server response content. */
    @Test
    fun signedApiProbeDegradesHttpFailureWithoutResponseDetails() {
        CapturingLoopbackServer(status = HTTP_UNAVAILABLE, responseText = "{}").use { server ->
            val probe = probe(
                transport = JavaNetApiTransport(),
                endpoint = server.origin + LOOPBACK_SERVER_PATH,
            )

            val result = probe.run()

            assertEquals(DebugShellProbeStatus.DEGRADED, result.status)
            assertTrue(result.summary.contains("HTTP status $HTTP_UNAVAILABLE"))
        }
    }

    /** Verifies invalid deployment endpoint configuration is classified before any network exchange. */
    @Test
    fun signedApiProbeFailsInvalidEndpointConfigurationBeforeTransportUse() {
        val transport = RecordingReaderTransport()
        val probe = probe(
            transport = transport,
            endpoint = "not absolute",
        )

        val result = probe.run()

        assertEquals(DebugShellProbeStatus.FAILURE, result.status)
        assertTrue(result.summary.contains("endpoint configuration rejected"))
        assertTrue(transport.requests.isEmpty())
    }

    private fun probe(
        transport: ApiTransport,
        endpoint: String? = null,
        credentialProvider: ApiSigningCredentialProvider = unsignedCredentialProvider(),
    ): SignedApiProbe {
        val packagedValues = endpoint?.let {
            mapOf(LayeredAppConfiguration.API_URL_OVERRIDE_ASSET to it)
        }.orEmpty()
        val serviceFactory = ReaderGraphQLServiceFactory(
            configuration = testLayeredConfiguration(packagedValues = packagedValues),
            transport = transport,
        )
        return SignedApiProbe(
            starterRevisionProbe = StarterRevisionProbe {
                serviceFactory.create().getStarterRevision()
            },
            credentialProvider = credentialProvider,
        )
    }

    private fun unsignedCredentialProvider() = ApiSigningCredentialProvider(
        packagedAssetReader = { null },
        environment = { null },
    )
}
