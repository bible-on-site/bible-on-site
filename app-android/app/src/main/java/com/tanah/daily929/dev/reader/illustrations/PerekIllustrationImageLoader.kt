package com.tanah.daily929.dev.reader.illustrations

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLEncoder
import java.security.MessageDigest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

/**
 * Memory/disk-cached display-variant loader. Concurrent consumers of one key
 * share the same load while any consumer remains; cancelling the last consumer
 * cancels queued work, so stale gallery pages cannot monopolize the bounded
 * worker pool. Every failure yields null so the gallery shows its fallback.
 */
internal class PerekIllustrationImageLoader<T : Any>(
    directory: File,
    private val assetsBaseUrl: String,
    private val decode: (ByteArray) -> T?,
    private val byteCount: (T) -> Int,
    private val fetch: (String) -> ByteArray? = ::downloadIllustration,
    private val cachePolicy: PerekIllustrationCachePolicy = PerekIllustrationCachePolicy(),
) {
    private val disk = PerekIllustrationDiskCache(directory, cachePolicy.maxDiskBytes, cachePolicy.nowMillis)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(MAX_PARALLEL_LOADS))
    private val lock = Any()
    private val memory = LinkedHashMap<String, CachedIllustration<T>>(MEMORY_INITIAL_CAPACITY, LOAD_FACTOR, true)
    private val inFlight = mutableMapOf<String, SharedIllustrationLoad<T>>()
    private var memoryBytes = 0

    /** The currently memory-cached value, or null when it must be resolved. */
    fun cached(s3Key: String): T? = synchronized(lock) { memory[s3Key]?.value }

    /** Resolves one display variant without blocking the caller's thread. */
    suspend fun load(s3Key: String): T? {
        cached(s3Key)?.let { return it }
        val shared = synchronized(lock) {
            inFlight.getOrPut(s3Key) {
                SharedIllustrationLoad(scope.async { resolve(s3Key) })
            }.also { it.consumers++ }
        }
        try {
            return shared.deferred.await()
        } finally {
            releaseConsumer(s3Key, shared)
        }
    }

    /** The deterministic disk-cache location of one key. */
    fun cacheFile(s3Key: String): File = cacheFile(disk.directory, s3Key)

    private fun releaseConsumer(s3Key: String, shared: SharedIllustrationLoad<T>) {
        val cancel = synchronized(lock) {
            shared.consumers--
            if (shared.consumers == 0) {
                inFlight.remove(s3Key)
                !shared.deferred.isCompleted
            } else {
                false
            }
        }
        if (cancel) {
            shared.deferred.cancel()
        }
    }

    private suspend fun resolve(s3Key: String): T? {
        cached(s3Key)?.let { return it }
        currentCoroutineContext().ensureActive()
        return decodeDiskEntry(s3Key) ?: downloadAndDecode(s3Key)
    }

    private suspend fun decodeDiskEntry(s3Key: String): T? {
        val diskBytes = disk.read(s3Key) ?: return null
        currentCoroutineContext().ensureActive()
        val decoded = failureAsNull { decode(diskBytes) }
        currentCoroutineContext().ensureActive()
        if (decoded == null) {
            disk.delete(s3Key)
        }
        return decoded?.let { cache(s3Key, it) }
    }

    private suspend fun downloadAndDecode(s3Key: String): T? {
        currentCoroutineContext().ensureActive()
        val bytes = failureAsNull { fetch(assetUrl(assetsBaseUrl, s3Key)) }
            ?.takeIf { it.isNotEmpty() && it.size <= MAX_ILLUSTRATION_BYTES }
        currentCoroutineContext().ensureActive()
        val decoded = bytes?.let { failureAsNull { decode(it) } }
        currentCoroutineContext().ensureActive()
        if (bytes != null && decoded != null) {
            disk.write(s3Key, bytes)
            cache(s3Key, decoded)
        }
        return decoded
    }

    private fun cache(s3Key: String, value: T): T {
        val valueBytes = byteCount(value).coerceAtLeast(1)
        synchronized(lock) {
            memory.remove(s3Key)?.let { memoryBytes -= it.bytes }
            if (valueBytes <= cachePolicy.maxMemoryBytes) {
                memory[s3Key] = CachedIllustration(value, valueBytes)
                memoryBytes += valueBytes
                trimMemory()
            }
        }
        return value
    }

    /** Must be called under [lock]. */
    private fun trimMemory() {
        val entries = memory.entries.iterator()
        while (
            (memoryBytes > cachePolicy.maxMemoryBytes || memory.size > cachePolicy.maxMemoryEntries) &&
            entries.hasNext()
        ) {
            memoryBytes -= entries.next().value.bytes
            entries.remove()
        }
    }

    companion object {
        const val CACHE_DIRECTORY = "perek-illustrations"
        internal const val MAX_ILLUSTRATION_BYTES = 8 * 1024 * 1024

        /** The deterministic disk-cache location of [s3Key] under [directory]. */
        fun cacheFile(directory: File, s3Key: String): File {
            val hash = MessageDigest.getInstance("SHA-256").digest(s3Key.toByteArray())
                .joinToString("") { "%02x".format(it) }
            return File(directory, "$hash.webp")
        }

        /** Public asset URL of one key; every path segment is percent-encoded independently. */
        fun assetUrl(assetsBaseUrl: String, s3Key: String): String =
            assetsBaseUrl.trimEnd('/') + "/" + s3Key.split('/').joinToString("/") {
                URLEncoder.encode(it, "UTF-8").replace("+", "%20")
            }
    }
}

/** Converts an expected cache/decode failure into the gallery's empty result. */
private fun <T> failureAsNull(operation: () -> T?): T? = try {
    operation()
} catch (cancellation: CancellationException) {
    throw cancellation
} catch (_: Exception) {
    null
}

private data class CachedIllustration<T>(val value: T, val bytes: Int)

/** Disposable memory/disk cache budgets and the clock used for least-recently-used ordering. */
internal data class PerekIllustrationCachePolicy(
    val maxMemoryBytes: Int = MAX_MEMORY_BYTES,
    val maxMemoryEntries: Int = MAX_MEMORY_ENTRIES,
    val maxDiskBytes: Long = MAX_DISK_BYTES,
    val nowMillis: () -> Long = System::currentTimeMillis,
)

private data class SharedIllustrationLoad<T>(val deferred: Deferred<T?>, var consumers: Int = 0)

private class PerekIllustrationDiskCache(
    val directory: File,
    private val maxDiskBytes: Long,
    private val nowMillis: () -> Long,
) {
    @Synchronized
    fun read(s3Key: String): ByteArray? = try {
        val file = PerekIllustrationImageLoader.cacheFile(directory, s3Key)
        if (!file.isFile) {
            null
        } else if (file.length() !in 1..PerekIllustrationImageLoader.MAX_ILLUSTRATION_BYTES.toLong()) {
            file.delete()
            null
        } else {
            file.readBytes().also { file.setLastModified(nowMillis()) }
        }
    } catch (_: IOException) {
        null
    }

    @Synchronized
    fun write(s3Key: String, bytes: ByteArray) {
        if (bytes.isEmpty() || bytes.size > PerekIllustrationImageLoader.MAX_ILLUSTRATION_BYTES) return
        try {
            if (directory.isDirectory || directory.mkdirs()) {
                val temporary = File.createTempFile("illustration-", ".tmp", directory)
                try {
                    temporary.writeBytes(bytes)
                    temporary.setLastModified(nowMillis())
                    if (moveReplacing(temporary, PerekIllustrationImageLoader.cacheFile(directory, s3Key))) {
                        trim()
                    }
                } finally {
                    temporary.delete()
                }
            }
        } catch (_: IOException) {
            return
        }
    }

    @Synchronized
    fun delete(s3Key: String) {
        PerekIllustrationImageLoader.cacheFile(directory, s3Key).delete()
    }

    /**
     * Atomic replacement on the Android/Linux runtime, where `renameTo` replaces
     * an existing target. Windows JVMs refuse that, so the stale entry is
     * deleted first there. That cache-only, self-healing fallback never runs
     * in the production runtime.
     */
    private fun moveReplacing(source: File, target: File): Boolean {
        if (source.renameTo(target)) return true
        return target.delete() && source.renameTo(target)
    }

    /** Evicts least-recently used variants until the disposable cache fits its byte budget. */
    private fun trim() {
        val files = directory.listFiles { file -> file.extension == "webp" }.orEmpty()
        var bytes = files.sumOf(File::length)
        for (file in files.sortedBy(File::lastModified)) {
            if (bytes <= maxDiskBytes) break
            val length = file.length()
            if (file.delete()) bytes -= length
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
            connection.inputStream.use(InputStream::readIllustration)
        } else {
            null
        }
    } finally {
        connection.disconnect()
    }
}

private fun InputStream.readIllustration(): ByteArray? {
    val output = ByteArrayOutputStream()
    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
    while (true) {
        val size = read(buffer)
        if (size < 0) return output.toByteArray()
        if (output.size() + size > PerekIllustrationImageLoader.MAX_ILLUSTRATION_BYTES) return null
        output.write(buffer, 0, size)
    }
}

private const val TIMEOUT_MILLIS = 15_000
private const val MAX_PARALLEL_LOADS = 2
private const val MEMORY_INITIAL_CAPACITY = 16
private const val LOAD_FACTOR = 0.75f
private const val MAX_MEMORY_ENTRIES = 32
private const val MAX_MEMORY_BYTES = 24 * 1024 * 1024
private const val MAX_DISK_BYTES = 32L * 1024 * 1024
