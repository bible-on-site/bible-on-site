package com.tanah.daily929.dev.reader.data

import android.content.res.AssetManager
import java.io.InputStream
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromStream

/** Keep one compact verse string per pasuk. Expand only the chapters being read. */
@Serializable
internal class NiqqudEdition(
    private val version: Int,
    private val chapters: List<List<String>>,
) {
    fun tokens(perek: Int, pasuk: Int): List<String> =
        chapters.getOrNull(perek - 1)?.getOrNull(pasuk - 1)?.split('.').orEmpty()

    companion object {
        private val empty = NiqqudEdition(1, emptyList())
        private var cached: NiqqudEdition? = null

        /** All callers are background workers loading scripture from the bundled database. */
        @Synchronized
        fun bundled(assets: AssetManager): NiqqudEdition =
            cached ?: load { assets.open("reading.json") }.also { cached = it }

        @OptIn(ExperimentalSerializationApi::class)
        internal fun load(open: () -> InputStream): NiqqudEdition = runCatching {
            val json = Json { ignoreUnknownKeys = true }
            open().use { json.decodeFromStream<NiqqudEdition>(it) }
        }.getOrNull()?.takeIf { it.version == 1 } ?: empty
    }
}
