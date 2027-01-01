package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import kotlin.math.sqrt

/**
 * One roll of the scroll. Its thickness grows with the root of the [wound] share of
 * the Torah on it, and pressing it rolls the scroll one column.
 */
@Composable
internal fun TiqqunRoller(
    wound: Float,
    casing: TiqqunCasing,
    label: String,
    modifier: Modifier,
    onRoll: () -> Unit,
) {
    Canvas(modifier.clickable(onClickLabel = label, role = Role.Button, onClick = onRoll)) {
        val thickness = size.width * (MIN_ROLL + (1f - MIN_ROLL) * sqrt(wound.coerceIn(0f, 1f)))
        val left = (size.width - thickness) / 2
        val handle = TIQQUN_HANDLE_DP.dp.toPx()
        val body = Size(thickness, size.height - 2 * handle)
        if (casing == TiqqunCasing.ROLLERS) drawStave(handle) else drawCase(handle)
        val rollLeft = if (casing == TiqqunCasing.TIK) left + thickness * CASE_LINING else left
        val rollWidth = if (casing == TiqqunCasing.TIK) thickness * (1 - 2 * CASE_LINING) else thickness
        drawRect(Color(TIQQUN_PARCHMENT), Offset(rollLeft, handle), Size(rollWidth, body.height))
        drawRect(
            Brush.horizontalGradient(
                0f to rollShade,
                ROLL_LIGHT_START to Color.Transparent,
                ROLL_LIGHT_END to Color.Transparent,
                1f to rollShade,
                startX = rollLeft,
                endX = rollLeft + rollWidth,
            ),
            Offset(rollLeft, handle),
            Size(rollWidth, body.height),
        )
    }
}

/** The wooden stave with a disc above and below the parchment. */
private fun DrawScope.drawStave(handle: Float) {
    val wood = Brush.horizontalGradient(woodColors)
    val stave = size.width * STAVE_SHARE
    val disc = handle * DISC_SHARE
    drawRoundRect(wood, Offset((size.width - stave) / 2, 0f), Size(stave, size.height), CornerRadius(stave / 2))
    for (top in listOf(handle - disc, size.height - handle)) {
        drawRoundRect(wood, Offset(0f, top), Size(size.width, disc), CornerRadius(disc / 2))
    }
}

/** The upright case: a lined silver half with a domed cap, a finial and a foot. */
private fun DrawScope.drawCase(handle: Float) {
    val silver = Brush.horizontalGradient(silverColors)
    val dome = handle * DOME_SHARE
    val finial = size.width * FINIAL_SHARE
    val neck = finial * NECK_SHARE
    drawRect(silver, Offset((size.width - neck) / 2, 0f), Size(neck, handle))
    drawOval(silver, Offset((size.width - finial) / 2, 0f), Size(finial, finial))
    drawArc(silver, HALF_TURN, HALF_TURN, true, Offset(0f, handle - dome), Size(size.width, dome * 2))
    drawRect(silver, Offset(0f, handle), Size(size.width, size.height - 2 * handle))
    val lining = size.width * CASE_LINING / 2
    drawRect(velvet, Offset(lining, handle), Size(size.width - 2 * lining, size.height - 2 * handle))
    drawRoundRect(
        silver,
        Offset(0f, size.height - handle),
        Size(size.width, handle * FOOT_SHARE),
        CornerRadius(handle * FOOT_SHARE / 2),
    )
}

internal const val TIQQUN_HANDLE_DP = 44
private const val MIN_ROLL = 0.5f
private const val ROLL_LIGHT_START = 0.38f
private const val ROLL_LIGHT_END = 0.64f
private const val STAVE_SHARE = 0.36f
private const val DISC_SHARE = 0.24f
private const val DOME_SHARE = 0.6f
private const val FINIAL_SHARE = 0.44f
private const val NECK_SHARE = 0.3f
private const val FOOT_SHARE = 0.45f
private const val CASE_LINING = 0.16f
private const val HALF_TURN = 180f
private val rollShade = Color(0x9E301C06)
private val velvet = Color(0xFF6B1423)
private val woodColors =
    listOf(Color(0xFF3D210C), Color(0xFF8A5426), Color(0xFFC48A4E), Color(0xFF8A5426), Color(0xFF3D210C))
private val silverColors =
    listOf(Color(0xFF6F7580), Color(0xFFDFE3E8), Color(0xFF9AA1AB), Color(0xFFF4F6F8), Color(0xFF5C626C))
