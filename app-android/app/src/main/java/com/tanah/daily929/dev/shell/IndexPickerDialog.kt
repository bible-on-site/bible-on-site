package com.tanah.daily929.dev.shell

import android.app.Dialog
import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog

private const val ITEM_SIZE_SP = 15f
private const val ITEM_PADDING_DP = 12f
private const val DIALOG_CORNER_DP = 18f
private const val COLUMN_GAP_DP = 6f
private const val CONFIRM_SIZE_SP = 15f
private const val CONFIRM_MARGIN_DP = 12f
private const val DIALOG_WIDTH_RATIO = 0.92f
private const val DIALOG_HEIGHT_RATIO = 0.75f
private const val FIRST_SEFER_ID = 1
private const val LAST_TORAH_SEFER_ID = 5
private const val LAST_NEVIIM_SEFER_ID = 24
private const val LAST_SEFER_ID = 35

/**
 * The cascading 929 index picker — group (תורה/נביאים/כתובים) → sefer → perek
 * exactly like the reference `PerekPickerPopup`. It is a page-owned transient
 * surface of the home screen: Back/Esc closes it before any navigation
 * consumption. A perek selection enables the confirm affordance; confirming
 * navigates to the reader at the chosen perek.
 */
internal class IndexPickerDialog(
    private val context: Context,
    private val catalog: PerekCatalog,
    private val onPerekChosen: (Int) -> Unit,
) {
    /** Sefer-group ranges of the Tanah canon — identical to the reference static data. */
    internal enum class SeferGroup(
        /** Hebrew group header. */
        val title: String,

        /** First sefer id of the group, inclusive. */
        val fromSefer: Int,

        /** Last sefer id of the group, inclusive. */
        val toSefer: Int,
    ) {
        /** תורה — sefarim 1-5. */
        TORAH("תורה", FIRST_SEFER_ID, LAST_TORAH_SEFER_ID),

        /** נביאים — sefarim 6-24. */
        NEVIIM("נביאים", LAST_TORAH_SEFER_ID + 1, LAST_NEVIIM_SEFER_ID),

        /** כתובים — sefarim 25-35. */
        KETUVIM("כתובים", LAST_NEVIIM_SEFER_ID + 1, LAST_SEFER_ID),
    }

    private var dialog: Dialog? = null
    private var selectedPerekId: Int? = null
    private var confirmButton: TextView? = null
    private val seferColumn = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    private val perekColumn = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }

    /** Whether the picker surface is currently showing — drives Back consumption. */
    val isShowing: Boolean get() = dialog?.isShowing == true

    /** Opens the picker over the home screen. */
    fun show() {
        val created = Dialog(context)
        created.requestWindowFeature(Window.FEATURE_NO_TITLE)
        val root = buildContent()
        created.setContentView(root)
        created.window?.setLayout(
            (context.resources.displayMetrics.widthPixels * DIALOG_WIDTH_RATIO).toInt(),
            (context.resources.displayMetrics.heightPixels * DIALOG_HEIGHT_RATIO).toInt(),
        )
        created.setOnDismissListener { dialog = null }
        dialog = created
        created.show()
    }

    /** Dismisses the picker — the transient-consumption edge of the Back pipeline. */
    fun dismiss() {
        dialog?.dismiss()
    }

    private fun buildContent(): View {
        val root = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            id = R.id.HomeIndexPicker
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = ShellDimensions.dpFloat(context, DIALOG_CORNER_DP)
                setColor(ShellColors.HOME_BACKGROUND)
            }
            val pad = ShellDimensions.dp(context, ITEM_PADDING_DP)
            setPadding(pad, pad, pad, pad)
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        // Nested id parity with the reference: the home-hosted popup surface
        // carries HomeIndexPicker, the popup card inside it PerekPickerPopup,
        // and the column strip PerekPickerCard.
        val card = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            id = R.id.PerekPickerPopup
        }
        val columns = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            id = R.id.PerekPickerCard
        }
        columns.addView(columnScroll(R.id.PerekPickerGroupList, groupColumn()), columnParams())
        columns.addView(columnScroll(R.id.PerekPickerSeferList, seferColumn), columnParams())
        columns.addView(columnScroll(R.id.PerekPickerPerekList, perekColumn), columnParams())
        card.addView(columns, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        val confirm = TextView(context).apply {
            text = CONFIRM_COPY
            textSize = CONFIRM_SIZE_SP
            gravity = android.view.Gravity.CENTER
            setTextColor(ShellColors.ON_PRIMARY)
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = ShellDimensions.dpFloat(context, DIALOG_CORNER_DP)
                setColor(ShellColors.PRIMARY)
            }
            val pad = ShellDimensions.dp(context, ITEM_PADDING_DP)
            setPadding(pad, pad / 2, pad, pad / 2)
            setOnClickListener {
                selectedPerekId?.let { perekId ->
                    dismiss()
                    onPerekChosen(perekId)
                }
            }
        }
        confirmButton = confirm
        card.addView(
            confirm,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = ShellDimensions.dp(context, CONFIRM_MARGIN_DP)
            },
        )
        root.addView(card)
        // The initial cascade selection is the first group — exactly like the
        // reference popup's default state.
        renderSeferColumn(SeferGroup.TORAH)
        refreshConfirm()
        return root
    }

    private fun groupColumn(): View {
        val column = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        for (group in SeferGroup.entries) {
            column.addView(item(group.title) {
                renderSeferColumn(group)
                perekColumn.removeAllViews()
                selectedPerekId = null
                refreshConfirm()
            })
        }
        return column
    }

    private fun renderSeferColumn(group: SeferGroup) {
        seferColumn.removeAllViews()
        // Split books (שמואל, מלכים, דברי הימים, עזרא) appear as one sefer row
        // with the database's base name — exactly the reference presentation.
        val sefarim = catalog.perakim.values
            .filter { it.seferId in group.fromSefer..group.toSefer }
            .groupBy { it.seferId }
            .toSortedMap()
        for ((_, parts) in sefarim) {
            val ordered = parts.sortedBy { it.perekId }
            seferColumn.addView(item(ordered.first().seferName) {
                renderPerekColumn(ordered)
                selectedPerekId = null
                refreshConfirm()
            })
        }
    }

    private fun renderPerekColumn(perakim: List<CatalogPerek>) {
        perekColumn.removeAllViews()
        for (perek in perakim) {
            val number = com.tanah.daily929.dev.calendar.Gematria.toLetters(perek.perekNumber)
            val label = if (perek.additional == null) {
                number
            } else {
                "${com.tanah.daily929.dev.calendar.Gematria.toLetters(perek.additional)} $number"
            }
            perekColumn.addView(item(label) {
                selectedPerekId = perek.perekId
                refreshConfirm()
            })
        }
    }

    private fun refreshConfirm() {
        confirmButton?.apply {
            isEnabled = selectedPerekId != null
            alpha = if (selectedPerekId != null) ENABLED_ALPHA else DISABLED_ALPHA
        }
    }

    private fun item(label: String, onClick: () -> Unit): View = TextView(context).apply {
        text = label
        textSize = ITEM_SIZE_SP
        setTextColor(ShellColors.BODY_INK)
        textDirection = View.TEXT_DIRECTION_RTL
        val pad = ShellDimensions.dp(context, ITEM_PADDING_DP)
        setPadding(pad, pad / 2, pad, pad / 2)
        setTypeface(typeface, Typeface.NORMAL)
        setOnClickListener { onClick() }
    }

    private fun columnScroll(automationId: Int, content: View): View = ScrollView(context).apply {
        id = automationId
        addView(content)
    }

    private fun columnParams(): LinearLayout.LayoutParams {
        val gap = ShellDimensions.dp(context, COLUMN_GAP_DP)
        return LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
            marginStart = gap / 2
            marginEnd = gap / 2
        }
    }

    private companion object {
        private const val CONFIRM_COPY = "פתח פרק"
        private const val ENABLED_ALPHA = 1f
        private const val DISABLED_ALPHA = 0.4f
    }
}
