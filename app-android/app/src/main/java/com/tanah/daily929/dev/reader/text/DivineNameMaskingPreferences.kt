package com.tanah.daily929.dev.reader.text

import com.tanah.daily929.dev.preferences.AppPreferences

internal fun AppPreferences.divineNameMaskingOptions(): DivineNameMaskingOptions = DivineNameMaskingOptions(
    enabled = divineNameMaskingEnabled,
    elohim = NameReplacement(
        maskOption(AppPreferences.KEY_MASK_ELOHIM, HYPHEN),
        divineNameMaskCustom(AppPreferences.KEY_MASK_ELOHIM_CUSTOM),
    ),
    yhwh = NameReplacement(
        maskOption(AppPreferences.KEY_MASK_YHWH, HEH),
        divineNameMaskCustom(AppPreferences.KEY_MASK_YHWH_CUSTOM),
    ),
    el = NameReplacement(maskOption(AppPreferences.KEY_MASK_EL, HYPHEN)),
    shaddai = NameReplacement(
        maskOption(AppPreferences.KEY_MASK_SHADDAI, "asis"),
        divineNameMaskCustom(AppPreferences.KEY_MASK_SHADDAI_CUSTOM),
    ),
)

private fun AppPreferences.maskOption(key: String, defaultValue: String): DivineNameMaskOption =
    when (divineNameMaskOption(key, defaultValue)) {
        "elokim" -> DivineNameMaskOption.ELOKIM
        HYPHEN -> DivineNameMaskOption.HYPHEN
        HEH -> DivineNameMaskOption.HEH
        "dalet" -> DivineNameMaskOption.DALET
        "custom" -> DivineNameMaskOption.CUSTOM
        else -> DivineNameMaskOption.AS_IS
    }

private const val HYPHEN = "hyphen"
private const val HEH = "heh"
