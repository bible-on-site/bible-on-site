package com.tanah.daily929.dev.reader.ui.perushim

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.reader.perushim.PerushimReaderSnapshot
import com.tanah.daily929.dev.reader.perushim.PerushimSelectionPolicy
import com.tanah.daily929.dev.reader.perushim.PerushimSheetInput
import com.tanah.daily929.dev.reader.perushim.PerushimSheetLogic
import com.tanah.daily929.dev.reader.ui.dp
import com.tanah.daily929.dev.reader.ui.dpFloat

/**
 * The sheet's content region: drag handle, heading, search field, selection
 * status, perush rows, and the empty/download state. Owns the query and list
 * scroll position so the window layer can hide beneath the focused-pasuk
 * overlay and restore interaction state without losing either.
 */
internal class PerushimSheetContent(
    context: Context,
    private val onTogglePerush: (Int) -> Unit,
    onDownload: () -> Unit,
    onExport: () -> Unit,
) {
    /** The assembled content column the sheet window attaches. */
    val view: LinearLayout = LinearLayout(context)

    private val rowFactory = PerushimSheetRowFactory(context)
    private val headerBlock = LinearLayout(context)
    private val dragHandleBar = View(context)
    private val headingView = TextView(context)
    private val searchView = EditText(context)
    private val limitMessageView = TextView(context)
    private val selectionStatusView = TextView(context)
    private val listScroll = ScrollView(context)
    private val rowsColumn = LinearLayout(context)
    private val emptyScroll = ScrollView(context)
    private val emptyColumn = LinearLayout(context)
    private val emptyMessageView = TextView(context)
    private val downloadButton: TextView
    private val exportButton: TextView
    private var query = ""
    private var updatingSearchText = false
    private var lastSnapshot = PerushimReaderSnapshot()
    private var lastLimit = 1

    init {
        downloadButton = actionButton(
            context,
            "הורדת חבילת פירושים",
            primary = true,
            R.id.GoToPerushimSettingsButton,
        ) {
            onDownload()
        }
        exportButton = actionButton(
            context,
            "ייצוא לוגים לתמיכה",
            primary = false,
            R.id.ExportPerushimLogsButton,
        ) {
            onExport()
        }
        view.orientation = LinearLayout.VERTICAL
        buildHeader(context)
        view.addView(headerBlock)
        rowsColumn.orientation = LinearLayout.VERTICAL
        listScroll.addView(rowsColumn)
        listScroll.isVerticalScrollBarEnabled = false
        view.addView(listScroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        buildEmptyState(context)
        view.addView(emptyScroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        attachSearchListener()
    }

    /** Re-renders rows, header status, and empty/download regions from current state only. */
    fun render(snapshot: PerushimReaderSnapshot, limit: Int) {
        lastSnapshot = snapshot
        lastLimit = limit
        val filtered = PerushimSheetLogic.filter(snapshot.perushim, query)
        renderHeader(snapshot, limit)
        rowsColumn.removeAllViews()
        for (perush in filtered) {
            rowsColumn.addView(
                rowFactory.create(
                    perush = perush,
                    checked = perush.id in snapshot.checkedPerushim,
                    enabled = PerushimSelectionPolicy.rowEnabled(snapshot.checkedPerushim, perush.id, limit),
                    onToggle = { id -> onTogglePerush(id) },
                ),
            )
        }
        if (filtered.isNotEmpty()) {
            rowsColumn.addView(
                View(view.context),
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, view.dp(FOOTER_CLEARANCE_DP)),
            )
        }
        val emptyMessage = PerushimSheetLogic.emptyMessage(
            PerushimSheetInput(snapshot.catalogAvailable, snapshot.notesAvailability, snapshot.perushim, query),
            filtered.size,
        )
        listScroll.visibility = if (filtered.isEmpty()) View.GONE else View.VISIBLE
        emptyScroll.visibility = if (filtered.isEmpty()) View.VISIBLE else View.GONE
        emptyMessageView.text = emptyMessage.orEmpty()
        val showDownload = snapshot.showDownloadState
        downloadButton.visibility = if (showDownload) View.VISIBLE else View.GONE
        exportButton.visibility = if (showDownload) View.VISIBLE else View.GONE
    }

    /** Current query for interaction restoration. */
    fun captureQuery(): String = query

    /** Restores the search text without losing the user's cursor while typing. */
    fun restoreQuery(restored: String) {
        query = restored
        updatingSearchText = true
        searchView.setText(restored)
        searchView.setSelection(restored.length)
        updatingSearchText = false
        render(lastSnapshot, lastLimit)
    }

    /** Current list scroll position for interaction restoration. */
    fun captureListScrollY(): Int = listScroll.scrollY

    /** Restores the list scroll position after rows rebuild. */
    fun restoreListScrollY(scrollY: Int) {
        listScroll.post { listScroll.scrollTo(0, scrollY) }
    }

    /** Drops the keyboard before the window animates away. */
    fun hideKeyboard() {
        searchView.clearFocus()
        val imm = view.context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.hideSoftInputFromWindow(searchView.windowToken, 0)
    }

    private fun renderHeader(snapshot: PerushimReaderSnapshot, limit: Int) {
        val controlsVisible = snapshot.perushim.isNotEmpty()
        searchView.visibility = if (controlsVisible) View.VISIBLE else View.GONE
        limitMessageView.visibility = if (controlsVisible) View.VISIBLE else View.GONE
        selectionStatusView.visibility = if (controlsVisible) View.VISIBLE else View.GONE
        limitMessageView.text = PerushimSelectionPolicy.limitMessage(limit)
        selectionStatusView.text = PerushimSelectionPolicy.selectionStatus(snapshot.checkedPerushim.size, limit)
        val atLimit = snapshot.checkedPerushim.size >= limit
        selectionStatusView.setTextColor(if (atLimit) PRIMARY_INK else SECONDARY_INK)
    }

    private fun buildHeader(context: Context) {
        headerBlock.id = R.id.PerushimDragHandle
        headerBlock.orientation = LinearLayout.VERTICAL
        headerBlock.setPadding(
            view.dp(HEADER_HORIZONTAL_PADDING_DP),
            view.dp(HEADER_TOP_PADDING_DP),
            view.dp(HEADER_HORIZONTAL_PADDING_DP),
            0,
        )
        dragHandleBar.setBackgroundColor(DRAG_HANDLE_INK)
        headerBlock.addView(
            dragHandleBar,
            LinearLayout.LayoutParams(view.dp(DRAG_HANDLE_WIDTH_DP), view.dp(DRAG_HANDLE_HEIGHT_DP)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                bottomMargin = view.dp(DRAG_HANDLE_BOTTOM_MARGIN_DP)
            },
        )
        headingView.id = R.id.PerushimHeading
        headingView.text = "פירושים"
        headingView.textSize = HEADING_TEXT_SIZE_SP
        headingView.typeface = Typeface.DEFAULT_BOLD
        headingView.setTextColor(PRIMARY_INK)
        headingView.gravity = Gravity.CENTER
        headerBlock.addView(headingView)
        searchView.id = R.id.PerushNameSearch
        searchView.hint = "חיפוש פירוש"
        searchView.setSingleLine()
        searchView.textDirection = View.TEXT_DIRECTION_RTL
        val searchParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply {
            topMargin = view.dp(SEARCH_TOP_MARGIN_DP)
        }
        headerBlock.addView(searchView, searchParams)
        limitMessageView.id = R.id.InlineCommentaryLimitMessage
        limitMessageView.textSize = LIMIT_MESSAGE_TEXT_SIZE_SP
        limitMessageView.gravity = Gravity.CENTER
        limitMessageView.setTextColor(SECONDARY_INK)
        headerBlock.addView(limitMessageView)
        selectionStatusView.id = R.id.PerushimSelectionStatus
        selectionStatusView.textSize = SELECTION_STATUS_TEXT_SIZE_SP
        selectionStatusView.typeface = Typeface.DEFAULT_BOLD
        selectionStatusView.gravity = Gravity.CENTER
        headerBlock.addView(selectionStatusView)
        val divider = View(context)
        divider.setBackgroundColor(DIVIDER_INK)
        headerBlock.addView(
            divider,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, view.dp(DIVIDER_HEIGHT_DP)).apply {
                topMargin = view.dp(DIVIDER_TOP_MARGIN_DP)
            },
        )
    }

    private fun buildEmptyState(context: Context) {
        emptyScroll.id = R.id.PerushimEmptyState
        emptyScroll.isVerticalScrollBarEnabled = false
        emptyColumn.orientation = LinearLayout.VERTICAL
        emptyColumn.gravity = Gravity.CENTER_HORIZONTAL
        emptyColumn.setPadding(0, view.dp(EMPTY_TOP_PADDING_DP), 0, view.dp(EMPTY_BOTTOM_PADDING_DP))
        val icon = TextView(context).apply {
            id = R.id.PerushimEmptyIcon
            text = "📚"
            textSize = EMPTY_ICON_TEXT_SIZE_SP
            gravity = Gravity.CENTER
        }
        emptyColumn.addView(icon)
        emptyMessageView.textSize = EMPTY_MESSAGE_TEXT_SIZE_SP
        emptyMessageView.gravity = Gravity.CENTER
        emptyMessageView.setTextColor(SECONDARY_INK)
        emptyMessageView.textDirection = View.TEXT_DIRECTION_RTL
        emptyColumn.addView(emptyMessageView)
        emptyColumn.addView(downloadButton)
        emptyColumn.addView(exportButton)
        emptyScroll.addView(emptyColumn)
    }

    private fun attachSearchListener() {
        searchView.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                if (!updatingSearchText) {
                    query = s?.toString().orEmpty()
                    render(lastSnapshot, lastLimit)
                }
            }
        })
    }

    private companion object {
        private const val HEADER_HORIZONTAL_PADDING_DP = 16f
        private const val HEADER_TOP_PADDING_DP = 8f
        private const val DRAG_HANDLE_WIDTH_DP = 40f
        private const val DRAG_HANDLE_HEIGHT_DP = 4f
        private const val DRAG_HANDLE_BOTTOM_MARGIN_DP = 8f
        private const val HEADING_TEXT_SIZE_SP = 18f
        private const val SEARCH_TOP_MARGIN_DP = 8f
        private const val LIMIT_MESSAGE_TEXT_SIZE_SP = 12f
        private const val SELECTION_STATUS_TEXT_SIZE_SP = 13f
        private const val DIVIDER_HEIGHT_DP = 1f
        private const val DIVIDER_TOP_MARGIN_DP = 6f
        private const val EMPTY_TOP_PADDING_DP = 8f
        private const val EMPTY_BOTTOM_PADDING_DP = 102f
        private const val EMPTY_ICON_TEXT_SIZE_SP = 32f
        private const val EMPTY_MESSAGE_TEXT_SIZE_SP = 14f
        private const val FOOTER_CLEARANCE_DP = 90f
        private const val PRIMARY_INK = 0xFF1552AC.toInt()
        private const val SECONDARY_INK = 0xFF666666.toInt()
        private const val DRAG_HANDLE_INK = 0xFFBDBDBD.toInt()
        private const val DIVIDER_INK = 0xFFE0E0E0.toInt()
    }
}

private const val BUTTON_TEXT_SIZE_SP = 15f
private const val BUTTON_CORNER_DP = 8f
private const val BUTTON_STROKE_WIDTH_DP = 1f
private const val BUTTON_HORIZONTAL_PADDING_DP = 16f
private const val BUTTON_VERTICAL_PADDING_DP = 10f
private const val BUTTON_TOP_MARGIN_DP = 8f
private const val BUTTON_PRIMARY_INK = 0xFF1552AC.toInt()

/** One sheet action button — the reference primary/secondary outline pair. */
private fun actionButton(context: Context, text: String, primary: Boolean, viewId: Int, action: () -> Unit): TextView {
    val button = TextView(context)
    button.id = viewId
    button.text = text
    button.textSize = BUTTON_TEXT_SIZE_SP
    button.gravity = Gravity.CENTER
    button.typeface = Typeface.DEFAULT_BOLD
    button.setTextColor(if (primary) Color.WHITE else BUTTON_PRIMARY_INK)
    button.background = GradientDrawable().apply {
        setColor(if (primary) BUTTON_PRIMARY_INK else Color.WHITE)
        cornerRadius = button.dpFloat(BUTTON_CORNER_DP)
        setStroke(button.dp(BUTTON_STROKE_WIDTH_DP), BUTTON_PRIMARY_INK)
    }
    button.setPadding(
        button.dp(BUTTON_HORIZONTAL_PADDING_DP),
        button.dp(BUTTON_VERTICAL_PADDING_DP),
        button.dp(BUTTON_HORIZONTAL_PADDING_DP),
        button.dp(BUTTON_VERTICAL_PADDING_DP),
    )
    button.setOnClickListener { action() }
    button.layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
    ).apply {
        topMargin = button.dp(BUTTON_TOP_MARGIN_DP)
    }
    return button
}
