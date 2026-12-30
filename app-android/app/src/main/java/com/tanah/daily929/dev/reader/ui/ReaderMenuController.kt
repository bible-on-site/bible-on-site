package com.tanah.daily929.dev.reader.ui

import android.content.res.ColorStateList
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.ViewCompat
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.text.TaamimPassages
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import com.tanah.daily929.dev.shell.theme.alHeperekTextView

/**
 * The reader menu overlay — reading-mode toggles (שניים מקרא, תיקון קוראים,
 * הסתר שם השם), the עשרת הדברות taamim chooser, the bookmark toggle, chapter
 * search, and the scroll-to-start action. Extracted from the surface so the
 * menu carries its own cohesion exactly like the reference overlay.
 */
internal class ReaderMenuController(
    private val surface: PerekReaderSurface,
) {
    private val context = surface.context

    /** Builds the overlay's static scaffold — panel mount happens per-open. */
    fun build() {
        surface.menuOverlayFrame.id = R.id.ReaderMenuOverlay
        ProductionAutomation.apply(surface.menuOverlayFrame, "ReaderMenuOverlay")
        surface.menuOverlayFrame.setBackgroundColor(OVERLAY_DIM)
        surface.menuOverlayFrame.setOnClickListener { hideMenu() }
    }

    /** Opens the menu with live state — toggle checkmarks reflect the current modes. */
    fun showMenu() {
        val overlay = surface.menuOverlayFrame
        overlay.removeAllViews()
        val wrap = ScrollView(context)
        wrap.addView(
            buildMenuPanel(),
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
            ),
        )
        overlay.addView(
            wrap,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                gravity = Gravity.TOP or Gravity.END
                topMargin = surface.dp(PerekReaderSurface.TOP_CHROME_HEIGHT_DP)
            },
        )
        overlay.visibility = View.VISIBLE
    }

    private fun buildMenuPanel(): LinearLayout {
        val panel = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(ReaderTheme.surfaceBackground(ReaderTheme.isDark(context)))
            val pad = surface.dp(20f)
            setPadding(pad, surface.dp(12f), pad, surface.dp(12f))
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setOnClickListener { /* consume — taps inside the panel never dismiss */ }
        }
        if (!surface.articleMode.open) {
            panel.addView(
                menuToggle(
                    "שניים מקרא ואחד תרגום",
                    R.id.ShnayimMikraCheckBox,
                    surface.controller.modes.shnayimMikraEnabled,
                ) { surface.controller.modes.toggleShnayimMikra() },
            )
            panel.addView(
                menuToggle(
                    "תיקון קוראים",
                    R.id.TikkunKorimCheckBox,
                    surface.controller.modes.tikkunKorimEnabled,
                ) { surface.controller.modes.toggleTikkunKorim() },
            )
        }
        panel.addView(
            menuToggle(
                "הסתר שם השם",
                R.id.DivineNameMaskingCheckBox,
                surface.preferences.divineNameMaskingEnabled,
            ) { surface.controller.modes.toggleMasking() },
        )
        if (!surface.articleMode.open) {
            addScriptureActions(panel)
        }
        panel.addView(menuAction("שיתוף הפרק") {
            hideMenu()
            surface.selectionChrome.shareChapter()
        })
        panel.addView(menuAction("העדפות") {
            hideMenu()
            surface.onOpenPreferences?.invoke()
        })
        return panel
    }

    private fun addScriptureActions(panel: LinearLayout) {
        if (TaamimPassages.isPassagePerek(surface.displayedPerekId)) {
            val heading = menuRow("טעמי עשרת הדברות")
            ViewCompat.setAccessibilityHeading(heading, true)
            panel.addView(heading)
            panel.addView(taamimChoices())
        }
        panel.addView(
            menuAction(if (isBookmarked()) "הסר סימניה" else "הוסף סימניה") {
                surface.preferences.toggleBookmark(surface.displayedPerekId)
                hideMenu()
            },
        )
        surface.searchOverlay?.let { overlay ->
            panel.addView(
                menuAction("חיפוש בפרק") {
                    hideMenu()
                    overlay.open()
                },
            )
        }
        panel.addView(
            menuAction("גלול להתחלה") {
                (surface.carousel.currentPage() as? PerekPageContentView)?.let { page ->
                    page.post { page.scrollToPasuk(1) }
                }
                hideMenu()
            },
        )
    }

    /** Dismisses the overlay — Back and scrim taps land here. */
    fun hideMenu() {
        surface.menuOverlayFrame.visibility = View.GONE
    }

    private fun menuToggle(label: String, viewId: Int, checked: Boolean, action: () -> Unit): TextView {
        val row = menuRow((if (checked) "☑ " else "☐ ") + label)
        row.id = viewId
        row.contentDescription = label
        row.minHeight = surface.dp(MIN_TOUCH_TARGET_DP)
        row.gravity = Gravity.CENTER_VERTICAL
        row.announceAsCheckBox(checked)
        ProductionAutomation.apply(row, context.resources.getResourceEntryName(viewId))
        row.setOnClickListener {
            action()
            hideMenu()
        }
        return row
    }

    private fun menuAction(label: String, action: () -> Unit): TextView {
        val row = menuRow(label)
        row.minHeight = surface.dp(MIN_TOUCH_TARGET_DP)
        row.gravity = Gravity.CENTER_VERTICAL
        row.announceAsButton()
        row.setOnClickListener { action() }
        return row
    }

    private fun menuRow(label: String): TextView {
        val row = alHeperekTextView(context)
        row.text = label
        row.textSize = MENU_ROW_TEXT_SIZE_SP
        row.setTextColor(ReaderTheme.bodyInk(ReaderTheme.isDark(context)))
        row.contentDescription = label
        row.setPadding(
            0,
            surface.dp(MENU_ROW_VERTICAL_PADDING_DP),
            0,
            surface.dp(MENU_ROW_VERTICAL_PADDING_DP),
        )
        row.textDirection = View.TEXT_DIRECTION_RTL
        return row
    }

    private fun isBookmarked(): Boolean = surface.preferences.bookmarkedPerakim.contains(surface.displayedPerekId)

    private fun taamimChoices(): RadioGroup = RadioGroup(context).apply {
        val current = surface.controller.modes.taamimMode()
        val dark = ReaderTheme.isDark(context)
        val tint = ColorStateList(
            arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
            intArrayOf(ReaderTheme.primaryInk(dark), ReaderTheme.secondaryInk(dark)),
        )
        val choices = listOf(
            TaamimMode.MESHULAV to "משולב",
            TaamimMode.TACHTON to "טעם תחתון",
            TaamimMode.ELYON to "טעם עליון",
        )
        choices.forEach { (mode, label) ->
            addView(RadioButton(context).apply {
                id = View.generateViewId()
                text = label
                typeface = AlHeperekFace.Regular.load(context)
                setTextColor(ReaderTheme.bodyInk(dark))
                buttonTintList = tint
                isChecked = mode == current
                setOnClickListener {
                    surface.controller.modes.applyTaamimMode(mode)
                    hideMenu()
                }
            })
        }
    }

    /** Menu constants. */
    private companion object {
        /** The scrim dim behind the open menu panel. */
        private const val OVERLAY_DIM = 0x88000000.toInt()

        /** Menu row text size. */
        private const val MENU_ROW_TEXT_SIZE_SP = 17f

        /** Vertical padding of one menu row. */
        private const val MENU_ROW_VERTICAL_PADDING_DP = 10f

        /** Minimum accessible touch target height for interactive rows. */
        private const val MIN_TOUCH_TARGET_DP = 48f
    }
}
