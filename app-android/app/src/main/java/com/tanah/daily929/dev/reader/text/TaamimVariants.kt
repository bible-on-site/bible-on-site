package com.tanah.daily929.dev.reader.text

import java.io.InputStream
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** עשרת הדברות display mode; Meshulav is the canonical dual-marked corpus. */
enum class TaamimMode {
    /** Combined dual cantillation — the canonical corpus text, unchanged. */
    MESHULAV,

    /** Lower cantillation (טעמים תחתונים). */
    TACHTON,

    /** Upper cantillation (טעמים עליונים). */
    ELYON,
}

/**
 * Offline source-verified עשרת הדברות variant mapping shared with the
 * website — the same `aseret-hadibrot.json` bytes the website and MAUI embed.
 * Lookup is keyed by canonical perek/pasuk/1-based segment coordinates, so
 * the display transform never changes reference or recitation identity.
 *
 * The Android port keeps the mapping immutable and passes it into display
 * computation as an input: mode changes re-render through the reader's
 * single display pipeline, so the reference's global mutable revision
 * counter has no counterpart here.
 */
class TaamimVariantsTable private constructor(
    private val segments: Map<String, VariantSegment>,
) {

    /**
     * The display value of one canonical segment coordinate: the variant text
     * in Tachton/Elyon modes, or the canonical value in Meshulav mode or for
     * any segment the mapping does not cover.
     */
    fun displayValue(perekId: Int, pasuk: Int, segmentIndex: Int, canonical: String, mode: TaamimMode): String {
        val segment = segments["$perekId:$pasuk:$segmentIndex"]
        return if (mode == TaamimMode.MESHULAV) {
            canonical
        } else {
            segment?.let {
                if (mode == TaamimMode.TACHTON) it.tachton else it.elyon
            } ?: canonical
        }
    }

    @Serializable
    internal class TaamimMapping(
        val passages: List<Passage> = emptyList(),
    )

    @Serializable
    internal class Passage(
        val perekId: Int = 0,
        val segments: List<VariantSegment> = emptyList(),
    )

    @Serializable
    internal class VariantSegment(
        val coordinate: String = "",
        val tachton: String = "",
        val elyon: String = "",
    )

    /** Factory and asset constants of the variant table. */
    companion object {
        /** The bundled asset name inside the APK assets root. */
        const val ASSET_NAME = "aseret-hadibrot.json"

        /** Loads the mapping table from the bundled asset bytes. */
        fun load(stream: InputStream): TaamimVariantsTable {
            // version/source provenance keys ride the shared file — the lookup reads passages only.
            val json = Json { ignoreUnknownKeys = true }
            val mapping = json.decodeFromString<TaamimMapping>(stream.readBytes().decodeToString())
            val segments = HashMap<String, VariantSegment>(mapping.passages.sumOf { it.segments.size })
            for (passage in mapping.passages) {
                for (segment in passage.segments) {
                    segments["${passage.perekId}:${segment.coordinate}"] = segment
                }
            }
            return TaamimVariantsTable(segments)
        }
    }
}

/** An inclusive canonical reading range — the unit shape passage-overlap geometry consumes. */
class CanonicalRange(
    /** First perek of the range. */
    val startPerekId: Int,

    /** First pasuk within the start perek. */
    val startPasuk: Int,

    /** Last perek of the range. */
    val endPerekId: Int,

    /** Last pasuk within the end perek. */
    val endPasuk: Int,
)

/**
 * The passage-overlap rules of the reference `TaamimVariants` — pure geometry
 * over canonical reading ranges, no table data needed.
 */
object TaamimPassages {
    /** Whether a canonical perek contains עשרת הדברות variant text — the menu visibility rule. */
    fun isPassagePerek(perekId: Int) = perekId == PEREK_SHEMOT || perekId == PEREK_VAETCHANAN

    /** Whether an inclusive canonical reading range overlaps either passage. */
    fun rangeOverlapsPassage(startPerekId: Int, startPasuk: Int, endPerekId: Int, endPasuk: Int): Boolean {
        val range = CanonicalRange(startPerekId, startPasuk, endPerekId, endPasuk)
        return overlaps(range, PEREK_SHEMOT, SHEMOT_START, SHEMOT_END) ||
            overlaps(range, PEREK_VAETCHANAN, VAETCHANAN_START, VAETCHANAN_END)
    }

    private fun overlaps(range: CanonicalRange, perekId: Int, passageStart: Int, passageEnd: Int): Boolean {
        fun ord(perek: Int, pasuk: Int) = perek * PEREK_COORDINATE_STRIDE + pasuk
        return ord(range.startPerekId, range.startPasuk) <= ord(perekId, passageEnd) &&
            ord(range.endPerekId, range.endPasuk) >= ord(perekId, passageStart)
    }

    private const val PEREK_COORDINATE_STRIDE = 1000
    private const val PEREK_SHEMOT = 70
    private const val SHEMOT_START = 2
    private const val SHEMOT_END = 14
    private const val PEREK_VAETCHANAN = 158
    private const val VAETCHANAN_START = 6
    private const val VAETCHANAN_END = 18
}
