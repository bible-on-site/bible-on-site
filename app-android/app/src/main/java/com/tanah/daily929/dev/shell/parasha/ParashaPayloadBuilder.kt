package com.tanah.daily929.dev.shell.parasha

import android.content.Context
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.parasha.AuxiliaryReading
import com.tanah.daily929.dev.parasha.HaftarahScroll
import com.tanah.daily929.dev.parasha.HaftarahScrollLayout
import com.tanah.daily929.dev.parasha.ParashaDisplayBuilder
import com.tanah.daily929.dev.parasha.ParashaDisplayRow
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.parasha.TorahScrollLayout
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PesukimLoader

internal data class ParashaUnitPayload(
    val rows: List<ParashaDisplayRow>,
    val pasukim: Map<Int, List<Pasuk>>,
)

internal data class TiqqunPayload(
    val torahScrolls: List<TiqqunTorahScrollData>,
    val haftarahScrolls: List<HaftarahScroll>,
)

/** Builds cached parasha rows and physical tiqqun scroll payloads outside the main thread. */
internal class ParashaPayloadBuilder(
    private val appContext: Context,
    private val perekCatalog: PerekCatalog?,
) {
    private val payloadCache = object : LinkedHashMap<ParashaUnitKey, ParashaUnitPayload>(
        PAYLOAD_CACHE_LIMIT,
        0.75f,
        true,
    ) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<ParashaUnitKey, ParashaUnitPayload>?): Boolean =
            size > PAYLOAD_CACHE_LIMIT
    }

    /** Computes all Torah surfaces and Haftarah variants of one reading. */
    fun buildTiqqunPayload(
        requests: List<TiqqunTorahScrollRequest>,
        haftarot: List<AuxiliaryReading>,
        loadedPasukim: Map<Int, List<Pasuk>>,
    ): TiqqunPayload? = openTanahDatabase(appContext) { database ->
        val layout = appContext.assets.open(TorahScrollLayout.ASSET_NAME).use(TorahScrollLayout::load)
        val cache = mutableMapOf<Int, List<Pasuk>>()
        val loadPasukim = { perekId: Int ->
            cache.getOrPut(perekId) {
                loadedPasukim[perekId] ?: PesukimLoader.load(database, perekId, appContext.assets)
            }
        }
        val torahScrolls = requests.map { request ->
            TiqqunTorahScrollData(
                surfaceId = request.surfaceId,
                ranges = request.ranges,
                title = request.title,
                scrollIndex = request.scrollIndex,
                columns = layout.columnsFor(request.ranges, loadPasukim),
            )
        }
        val haftarahScrolls = haftarot.map { reading ->
            HaftarahScroll(
                reading,
                HaftarahScrollLayout.columnsFor(reading.ranges, loadPasukim, layout),
            )
        }
        TiqqunPayload(torahScrolls, haftarahScrolls)
    }

    /** Builds or reuses scripture rows and their canonical pasukim for one custom combination. */
    fun buildUnitRows(
        unit: ParashaUnit,
        activeAliyah: String,
        activeHaftara: String,
    ): ParashaUnitPayload {
        val key = ParashaUnitKey(unit.unitId, activeAliyah, activeHaftara)
        payloadCache[key]?.let { return it }
        val built = openTanahDatabase(appContext) { database ->
            val cache = mutableMapOf<Int, List<Pasuk>>()
            val rows = ParashaDisplayBuilder.buildRows(
                unit = unit,
                catalog = perekCatalog,
                aliyahCustom = activeAliyah,
                haftaraCustom = activeHaftara,
                loadPasukim = { perekId ->
                    cache.getOrPut(perekId) { PesukimLoader.load(database, perekId, appContext.assets) }
                },
            )
            ParashaUnitPayload(rows, cache.toMap())
        } ?: ParashaUnitPayload(emptyList(), emptyMap())
        if (built.rows.isNotEmpty() || built.pasukim.isNotEmpty()) {
            payloadCache[key] = built
        }
        return built
    }

    private data class ParashaUnitKey(
        val unitId: Int,
        val aliyahCustom: String,
        val haftaraCustom: String,
    )

    private companion object {
        const val PAYLOAD_CACHE_LIMIT = 6
    }
}
