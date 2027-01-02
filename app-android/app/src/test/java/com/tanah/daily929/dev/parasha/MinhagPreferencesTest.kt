package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import org.junit.Assert.assertEquals
import org.junit.Test

private const val READING_STAND = "standalone:1"
private const val SCHEME_SHABBAT = "shabbat"
private const val LABEL_SHABBAT = "שבת"
private const val LABEL_PARASHA = "פרשת בראשית"
private const val ROLE_ALIYAH = "aliyah"
private const val LABEL_FIRST = "ראשון"
private const val ID_ASHKENAZI = "haftara-ashkenazi"
private const val ID_SEFARADI_TEMANI = "haftara-sefaradi-temani"

/**
 * Unit tests for [MinhagPreferences] and [ParashaCustomPreferences]:
 * normalization, shared Haftarah variant matching, fallback behavior, and
 * aliyah substitute-versus-fallback selection.
 */
class MinhagPreferencesTest {

    /** Invalid or absent custom values normalize to `all`. */
    @Test
    fun `invalid custom values normalize to all`() {
        assertEquals(MinhagPreferences.ALL_CUSTOMS, MinhagPreferences.normalizeAliyahCustom(null))
        assertEquals(MinhagPreferences.ALL_CUSTOMS, MinhagPreferences.normalizeAliyahCustom("unknown"))
        assertEquals(
            MinhagPreferences.ALIYAH_CHABAD,
            MinhagPreferences.normalizeAliyahCustom(MinhagPreferences.ALIYAH_CHABAD),
        )
        assertEquals(MinhagPreferences.ALL_CUSTOMS, MinhagPreferences.normalizeHaftaraCustom(null))
        assertEquals(MinhagPreferences.ALL_CUSTOMS, MinhagPreferences.normalizeHaftaraCustom("bogus"))
        assertEquals(
            MinhagPreferences.HAFTARA_TEMANI,
            MinhagPreferences.normalizeHaftaraCustom(MinhagPreferences.HAFTARA_TEMANI),
        )
    }

    /** Preferences persist and normalize aliyah and Haftarah customs through the store. */
    @Test
    fun `preferences persist and normalize aliyah and haftara customs`() {
        val store = InMemoryPreferenceStore()
        val prefs = ParashaCustomPreferences(store)

        assertEquals(MinhagPreferences.ALL_CUSTOMS, prefs.aliyahCustom)
        assertEquals(MinhagPreferences.ALL_CUSTOMS, prefs.haftaraCustom)

        prefs.aliyahCustom = MinhagPreferences.ALIYAH_ASHKENAZ
        prefs.haftaraCustom = MinhagPreferences.HAFTARA_SEFARADI
        assertEquals(MinhagPreferences.ALIYAH_ASHKENAZ, prefs.aliyahCustom)
        assertEquals(MinhagPreferences.HAFTARA_SEFARADI, prefs.haftaraCustom)

        store.putString(MinhagPreferences.KEY_ALIYAH_CUSTOM, "invalid")
        store.putString(MinhagPreferences.KEY_HAFTARA_CUSTOM, "invalid")
        assertEquals(MinhagPreferences.ALL_CUSTOMS, prefs.aliyahCustom)
        assertEquals(MinhagPreferences.ALL_CUSTOMS, prefs.haftaraCustom)
    }

    /** Shared Haftarah variants match every custom named in their id and fall back to all when none match. */
    @Test
    fun `visible haftarot matches shared custom variants and falls back when absent`() {
        val range = ScriptureRange(100, 1, null, 100, 10, null)
        val ashkenazi = AuxiliaryReading(ID_ASHKENAZI, "אשכנזים", listOf(range))
        val sefaradiTemani = AuxiliaryReading(ID_SEFARADI_TEMANI, "ספרדים ותימנים", listOf(range))
        val all = listOf(ashkenazi, sefaradiTemani)

        assertEquals(all, MinhagPreferences.visibleHaftarot(all, MinhagPreferences.ALL_CUSTOMS))
        assertEquals(listOf(ashkenazi), MinhagPreferences.visibleHaftarot(all, MinhagPreferences.HAFTARA_ASHKENAZI))
        assertEquals(listOf(sefaradiTemani), MinhagPreferences.visibleHaftarot(all, MinhagPreferences.HAFTARA_SEFARADI))
        assertEquals(listOf(sefaradiTemani), MinhagPreferences.visibleHaftarot(all, MinhagPreferences.HAFTARA_TEMANI))

        val onlyAshkenazi = listOf(ashkenazi)
        assertEquals(onlyAshkenazi, MinhagPreferences.visibleHaftarot(onlyAshkenazi, MinhagPreferences.HAFTARA_TEMANI))
    }

    /** Scroll mode opens the persisted Haftarah custom first, then falls back exactly as the website does. */
    @Test
    fun `selected haftarah scroll starts at saved custom and falls back to first variant`() {
        val ids = listOf(ID_SEFARADI_TEMANI, ID_ASHKENAZI)

        assertEquals(
            ID_ASHKENAZI,
            MinhagPreferences.selectedHaftarahScrollId(ids, null, MinhagPreferences.HAFTARA_ASHKENAZI),
        )
        assertEquals(
            ID_SEFARADI_TEMANI,
            MinhagPreferences.selectedHaftarahScrollId(ids, null, MinhagPreferences.HAFTARA_TEMANI),
        )
        assertEquals(
            ID_SEFARADI_TEMANI,
            MinhagPreferences.selectedHaftarahScrollId(ids, null, MinhagPreferences.ALL_CUSTOMS),
        )
        assertEquals(
            ID_SEFARADI_TEMANI,
            MinhagPreferences.selectedHaftarahScrollId(ids, null, MinhagPreferences.HAFTARA_SEFARADI),
        )
    }

    /** An in-session chip choice wins while it exists, but a stale choice returns to the persisted custom. */
    @Test
    fun `selected haftarah scroll honors live choice then stale choice falls back`() {
        val ids = listOf(ID_SEFARADI_TEMANI, ID_ASHKENAZI)

        assertEquals(
            ID_ASHKENAZI,
            MinhagPreferences.selectedHaftarahScrollId(ids, ID_ASHKENAZI, MinhagPreferences.HAFTARA_TEMANI),
        )
        assertEquals(
            ID_SEFARADI_TEMANI,
            MinhagPreferences.selectedHaftarahScrollId(ids, "haftara-removed", MinhagPreferences.HAFTARA_TEMANI),
        )
        assertEquals(
            null,
            MinhagPreferences.selectedHaftarahScrollId(emptyList(), ID_ASHKENAZI, MinhagPreferences.HAFTARA_TEMANI),
        )
    }

    /** Aliyah layer filtering picks a matching substitute over the common layer and respects fallback lists. */
    @Test
    fun `visible aliyah layers selects matching custom substitute or documented fallback`() {
        val base = AliyahLayer(
            readingId = READING_STAND,
            readingKind = "standalone",
            readingLabel = LABEL_PARASHA,
            applicability = null,
            schemeId = SCHEME_SHABBAT,
            schemeLabel = LABEL_SHABBAT,
            customId = null,
            customLabel = null,
            fallbackCustomIds = listOf(MinhagPreferences.ALIYAH_EDOT_HAMIZRAH, MinhagPreferences.ALIYAH_ASHKENAZ),
            boundaries = listOf(AliyahBoundary(1, ROLE_ALIYAH, LABEL_FIRST, 1, 1)),
        )
        val chabad = base.copy(
            customId = MinhagPreferences.ALIYAH_CHABAD,
            customLabel = MinhagPreferences.ALIYAH_CHABAD,
            fallbackCustomIds = null,
        )
        val layers = listOf(base, chabad)

        assertEquals(layers, MinhagPreferences.visibleAliyahLayers(layers, MinhagPreferences.ALL_CUSTOMS))
        assertEquals(listOf(chabad), MinhagPreferences.visibleAliyahLayers(layers, MinhagPreferences.ALIYAH_CHABAD))
        assertEquals(listOf(base), MinhagPreferences.visibleAliyahLayers(layers, MinhagPreferences.ALIYAH_ASHKENAZ))
    }

    /** Legacy layers with null fallback metadata remain visible for every custom. */
    @Test
    fun `legacy aliyah layer with null fallback remains visible`() {
        val legacy = AliyahLayer(
            readingId = READING_STAND,
            readingKind = "standalone",
            readingLabel = LABEL_PARASHA,
            applicability = null,
            schemeId = SCHEME_SHABBAT,
            schemeLabel = LABEL_SHABBAT,
            customId = null,
            customLabel = null,
            fallbackCustomIds = null,
            boundaries = listOf(AliyahBoundary(1, ROLE_ALIYAH, LABEL_FIRST, 1, 1)),
        )
        assertEquals(
            listOf(legacy),
            MinhagPreferences.visibleAliyahLayers(listOf(legacy), MinhagPreferences.ALIYAH_CHABAD),
        )
    }
}
