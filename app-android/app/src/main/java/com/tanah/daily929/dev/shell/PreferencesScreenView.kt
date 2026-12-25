package com.tanah.daily929.dev.shell

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.NumberPicker
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability
import java.io.IOException
import java.util.concurrent.ExecutorService

/**
 * Native preferences surface for the shipped perushim slice: the extension
 * pack lifecycle controls and the durable inline-commentary cap. Other
 * preference families remain outside this native slice rather than rendering
 * dead scaffold rows.
 */
internal class PreferencesScreenView(
    context: Context,
    private val preferences: AppPreferences,
    private val environment: AndroidPerushimEnvironment,
    private val handler: Handler,
    private val background: ExecutorService,
    autoStartDownload: Boolean,
) {
    /** Root view installed by the shell navigator. */
    val view: View

    private val statusView: TextView
    private val downloadButton: TextView
    private val cancelButton: TextView
    private val removeButton: TextView
    private val downloadingColumn: LinearLayout
    private val downloadProgressLabel: TextView
    private var stateSerial = 0
    private var autoStartConsumed = false

    private val downloadStateListener: () -> Unit = {
        handler.post { renderState(environment.notesService.currentAvailability) }
    }

    init {
        val scroll = ScrollView(context)
        val content = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(
                dp(context, SCREEN_HORIZONTAL_PADDING_DP),
                dp(context, SCREEN_TOP_PADDING_DP),
                dp(context, SCREEN_HORIZONTAL_PADDING_DP),
                dp(context, SCREEN_BOTTOM_PADDING_DP),
            )
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        content.addView(title(context, ShellCopy.PREFERENCES))
        val packCard = card(context)
        statusView = bodyText(context, "")
        downloadButton = actionButton(
            context,
            COPY_DOWNLOAD,
            R.id.DownloadPerushimButton,
            PackActionStyle.PRIMARY,
        ) {
            startDownload()
        }
        cancelButton = actionButton(
            context,
            COPY_CANCEL_DOWNLOAD,
            R.id.CancelPerushimDownloadButton,
        ) {
            environment.notesService.cancelDownload()
        }
        removeButton = actionButton(
            context,
            COPY_REMOVE,
            R.id.RemovePerushimButton,
            PackActionStyle.DESTRUCTIVE,
        ) {
            confirmRemoval()
        }
        downloadProgressLabel = bodyText(context, COPY_DOWNLOADING)
        downloadingColumn = buildDownloadingColumn(context, downloadProgressLabel, cancelButton)
        buildPackCard(packCard, statusView, downloadButton, downloadingColumn, removeButton)
        content.addView(packCard)
        content.addView(buildLimitCard(context))
        scroll.addView(content)
        scroll.setBackgroundColor(ShellColors.HOME_BACKGROUND)
        view = scroll
        environment.notesService.events.addDownloadStateListener(downloadStateListener)
        view.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) = Unit
            override fun onViewDetachedFromWindow(v: View) {
                stateSerial++
                environment.notesService.events.removeDownloadStateListener(downloadStateListener)
            }
        })
        refreshAvailability()
        if (autoStartDownload) {
            autoStartConsumed = true
            startDownload()
        }
    }

    /** Whether the construction-time download request was consumed exactly once. */
    fun autoStartConsumed(): Boolean = autoStartConsumed

    private fun refreshAvailability() {
        val serial = ++stateSerial
        background.execute {
            val availability = environment.notesService.refreshAvailability()
            handler.post {
                if (serial == stateSerial) {
                    renderState(availability)
                }
            }
        }
    }

    private fun renderState(availability: PerushimNotesAvailability) {
        val downloading = environment.notesService.downloadState.isDownloading ||
            availability == PerushimNotesAvailability.PENDING_MATERIALIZATION
        statusView.text = when {
            downloading -> COPY_DOWNLOADING
            availability == PerushimNotesAvailability.AVAILABLE -> COPY_INSTALLED
            else -> COPY_NOT_INSTALLED
        }
        downloadingColumn.visibility = if (downloading) View.VISIBLE else View.GONE
        downloadButton.visibility = when {
            downloading || availability == PerushimNotesAvailability.AVAILABLE -> View.GONE
            else -> View.VISIBLE
        }
        removeButton.visibility = when {
            !downloading && availability == PerushimNotesAvailability.AVAILABLE -> View.VISIBLE
            else -> View.GONE
        }
        downloadProgressLabel.text = COPY_DOWNLOADING
    }

    private fun startDownload() {
        if (environment.notesService.downloadState.isDownloading) {
            return
        }
        renderState(PerushimNotesAvailability.PENDING_MATERIALIZATION)
        background.execute {
            val success = environment.notesService.downloadNotes()
            handler.post {
                renderState(environment.notesService.currentAvailability)
                if (!success && !environment.notesService.downloadState.cancellationRequested) {
                    showError(COPY_DOWNLOAD_ERROR)
                }
            }
        }
    }

    private fun confirmRemoval() {
        AlertDialog.Builder(view.context)
            .setTitle(COPY_REMOVE)
            .setMessage(COPY_REMOVE_CONFIRM)
            .setPositiveButton(COPY_REMOVE_CONFIRM_ACTION) { _, _ -> removePack() }
            .setNegativeButton(COPY_CANCEL, null)
            .show()
    }

    private fun removePack() {
        background.execute {
            try {
                environment.notesService.removeNotes()
                handler.post { renderState(PerushimNotesAvailability.REMOVED_BY_USER) }
            } catch (ex: IOException) {
                System.err.println("Perushim removal failed: ${ex.message}")
                handler.post { showError(COPY_REMOVE_ERROR) }
            }
        }
    }

    private fun showError(message: String) {
        AlertDialog.Builder(view.context)
            .setTitle(COPY_ERROR_TITLE)
            .setMessage(message)
            .setPositiveButton(COPY_ERROR_DISMISS, null)
            .show()
    }

    private fun buildPackCard(
        packCard: LinearLayout,
        packStatusView: TextView,
        packDownloadButton: TextView,
        packDownloadingColumn: LinearLayout,
        packRemoveButton: TextView,
    ) {
        packCard.addView(sectionTitle(view.context, COPY_SECTION_TITLE))
        packCard.addView(bodyText(view.context, COPY_PACK_TITLE, bold = true))
        packCard.addView(packStatusView)
        packCard.addView(packDownloadButton)
        packCard.addView(packDownloadingColumn)
        packCard.addView(packRemoveButton)
    }

    private fun buildDownloadingColumn(context: Context, progressLabel: TextView, cancel: TextView): LinearLayout {
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
        }
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        row.addView(progressLabel, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(
            ProgressBar(context),
            LinearLayout.LayoutParams(dp(context, PROGRESS_SPINNER_DP), dp(context, PROGRESS_SPINNER_DP)),
        )
        column.addView(row)
        column.addView(
            ProgressBar(context).apply {
                isIndeterminate = true
            },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT),
        )
        column.addView(cancel)
        return column
    }

    private fun buildLimitCard(context: Context): View {
        val limitCard = card(context)
        limitCard.addView(sectionTitle(context, COPY_LIMIT_SECTION))
        val labelRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        labelRow.addView(
            bodyText(context, COPY_LIMIT_LABEL),
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
        )
        val limitValueView = bodyText(context, preferences.inlineCommentaryLimit.toString(), bold = true)
        labelRow.addView(limitValueView)
        limitCard.addView(labelRow)
        val picker = NumberPicker(context).apply {
            id = R.id.InlineCommentaryLimitPicker
            minValue = INLINE_LIMIT_MIN
            maxValue = INLINE_LIMIT_MAX
            value = preferences.inlineCommentaryLimit
            wrapSelectorWheel = false
            setOnValueChangedListener { _, _, newValue ->
                preferences.inlineCommentaryLimit = newValue
                limitValueView.text = newValue.toString()
            }
        }
        limitCard.addView(
            picker,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT),
        )
        limitCard.addView(bodyText(context, COPY_LIMIT_EXPLANATION))
        return limitCard
    }

    /** The pack action button roles — primary fill, secondary outline, destructive outline. */
    private enum class PackActionStyle { PRIMARY, SECONDARY, DESTRUCTIVE }

    private companion object {
        private const val SCREEN_HORIZONTAL_PADDING_DP = 16f
        private const val SCREEN_TOP_PADDING_DP = 18f
        private const val SCREEN_BOTTOM_PADDING_DP = 24f
        private const val CARD_HORIZONTAL_PADDING_DP = 16f
        private const val CARD_VERTICAL_PADDING_DP = 12f
        private const val CARD_CORNER_DP = 12f
        private const val CARD_STROKE_DP = 1f
        private const val CARD_TOP_MARGIN_DP = 12f
        private const val TITLE_TEXT_SIZE_SP = 24f
        private const val SECTION_TEXT_SIZE_SP = 14f
        private const val BODY_BOLD_TEXT_SIZE_SP = 15f
        private const val BODY_TEXT_SIZE_SP = 13f
        private const val BUTTON_TEXT_SIZE_SP = 15f
        private const val BUTTON_CORNER_DP = 8f
        private const val BUTTON_STROKE_DP = 1f
        private const val BUTTON_HORIZONTAL_PADDING_DP = 14f
        private const val BUTTON_VERTICAL_PADDING_DP = 10f
        private const val BUTTON_TOP_MARGIN_DP = 8f
        private const val PROGRESS_SPINNER_DP = 20f
        private const val INLINE_LIMIT_MIN = 1
        private const val INLINE_LIMIT_MAX = 100
        private const val MUTED_INK = 0xFF666666.toInt()
        private const val CARD_STROKE_INK = 0xFFE0E0E0.toInt()
        private const val DESTRUCTIVE_INK = 0xFFC62828.toInt()

        private const val COPY_PACK_TITLE = "חבילת הפירושים (רש\"י, תרגום ועוד)"
        private const val COPY_NOT_INSTALLED = "חבילת הפירושים לא הותקנה. הורידו כדי להפעיל פירושים."
        private const val COPY_INSTALLED = "חבילת הפירושים מותקנת ✓"
        private const val COPY_DOWNLOADING = "מוריד…"
        private const val COPY_DOWNLOAD = "הורדת חבילת הפירושים"
        private const val COPY_CANCEL_DOWNLOAD = "ביטול ההורדה"
        private const val COPY_REMOVE = "הסרת חבילת הפירושים"
        private const val COPY_REMOVE_CONFIRM = "הפירושים יוסרו מהמכשיר. ניתן להתקין את החבילה שוב בכל עת."
        private const val COPY_REMOVE_CONFIRM_ACTION = "הסרה"
        private const val COPY_CANCEL = "ביטול"
        private const val COPY_DOWNLOAD_ERROR = "לא ניתן להוריד את חבילת הפירושים. נסו שוב מאוחר יותר."
        private const val COPY_REMOVE_ERROR = "לא ניתן להסיר את חבילת הפירושים. נסו שוב."
        private const val COPY_ERROR_TITLE = "שגיאה"
        private const val COPY_ERROR_DISMISS = "אישור"
        private const val COPY_SECTION_TITLE = "פירושים"
        private const val COPY_LIMIT_SECTION = "פירושים על הפרק"
        private const val COPY_LIMIT_LABEL = "מספר פירושים בו זמנית על הפרק"
        private const val COPY_LIMIT_EXPLANATION =
            "ברירת המחדל היא 5. הגדלת המספר עלולה להאט את הקריאה ולהגדיל את השימוש בזיכרון, במיוחד בפרקים ארוכים."

        private fun title(context: Context, text: String): TextView = TextView(context).apply {
            this.text = text
            textSize = TITLE_TEXT_SIZE_SP
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(ShellColors.BODY_INK)
            textDirection = View.TEXT_DIRECTION_RTL
        }

        private fun sectionTitle(context: Context, text: String): TextView = TextView(context).apply {
            this.text = text
            textSize = SECTION_TEXT_SIZE_SP
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(ShellColors.PRIMARY)
            textDirection = View.TEXT_DIRECTION_RTL
        }

        private fun bodyText(
            context: Context,
            text: String,
            bold: Boolean = false,
        ): TextView = TextView(context).apply {
            this.text = text
            textSize = if (bold) BODY_BOLD_TEXT_SIZE_SP else BODY_TEXT_SIZE_SP
            typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
            setTextColor(if (bold) ShellColors.BODY_INK else MUTED_INK)
            textDirection = View.TEXT_DIRECTION_RTL
        }

        private fun card(context: Context): LinearLayout = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(
                dp(context, CARD_HORIZONTAL_PADDING_DP),
                dp(context, CARD_VERTICAL_PADDING_DP),
                dp(context, CARD_HORIZONTAL_PADDING_DP),
                dp(context, CARD_VERTICAL_PADDING_DP),
            )
            background = GradientDrawable().apply {
                setColor(ShellColors.HOME_BACKGROUND)
                cornerRadius = dp(context, CARD_CORNER_DP).toFloat()
                setStroke(dp(context, CARD_STROKE_DP), CARD_STROKE_INK)
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                topMargin = dp(context, CARD_TOP_MARGIN_DP)
            }
        }

        private fun actionButton(
            context: Context,
            text: String,
            viewId: Int,
            style: PackActionStyle = PackActionStyle.SECONDARY,
            action: () -> Unit,
        ): TextView = TextView(context).apply {
            id = viewId
            this.text = text
            textSize = BUTTON_TEXT_SIZE_SP
            gravity = Gravity.CENTER
            typeface = Typeface.DEFAULT_BOLD
            val ink = when (style) {
                PackActionStyle.DESTRUCTIVE -> DESTRUCTIVE_INK
                PackActionStyle.PRIMARY -> ShellColors.ON_PRIMARY
                PackActionStyle.SECONDARY -> ShellColors.PRIMARY
            }
            val fill = when (style) {
                PackActionStyle.DESTRUCTIVE -> ShellColors.ON_PRIMARY
                PackActionStyle.PRIMARY -> ShellColors.PRIMARY
                PackActionStyle.SECONDARY -> ShellColors.ON_PRIMARY
            }
            val stroke = if (style == PackActionStyle.DESTRUCTIVE) DESTRUCTIVE_INK else ShellColors.PRIMARY
            setTextColor(ink)
            background = GradientDrawable().apply {
                setColor(fill)
                cornerRadius = dp(context, BUTTON_CORNER_DP).toFloat()
                setStroke(dp(context, BUTTON_STROKE_DP), stroke)
            }
            setPadding(
                dp(context, BUTTON_HORIZONTAL_PADDING_DP),
                dp(context, BUTTON_VERTICAL_PADDING_DP),
                dp(context, BUTTON_HORIZONTAL_PADDING_DP),
                dp(context, BUTTON_VERTICAL_PADDING_DP),
            )
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                topMargin = dp(context, BUTTON_TOP_MARGIN_DP)
            }
            setOnClickListener { action() }
        }

        private fun dp(context: Context, value: Float): Int = ShellDimensions.dp(context, value)
    }
}

/**
 * Creates the native preferences surface when its inputs are initialized,
 * consuming the one-shot download deep-link request exactly once.
 */
internal fun createPreferencesScreen(
    activity: Activity,
    state: ShellState,
    handler: Handler,
    background: ExecutorService,
): View? {
    val prefs = state.preferences
    val environment = state.perushimEnvironment
    return if (prefs == null || environment == null) {
        null
    } else {
        val autoStart = state.perushimDownloadRequested
        state.perushimDownloadRequested = false
        PreferencesScreenView(
            context = activity,
            preferences = prefs,
            environment = environment,
            handler = handler,
            background = background,
            autoStartDownload = autoStart,
        ).view
    }
}
