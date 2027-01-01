package com.tanah.daily929.dev.reader.text

/**
 * The ambient display-transform inputs every pasuk rendering consumes —
 * divine-name masking options, the עשרת הדברות variant table (null while
 * the asset is not yet loaded, degrading variants to canonical display) and
 * the active variant mode. These three always travel together through the
 * display pipeline; bundling them keeps every signature honest and makes
 * the re-render input explicit.
 */
data class PasukDisplayInputs(
    /** The divine-name masking snapshot. */
    val masking: DivineNameMaskingOptions,

    /** The loaded variant table, or null before the asset load completes. */
    val taamim: TaamimVariantsTable?,

    /** The active עשרת הדברות display mode. */
    val taamimMode: TaamimMode,
)
