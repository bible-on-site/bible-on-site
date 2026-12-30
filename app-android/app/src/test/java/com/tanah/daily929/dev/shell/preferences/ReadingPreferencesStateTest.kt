package com.tanah.daily929.dev.shell.preferences

import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.parasha.ParashaCustomPreferences
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** Range clamping, masking persistence and upgraded-install values of the preference mirror. */
class ReadingPreferencesStateTest {
    private val store = InMemoryPreferenceStore()
    private val preferences = AppPreferences(store)

    /** Article size is persisted separately while its effective size follows the master. */
    @Test
    fun `article sizing persists scales with the master and resets independently`() {
        val state = ReadingPreferencesState(preferences)
        assertEquals(100, state.articlePercent)
        state.masterPercent = 150
        state.articlePercent = 125
        assertEquals(125, ReadingPreferencesState(preferences).articlePercent)
        assertEquals(1.875, preferences.articleFontFactor, 0.0)
        assertEquals(30.0, state.articleEffectiveSize, 0.0)
        state.articlePercent = AppPreferences.FONT_PERCENT_DEFAULT.toInt()
        assertEquals(24.0, state.articleEffectiveSize, 0.0)
        assertEquals(150, state.masterPercent)
        state.articlePercent = 0
        assertEquals(50.0, preferences.articleFontPercent, 0.0)
    }

    /** Out-of-range input lands on the bound, not the store default. */
    @Test
    fun `font percentages clamp to the range instead of resetting to the default`() {
        val state = ReadingPreferencesState(preferences)

        state.masterPercent = 205
        state.pasukPercent = 45
        state.perushPercent = 250

        assertEquals(2.0, preferences.fontFactor, 0.0)
        assertEquals(50.0, preferences.pasukFontPercent, 0.0)
        assertEquals(200.0, preferences.perushFontPercent, 0.0)
        assertEquals(18.0, state.pasukEffectiveSize, 0.0)
        assertEquals(72.0, state.perushEffectiveSize, 0.0)
    }

    /** Spacing is bounded and free of float noise. */
    @Test
    fun `letter spacing clamps and rounds to two decimals`() {
        val state = ReadingPreferencesState(preferences)

        state.letterSpacing = 0.70000001
        assertEquals(0.7, preferences.readingLetterSpacing, 0.0)
        state.letterSpacing = -0.05
        assertEquals(0.0, preferences.readingLetterSpacing, 0.0)
        state.letterSpacing = 2.05
        assertEquals(2.0, preferences.readingLetterSpacing, 0.0)
    }

    /** Choices persist under the MAUI keys and custom text is capped. */
    @Test
    fun `masking defaults follow the contract and choices persist`() {
        val state = ReadingPreferencesState(preferences)
        assertEquals(
            listOf(MaskChoice.HYPHEN, MaskChoice.HEH, MaskChoice.HYPHEN, MaskChoice.AS_IS),
            MaskedName.entries.map(state::choice),
        )

        state.maskingEnabled = false
        state.select(MaskedName.YHWH, MaskChoice.DALET)
        state.updateCustom(MaskedName.ELOHIM, "א".repeat(45))
        state.updateCustom(MaskedName.EL, "ignored")

        assertFalse(preferences.divineNameMaskingEnabled)
        assertEquals("dalet", preferences.divineNameMaskOption(AppPreferences.KEY_MASK_YHWH, "heh"))
        assertEquals(40, preferences.divineNameMaskCustom(AppPreferences.KEY_MASK_ELOHIM_CUSTOM).length)
        assertEquals("", state.custom(MaskedName.EL))
    }

    /** MAUI-written values drive the controls. */
    @Test
    fun `stored values from an upgraded install are shown`() {
        preferences.fontFactor = 3.5
        preferences.perekToLoad = 1
        preferences.masoraMenuEnabled = true
        preferences.taamimMode = AppPreferences.TAAMIM_ELYON
        preferences.inAppBackButton = AppPreferences.IN_APP_BACK_SHOW
        preferences.putDivineNameMaskOption(AppPreferences.KEY_MASK_SHADDAI, "custom")
        preferences.putDivineNameMaskOption(AppPreferences.KEY_MASK_SHADDAI_CUSTOM, "שקי")
        preferences.putDivineNameMaskOption(AppPreferences.KEY_MASK_EL, "unknown")

        val state = ReadingPreferencesState(preferences)

        assertEquals(200, state.masterPercent)
        assertEquals(1, state.perekToLoad)
        assertEquals(true, state.masoraEnabled)
        assertEquals(AppPreferences.TAAMIM_ELYON, state.taamimMode)
        assertEquals(AppPreferences.IN_APP_BACK_SHOW, state.inAppBackButton)
        assertEquals(MaskChoice.CUSTOM, state.choice(MaskedName.SHADDAI))
        assertEquals("שקי", state.custom(MaskedName.SHADDAI))
        assertEquals(MaskChoice.AS_IS, state.choice(MaskedName.EL))
    }

    /** On-perek playback and commentary controls persist and clamp through the mirror. */
    @Test
    fun `on-perek playback and commentary controls persist and clamp`() {
        val state = ReadingPreferencesState(preferences)
        assertEquals(true, state.qriynotEnabled)
        assertEquals(AppPreferences.INLINE_COMMENTARY_LIMIT_DEFAULT, state.inlineCommentaryLimit)

        state.qriynotEnabled = false
        state.inlineCommentaryLimit = 0
        assertEquals(false, preferences.qriynotEnabled)
        assertEquals(AppPreferences.INLINE_COMMENTARY_LIMIT_MIN, preferences.inlineCommentaryLimit)
        state.inlineCommentaryLimit = 120
        assertEquals(AppPreferences.INLINE_COMMENTARY_LIMIT_MAX, preferences.inlineCommentaryLimit)
    }

    /** The preferences screen edits the same stamped parasha custom store the reader uses. */
    @Test
    fun `minhag edits persist through the shared parasha custom store and notify the shell`() {
        val customs = ParashaCustomPreferences(store)
        val state = ReadingPreferencesState(preferences, customs)
        var notifications = 0
        preferences.addChangeListener { notifications++ }

        state.aliyahCustom = MinhagPreferences.ALIYAH_CHABAD
        state.haftaraCustom = MinhagPreferences.HAFTARA_SEFARADI

        assertEquals(MinhagPreferences.ALIYAH_CHABAD, customs.aliyahCustom)
        assertEquals(MinhagPreferences.HAFTARA_SEFARADI, customs.haftaraCustom)
        assertEquals(2, notifications)

        state.aliyahCustom = "not-a-custom"
        assertEquals(MinhagPreferences.ALL_CUSTOMS, customs.aliyahCustom)
        assertEquals(3, notifications)
        state.aliyahCustom = MinhagPreferences.ALL_CUSTOMS
        assertEquals(3, notifications)
    }

    /** Opening the screen is side-effect free. */
    @Test
    fun `reading the state never writes preferences`() {
        var writes = 0
        preferences.addChangeListener { writes++ }

        ReadingPreferencesState(preferences)

        assertEquals(0, writes)
    }
}
