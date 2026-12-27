package com.tanah.daily929.dev.articles

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async

internal class AuthorPortraitLoader<T : Any>(
    private val assetsBaseUrl: String,
    cacheDirectory: File,
    private val decode: (ByteArray) -> T?,
    private val fetch: (String) -> ByteArray? = ::downloadPortrait,
    private val nowMillis: () -> Long = System::currentTimeMillis,
) {
    private val disk = AuthorPortraitDiskCache(cacheDirectory)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val memory = object : LinkedHashMap<Int, CachedPortrait<T>>(MEMORY_ENTRIES, LOAD_FACTOR, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Int, CachedPortrait<T>>?): Boolean =
            size > MEMORY_ENTRIES
    }
    private val pending = mutableMapOf<Int, Deferred<T?>>()

    fun cached(authorId: Int): T? = synchronized(memory) { memory[authorId]?.value }

    suspend fun load(authorId: Int): T? {
        val request = synchronized(memory) {
            val cached = memory[authorId]
            if (cached != null && isFresh(cached)) return cached.value
            pending.getOrPut(authorId) {
                scope.async(start = CoroutineStart.LAZY) {
                    try {
                        resolve(authorId, cached)?.also { synchronized(memory) { memory[authorId] = it } }?.value
                    } finally {
                        synchronized(memory) { pending.remove(authorId) }
                    }
                }
            }
        }
        return request.await()
    }

    private fun resolve(authorId: Int, cached: CachedPortrait<T>?): CachedPortrait<T>? {
        val previous = cached ?: disk.read(authorId)?.let { entry ->
            decode(entry.value)?.let { CachedPortrait(it, entry.savedAt) }
        }
        return if (previous != null && isFresh(previous)) previous else download(authorId) ?: previous
    }

    private fun download(authorId: Int): CachedPortrait<T>? = try {
        fetch(AuthorPortraitPolicy.url(assetsBaseUrl, authorId))?.let { bytes ->
            decode(bytes)?.let {
                val savedAt = nowMillis()
                disk.write(authorId, bytes, savedAt)
                CachedPortrait(it, savedAt)
            }
        }
    } catch (_: IOException) {
        null
    }

    private fun isFresh(portrait: CachedPortrait<T>): Boolean = nowMillis() - portrait.savedAt in 0 until MAX_AGE_MILLIS

    private companion object {
        private const val MEMORY_ENTRIES = 48
        private const val LOAD_FACTOR = 0.75f
        private const val MAX_AGE_MILLIS = 24 * 60 * 60 * 1_000L
    }
}

private data class CachedPortrait<T>(val value: T, val savedAt: Long)

private class AuthorPortraitDiskCache(private val directory: File) {
    @Synchronized
    fun read(authorId: Int): CachedPortrait<ByteArray>? = try {
        val file = portraitFile(authorId)
        if (file.length() in 1..MAX_PORTRAIT_BYTES.toLong()) {
            CachedPortrait(file.readBytes(), file.lastModified())
        } else null
    } catch (_: IOException) {
        null
    }

    @Synchronized
    fun write(authorId: Int, bytes: ByteArray, savedAt: Long) {
        try {
            if (!directory.isDirectory && !directory.mkdirs()) return
            val temporary = File.createTempFile("portrait-", ".tmp", directory)
            try {
                temporary.writeBytes(bytes)
                temporary.setLastModified(savedAt)
                if (moveReplacing(temporary, portraitFile(authorId))) trim()
            } finally {
                temporary.delete()
            }
        } catch (_: IOException) {
            return
        }
    }

    /**
     * Atomic replacement on the Android/Linux runtime, where `renameTo` replaces
     * an existing target. Windows JVMs refuse that, so the stale entry is
     * deleted first there — a cache-only, self-healing fallback that the
     * production runtime never takes.
     */
    private fun moveReplacing(source: File, target: File): Boolean {
        if (source.renameTo(target)) return true
        return target.delete() && source.renameTo(target)
    }

    private fun portraitFile(authorId: Int) = File(directory, "$authorId.jpg")

    private fun trim() {
        val files = directory.listFiles { file -> file.extension == "jpg" }.orEmpty()
        var bytes = files.sumOf(File::length)
        for (file in files.sortedBy(File::lastModified)) {
            if (bytes <= MAX_DISK_BYTES) break
            val length = file.length()
            if (file.delete()) bytes -= length
        }
    }

    private companion object {
        private const val MAX_DISK_BYTES = 32L * 1024 * 1024
    }
}

private fun downloadPortrait(url: String): ByteArray? {
    val uri = runCatching { URI(url) }.getOrNull()
        ?.takeIf { (it.scheme == "https" || it.scheme == "http") && !it.host.isNullOrBlank() } ?: return null
    val connection = uri.toURL().openConnection() as HttpURLConnection
    return try {
        connection.connectTimeout = TIMEOUT_MILLIS
        connection.readTimeout = TIMEOUT_MILLIS
        if (connection.responseCode == HttpURLConnection.HTTP_OK) {
            connection.inputStream.use(InputStream::readPortrait)
        } else null
    } finally {
        connection.disconnect()
    }
}

private fun InputStream.readPortrait(): ByteArray? {
    val output = ByteArrayOutputStream()
    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
    while (true) {
        val size = read(buffer)
        if (size < 0) return output.toByteArray()
        if (output.size() + size > MAX_PORTRAIT_BYTES) return null
        output.write(buffer, 0, size)
    }
}

private const val MAX_PORTRAIT_BYTES = 2 * 1024 * 1024
private const val TIMEOUT_MILLIS = 5_000
