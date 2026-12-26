package com.tanah.daily929.dev.shell.preferences

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
    DivineNameCard(state)
    BackButtonCard(state)
}

@Composable
private fun FontSizeCard(state: ReadingPreferencesState) {
    PreferenceCard("גודל גופן") {
        PercentPreference(
            NumericSetting("גודל כללי", "MasterFontPercentPicker", "FontFactorSlider", null, PERCENT_RANGE, STEP),
            state.masterPercent,
        ) { state.masterPercent = it }
        PercentPreference(
            percentSetting("פסוקים", "Pasuk"),
            state.pasukPercent,
        ) { state.pasukPercent = it }
        PreviewVerse("FontPreviewText", state.pasukEffectiveSize.sp, state.letterSpacing)
        PreferenceHint(
            effectiveSizeCopy(state.pasukEffectiveSize),
            Modifier.automationResourceId("PasukEffectiveSizeLabel"),
        )
        PercentPreference(
            percentSetting("פירושים", "Perush"),
            state.perushPercent,
        ) { state.perushPercent = it }
        PreferenceHint(
            effectiveSizeCopy(state.perushEffectiveSize),
            Modifier.automationResourceId("PerushEffectiveSizeLabel"),
        )
    }
}

@Composable
private fun PercentPreference(setting: NumericSetting, percent: Int, onChange: (Int) -> Unit) {
    NumericPreference(
        setting = setting,
        value = percent.toFloat(),
        valueText = "$percent%",
        onChange = { onChange(it.roundToInt()) },
        onReset = { onChange(AppPreferences.FONT_PERCENT_DEFAULT.toInt()) },
    )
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
                label = "ריווח",
                valueId = "ReadingLetterSpacingPicker",
                sliderId = "ReadingLetterSpacingSlider",
                resetId = "ResetReadingLetterSpacingButton",
                range = 0f..AppPreferences.READING_LETTER_SPACING_MAX.toFloat(),
                step = SPACING_STEP,
            ),
            value = state.letterSpacing.toFloat(),
            valueText = String.format(Locale.ROOT, "%.2f", state.letterSpacing),
            onChange = { state.letterSpacing = it.toDouble() },
            onReset = { state.letterSpacing = AppPreferences.READING_LETTER_SPACING_DEFAULT },
        )
        PreferenceHint("בטקסט לקריאה בלבד. ערך 0 מחזיר את הריווח המקורי של הגופן.")
    }
}

@Composable
private fun TaamimCard(state: ReadingPreferencesState) {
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
private fun DivineNameCard(state: ReadingPreferencesState) {
    PreferenceCard("הסתרת שם השם") {
        PreferenceSwitchRow("DivineNameMaskingSwitch", "הסתר שם השם", state.maskingEnabled) {
            state.maskingEnabled = it
        }
        if (state.maskingEnabled) {
            Column(modifier = Modifier.automationResourceId("DivineNameMaskingOptions")) {
                MaskedName.entries.forEach { MaskedNameOptions(state, it) }
            }
        }
    }
}

@Composable
private fun MaskedNameOptions(state: ReadingPreferencesState, name: MaskedName) {
    Text(name.title, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
    name.choices.forEach { choice ->
        PreferenceRadioRow(
            automationId = name.idPrefix + choice.idSuffix,
            label = name.label(choice),
            selected = state.choice(name) == choice,
            onSelect = { state.select(name, choice) },
        )
    }
    if (state.choice(name) == MaskChoice.CUSTOM) {
        OutlinedTextField(
            value = state.custom(name),
            onValueChange = { state.updateCustom(name, it) },
            singleLine = true,
            label = { Text("כינוי חלופי ל${name.title}") },
            modifier = Modifier
                .fillMaxWidth()
                .automationResourceId("${name.idPrefix}CustomEntry"),
        )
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
    step = STEP,
)

private fun effectiveSizeCopy(size: Double): String {
    val rounded = (size * TENTHS).roundToInt() / TENTHS
    return "גודל בפועל: ${rounded.toString().removeSuffix(".0")}"
}

private val PERCENT_RANGE =
    ReadingPreferencesState.MIN_PERCENT.toFloat()..ReadingPreferencesState.MAX_PERCENT.toFloat()
private const val STEP = 5f
private const val SPACING_STEP = 0.05f
private const val TENTHS = 10.0
private const val PREVIEW_LINE_HEIGHT = 1.5f
private const val PREVIEW_VERSE = "וּמָתוֹק הָאוֹר וְטוֹב לַעֵינַיִם לִרְאוֹת אֶת־הַשָּׁמֶשׁ׃"
