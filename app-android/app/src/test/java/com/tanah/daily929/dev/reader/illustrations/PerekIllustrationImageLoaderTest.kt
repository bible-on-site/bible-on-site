package com.tanah.daily929.dev.reader.illustrations

import java.io.IOException
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** URL building and disk caching of display variants. */
class PerekIllustrationImageLoaderTest {
    private companion object {
        const val KEY = "x.webp"
        const val BASE = "https://assets.test"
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

    /** One download, then the cached file. */
    @Test
    fun `a downloaded variant is served from disk afterwards`() {
        var requests = 0
        val loader = PerekIllustrationImageLoader(folder.root, BASE) {
            requests++
            byteArrayOf(1, 2)
        }

        loader.load(KEY)
        val cached = loader.load(KEY)

        assertArrayEquals(byteArrayOf(1, 2), cached?.readBytes())
        assertEquals(1, requests)
        assertEquals(listOf(loader.cacheFile(KEY).name), folder.root.list()?.toList())
    }

    /** Failures are silent and leave no partial files. */
    @Test
    fun `failed and empty downloads leave nothing behind`() {
        val failing = PerekIllustrationImageLoader(folder.root, BASE) { throw IOException("down") }
        val empty = PerekIllustrationImageLoader(folder.root, BASE) { ByteArray(0) }

        assertNull(failing.load(KEY))
        assertNull(empty.load(KEY))
        assertEquals(0, folder.root.list()?.size)
    }
}
