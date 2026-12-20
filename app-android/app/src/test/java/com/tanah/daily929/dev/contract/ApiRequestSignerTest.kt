package com.tanah.daily929.dev.contract

import org.junit.Assert.assertEquals
import org.junit.Test

class ApiRequestSignerTest {
    private val credential = ApiSigningCredential(
        "poc-key-1",
        "poc-secret-do-not-use-in-prod".toByteArray(Charsets.UTF_8),
    )

    @Test
    fun `canonical string matches the shared signing contract`() {
        val canonical = ApiRequestSigner.canonicalString(
            keyId = "poc-key-1",
            method = "POST",
            path = "/",
            unixTimestamp = 1_770_000_000,
            nonce = "01ab23cd45ef",
            body = goldenBody(),
        )

        assertEquals(
            "v1\n" +
                "poc-key-1\n" +
                "POST\n" +
                "/\n" +
                "1770000000\n" +
                "01ab23cd45ef\n" +
                "4a3a5e8d9eacedde96151c445516b05e42bc909fdd9e8ba6d6a6fe10aefa3896",
            canonical,
        )
    }

    @Test
    fun `sign returns the shared golden signature and wire headers`() {
        val signed = ApiRequestSigner.sign(
            credential = credential,
            method = "POST",
            path = "/",
            unixTimestamp = 1_770_000_000,
            nonce = "01ab23cd45ef",
            body = goldenBody(),
        )

        assertEquals("2aa0b630b4708872da3f898c176abf9bc577ac0e351565443816cd7a37fd2201", signed.signature)
        assertEquals("poc-key-1", signed.keyId)
        assertEquals(1_770_000_000, signed.unixTimestamp)
        assertEquals("01ab23cd45ef", signed.nonce)
        assertEquals(
            mapOf(
                "x-api-key-id" to "poc-key-1",
                "x-api-timestamp" to "1770000000",
                "x-api-nonce" to "01ab23cd45ef",
                "x-api-signature" to "2aa0b630b4708872da3f898c176abf9bc577ac0e351565443816cd7a37fd2201",
            ),
            signed.asHeaderMap(),
        )
    }

    @Test
    fun `sign uses the empty body hash and root fallback path`() {
        val signed = ApiRequestSigner.sign(
            credential = credential,
            method = "GET",
            path = null,
            unixTimestamp = 1_770_000_000,
            nonce = "01ab23cd45ef",
        )

        assertEquals("33eb155a10367b4faa12f633e4b023992d0ed3c80d324abb1b4bb74307b39cda", signed.signature)
    }

    @Test
    fun `credential parse trims the key id and secret like the API verifier`() {
        val parsed = requireNotNull(ApiSigningCredential.parse("  poc-key-1: poc-secret-do-not-use-in-prod\n"))
        val signed = ApiRequestSigner.sign(
            credential = parsed,
            method = "POST",
            path = "/",
            unixTimestamp = 1_770_000_000,
            nonce = "01ab23cd45ef",
            body = goldenBody(),
        )

        assertEquals("poc-key-1", parsed.keyId)
        assertEquals("2aa0b630b4708872da3f898c176abf9bc577ac0e351565443816cd7a37fd2201", signed.signature)
    }

    @Test
    fun `credential parse ports the MAUI whitespace and colon contract`() {
        val cases = listOf(
            Triple("k1:secret", "k1", "secret"),
            Triple("  k2:sec:with:colons  ", "k2", "sec:with:colons"),
            Triple("k3 : secret", "k3", "secret"),
            Triple("k4:  padded  ", "k4", "padded"),
            Triple("no-colon", null, null),
            Triple(":empty-id", null, null),
            Triple("empty-secret:", null, null),
            Triple(" : id-whitespace-only", null, null),
            Triple("secret-whitespace-only:  ", null, null),
            Triple("   ", null, null),
            Triple(null, null, null),
        )

        for ((raw, expectedKeyId, expectedSecret) in cases) {
            val parsed = ApiSigningCredential.parse(raw)
            assertEquals(raw, expectedKeyId, parsed?.keyId)
            assertEquals(raw, expectedSecret, parsed?.secret?.toString(Charsets.UTF_8))
        }
    }

    @Test
    fun `credential copies the secret on construction and access`() {
        val source = "secret".toByteArray(Charsets.UTF_8)
        val parsed = ApiSigningCredential("key", source)
        source[0] = 'X'.code.toByte()
        assertEquals("secret", parsed.secret.toString(Charsets.UTF_8))

        val exposed = parsed.secret
        exposed[0] = 'X'.code.toByte()
        assertEquals("secret", parsed.secret.toString(Charsets.UTF_8))
    }

    private fun goldenBody(): ByteArray =
        "{\"query\":\"{ starter { generatedAt } }\"}".toByteArray(Charsets.UTF_8)
}
