package com.tanah.daily929.dev.migration

import java.io.IOException
import java.io.StringReader
import javax.xml.parsers.DocumentBuilderFactory
import javax.xml.parsers.ParserConfigurationException
import org.w3c.dom.Element
import org.xml.sax.InputSource
import org.xml.sax.SAXException

/**
 * Read-only decoder for the default Android SharedPreferences XML file written
 * by MAUI Essentials. It deliberately exposes values without mutating the
 * legacy store: migration can inspect user state before choosing when and
 * where to write native state.
 *
 * Wrong-typed or corrupt entries degrade to their caller-supplied defaults so
 * migration cannot crash startup. MAUI stores `double` preferences as
 * invariant-culture strings; [getMauiDouble] preserves that wire contract,
 * including MAUI's odd failure fallback to negative max.
 */
class LegacyAndroidSharedPreferences private constructor(
    private val entries: Map<String, StoredValue>,
) {
    /** Returns whether [key] was explicitly present in the legacy XML map. */
    fun containsKey(key: String): Boolean = entries.containsKey(key)

    /** Reads a string entry, or [defaultValue] when absent or wrongly typed. */
    fun getString(key: String, defaultValue: String? = null): String? = when (val value = entries[key]) {
        is StoredValue.Text -> value.content
        StoredValue.Null -> null
        else -> defaultValue
    }

    /** Reads an integer entry, or [defaultValue] when absent or wrongly typed. */
    fun getInt(key: String, defaultValue: Int): Int =
        (entries[key] as? StoredValue.Integer)?.content ?: defaultValue

    /** Reads a long entry, or [defaultValue] when absent or wrongly typed. */
    fun getLong(key: String, defaultValue: Long): Long =
        (entries[key] as? StoredValue.LongInteger)?.content ?: defaultValue

    /** Reads a float entry, or [defaultValue] when absent or wrongly typed. */
    fun getFloat(key: String, defaultValue: Float): Float =
        (entries[key] as? StoredValue.Floating)?.content ?: defaultValue

    /** Reads a boolean entry, or [defaultValue] when absent or wrongly typed. */
    fun getBoolean(key: String, defaultValue: Boolean): Boolean =
        (entries[key] as? StoredValue.Flag)?.content ?: defaultValue

    /** Reads a string-set entry, or [defaultValue] when absent or wrongly typed. */
    fun getStringSet(key: String, defaultValue: Set<String> = emptySet()): Set<String> =
        (entries[key] as? StoredValue.TextSet)?.content ?: defaultValue

    /**
     * Reads a double in the exact MAUI Essentials storage shape. MAUI writes
     * doubles as invariant-culture strings. Its parser falls back to
     * [defaultValue] for missing or blank strings, uses [Double.MAX_VALUE]
     * only for its exact serialized maximum spelling, and otherwise converts
     * unparsable nonblank strings to negative [Double.MAX_VALUE] (`double.MinValue` in .NET).
     */
    fun getMauiDouble(key: String, defaultValue: Double): Double {
        val serialized = getString(key)
        return if (serialized.isNullOrBlank()) defaultValue else parseMauiDouble(serialized)
    }

    /** SharedPreferences XML decoding operations. */
    companion object {
        /** Default store filename for the production MAUI Android application id. */
        const val PRODUCTION_DEFAULT_FILE_NAME = "com.tanah.daily929_preferences.xml"

        private const val MAUI_DOUBLE_MAX_SERIALIZED = "1.7976931348623157E+308"
        private const val DOCTYPE_DECLARATION = "<!DOCTYPE"
        private const val VALUE_ATTRIBUTE = "value"
        private val INVARIANT_UNSIGNED_NUMBER = Regex(
            """(?:\d[\d,]*(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?""",
        )
        private val INVARIANT_TRAILING_SIGN = Regex("""\s*([+-])$""")
        private val INVARIANT_NAN = Regex("""[+-]?NaN""", RegexOption.IGNORE_CASE)
        private val INVARIANT_POSITIVE_INFINITY = Regex("""\+?Infinity""", RegexOption.IGNORE_CASE)
        private val INVARIANT_NEGATIVE_INFINITY = Regex("""-Infinity""", RegexOption.IGNORE_CASE)

        /**
         * Parses SharedPreferences XML. Missing, blank, malformed, doctype-bearing,
         * or wrong-root input is a migration read miss rather than a failure.
         */
        fun parse(xml: String?): LegacyAndroidSharedPreferences {
            val decoded = xml
                ?.takeUnless(String::isBlank)
                ?.takeUnless { it.contains(DOCTYPE_DECLARATION) }
                ?.let { source ->
                    runCatching { parseDocument(source) }.recover { error ->
                        when (error) {
                            is ParserConfigurationException, is SAXException, is IOException -> null
                            else -> throw error
                        }
                    }.getOrThrow()
                }
            return decoded ?: LegacyAndroidSharedPreferences(emptyMap())
        }

        private fun parseDocument(xml: String): LegacyAndroidSharedPreferences? {
            val document = documentBuilder().parse(InputSource(StringReader(xml)))
            val root = document.documentElement
            return if (root?.tagName == "map") decodeMap(root) else null
        }

        private fun parseMauiDouble(serialized: String): Double {
            val trimmed = serialized.trim()
            var negative = false
            var unsigned = trimmed
            when (unsigned.firstOrNull()) {
                '+' -> unsigned = unsigned.drop(1)
                '-' -> {
                    negative = true
                    unsigned = unsigned.drop(1)
                }
                else -> {
                    val trailingSign = INVARIANT_TRAILING_SIGN.find(unsigned)
                    if (trailingSign != null) {
                        negative = trailingSign.groupValues[1] == "-"
                        unsigned = unsigned.removeRange(trailingSign.range)
                    }
                }
            }
            val magnitude = if (INVARIANT_UNSIGNED_NUMBER.matches(unsigned)) {
                unsigned.replace(",", "").toDoubleOrNull()
            } else {
                null
            }
            val parsed = magnitude?.let { value -> if (negative) -value else value }
            return when {
                INVARIANT_NAN.matches(trimmed) -> Double.NaN
                INVARIANT_POSITIVE_INFINITY.matches(trimmed) -> Double.POSITIVE_INFINITY
                INVARIANT_NEGATIVE_INFINITY.matches(trimmed) -> Double.NEGATIVE_INFINITY
                parsed != null -> parsed
                serialized == MAUI_DOUBLE_MAX_SERIALIZED -> Double.MAX_VALUE
                else -> -Double.MAX_VALUE
            }
        }

        private fun documentBuilder() = DocumentBuilderFactory.newInstance().apply {
            isExpandEntityReferences = false
        }.newDocumentBuilder()

        private fun decodeMap(root: Element): LegacyAndroidSharedPreferences {
            val entries = mutableMapOf<String, StoredValue>()
            val children = root.childNodes
            for (index in 0 until children.length) {
                val element = children.item(index) as? Element ?: continue
                val key = element.getAttribute("name")
                if (key.isNotEmpty()) {
                    decodeEntry(element)?.let { entries[key] = it }
                }
            }
            return LegacyAndroidSharedPreferences(entries)
        }

        private fun decodeEntry(element: Element): StoredValue? = when (element.tagName) {
            "string" -> StoredValue.Text(element.textContent)
            "int" -> element.getAttribute(VALUE_ATTRIBUTE).toIntOrNull()?.let(StoredValue::Integer)
            "long" -> element.getAttribute(VALUE_ATTRIBUTE).toLongOrNull()?.let(StoredValue::LongInteger)
            "float" -> element.getAttribute(VALUE_ATTRIBUTE).toFloatOrNull()?.let(StoredValue::Floating)
            "boolean" -> decodeBoolean(element.getAttribute(VALUE_ATTRIBUTE))?.let(StoredValue::Flag)
            "set" -> decodeStringSet(element)
            "null" -> StoredValue.Null
            else -> null
        }

        private fun decodeBoolean(raw: String): Boolean? = when (raw) {
            "true" -> true
            "false" -> false
            else -> null
        }

        private fun decodeStringSet(element: Element): StoredValue {
            val values = mutableSetOf<String>()
            val children = element.childNodes
            for (index in 0 until children.length) {
                val child = children.item(index) as? Element ?: continue
                if (child.tagName == "string") {
                    values += child.textContent
                }
            }
            return StoredValue.TextSet(values)
        }
    }
}

private sealed interface StoredValue {
    data class Text(val content: String) : StoredValue
    data class Integer(val content: Int) : StoredValue
    data class LongInteger(val content: Long) : StoredValue
    data class Floating(val content: Float) : StoredValue
    data class Flag(val content: Boolean) : StoredValue
    data class TextSet(val content: Set<String>) : StoredValue
    data object Null : StoredValue
}
