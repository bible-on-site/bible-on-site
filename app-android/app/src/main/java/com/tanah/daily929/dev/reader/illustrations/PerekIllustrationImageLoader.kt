package com.tanah.daily929.dev.reader.illustrations

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.FutureTask

/**
 * Disk-cached download of display variants. Concurrent requests for one key share
 * a download; any failure yields null so the gallery shows its fallback.
 */
internal class PerekIllustrationImageLoader(
    private val directory: File,
    private val assetsBaseUrl: String,
    private val fetch: (String) -> ByteArray? = ::downloadIllustration,
) {
    private val inFlight = ConcurrentHashMap<String, FutureTask<File?>>()

    /** Blocking; call off the main thread. */
    fun load(s3Key: String): File? {
        val task = FutureTask { resolve(s3Key) }
        val running = inFlight.putIfAbsent(s3Key, task)
        if (running != null) return running.get()
        try {
            task.run()
            return task.get()
        } finally {
            inFlight.remove(s3Key)
        }
    }

    fun cacheFile(s3Key: String): File {
        val hash = MessageDigest.getInstance("SHA-256").digest(s3Key.toByteArray())
            .joinToString("") { "%02x".format(it) }
        return File(directory, "$hash.webp")
    }

    private fun resolve(s3Key: String): File? {
        val target = cacheFile(s3Key)
        if (target.length() > 0) return target
        return try {
            fetch(assetUrl(assetsBaseUrl, s3Key))?.takeIf { it.isNotEmpty() }?.let { write(target, it) }
        } catch (_: IOException) {
            null
        }
    }

    private fun write(target: File, bytes: ByteArray): File? {
        if (!directory.isDirectory && !directory.mkdirs()) return null
        val temporary = File.createTempFile("illustration-", ".tmp", directory)
        return try {
            temporary.writeBytes(bytes)
            target.takeIf { temporary.renameTo(it) }
        } finally {
            temporary.delete()
        }
    }

    companion object {
        const val CACHE_DIRECTORY = "perek-illustrations"

        fun assetUrl(assetsBaseUrl: String, s3Key: String): String =
            assetsBaseUrl.trimEnd('/') + "/" + s3Key.split('/').joinToString("/") {
                URLEncoder.encode(it, "UTF-8").replace("+", "%20")
            }
    }
}

private fun downloadIllustration(url: String): ByteArray? {
    val uri = runCatching { URI(url) }.getOrNull()
        ?.takeIf { (it.scheme == "https" || it.scheme == "http") && !it.host.isNullOrBlank() } ?: return null
    val connection = uri.toURL().openConnection() as HttpURLConnection
    return try {
        connection.connectTimeout = TIMEOUT_MILLIS
        connection.readTimeout = TIMEOUT_MILLIS
        if (connection.responseCode == HttpURLConnection.HTTP_OK) {
            connection.inputStream.use(InputStream::readBytes)
        } else {
            null
        }
    } finally {
        connection.disconnect()
    }
}

private const val TIMEOUT_MILLIS = 15_000
