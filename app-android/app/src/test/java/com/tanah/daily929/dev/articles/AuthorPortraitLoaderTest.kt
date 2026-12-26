package com.tanah.daily929.dev.articles

import java.io.File
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

internal class AuthorPortraitLoaderTest {
    @get:Rule
    val folder = TemporaryFolder()

    @Test
    fun reusesMemoryAndThenDiskAcrossLoaderInstances() = runBlocking {
        val directory = folder.newFolder()
        val loader = loader(directory) { url ->
            assertEquals("$ASSETS/authors/high-res/7.jpg", url)
            portrait()
        }

        assertNull(loader.cached(7))
        assertEquals(PORTRAIT, loader.load(7))
        File(directory, "7.jpg").delete()
        assertEquals(PORTRAIT, loader.cached(7))
        assertEquals(PORTRAIT, loader.load(7))

        assertEquals(PORTRAIT, loader(directory) { portrait() }.load(7))
        assertEquals(PORTRAIT, loader(directory) { error("Disk hit must not download") }.load(7))
    }

    @Test
    fun returnsFallbackForMissingBrokenOrUndecodableImagesAndCanRetry() = runBlocking {
        val directory = folder.newFolder()
        var attempt = 0
        val loader = loader(directory) {
            when (++attempt) {
                1 -> null
                2 -> throw IOException("offline")
                3 -> byteArrayOf()
                else -> portrait()
            }
        }
        repeat(3) {
            assertNull(loader.load(7))
            assertNull(loader.cached(7))
        }
        assertEquals(PORTRAIT, loader.load(7))
    }

    @Test
    fun replacesInvalidDiskImagesAndKeepsWorkingWhenDiskIsUnavailable() = runBlocking {
        val directory = folder.newFolder()
        File(directory, "7.jpg").writeText("not a portrait")
        assertEquals(PORTRAIT, loader(directory) { portrait() }.load(7))
        assertEquals(PORTRAIT, loader(directory) { error("Replacement should be cached") }.load(7))
        val notADirectory = folder.newFile()
        assertEquals(PORTRAIT, loader(notADirectory) { portrait() }.load(7))
    }

    @Test
    fun rejectsUnsupportedOrHostlessAssetOrigins() = runBlocking {
        for (origin in listOf("file:///assets", "https:///assets", "not a URI")) {
            val loader = AuthorPortraitLoader(origin, folder.newFolder(), ByteArray::decodeToString)
            assertNull(loader.load(7))
        }
    }

    @Test
    fun refreshesStaleDiskAndMemoryEntriesButKeepsStalePortraitWhenOffline() = runBlocking {
        val directory = folder.newFolder()
        var now = 1_800_000_000_000L
        var response = PORTRAIT
        var calls = 0
        fun create() = AuthorPortraitLoader(ASSETS, directory, ByteArray::decodeToString, {
            calls++
            if (response.isEmpty()) throw IOException("offline")
            response.encodeToByteArray()
        }, nowMillis = { now })

        assertEquals(PORTRAIT, create().load(7))
        val loader = create()
        assertEquals(PORTRAIT, loader.load(7))
        assertEquals(1, calls)
        now += 25 * 60 * 60 * 1_000L
        response = ""
        assertEquals(PORTRAIT, create().load(7))
        assertEquals(2, calls)

        response = "replacement"
        assertEquals(response, create().load(7))
        assertEquals(3, calls)
        assertEquals(response, create().load(7))
        assertEquals(3, calls)
        assertEquals(response, loader.load(7))
        assertEquals(4, calls)
    }

    @Test
    fun sharesInFlightFetchEvenWhenFirstConsumerLeaves() = runBlocking {
        val started = CompletableDeferred<Unit>()
        val finish = CountDownLatch(1)
        val calls = AtomicInteger()
        val loader = loader(folder.newFolder()) {
            calls.incrementAndGet()
            started.complete(Unit)
            check(finish.await(5, TimeUnit.SECONDS))
            portrait()
        }

        val first = async { loader.load(7) }
        try {
            withTimeout(5_000) { started.await() }
            val second = async(start = CoroutineStart.UNDISPATCHED) { loader.load(7) }
            first.cancel()
            finish.countDown()
            assertEquals(PORTRAIT, second.await())
            assertEquals(1, calls.get())
        } finally {
            finish.countDown()
        }
    }

    private fun loader(directory: File, fetch: (String) -> ByteArray?) = AuthorPortraitLoader(
        ASSETS, directory, { bytes -> bytes.decodeToString().takeIf { it == PORTRAIT } }, fetch,
    )

    private fun portrait() = PORTRAIT.encodeToByteArray()

    private companion object {
        const val ASSETS = "https://assets.example"
        const val PORTRAIT = "portrait bytes"
    }
}
