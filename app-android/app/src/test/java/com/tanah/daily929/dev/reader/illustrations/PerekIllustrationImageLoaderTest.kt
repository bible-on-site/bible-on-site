package com.tanah.daily929.dev.reader.illustrations

import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** URL building, cache hygiene, and cooperative load cancellation of display variants. */
class PerekIllustrationImageLoaderTest {
    private companion object {
        const val KEY = "x.webp"
        const val FIRST_KEY = "first.webp"
        const val SECOND_KEY = "second.webp"
        const val A_KEY = "a.webp"
        const val B_KEY = "b.webp"
        const val C_KEY = "c.webp"
        const val BASE = "https://assets.test"
        const val AWAIT_TIMEOUT_SECONDS = 5L
        const val COROUTINE_TIMEOUT_MILLIS = 5_000L
    }

    @get:Rule
    val folder = TemporaryFolder()

    /** Segments are percent-encoded individually. */
    @Test
    fun `asset url encodes each key segment`() {
        assertEquals(
            "https://assets.test/a%20b/c%2Bd.webp",
            PerekIllustrationImageLoader.assetUrl("https://assets.test/", "a b/c+d.webp"),
        )
    }

    /** One download, then memory and disk hits across loader instances. */
    @Test
    fun `a downloaded variant is served from memory and disk afterwards`() = runBlocking {
        var requests = 0
        val fetch: (String) -> ByteArray = {
            requests++
            byteArrayOf(1, 2)
        }
        val loader = bytesLoader(folder.root, fetch)

        loader.load(KEY)
        assertArrayEquals(byteArrayOf(1, 2), loader.load(KEY))
        assertArrayEquals(byteArrayOf(1, 2), bytesLoader(folder.root, fetch).load(KEY))

        assertEquals(1, requests)
        assertEquals(listOf(loader.cacheFile(KEY).name), folder.root.list()?.toList())
    }

    /** Failures, empty bodies, and oversized assets leave no partial files. */
    @Test
    fun `failed empty oversized and unexpected downloads leave nothing behind`() = runBlocking {
        val directory = folder.newFolder()
        val failing = bytesLoader(directory, fetch = { throw IOException("down") })
        val empty = bytesLoader(directory, fetch = { ByteArray(0) })
        val oversized = bytesLoader(
            directory,
            fetch = { ByteArray(PerekIllustrationImageLoader.MAX_ILLUSTRATION_BYTES + 1) },
        )
        val crashingFetch = bytesLoader(folder.newFolder(), fetch = { throw IllegalStateException("down") })
        val crashingDecode = PerekIllustrationImageLoader<ByteArray>(
            directory = folder.newFolder(),
            assetsBaseUrl = BASE,
            decode = { throw IllegalStateException("bad") },
            byteCount = { it.size },
            fetch = { byteArrayOf(1) },
        )

        assertNull(failing.load(KEY))
        assertNull(empty.load(KEY))
        assertNull(oversized.load(KEY))
        assertNull(crashingFetch.load(KEY))
        assertNull(crashingDecode.load(KEY))
        assertEquals(0, directory.list()?.size)
    }

    /** An undecodable disk entry is replaced by a valid download. */
    @Test
    fun `invalid disk bytes are replaced by a valid download`() = runBlocking {
        val directory = folder.newFolder()
        val valid = byteArrayOf(4, 5)
        val target = PerekIllustrationImageLoader.cacheFile(directory, KEY)
        target.writeBytes(byteArrayOf(9, 9))
        var requests = 0
        val fetch: (String) -> ByteArray = {
            requests++
            valid
        }
        val decode: (ByteArray) -> ByteArray? = { bytes ->
            bytes.takeIf { candidate -> candidate.contentEquals(valid) }
        }
        val loader = bytesLoader(directory, fetch, decode)

        assertArrayEquals(valid, loader.load(KEY))
        assertArrayEquals(valid, target.readBytes())
        assertArrayEquals(valid, bytesLoader(directory, fetch, decode).load(KEY))
        assertEquals(1, requests)
    }

    /** The decoded memory cache evicts the least-recently used value at its byte cap. */
    @Test
    fun `memory cache evicts the least recently used value at its byte cap`() = runBlocking {
        val loader = bytesLoader(
            folder.newFolder(),
            { ByteArray(4) },
            cachePolicy = PerekIllustrationCachePolicy(maxMemoryBytes = 8, maxMemoryEntries = 8),
        )

        loader.load(A_KEY)
        loader.load(B_KEY)
        assertNotNull(loader.cached(A_KEY))
        loader.load(C_KEY)

        assertNotNull(loader.cached(A_KEY))
        assertNull(loader.cached(B_KEY))
        assertNotNull(loader.cached(C_KEY))
    }

    /** The decoded memory cache is also bounded in entry count. */
    @Test
    fun `memory cache evicts the eldest value at its entry cap`() = runBlocking {
        val loader = bytesLoader(
            folder.newFolder(),
            { ByteArray(1) },
            cachePolicy = PerekIllustrationCachePolicy(maxMemoryBytes = 1024, maxMemoryEntries = 2),
        )

        loader.load(A_KEY)
        loader.load(B_KEY)
        loader.load(C_KEY)

        assertNull(loader.cached(A_KEY))
        assertNotNull(loader.cached(B_KEY))
        assertNotNull(loader.cached(C_KEY))
    }

    /** The disk cache trims complete WebP entries to its byte budget. */
    @Test
    fun `disk cache trims complete entries to its byte budget`() = runBlocking {
        var now = 0L
        val loader = bytesLoader(
            folder.newFolder(),
            { ByteArray(4) },
            cachePolicy = PerekIllustrationCachePolicy(maxDiskBytes = 8, nowMillis = { ++now }),
        )

        loader.load(A_KEY)
        loader.load(B_KEY)
        loader.load(C_KEY)

        val files = loader.cacheFile(A_KEY).parentFile?.listFiles().orEmpty()
        assertEquals(2, files.size)
        assertTrue(files.sumOf(File::length) <= 8)
    }

    /** One consumer may leave without cancelling shared work another consumer still needs. */
    @Test
    fun `shares in flight fetch even when first consumer leaves`() = runBlocking {
        val started = CompletableDeferred<Unit>()
        val finish = CountDownLatch(1)
        val calls = AtomicInteger()
        val loader = bytesLoader(
            folder.newFolder(),
            fetch = {
                calls.incrementAndGet()
                started.complete(Unit)
                check(finish.await(AWAIT_TIMEOUT_SECONDS, TimeUnit.SECONDS))
                byteArrayOf(1)
            },
        )

        val first = async(start = CoroutineStart.UNDISPATCHED) { loader.load(KEY) }
        try {
            withTimeout(COROUTINE_TIMEOUT_MILLIS) { started.await() }
            val second = async(start = CoroutineStart.UNDISPATCHED) { loader.load(KEY) }
            first.cancel()
            first.join()
            finish.countDown()
            assertArrayEquals(byteArrayOf(1), second.await())
            assertEquals(1, calls.get())
        } finally {
            finish.countDown()
        }
    }

    /** Cancelling the last consumer drops queued stale work before it starts a download. */
    @Test
    fun `cancelling last consumer drops queued stale work before it downloads`() = runBlocking {
        val firstStarted = CompletableDeferred<Unit>()
        val secondStarted = CompletableDeferred<Unit>()
        val finishFirst = CountDownLatch(1)
        val finishSecond = CountDownLatch(1)
        val requested = ConcurrentHashMap.newKeySet<String>()
        val loader = bytesLoader(
            folder.newFolder(),
            { url ->
                val key = url.substringAfterLast('/')
                requested += key
                when (key) {
                    FIRST_KEY -> {
                        firstStarted.complete(Unit)
                        check(finishFirst.await(AWAIT_TIMEOUT_SECONDS, TimeUnit.SECONDS))
                    }
                    SECOND_KEY -> {
                        secondStarted.complete(Unit)
                        check(finishSecond.await(AWAIT_TIMEOUT_SECONDS, TimeUnit.SECONDS))
                    }
                }
                byteArrayOf(1)
            },
        )

        val first = async(start = CoroutineStart.UNDISPATCHED) { loader.load(FIRST_KEY) }
        val second = async(start = CoroutineStart.UNDISPATCHED) { loader.load(SECOND_KEY) }
        try {
            withTimeout(COROUTINE_TIMEOUT_MILLIS) { firstStarted.await() }
            withTimeout(COROUTINE_TIMEOUT_MILLIS) { secondStarted.await() }
            val queued = async(start = CoroutineStart.UNDISPATCHED) { loader.load(C_KEY) }
            queued.cancel()
            queued.join()
            finishFirst.countDown()
            finishSecond.countDown()

            assertNotNull(first.await())
            assertNotNull(second.await())
            assertEquals(setOf(FIRST_KEY, SECOND_KEY), requested)
            assertFalse(loader.cacheFile(C_KEY).exists())
        } finally {
            finishFirst.countDown()
            finishSecond.countDown()
        }
    }

    private fun bytesLoader(
        directory: File,
        fetch: (String) -> ByteArray?,
        decode: (ByteArray) -> ByteArray? = { it },
        cachePolicy: PerekIllustrationCachePolicy = PerekIllustrationCachePolicy(
            maxMemoryBytes = 1024,
            maxMemoryEntries = 8,
            maxDiskBytes = 1024,
        ),
    ) = PerekIllustrationImageLoader(
        directory = directory,
        assetsBaseUrl = BASE,
        decode = decode,
        byteCount = { it.size },
        fetch = fetch,
        cachePolicy = cachePolicy,
    )
}
