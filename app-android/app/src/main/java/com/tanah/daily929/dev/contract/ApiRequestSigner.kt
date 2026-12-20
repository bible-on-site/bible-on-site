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

    companion object {
        /**
         * Parses the shared credential format. Both sides are trimmed exactly
         * like the MAUI client and the API's signing-key parser.
         */
        fun parse(raw: String?): ApiSigningCredential? {
            if (raw.isNullOrBlank()) {
                return null
            }
            val trimmed = raw.trim()
            val separator = trimmed.indexOf(':')
            if (separator < 0) {
                return null
            }
            val keyId = trimmed.substring(0, separator).trim()
            val secret = trimmed.substring(separator + 1).trim()
            if (keyId.isEmpty() || secret.isEmpty()) {
                return null
            }
            return ApiSigningCredential(keyId, secret.toByteArray(Charsets.UTF_8))
        }
    }
}

/** Wire header names shared with the API access-gate verifier. */
object ApiRequestSigner {
    const val KEY_ID_HEADER = "x-api-key-id"
    const val TIMESTAMP_HEADER = "x-api-timestamp"
    const val NONCE_HEADER = "x-api-nonce"
    const val SIGNATURE_HEADER = "x-api-signature"

    private const val SIGNING_VERSION = "v1"

    data class SignedRequestHeaders(
        val keyId: String,
        val unixTimestamp: Long,
        val nonce: String,
        val signature: String,
    ) {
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
     * The caller supplies the wire method and path; no case or path rewriting
     * happens here beyond the shared null-path fallback to `/`.
     */
    fun canonicalString(
        keyId: String,
        method: String,
        path: String?,
        unixTimestamp: Long,
        nonce: String,
        body: ByteArray,
    ): String = listOf(
        SIGNING_VERSION,
        keyId,
        method,
        path ?: "/",
        unixTimestamp.toString(),
        nonce,
        sha256Hex(body),
    ).joinToString("\n")

    fun sign(
        credential: ApiSigningCredential,
        method: String,
        path: String?,
        unixTimestamp: Long,
        nonce: String,
        body: ByteArray = ByteArray(0),
    ): SignedRequestHeaders {
        val canonical = canonicalString(
            credential.keyId,
            method,
            path,
            unixTimestamp,
            nonce,
            body,
        )
        val mac = Mac.getInstance(HMAC_ALGORITHM)
        mac.init(credential.hmacKey())
        val signature = mac.doFinal(canonical.toByteArray(Charsets.UTF_8)).toLowerHex()
        return SignedRequestHeaders(credential.keyId, unixTimestamp, nonce, signature)
    }

    private fun sha256Hex(body: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(body).toLowerHex()
}

private const val HMAC_ALGORITHM = "HmacSHA256"
private val HEX_DIGITS = "0123456789abcdef".toCharArray()

private fun ByteArray.toLowerHex(): String {
    val result = CharArray(size * 2)
    forEachIndexed { index, byte ->
        val value = byte.toInt() and 0xff
        result[index * 2] = HEX_DIGITS[value ushr 4]
        result[index * 2 + 1] = HEX_DIGITS[value and 0x0f]
    }
    return String(result)
}
