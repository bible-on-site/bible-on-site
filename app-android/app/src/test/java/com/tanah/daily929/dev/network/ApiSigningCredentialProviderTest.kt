package com.tanah.daily929.dev.network

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private const val ENV_KEY_ID = "env-key"
private const val PACKAGED_KEY_ID = "packaged-key"
private const val TEST_SECRET = "secret"
private const val ENV_CREDENTIAL = "$ENV_KEY_ID:$TEST_SECRET"
private const val PACKAGED_CREDENTIAL = "$PACKAGED_KEY_ID:$TEST_SECRET"

/** Coverage for the cached environment/package credential channel. */
class ApiSigningCredentialProviderTest {
    /** Verifies that the environment override wins before the packaged asset is read. */
    @Test
    fun `resolve prefers the environment credential over the packaged asset`() {
        var packagedReads = 0
        val provider = ApiSigningCredentialProvider(
            packagedAssetReader = {
                packagedReads += 1
                PACKAGED_CREDENTIAL
            },
            environment = { name ->
                assertEquals(ApiSigningCredentialProvider.ENVIRONMENT_VARIABLE, name)
                ENV_CREDENTIAL
            },
        )

        assertEquals(ENV_KEY_ID, provider.resolve()?.keyId)
        assertEquals(0, packagedReads)
    }

    /** Verifies the packaged asset fallback when the environment value is absent or malformed. */
    @Test
    fun `resolve uses the packaged credential when the environment is absent or malformed`() {
        for (environmentValue in listOf(null, "", "malformed")) {
            val provider = ApiSigningCredentialProvider(
                packagedAssetReader = { "  $PACKAGED_CREDENTIAL\n" },
                environment = { environmentValue },
            )

            assertEquals(environmentValue ?: "absent", PACKAGED_KEY_ID, provider.resolve()?.keyId)
        }
    }

    /** Verifies that a missing credential is cached as the stable unsigned pass-through lane. */
    @Test
    fun `resolve caches absence so a credential cannot appear mid-run`() {
        var packagedReads = 0
        val environmentValues = mutableListOf<String?>(null, ENV_CREDENTIAL)
        val provider = ApiSigningCredentialProvider(
            packagedAssetReader = {
                packagedReads += 1
                null
            },
            environment = { environmentValues.removeAt(0) },
        )

        assertNull(provider.resolve())
        assertNull(provider.resolve())
        assertEquals(1, packagedReads)
        assertEquals(listOf(ENV_CREDENTIAL), environmentValues)
    }

    /** Verifies that the first resolved credential remains stable for the process lifetime. */
    @Test
    fun `resolve caches the first credential and does not reread either source`() {
        var packagedReads = 0
        var environmentReads = 0
        val provider = ApiSigningCredentialProvider(
            packagedAssetReader = {
                packagedReads += 1
                PACKAGED_CREDENTIAL
            },
            environment = {
                environmentReads += 1
                ENV_CREDENTIAL
            },
        )

        assertEquals(ENV_KEY_ID, provider.resolve()?.keyId)
        assertEquals(ENV_KEY_ID, provider.resolve()?.keyId)
        assertEquals(1, environmentReads)
        assertEquals(0, packagedReads)
    }
}
