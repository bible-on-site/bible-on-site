package com.tanah.daily929.dev.recitation

import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import java.net.URI
import java.security.MessageDigest
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** The bundled catalog file name shared with the MAUI application. */
const val RECITATION_CATALOG_ASSET = "recitation-catalog.json"

/** Alignment status of a track whose word timings are approved. */
const val ALIGNMENT_READY = "ready"

private const val EPSILON_MS = 1e-6
private const val MAX_PEREK_ID = 929
private const val MAX_SEFER_ID = 39
private const val MAX_PACK_BYTES = 512_000_000L
private const val PLAYBACK_BITRATE = 24_000
private val HASH = Regex("[0-9a-f]{64}")

/** Lower-case hex SHA-256 of [bytes]. */
fun sha256Hex(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).toHex()

/** Lower-case hex rendering of a digest. */
fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }

/** A millisecond interval of the source recording. */
data class RecitationRange(
    /** Inclusive start. */
    val startMs: Double,
    /** Exclusive end. */
    val endMs: Double,
)

/** One approved canonical word and its interval. */
@Serializable
data class RecitationWord(
    /** Pasuk number. */
    val pasuk: Int,
    /** 1-based canonical segment index. */
    val segment: Int,
    /** Canonical qri text. */
    val text: String,
    /** Start in the source recording. */
    val startMs: Double? = null,
    /** End in the source recording. */
    val endMs: Double? = null,
)

/** The derived ogg-opus playback variant of a track. */
@Serializable
data class RecitationPlayback(
    /** Always `ogg-opus`. */
    val format: String,
    /** Digest of the derived file. */
    val sha256: String,
    /** Size of the derived file. */
    val sizeBytes: Long,
    /** Encoded bitrate. */
    val bitrate: Int,
    /** Digest of the MP3 it was derived from. */
    val sourceSha256: String,
)

/** One perek's recording and alignment. */
@Serializable
data class RecitationTrack(
    /** Canonical perek id. */
    val perekId: Int,
    /** Published source URL. */
    val audioUrl: String,
    /** Digest of the MP3 used for alignment. */
    val audioSha256: String,
    /** Digest of the canonical word stream. */
    val textSha256: String,
    /** Recording length. */
    val durationMs: Double,
    /** `ready`, `pending` or `needs_review`. */
    val alignmentStatus: String,
    /** Approved words; empty unless ready. */
    val words: List<RecitationWord>,
    /** Preferred derived playback file. */
    val playback: RecitationPlayback? = null,
) {
    /** Whether word and pasuk playback is approved. */
    val isReady: Boolean get() = alignmentStatus == ALIGNMENT_READY

    /** Digest of the installed playback file. */
    val playbackSha256: String get() = playback?.sha256 ?: audioSha256

    /** Content-addressed installed file name. */
    val playbackFileName: String get() = playbackSha256 + if (playback == null) ".mp3" else ".ogg"

    /** Whether the installed text is the exact text that was recorded. */
    fun matches(pasukim: List<Pasuk>): Boolean {
        val canonical = pasukim.flatMap { pasuk ->
            pasuk.segments.mapIndexedNotNull { index, segment ->
                RecitationWord(pasuk.pasukNum, index + 1, segment.value)
                    .takeIf { segment.type == PasukSegment.Type.QRI && segment.value.any { it in 'א'..'ת' } }
            }
        }
        return canonicalHash(canonical) == textSha256 &&
            (!isReady || canonical.map(::identity) == words.map(::identity))
    }

    /** The words of one pasuk. */
    fun wordsOf(pasuk: Int): List<RecitationWord> = words.filter { it.pasuk == pasuk }

    /** The span of one pasuk, or null without approved timings. */
    fun pasukRange(pasuk: Int): RecitationRange? = rangeOf(wordsOf(pasuk))

    /** One span per pasuk, in order. */
    fun pasukRanges(): List<RecitationRange> = words.groupBy { it.pasuk }.toSortedMap().values.mapNotNull(::rangeOf)

    /** Whether [range] starts on a word start and ends on the end of the same or a later word. */
    fun approves(range: RecitationRange): Boolean {
        val first = words.indexOfFirst { close(it.startMs, range.startMs) }
        return first >= 0 && words.drop(first).any { close(it.endMs, range.endMs) }
    }

    /** Throws [IllegalArgumentException] on any contract violation. */
    fun validate() {
        validateMetadata()
        playback?.let {
            require(
                it.format == "ogg-opus" && HASH.matches(it.sha256) && it.sizeBytes > 0 &&
                    it.bitrate == PLAYBACK_BITRATE && it.sourceSha256 == audioSha256,
            ) { "Invalid derived playback metadata." }
        }
        if (!isReady) {
            require(words.isEmpty()) { "Unapproved word intervals." }
            return
        }
        validateWords()
    }

    private fun validateMetadata() {
        val url = URI(audioUrl)
        val path = url.path.orEmpty()
        require(
            url.scheme in setOf("http", "https") && url.userInfo == null && url.query == null &&
                url.fragment == null && !url.host.isNullOrEmpty() &&
                (
                    path.endsWith("/recordings/${perekId}_record.mp3") ||
                        path.endsWith("/recordings/corrected/$audioSha256/${perekId}_record.mp3")
                    ),
        ) { "Invalid recording URL." }
        require(
            perekId in 1..MAX_PEREK_ID && HASH.matches(audioSha256) && HASH.matches(textSha256) &&
                durationMs.isFinite() && durationMs > 0 &&
                alignmentStatus in setOf(ALIGNMENT_READY, "pending", "needs_review"),
        ) { "Invalid recording metadata." }
    }

    private fun validateWords() {
        require(words.isNotEmpty()) { "Missing word intervals." }
        var end = 0.0
        var previous = 0 to 0
        for (word in words) {
            val start = requireNotNull(word.startMs) { "Missing word start." }
            val stop = requireNotNull(word.endMs) { "Missing word end." }
            val ordered = word.pasuk > previous.first ||
                (word.pasuk == previous.first && word.segment > previous.second)
            require(
                word.pasuk >= 1 && word.segment >= 1 && ordered && word.text.isNotBlank() &&
                    start >= end && stop > start && stop <= durationMs,
            ) { "Invalid or overlapping word intervals." }
            previous = word.pasuk to word.segment
            end = stop
        }
        require(canonicalHash(words) == textSha256) { "Changed canonical recording text." }
    }
}

private fun identity(word: RecitationWord) = Triple(word.pasuk, word.segment, word.text)

private fun canonicalHash(words: List<RecitationWord>): String = sha256Hex(
    words.joinToString("\n") { "${it.pasuk}:${it.segment}:${it.text}" }.toByteArray(),
)

private fun close(value: Double?, expected: Double) =
    value != null && kotlin.math.abs(value - expected) < EPSILON_MS

private fun rangeOf(words: List<RecitationWord>): RecitationRange? {
    val start = words.firstOrNull()?.startMs
    val end = words.lastOrNull()?.endMs
    return if (start != null && end != null) RecitationRange(start, end) else null
}

/** The track list of a catalog. */
@Serializable
data class RecitationPackage(
    /** Wire version. */
    val version: Int,
    /** One track per perek. */
    val tracks: List<RecitationTrack>,
)

/** One sefer's store-deliverable audio pack. */
@Serializable
data class RecitationBookPack(
    /** Sefer id. */
    val seferId: Int,
    /** Digest of the zip. */
    val sha256: String,
    /** Size of the zip. */
    val sizeBytes: Long,
    /** Perakim the pack carries. */
    val perekIds: List<Int>,
) {
    /** Android pack name. */
    val packName: String get() = "recitation_$seferId"

    /** Pack archive file name. */
    val fileName: String get() = "$packName.zip"
}

/** The bundled recitation catalog. */
@Serializable
data class RecitationCatalog(
    /** Wire version. */
    val version: Int,
    /** Tracks. */
    @SerialName("package")
    val content: RecitationPackage,
    /** Sefer packs. */
    val books: List<RecitationBookPack>,
) {
    /** The pack carrying [perekId]; throws when the catalog covers no such perek. */
    fun requireBookForPerek(perekId: Int): RecitationBookPack =
        checkNotNull(books.firstOrNull { perekId in it.perekIds }) { "No pack for perek $perekId." }

    /** The pack of [seferId]; throws when the catalog carries no such sefer. */
    fun requireBookForSefer(seferId: Int): RecitationBookPack =
        checkNotNull(books.firstOrNull { it.seferId == seferId }) { "No pack for sefer $seferId." }

    /** Throws [IllegalArgumentException] on any contract violation. */
    fun validate() {
        val tracks = content.tracks
        require(
            version == 1 && content.version == 1 && tracks.isNotEmpty() &&
                tracks.map { it.perekId }.toSet().size == tracks.size && books.isNotEmpty(),
        ) { "Unsupported recitation catalog." }
        tracks.forEach { it.validate() }
        require(
            books.all {
                it.perekIds.isNotEmpty() && it.seferId in 1..MAX_SEFER_ID &&
                    it.sizeBytes in 1..MAX_PACK_BYTES && HASH.matches(it.sha256)
            },
        ) { "Invalid recitation book packages." }
        require(
            books.map { it.seferId }.toSet().size == books.size &&
                books.flatMap { it.perekIds }.sorted() == tracks.map { it.perekId }.sorted(),
        ) { "Recitation books must cover every track exactly once." }
    }

    /** Catalog parsing. */
    companion object {
        private val json = Json { ignoreUnknownKeys = true }

        /** Parses and validates catalog text. */
        fun parse(text: String): RecitationCatalog =
            json.decodeFromString(serializer(), text).also { it.validate() }
    }
}
