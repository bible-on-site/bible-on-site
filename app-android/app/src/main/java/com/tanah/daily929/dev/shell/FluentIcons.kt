package com.tanah.daily929.dev.shell

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import com.tanah.daily929.dev.R

/** Fluent icon font shared byte-for-byte with the reference app through generated resources. */
internal val FluentIconFontFamily = FontFamily(Font(R.font.fluent_system_icons_regular, FontWeight.Normal))

/** Glyph constants mirrored from the reference app's `FluentUI.cs`. */
internal object FluentIcons {
    const val ARROW_DOWNLOAD = ""
    const val ARROW_RIGHT = "\uf182"
    const val BOOK_OPEN = ""
    const val BOOKMARK_MULTIPLE = ""
    const val BOOKMARK_MULTIPLE_LARGE = "\ue196"
    const val CALENDAR_EMPTY = ""
    const val CALENDAR_TODAY = ""
    const val CHECKMARK_CIRCLE = "\uf299"
    const val CHEVRON_CIRCLE_LEFT = ""
    const val CHEVRON_CIRCLE_LEFT_SMALL = "\ue314"
    const val CHEVRON_DOWN = "\uf2a4"
    const val CHEVRON_DOWN_SMALL = "\uf2a3"
    const val CHEVRON_LEFT = "\uf2ab"
    const val CHEVRON_RIGHT = "\uf2b1"
    const val CHEVRON_UP_SMALL = "\uf2b6"
    const val CIRCLE = "\uf2bc"
    const val DELETE = ""
    const val DESKTOP_SPEAKER = "\ue4a5"
    const val DOCUMENT = ""
    const val EDIT = "\uf3de"
    const val GAVEL = ""
    const val GLOBE = ""
    const val HEADPHONES = ""
    const val HEART = ""
    const val HOME = ""
    const val LIBRARY = ""
    const val MAIL = ""
    const val PEOPLE = ""
    const val PLAY_CIRCLE = "\ue996"
    const val PUZZLE_PIECE = ""
    const val QUESTION_CIRCLE = ""
    const val SEARCH = ""
    const val SETTINGS = ""
    const val SPEAKER = ""
    const val TEXT_FONT_SIZE = ""

    /** `calendar_date_24_regular`, a supplementary-plane Fluent glyph. */
    val CALENDAR_DATE: String = String(Character.toChars(0xF028A))
}

/** Renders a decorative Fluent glyph with the reference font and no independent semantics. */
@Composable
internal fun FluentGlyph(glyph: String, color: Color, size: TextUnit, modifier: Modifier = Modifier) {
    Text(
        text = glyph,
        color = color,
        fontFamily = FluentIconFontFamily,
        fontSize = size,
        modifier = modifier,
    )
}
