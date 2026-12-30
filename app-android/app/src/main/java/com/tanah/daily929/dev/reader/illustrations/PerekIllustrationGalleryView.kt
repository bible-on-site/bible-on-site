package com.tanah.daily929.dev.reader.illustrations

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Bitmap
import android.os.Build
import android.text.Spannable
import android.text.SpannableString
import android.text.TextUtils
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import androidx.core.view.isVisible
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.config.AndroidAppConfigurationFactory
import com.tanah.daily929.dev.reader.ui.ProductionAutomation
import com.tanah.daily929.dev.reader.ui.ReaderScrollView
import com.tanah.daily929.dev.reader.ui.ReaderTheme
import com.tanah.daily929.dev.shell.theme.AlHeperekEmphasisSpan
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import com.tanah.daily929.dev.shell.theme.alHeperekTextView
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * The perek's editorial illustrations, one at a time, in the reading column's
 * scrolling header. With several images it owns horizontal drags inside its
 * bounds (the page carousel yields to horizontally scrollable content).
 */
@SuppressLint("ViewConstructor")
internal class PerekIllustrationGalleryView(context: Context) : LinearLayout(context) {
    private val frame = IllustrationFrame(context)
    private val caption = captionLabel(context)
    private val controls = IllustrationControls(context) { step(it) }
    private val drag = GalleryDrag(this) { step(it) }
    private val storeListener: () -> Unit = {
        post {
            // A publication queued before detach must not restart the frame's cancelled pixel load.
            if (isAttachedToWindow) reload()
        }
    }
    private var items: List<GalleryIllustration> = emptyList()
    private var index = 0
    private var perekId = 0

    /** Off while the page is loading, failed, or shows the tikkun flow. */
    var readerContentShown = false
        set(value) {
            field = value
            isVisible = value && items.isNotEmpty()
        }

    private val step: (Int) -> Unit = { delta ->
        val target = (index + delta).coerceIn(0, maxOf(items.lastIndex, 0))
        if (target != index) {
            index = target
            render()
        }
    }

    init {
        id = R.id.PerekIllustrationsCarousel
        ProductionAutomation.apply(this, "PerekIllustrationsCarousel")
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        contentDescription = "איורי הפרק"
        orientation = VERTICAL
        layoutDirection = View.LAYOUT_DIRECTION_RTL
        setPadding(dp(SIDE_PADDING_DP), dp(EDGE_PADDING_DP), dp(SIDE_PADDING_DP), dp(EDGE_PADDING_DP))
        addView(frame, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        addView(caption, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        addView(controls, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        isVisible = false
    }

    /** Switches to [perekId]'s gallery, hidden until the reader shows its content. */
    fun bind(perekId: Int) {
        this.perekId = perekId
        items = emptyList()
        index = 0
        readerContentShown = false
        frame.cancelLoad()
        reload()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        PerekIllustrationStore.addListener(storeListener)
        reload()
    }

    override fun onDetachedFromWindow() {
        PerekIllustrationStore.removeListener(storeListener)
        frame.cancelLoad()
        super.onDetachedFromWindow()
    }

    override fun onConfigurationChanged(newConfig: Configuration?) {
        super.onConfigurationChanged(newConfig)
        val dark = darkTheme(newConfig ?: context.resources.configuration)
        val secondaryInk = ReaderTheme.secondaryInk(dark)
        caption.setTextColor(secondaryInk)
        controls.applyTheme(secondaryInk)
        frame.applyTheme(dark, secondaryInk)
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        val capped = minOf(width, dp(MAX_WIDTH_DP) + paddingLeft + paddingRight)
        super.onMeasure(MeasureSpec.makeMeasureSpec(capped, MeasureSpec.EXACTLY), heightMeasureSpec)
    }

    override fun canScrollHorizontally(direction: Int): Boolean = items.size > 1

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean = items.size > 1 && drag.track(event)

    @SuppressLint("ClickableViewAccessibility") // The step buttons are the accessible equivalent of the drag.
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (items.size <= 1) return super.onTouchEvent(event)
        drag.track(event)
        return true
    }

    private fun reload() {
        val latest = PerekIllustrationStore.forPerek(perekId)
        if (latest == items) return
        items = latest
        index = index.coerceIn(0, maxOf(items.lastIndex, 0))
        isVisible = readerContentShown && items.isNotEmpty()
        if (items.isEmpty()) {
            frame.cancelLoad()
        }
        render()
    }

    private fun render() {
        val item = items.getOrNull(index) ?: return
        frame.show(item)
        caption.text = styledCaption(context, item)
        controls.show(index, items.size)
    }
}

/** Feeds the axis lock and arbitrates with the chapter scroll. */
private class GalleryDrag(private val owner: ViewGroup, private val onStep: (Int) -> Unit) {
    private val gesture = GallerySwipeGesture(
        ViewConfiguration.get(owner.context).scaledTouchSlop.toFloat(),
        owner.dp(STEP_THRESHOLD_DP).toFloat(),
    )

    /** Returns true once the drag is horizontal and therefore the gallery's. */
    fun track(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                gesture.begin(event.rawX, event.rawY)
                holdScroll(true)
            }
            MotionEvent.ACTION_MOVE -> when (gesture.move(event.rawX, event.rawY)) {
                GallerySwipeGesture.Axis.VERTICAL -> releaseInterception()
                GallerySwipeGesture.Axis.HORIZONTAL -> owner.parent?.requestDisallowInterceptTouchEvent(true)
                GallerySwipeGesture.Axis.UNDECIDED -> Unit
            }
            MotionEvent.ACTION_UP -> {
                onStep(gesture.end(event.rawX))
                releaseInterception()
            }
            MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> {
                gesture.begin(event.rawX, event.rawY)
                releaseInterception()
            }
        }
        return gesture.axis == GallerySwipeGesture.Axis.HORIZONTAL
    }

    /** A second finger or a finished/cancelled gesture no longer owns the scroll chain. */
    private fun releaseInterception() {
        holdScroll(false)
        owner.parent?.requestDisallowInterceptTouchEvent(false)
    }

    private fun holdScroll(hold: Boolean) {
        generateSequence(owner.parent) { it.parent }.filterIsInstance<ReaderScrollView>().firstOrNull()
            ?.holdScroll = hold
    }
}

/** Previous / position / next row; absent for a single image. */
@SuppressLint("ViewConstructor")
private class IllustrationControls(context: Context, onStep: (Int) -> Unit) : LinearLayout(context) {
    private val position = alHeperekTextView(context)
    private val previous = stepButton(context, R.drawable.ic_calendar_chevron_right, "האיור הקודם") { onStep(-1) }
    private val next = stepButton(context, R.drawable.ic_calendar_chevron_left, "האיור הבא") { onStep(1) }

    init {
        position.id = R.id.PerekIllustrationPosition
        ProductionAutomation.apply(position, "PerekIllustrationPosition")
        position.textSize = POSITION_TEXT_SP
        position.gravity = Gravity.CENTER
        previous.id = R.id.PreviousIllustrationButton
        ProductionAutomation.apply(previous, "PreviousIllustrationButton")
        next.id = R.id.NextIllustrationButton
        ProductionAutomation.apply(next, "NextIllustrationButton")
        gravity = Gravity.CENTER_VERTICAL
        addView(previous, LayoutParams(dp(BUTTON_SIZE_DP), dp(BUTTON_SIZE_DP)))
        addView(position, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
        addView(next, LayoutParams(dp(BUTTON_SIZE_DP), dp(BUTTON_SIZE_DP)))
        applyTheme(ReaderTheme.secondaryInk(ReaderTheme.isDark(context)))
    }

    fun applyTheme(ink: Int) {
        position.setTextColor(ink)
        previous.imageTintList = ColorStateList.valueOf(ink)
        next.imageTintList = ColorStateList.valueOf(ink)
    }

    fun show(index: Int, count: Int) {
        isVisible = count > 1
        position.text = context.getString(R.string.perek_illustration_position, index + 1, count)
        position.contentDescription = context.getString(
            R.string.perek_illustration_position_description,
            index + 1,
            count,
        )
        previous.enable(index > 0)
        next.enable(index < count - 1)
    }
}

private fun stepButton(context: Context, icon: Int, description: String, onClick: () -> Unit) =
    ImageButton(context).apply {
        setImageResource(icon)
        background = null
        contentDescription = description
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) tooltipText = description
        setOnClickListener { onClick() }
    }

private fun captionLabel(context: Context) = alHeperekTextView(context).apply {
    id = R.id.PerekIllustrationCaption
    ProductionAutomation.apply(this, "PerekIllustrationCaption")
    setTextColor(ReaderTheme.secondaryInk(ReaderTheme.isDark(context)))
    textSize = CAPTION_TEXT_SP
    maxLines = 2
    ellipsize = TextUtils.TruncateAt.END
    textDirection = View.TEXT_DIRECTION_RTL
}

private fun styledCaption(context: Context, item: GalleryIllustration): CharSequence {
    val parsed = galleryCaption(item.caption, item.captionMarkdown, item.credit)
    val bold = AlHeperekFace.Bold.load(context)
    return SpannableString(parsed.text).apply {
        for (range in parsed.bold) {
            setSpan(AlHeperekEmphasisSpan(bold), range.first, range.last + 1, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
    }
}

/** Fixed-ratio image slot with its loading and unavailable states. */
@SuppressLint("ViewConstructor")
private class IllustrationFrame(context: Context) : FrameLayout(context) {
    private val image = ImageView(context).apply { scaleType = ImageView.ScaleType.FIT_CENTER }
    private val spinner = ProgressBar(context).apply { contentDescription = "טוען איור" }
    private val unavailable = alHeperekTextView(context).apply {
        text = "האיור אינו זמין כרגע"
        textSize = UNAVAILABLE_TEXT_SP
        gravity = Gravity.CENTER
    }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var loadJob: Job? = null
    private var loadGeneration = 0
    private var aspectRatio = 1.0
    private var key: String? = null

    init {
        addView(image, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(spinner, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        addView(unavailable, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        val dark = ReaderTheme.isDark(context)
        applyTheme(dark, ReaderTheme.secondaryInk(dark))
    }

    fun applyTheme(dark: Boolean, fallbackInk: Int) {
        setBackgroundColor(if (dark) DARK_FRAME else LIGHT_FRAME)
        unavailable.setTextColor(fallbackInk)
    }

    /** Invalidates and cancels the frame's current consumer when its chapter or gallery disappears. */
    fun cancelLoad() {
        loadGeneration++
        loadJob?.cancel()
    }

    fun show(item: GalleryIllustration) {
        image.contentDescription = item.accessibilityDescription
        aspectRatio = item.aspectRatio
        requestLayout()
        if (key == item.s3Key && (image.drawable != null || loadJob?.isActive == true)) return
        key = item.s3Key
        val generation = ++loadGeneration
        loadJob?.cancel()
        image.setImageDrawable(null)
        val application = context.applicationContext
        val s3Key = item.s3Key
        val imageLoader = loader(application)
        imageLoader.cached(s3Key)?.let { bitmap ->
            present(bitmap)
            return
        }
        spinner.isVisible = true
        unavailable.isVisible = false
        loadJob = scope.launch {
            val bitmap = imageLoader.load(s3Key)
            if (generation != loadGeneration || key != s3Key) return@launch
            present(bitmap)
        }
    }

    override fun onDetachedFromWindow() {
        loadGeneration++
        loadJob?.cancel()
        super.onDetachedFromWindow()
    }

    private fun present(bitmap: Bitmap?) {
        image.setImageBitmap(bitmap)
        spinner.isVisible = false
        unavailable.isVisible = bitmap == null
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        super.onMeasure(
            MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec((width / aspectRatio).toInt(), MeasureSpec.EXACTLY),
        )
    }
}

private typealias BitmapIllustrationLoader = PerekIllustrationImageLoader<Bitmap>

@Volatile
private var sharedLoader: BitmapIllustrationLoader? = null
private val loaderLock = Any()

private fun loader(context: Context): BitmapIllustrationLoader = sharedLoader ?: synchronized(loaderLock) {
    sharedLoader ?: BitmapIllustrationLoader(
        directory = File(context.cacheDir, PerekIllustrationImageLoader.CACHE_DIRECTORY),
        assetsBaseUrl = AndroidAppConfigurationFactory.create(context).assetsBaseUrl(),
        decode = ::decodeIllustration,
        byteCount = { it.byteCount },
    ).also { sharedLoader = it }
}

private fun darkTheme(configuration: Configuration): Boolean =
    configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

private fun View.enable(enabled: Boolean) {
    isEnabled = enabled
    alpha = if (enabled) 1f else DISABLED_ALPHA
}

private fun View.dp(value: Float): Int = (value * resources.displayMetrics.density).toInt()

private const val SIDE_PADDING_DP = 16f
private const val EDGE_PADDING_DP = 4f
private const val CAPTION_TEXT_SP = 13f
private const val POSITION_TEXT_SP = 12f
private const val UNAVAILABLE_TEXT_SP = 14f
private const val MAX_WIDTH_DP = 520f
private const val BUTTON_SIZE_DP = 48f
private const val STEP_THRESHOLD_DP = 12f
private const val DISABLED_ALPHA = 0.38f
internal const val LIGHT_FRAME = 0xFFDCE7F4.toInt()
internal const val DARK_FRAME = 0xFF243C5D.toInt()
