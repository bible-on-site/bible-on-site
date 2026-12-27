package com.tanah.daily929.dev.recitation

import com.tanah.daily929.dev.reader.data.Pasuk
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json

/** Source time, independent of any generated clip or pause preference. */
@Serializable
internal data class RecitationResumePoint(val key: String, val sourceMs: Double, val playing: Boolean)

@Serializable
internal data class RecitationSessionSnapshot(
    val perekId: Int,
    val chapterSelection: Boolean,
    val bookmarkMs: Double?,
    val playback: RecitationResumePoint?,
    val recordingSha: String?,
) {
    fun encode(): String = VERSION + Json.encodeToString(this)

    fun forRecreation(sameActivity: Boolean): RecitationSessionSnapshot =
        if (sameActivity) this else copy(playback = playback?.copy(playing = false))

    fun matchesRecording(track: RecitationTrack?, text: List<Pasuk>, installed: Boolean): Boolean =
        recordingSha == null || track != null && installed && track.playbackSha256 == recordingSha &&
            (bookmarkMs == null || bookmarkMs in 0.0..track.durationMs) && track.matches(text)

    companion object {
        private const val VERSION = "recitation1;"
        private const val MAX_LENGTH = 4096
        private val PEREK_IDS = 1..929
        private val HASH = Regex("[a-f0-9]{64}")

        fun decode(encoded: String?): RecitationSessionSnapshot? {
            if (encoded == null || !encoded.startsWith(VERSION) || encoded.length > MAX_LENGTH) return null
            return try {
                Json.decodeFromString<RecitationSessionSnapshot>(encoded.removePrefix(VERSION))
                    .takeIf { it.valid() }
            } catch (_: SerializationException) {
                null
            }
        }

        private fun RecitationSessionSnapshot.valid(): Boolean {
            val point = playback
            val hasAudio = point != null || bookmarkMs != null
            return perekId in PEREK_IDS && (chapterSelection || hasAudio) &&
                (if (hasAudio) recordingSha?.matches(HASH) == true else recordingSha == null) &&
                (bookmarkMs == null || bookmarkMs.validTime()) &&
                (point == null || point.sourceMs.validTime() && playbackKeyParts(point.key, perekId) != null)
        }
    }
}

private fun Double.validTime(): Boolean = isFinite() && this >= 0.0

private fun playbackKeyParts(key: String, perekId: Int): List<String>? {
    val parts = key.split(':', limit = 5)
    if (parts.getOrNull(1) != perekId.toString()) return null
    val valid = when (parts[0]) {
        "chapter" -> parts.size == 2
        "verses" -> parts.size == 3 && verseNumbers(parts[2]) != null
        "pasuk" -> parts.size == 3 && positiveNumber(parts[2]) != null
        "word" -> parts.size == 4 && parts.drop(2).all { positiveNumber(it) != null }
        else -> false
    }
    return parts.takeIf { valid }
}

private fun positiveNumber(raw: String): Int? = raw.toIntOrNull()?.takeIf { it > 0 && it.toString() == raw }

private fun verseNumbers(raw: String): List<Int>? {
    val numbers = raw.split(',').map { positiveNumber(it) ?: return null }
    return numbers.takeIf { it.zipWithNext().all { (left, right) -> left < right } }
}

/** Rebuild intervals from the verified catalog, never from saved data. */
internal fun RecitationResumePoint.requestFor(track: RecitationTrack, text: List<Pasuk>): RecitationRequest? {
    val parts = playbackKeyParts(key, track.perekId)?.takeIf { sourceMs in 0.0..track.durationMs } ?: return null
    val request = if (parts[0] == "chapter") {
        RecitationRequest(key, track.perekId, text)
    } else {
        track.selectedRanges(parts)?.takeIf { ranges -> ranges.any { sourceMs in it.startMs..it.endMs } }
            ?.let { RecitationRequest(key, track.perekId, text, it) }
    }
    return request?.also { it.savedPlayback = this }
}

private fun RecitationTrack.selectedRanges(parts: List<String>): List<RecitationRange>? = when (parts[0]) {
    "verses" -> verseNumbers(parts[2])?.let { numbers ->
        numbers.mapNotNull(::pasukRange).takeIf { it.size == numbers.size }
    }
    "pasuk" -> pasukRange(parts[2].toInt())?.let { listOf(it) }
    else -> {
        val word = wordsOf(parts[2].toInt()).firstOrNull { it.segment == parts[3].toInt() }
        val start = word?.startMs
        val end = word?.endMs
        if (start == null || end == null) null else listOf(RecitationRange(start, end))
    }
}

internal fun RecitationSessionSnapshot.applyAudio(
    library: RecitationLibrary,
    engine: RecitationEngine,
    text: List<Pasuk>,
): Boolean {
    val track = library.track(perekId)
    if (!matchesRecording(track, text, library.isInstalled(perekId))) return false
    val request = playback?.let { point -> track?.let { point.requestFor(it, text) } }
    val canRestore = playback == null || request != null
    if (canRestore) {
        bookmarkMs?.let { engine.cursor.markResume(perekId, it) }
        request?.let { engine.play(it) }
    }
    return canRestore
}
