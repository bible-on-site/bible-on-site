package com.tanah.daily929.dev.shell.preferences

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.shell.automationResourceId
import java.util.Locale
import kotlin.math.roundToInt

/** The תצוגה family: font sizes, letter spacing, taamim, divine names and the in-app Back button. */
@Composable
internal fun DisplayPreferenceCards(state: ReadingPreferencesState) {
    FontSizeCard(state)
    LetterSpacingCard(state)
    TaamimCard(state)
    RelativeFontSizeCards(state)
    DivineNameCard(state)
    BackButtonCard(state)
}

@Composable
private fun FontSizeCard(state: ReadingPreferencesState) {
    PreferenceCard("גודל גופן") {
        NumericPreference(
            setting = NumericSetting(
                label = "גודל גופן",
                valueId = "MasterFontPercentPicker",
                sliderId = "FontFactorSlider",
                resetId = null,
                range = PERCENT_RANGE,
                step = MASTER_STEP,
            ),
            value = state.masterPercent.toFloat(),
            valueText = "${state.masterPercent}%",
            actions = NumericPreferenceActions(
                onChange = { state.masterPercent = it.roundToInt() },
                onReset = {},
            ),
            middleContent = {
                PreviewVerse("FontPreviewText", state.pasukEffectiveSize.sp, state.letterSpacing)
            },
        )
    }
}

@Composable
private fun RelativeFontSizeCards(state: ReadingPreferencesState) {
    PreferenceSection("גודל יחסי (אחוז מהגודל הכללי)") {
        RelativeFontSizeCard(
            setting = percentSetting("פסוקים", "Pasuk"),
            percent = state.pasukPercent,
            effectiveSize = state.pasukEffectiveSize,
            effectiveId = "PasukEffectiveSizeLabel",
        ) { state.pasukPercent = it }
        RelativeFontSizeCard(
            setting = percentSetting("פירושים", "Perush"),
            percent = state.perushPercent,
            effectiveSize = state.perushEffectiveSize,
            effectiveId = "PerushEffectiveSizeLabel",
        ) { state.perushPercent = it }
        RelativeFontSizeCard(
            setting = percentSetting("מאמרים ותנ\"ךפדיה", "Article"),
            percent = state.articlePercent,
            effectiveSize = state.articleEffectiveSize,
            effectiveId = "ArticleEffectiveSizeLabel",
        ) { state.articlePercent = it }
    }
}

@Composable
private fun RelativeFontSizeCard(
    setting: NumericSetting,
    percent: Int,
    effectiveSize: Double,
    effectiveId: String,
    onChange: (Int) -> Unit,
) {
    PreferenceCardContainer {
        NumericPreference(
            setting = setting,
            value = percent.toFloat(),
            valueText = "$percent%",
            actions = NumericPreferenceActions(
                onChange = { onChange(it.roundToInt()) },
                onReset = { onChange(AppPreferences.FONT_PERCENT_DEFAULT.toInt()) },
            ),
            middleContent = {
                PreferenceHint(
                    effectiveSizeCopy(effectiveSize),
                    Modifier.automationResourceId(effectiveId),
                )
            },
        )
    }
}

@Composable
private fun PreviewVerse(automationId: String, size: TextUnit, letterSpacing: Double) {
    Text(
        text = PREVIEW_VERSE,
        fontSize = size,
        lineHeight = size * PREVIEW_LINE_HEIGHT,
        letterSpacing = letterSpacing.sp,
        color = MaterialTheme.colorScheme.onSurface,
        modifier = Modifier
            .fillMaxWidth()
            .automationResourceId(automationId),
    )
}

@Composable
private fun LetterSpacingCard(state: ReadingPreferencesState) {
    PreferenceCard("ריווח בין אותיות") {
        NumericPreference(
            setting = NumericSetting(
                label = "",
                valueId = "ReadingLetterSpacingPicker",
                sliderId = "ReadingLetterSpacingSlider",
                resetId = "ResetReadingLetterSpacingButton",
                range = 0f..AppPreferences.READING_LETTER_SPACING_MAX.toFloat(),
                step = SPACING_STEP,
                description = "ריווח בין אותיות",
            ),
            value = state.letterSpacing.toFloat(),
            valueText = String.format(Locale.ROOT, "%.2f", state.letterSpacing),
            actions = NumericPreferenceActions(
                onChange = { state.letterSpacing = it.toDouble() },
                onReset = { state.letterSpacing = AppPreferences.READING_LETTER_SPACING_DEFAULT },
            ),
        )
        PreferenceHint("בטקסט לקריאה בלבד. ערך 0 מחזיר את הריווח המקורי של הגופן.")
    }
}

@Composable
internal fun TaamimCard(state: ReadingPreferencesState) {
    PreferenceCard("טעמי עשרת הדברות") {
        Column(modifier = Modifier.automationResourceId("TaamimModePicker")) {
            listOf(
                AppPreferences.TAAMIM_MESHULAV to "משולב",
                AppPreferences.TAAMIM_TACHTON to "טעם תחתון",
                AppPreferences.TAAMIM_ELYON to "טעם עליון",
            ).forEach { (mode, label) ->
                PreferenceRadioRow("TaamimMode$mode", label, state.taamimMode == mode, { state.taamimMode = mode })
            }
        }
        PreferenceHint("חל על עשרת הדברות בלבד; ברירת המחדל משולב")
    }
}

@Composable
private fun BackButtonCard(state: ReadingPreferencesState) {
    PreferenceCard("כפתור חזרה ביישומון") {
        PreferenceHint("במכשירי אנדרויד אפשר להסתמך על כפתור החזרה של המערכת או להציג כפתור גם בתוך היישומון")
        listOf(
            Triple(AppPreferences.IN_APP_BACK_DEFAULT, "BackButtonPlatformDefault", "ברירת מחדל במכשיר"),
            Triple(AppPreferences.IN_APP_BACK_SHOW, "BackButtonShow", "הצג תמיד"),
            Triple(AppPreferences.IN_APP_BACK_HIDE, "BackButtonHide", "הסתר תמיד"),
        ).forEach { (value, id, label) ->
            PreferenceRadioRow(id, label, state.inAppBackButton == value, { state.inAppBackButton = value })
        }
    }
}

private fun percentSetting(label: String, family: String) = NumericSetting(
    label = label,
    valueId = "${family}FontPercentEntry",
    sliderId = "${family}FontPercentSlider",
    resetId = "Reset${family}FontPercentButton",
    range = PERCENT_RANGE,
    step = RELATIVE_STEP,
)

private fun effectiveSizeCopy(size: Double): String {
    val rounded = (size * TENTHS).roundToInt() / TENTHS
    return "גודל בפועל: ${rounded.toString().removeSuffix(".0")}"
}

private val PERCENT_RANGE =
    ReadingPreferencesState.MIN_PERCENT.toFloat()..ReadingPreferencesState.MAX_PERCENT.toFloat()
private const val MASTER_STEP = 5f
private const val RELATIVE_STEP = 1f
private const val SPACING_STEP = 0.05f
private const val TENTHS = 10.0
private const val PREVIEW_LINE_HEIGHT = 1.5f
private const val PREVIEW_VERSE = "וּמָתוֹק הָאוֹר וְטוֹב לַעֵינַיִם לִרְאוֹת אֶת־הַשָּׁמֶשׁ׃"
