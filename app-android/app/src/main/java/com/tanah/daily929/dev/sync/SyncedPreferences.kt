package com.tanah.daily929.dev.sync

import com.tanah.daily929.dev.contract.LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull

internal const val BOOKMARK_IDS_KEY = "bookmarkedPerakim"
private const val EMPTY_NAMES = "{}"
private const val EMPTY_IDS = "[]"
private const val ALL_CUSTOMS = "all"
private const val MASK_AS_IS = "asis"
private const val MASK_HYPHEN = "hyphen"
private const val MASK_HEH = "heh"
private const val MASK_CUSTOM = "custom"
private const val MAX_CUSTOM_LENGTH = 40
private val PEREK_IDS = 1..929
private val FONT_PERCENT = 50.0..200.0

internal val syncedPreferences = mapOf(
    "perekToLoad" to integer(0, 0..1),
    "lastLearntPerek" to integer(null, PEREK_IDS),
    "inlineCommentaryLimit" to integer(5, 1..100),
    "qriynotEnabled" to flag(true),
    "masoraMenuEnabled" to flag(false),
    "taamimMode" to integer(0, 0..2),
    "aliyahCustom" to choice(ALL_CUSTOMS, "חב\"ד", "עדות המזרח", "אשכנז"),
    "haftaraCustom" to choice(ALL_CUSTOMS, "sefaradi", "ashkenazi", "temani"),
    "fontFactor" to decimal(1.0, Double.MIN_VALUE..Double.MAX_VALUE),
    "readingLetterSpacing" to decimal(0.65, 0.0..2.0),
    "pasukFontPercent" to decimal(100.0, FONT_PERCENT),
    "perushFontPercent" to decimal(100.0, FONT_PERCENT),
    "articleFontPercent" to decimal(100.0, FONT_PERCENT),
    "divineNameMaskingEnabled" to flag(true),
    "divineNameMaskElohim" to choice(MASK_HYPHEN, MASK_AS_IS, "elokim", MASK_CUSTOM),
    "divineNameMaskElohimCustom" to customText(),
    "divineNameMaskYhwh" to choice(MASK_HEH, "dalet", MASK_CUSTOM),
    "divineNameMaskYhwhCustom" to customText(),
    "divineNameMaskEl" to choice(MASK_HYPHEN, MASK_AS_IS),
    "divineNameMaskShaddai" to choice(MASK_AS_IS, MASK_HYPHEN, MASK_CUSTOM),
    "divineNameMaskShaddaiCustom" to customText(),
    "recitationSpeed" to decimal(1.0, 0.5..2.0),
    "recitationVolume" to decimal(1.0, 0.0..1.0),
    "lessonsVolume" to decimal(1.0, 0.0..1.0),
    "effectsVolume" to decimal(1.0, 0.0..1.0),
    "recitationVersePauseMs" to decimal(-1.0, -1.0..5000.0),
    "recitationAutoScroll" to flag(true),
    "dailyPerekPushEnabled" to flag(false),
    "systemNotificationsEnabled" to flag(false),
    BOOKMARK_IDS_KEY to string(EMPTY_IDS) { parseBookmarkIds(JsonPrimitive(it)) != null },
    BOOKMARKED_PEREK_NAMES_KEY to string(EMPTY_NAMES) { parseBookmarkNames(JsonPrimitive(it)) != null },
)

internal class SyncedPreference(
    val default: JsonElement,
    val read: (PreferenceKeyValueStore, String) -> JsonElement?,
    val write: (PreferenceKeyValueStore, String, JsonElement) -> Unit,
    val valid: (JsonElement) -> Boolean,
) {
    fun canonical(value: JsonElement?): JsonElement = value?.takeIf(valid) ?: default
}

private fun integer(default: Int?, range: IntRange) = SyncedPreference(
    default?.let(::JsonPrimitive) ?: JsonNull,
    { store, key -> store.getInt(key, Int.MIN_VALUE).takeUnless { it == Int.MIN_VALUE }?.let(::JsonPrimitive) },
    { store, key, value -> store.putInt(key, requireNotNull(value.asNumber()?.intOrNull)) },
    { value -> value.asNumber()?.intOrNull?.let { it in range } == true },
)

private fun decimal(default: Double, range: ClosedFloatingPointRange<Double>) = SyncedPreference(
    JsonPrimitive(default),
    { store, key -> store.getDouble(key, Double.NaN).takeIf(Double::isFinite)?.let(::JsonPrimitive) },
    { store, key, value -> store.putDouble(key, requireNotNull(value.asNumber()?.doubleOrNull)) },
    { value -> value.asNumber()?.doubleOrNull?.let { it in range } == true },
)

private fun flag(default: Boolean) = SyncedPreference(
    JsonPrimitive(default),
    { store, key ->
        val current = store.getBoolean(key, false)
        current.takeIf { it == store.getBoolean(key, true) }?.let(::JsonPrimitive)
    },
    { store, key, value -> store.putBoolean(key, requireNotNull(value.asNumber()?.booleanOrNull)) },
    { value -> value.asNumber()?.booleanOrNull != null },
)

private fun string(default: String, valid: (String) -> Boolean) = SyncedPreference(
    JsonPrimitive(default),
    { store, key ->
        val current = store.getString(key, "")
        current.takeIf { it.isNotEmpty() || store.getString(key, defaultValue = "\u0000").isEmpty() }
            ?.let(::JsonPrimitive)
    },
    { store, key, value -> store.putString(key, requireNotNull(value.asText())) },
    { value -> value.asText()?.let(valid) == true },
)

private fun choice(default: String, vararg alternatives: String) =
    string(default) { it == default || it in alternatives }

private fun customText() = string("") { it.length <= MAX_CUSTOM_LENGTH }

internal fun JsonElement.asNumber(): JsonPrimitive? = (this as? JsonPrimitive)?.takeUnless { it.isString }

internal fun JsonElement.asText(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
