package com.tanah.daily929.dev.reader.data

/** Half-open UTF-16 range covering a whole Hebrew base and its combining marks. */
data class NiqqudFeature(val start: Int, val end: Int, val settings: String) {
    internal fun shifted(offset: Int) = copy(start = start + offset, end = end + offset)
}

/** An immutable display projection. The raw segment remains the identity used by audio and search. */
internal class NiqqudReading(val text: String, val features: List<NiqqudFeature>) {
    companion object {
        private const val CHECKSUM_LENGTH = 4
        private const val CHECKSUM_MASK = 0xFFFF
        private const val HEX = 16
        private const val PAIR = 4
        private const val MARKS = "\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7\u034F\u200C\u200D"
        private val base = Regex("[א-ת][$MARKS]*")
        private val marks = Regex("[$MARKS]+")
        private val replacement = Regex("[A-Z][$MARKS]*")
        private val flags = Regex("[0-7]*")
        private val settings = (0..7).map { bits ->
            listOf("'ss04'", "'ss05'", "'ss06'").filterIndexed { i, _ -> bits and (1 shl i) != 0 }
                .joinToString(", ")
        }

        fun stripMarks(text: String): String = marks.replace(text, "")

        fun decode(raw: String, token: String?): NiqqudReading? {
            if (token.isNullOrEmpty()) return null
            // JVM String.hashCode is the shared polynomial over UTF-16, including punctuation.
            val check = (raw.hashCode() and CHECKSUM_MASK).toString(HEX).padStart(CHECKSUM_LENGTH, '0')
            return if (token.startsWith(check)) {
                runCatching {
                    val body = token.drop(CHECKSUM_LENGTH)
                    val masks = body.substringBefore('@')
                    require(flags.matches(masks))
                    val text = if ('@' in body) replaceMarks(raw, body.substringAfter('@')) else raw
                    NiqqudReading(text, features(text, masks))
                }.getOrNull()
            } else {
                null
            }
        }

        private fun replaceMarks(raw: String, changes: String): String {
            val letters = base.findAll(raw).toList()
            val edits = replacement.findAll(changes).toList()
            require(changes.isNotEmpty() && edits.sumOf { it.value.length } == changes.length)
            val text = StringBuilder(raw)
            var limit = letters.size
            for (edit in edits.asReversed()) {
                val index = edit.value.first() - 'A'
                require(index < limit)
                val range = letters[index].range
                text.replace(range.first + 1, range.last + 1, edit.value.drop(1))
                limit = index
            }
            return text.toString()
        }

        private fun features(text: String, masks: String): List<NiqqudFeature> {
            val result = mutableListOf<NiqqudFeature>()
            val pair = StringBuilder()
            val clusters = base.findAll(text).iterator()
            for (mask in masks) {
                require(clusters.hasNext())
                val cluster = clusters.next()
                val bits = mask - '0'
                if (bits and 1 != 0) require('\u05B0' in cluster.value)
                if (bits and 2 != 0) require('\u05BC' in cluster.value)
                if (bits and PAIR != 0) {
                    pair.append(requireNotNull(cluster.value.singleOrNull { it == '\u05A8' || it == '\u0599' }))
                }
                if (bits != 0) {
                    result.add(NiqqudFeature(cluster.range.first, cluster.range.last + 1, settings[bits]))
                }
            }
            require(pair.isEmpty() || pair.toString() == "\u05A8\u0599")
            return result
        }
    }
}
