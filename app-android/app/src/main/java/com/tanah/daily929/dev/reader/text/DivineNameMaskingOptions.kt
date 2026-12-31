package com.tanah.daily929.dev.reader.text

/**
 * Per-name display options for הסתר שם השם. The allowed subset differs per
 * name (no as-is for יהוה, no custom for אל) exactly as the reference
 * `DivineNameMaskOption` enforces.
 */
enum class DivineNameMaskOption {
    /** אלהים/אל/שדי — show the canonical form. */
    AS_IS,

    /** אלקים family — ה→ק inside the stem. */
    ELOKIM,

    /** א-להים / א-ל / שד-י — hyphen after the first stem letter. */
    HYPHEN,

    /** יהוה shown as ה'. */
    HEH,

    /** יהוה shown as ד'. */
    DALET,

    /** User-provided replacement text (אחר). */
    CUSTOM,
}

/** One divine name's replacement choice plus its custom text when the choice is CUSTOM. */
data class NameReplacement(
    /** The chosen replacement style. */
    val option: DivineNameMaskOption,

    /** The user-provided replacement text — trimmed emptiness means no replacement. */
    val custom: String = "",
)

/**
 * Immutable snapshot of the masking preferences — the #2404 defaults keep
 * אלהים hyphenated, יהוה as ה', אל as א-ל and שדי as-is even while the
 * master toggle is off, so preference reads never depend on the toggle.
 */
data class DivineNameMaskingOptions(
    /** The master toggle — masking applies only when enabled. */
    val enabled: Boolean,

    /** אלהים family replacement. */
    val elohim: NameReplacement,

    /** יהוה replacement. */
    val yhwh: NameReplacement,

    /** אל replacement — the custom field is never read (אל has no custom option). */
    val el: NameReplacement,

    /** שדי replacement. */
    val shaddai: NameReplacement,
) {
    /** The masking-disabled snapshot carrying the contractual per-name defaults. */
    companion object {
        /** The masking-disabled snapshot carrying the contractual per-name defaults. */
        val DISABLED = DivineNameMaskingOptions(
            enabled = false,
            elohim = NameReplacement(DivineNameMaskOption.HYPHEN),
            yhwh = NameReplacement(DivineNameMaskOption.HEH),
            el = NameReplacement(DivineNameMaskOption.HYPHEN),
            shaddai = NameReplacement(DivineNameMaskOption.AS_IS),
        )
    }
}
