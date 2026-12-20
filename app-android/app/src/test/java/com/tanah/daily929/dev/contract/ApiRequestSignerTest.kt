package com.tanah.daily929.dev.contract

import org.junit.Assert.assertEquals
import org.junit.Test

private const val GOLDEN_KEY_ID = "poc-key-1"
private const val GOLDEN_SECRET = "poc-secret-do-not-use-in-prod"
private const val GOLDEN_TIMESTAMP = 1_770_000_000L
private const val GOLDEN_NONCE = "01ab23cd45ef"
private const val GOLDEN_BODY_SHA256 = "4a3a5e8d9eacedde96151c445516b05e42bc909fdd9e8ba6d6a6fe10aefa3896"
private const val GOLDEN_SIGNATURE = "2aa0b630b4708872da3f898c176abf9bc577ac0e351565443816cd7a37fd2201"
private const val EMPTY_GET_SIGNATURE = "33eb155a10367b4faa12f633e4b023992d0ed3c80d324abb1b4bb74307b39cda"
private const val SIMPLE_SECRET = "secret"

/** Golden-vector and credential-format coverage for [ApiRequestSigner]. */
class ApiRequestSignerTest {
    private val credential = ApiSigningCredential(
        GOLDEN_KEY_ID,
        GOLDEN_SECRET.toByteArray(Charsets.UTF_8),
    )

    /** Verifies the exact newline-delimited canonical string shared with MAUI and the API. */
    @Test
    fun `canonical string matches the shared signing contract`() {
        val canonical = ApiRequestSigner.canonicalString(
            keyId = GOLDEN_KEY_ID,
            input = goldenInput(),
        )

        assertEquals(
            "v1\n" +
                GOLDEN_KEY_ID + "\n" +
                "POST\n" +
                "/\n" +
                GOLDEN_TIMESTAMP.toString() + "\n" +
                GOLDEN_NONCE + "\n" +
                GOLDEN_BODY_SHA256,
            canonical,
        )
    }

    /** Verifies the golden HMAC and all four wire-header values together. */
    @Test
    fun `sign returns the shared golden signature and wire headers`() {
        val signed = ApiRequestSigner.sign(
            credential = credential,
            input = goldenInput(),
        )

        assertEquals(GOLDEN_SIGNATURE, signed.signature)
        assertEquals(GOLDEN_KEY_ID, signed.keyId)
        assertEquals(GOLDEN_TIMESTAMP, signed.unixTimestamp)
        assertEquals(GOLDEN_NONCE, signed.nonce)
        assertEquals(
            mapOf(
                "x-api-key-id" to GOLDEN_KEY_ID,
                "x-api-timestamp" to GOLDEN_TIMESTAMP.toString(),
                "x-api-nonce" to GOLDEN_NONCE,
                "x-api-signature" to GOLDEN_SIGNATURE,
            ),
            signed.asHeaderMap(),
        )
    }

    /** Verifies the shared empty-body hash input and root-path fallback through the signature. */
    @Test
    fun `sign uses the empty body hash and root fallback path`() {
        val signed = ApiRequestSigner.sign(
            credential = credential,
            input = ApiRequestSigner.SigningInput(
                method = "GET",
                path = null,
                unixTimestamp = GOLDEN_TIMESTAMP,
                nonce = GOLDEN_NONCE,
            ),
        )

        assertEquals(EMPTY_GET_SIGNATURE, signed.signature)
    }

    /** Verifies that surrounding whitespace is not part of the parsed signing secret. */
    @Test
    fun `credential parse trims the key id and secret like the API verifier`() {
        val parsed = requireNotNull(ApiSigningCredential.parse("  $GOLDEN_KEY_ID: $GOLDEN_SECRET\n"))
        val signed = ApiRequestSigner.sign(
            credential = parsed,
            input = goldenInput(),
        )

        assertEquals(GOLDEN_KEY_ID, parsed.keyId)
        assertEquals(GOLDEN_SIGNATURE, signed.signature)
    }

    /** Verifies first-colon splitting, trimming, and malformed-value rejection cases. */
    @Test
    fun `credential parse ports the MAUI whitespace and colon contract`() {
        val cases = listOf(
            Triple("k1:$SIMPLE_SECRET", "k1", SIMPLE_SECRET),
            Triple("  k2:sec:with:colons  ", "k2", "sec:with:colons"),
            Triple("k3 : $SIMPLE_SECRET", "k3", SIMPLE_SECRET),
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

    /** Verifies that later caller mutations cannot alter the stored credential secret. */
    @Test
    fun `credential copies the secret on construction and access`() {
        val source = SIMPLE_SECRET.toByteArray(Charsets.UTF_8)
        val parsed = ApiSigningCredential("key", source)
        source[0] = 'X'.code.toByte()
        assertEquals(SIMPLE_SECRET, parsed.secret.toString(Charsets.UTF_8))

        val exposed = parsed.secret
        exposed[0] = 'X'.code.toByte()
        assertEquals(SIMPLE_SECRET, parsed.secret.toString(Charsets.UTF_8))
    }

    private fun goldenInput(): ApiRequestSigner.SigningInput = ApiRequestSigner.SigningInput(
        method = "POST",
        path = "/",
        unixTimestamp = GOLDEN_TIMESTAMP,
        nonce = GOLDEN_NONCE,
        body = goldenBody(),
    )

    private fun goldenBody(): ByteArray =
        "{\"query\":\"{ starter { generatedAt } }\"}".toByteArray(Charsets.UTF_8)
}
