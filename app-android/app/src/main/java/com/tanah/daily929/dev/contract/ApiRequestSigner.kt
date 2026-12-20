package com.tanah.daily929.dev.contract

import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * A packaged API signing credential in the `key-id:secret` format shared with
 * the MAUI client and the API verifier. The secret is copied on construction
 * and never exposed as mutable client state.
 */
class ApiSigningCredential(val keyId: String, secret: ByteArray) {
    private val secretBytes = secret.copyOf()

    internal val secret: ByteArray
        get() = secretBytes.copyOf()

    internal fun hmacKey(): SecretKeySpec = SecretKeySpec(secretBytes, HMAC_ALGORITHM)

    /** Parsing operations for the packaged credential format. */
    companion object {
        /**
         * Parses the shared credential format. Both sides are trimmed exactly
         * like the MAUI client and the API's signing-key parser.
         */
        fun parse(raw: String?): ApiSigningCredential? {
            val trimmed = raw?.trim().orEmpty()
            val separator = trimmed.indexOf(':')
            if (trimmed.isEmpty() || separator < 0) {
                return null
            }
            val keyId = trimmed.substring(0, separator).trim()
            val secret = trimmed.substring(separator + 1).trim()
            return if (keyId.isEmpty() || secret.isEmpty()) {
                null
            } else {
                ApiSigningCredential(keyId, secret.toByteArray(Charsets.UTF_8))
            }
        }
    }
}

/** Wire header names and signing operations shared with the API access-gate verifier. */
object ApiRequestSigner {
    const val KEY_ID_HEADER = "x-api-key-id"
    const val TIMESTAMP_HEADER = "x-api-timestamp"
    const val NONCE_HEADER = "x-api-nonce"
    const val SIGNATURE_HEADER = "x-api-signature"

    private const val SIGNING_VERSION = "v1"

    /**
     * Per-request input covered by the signature.
     *
     * @property method HTTP method exactly as sent on the wire.
     * @property path absolute URI path; `null` uses the shared `/` fallback.
     * @property unixTimestamp Unix seconds at which the request is signed.
     * @property nonce per-request replay-bound value sent in [NONCE_HEADER].
     * @property body exact request-body bytes covered by the canonical SHA-256 field.
     */
    class SigningInput(
        val method: String,
        val path: String?,
        val unixTimestamp: Long,
        val nonce: String,
        val body: ByteArray = ByteArray(0),
    )

    /**
     * Signature values ready to be attached to an HTTP request.
     *
     * @property keyId credential cohort identifier sent in [KEY_ID_HEADER].
     * @property unixTimestamp Unix seconds sent in [TIMESTAMP_HEADER].
     * @property nonce per-request value sent in [NONCE_HEADER].
     * @property signature lowercase hex HMAC-SHA256 sent in [SIGNATURE_HEADER].
     */
    data class SignedRequestHeaders(
        val keyId: String,
        val unixTimestamp: Long,
        val nonce: String,
        val signature: String,
    ) {
        /** Returns the four wire headers using the shared lowercase header names. */
        fun asHeaderMap(): Map<String, String> = mapOf(
            KEY_ID_HEADER to keyId,
            TIMESTAMP_HEADER to unixTimestamp.toString(),
            NONCE_HEADER to nonce,
            SIGNATURE_HEADER to signature,
        )
    }

    /**
     * Builds the canonical string byte-for-byte like the MAUI signer:
     * `v1\n<key-id>\n<METHOD>\n<path>\n<unix-timestamp>\n<nonce>\n<hex-sha256(body)>`.
     * The input supplies the wire method and path; no case or path rewriting
     * happens here beyond the shared null-path fallback to `/`.
     */
    fun canonicalString(keyId: String, input: SigningInput): String = listOf(
        SIGNING_VERSION,
        keyId,
        input.method,
        input.path ?: "/",
        input.unixTimestamp.toString(),
        input.nonce,
        sha256Hex(input.body),
    ).joinToString("\n")

    /**
     * Signs [input] with [credential] and returns the exact values to send in
     * the four `x-api-*` headers.
     */
    fun sign(
        credential: ApiSigningCredential,
        input: SigningInput,
    ): SignedRequestHeaders {
        val canonical = canonicalString(credential.keyId, input)
        val mac = Mac.getInstance(HMAC_ALGORITHM)
        mac.init(credential.hmacKey())
        val signature = mac.doFinal(canonical.toByteArray(Charsets.UTF_8)).toLowerHex()
        return SignedRequestHeaders(credential.keyId, input.unixTimestamp, input.nonce, signature)
    }

    private fun sha256Hex(body: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(body).toLowerHex()
}

private const val HMAC_ALGORITHM = "HmacSHA256"
private const val BYTE_MASK = 0xff
private const val NIBBLE_BITS = 4
private const val LOW_NIBBLE_MASK = 0x0f
private val HEX_DIGITS = "0123456789abcdef".toCharArray()

private fun ByteArray.toLowerHex(): String {
    val result = CharArray(size * 2)
    forEachIndexed { index, byte ->
        val value = byte.toInt() and BYTE_MASK
        result[index * 2] = HEX_DIGITS[value ushr NIBBLE_BITS]
        result[index * 2 + 1] = HEX_DIGITS[value and LOW_NIBBLE_MASK]
    }
    return String(result)
}
