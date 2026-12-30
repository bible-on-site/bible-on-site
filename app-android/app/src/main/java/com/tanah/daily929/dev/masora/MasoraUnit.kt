package com.tanah.daily929.dev.masora

import com.tanah.daily929.dev.reader.data.Pasuk

internal data class MasoraUnit(
    val unitId: Int,
    val seferId: Int,
    val seferName: String,
    val heading: String,
    val closingBreak: String?,
    val ranges: List<MasoraUnitRange>,
) {
    val closingBreakLabel: String
        get() = when (closingBreak) {
            "ptuha" -> "פרשה פתוחה"
            "stuma" -> "פרשה סתומה"
            else -> ""
        }
}

internal data class MasoraUnitRange(
    val startPerekId: Int,
    val startPasuk: Int,
    val startSegmentIndex: Int?,
    val endPerekId: Int,
    val endPasuk: Int,
    val endSegmentIndex: Int?,
)

internal data class MasoraPerekSlice(
    val perekId: Int,
    val startPasuk: Int,
    val endPasuk: Int,
    val startSegmentIndex: Int?,
    val endSegmentIndex: Int?,
)

internal data class MasoraPasukRow(val pasuk: Pasuk)
