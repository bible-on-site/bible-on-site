package com.tanah.daily929.dev.reader.illustrations

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Typeface
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.text.Spannable
import android.text.SpannableString
import android.text.TextUtils
import android.text.style.StyleSpan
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
import android.widget.TextView
import androidx.core.view.isVisible
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.config.AndroidAppConfigurationFactory
import com.tanah.daily929.dev.reader.ui.ProductionAutomation
import com.tanah.daily929.dev.reader.ui.ReaderScrollView
import com.tanah.daily929.dev.reader.ui.ReaderTheme
import com.tanah.daily929.dev.shell.theme.alHeperekTextView
import java.io.File
import java.util.concurrent.Executors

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
    private val storeListener: () -> Unit = { post { reload() } }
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
        reload()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        PerekIllustrationStore.addListener(storeListener)
        reload()
    }

    override fun onDetachedFromWindow() {
        PerekIllustrationStore.removeListener(storeListener)
        super.onDetachedFromWindow()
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
        render()
    }

    private fun render() {
        val item = items.getOrNull(index) ?: return
        frame.show(item)
        caption.text = styledCaption(item)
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
                GallerySwipeGesture.Axis.VERTICAL -> holdScroll(false)
                GallerySwipeGesture.Axis.HORIZONTAL -> owner.parent?.requestDisallowInterceptTouchEvent(true)
                GallerySwipeGesture.Axis.UNDECIDED -> Unit
            }
            MotionEvent.ACTION_UP -> onStep(gesture.end(event.rawX))
            MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> gesture.begin(event.rawX, event.rawY)
        }
        return gesture.axis == GallerySwipeGesture.Axis.HORIZONTAL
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
        position.setTextColor(ReaderTheme.secondaryInk(ReaderTheme.isDark(context)))
        previous.id = R.id.PreviousIllustrationButton
        ProductionAutomation.apply(previous, "PreviousIllustrationButton")
        next.id = R.id.NextIllustrationButton
        ProductionAutomation.apply(next, "NextIllustrationButton")
        gravity = Gravity.CENTER_VERTICAL
        addView(previous, LayoutParams(dp(BUTTON_SIZE_DP), dp(BUTTON_SIZE_DP)))
        addView(position, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
        addView(next, LayoutParams(dp(BUTTON_SIZE_DP), dp(BUTTON_SIZE_DP)))
    }

    fun show(index: Int, count: Int) {
        isVisible = count > 1
        position.text = "${index + 1}/$count"
        position.contentDescription = "איור ${index + 1} מתוך $count"
        previous.enable(index > 0)
        next.enable(index < count - 1)
    }
}

private fun stepButton(context: Context, icon: Int, description: String, onClick: () -> Unit) =
    ImageButton(context).apply {
        setImageResource(icon)
        imageTintList = ColorStateList.valueOf(ReaderTheme.secondaryInk(ReaderTheme.isDark(context)))
        background = null
        contentDescription = description
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) tooltipText = description
        setOnClickListener { onClick() }
    }

private fun captionLabel(context: Context) = alHeperekTextView(context).apply {
    id = R.id.PerekIllustrationCaption
    ProductionAutomation.apply(this, "PerekIllustrationCaption")
    textSize = CAPTION_TEXT_SP
    maxLines = 2
    ellipsize = TextUtils.TruncateAt.END
    textDirection = View.TEXT_DIRECTION_RTL
    setTextColor(ReaderTheme.secondaryInk(ReaderTheme.isDark(context)))
}

private fun styledCaption(item: GalleryIllustration): CharSequence {
    val parsed = galleryCaption(item.caption, item.captionMarkdown, item.credit)
    return SpannableString(parsed.text).apply {
        for (range in parsed.bold) {
            setSpan(StyleSpan(Typeface.BOLD), range.first, range.last + 1, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
    }
}

/** Fixed-ratio image slot with its loading and unavailable states. */
@SuppressLint("ViewConstructor")
private class IllustrationFrame(context: Context) : FrameLayout(context) {
    private val image = ImageView(context).apply { scaleType = ImageView.ScaleType.FIT_CENTER }
    private val spinner = ProgressBar(context).apply { contentDescription = "טוען איור" }
    private val unavailable = TextView(context).apply {
        text = "האיור אינו זמין כרגע"
        textSize = UNAVAILABLE_TEXT_SP
        gravity = Gravity.CENTER
    }
    private var aspectRatio = 1.0
    private var key: String? = null

    init {
        setBackgroundColor(if (ReaderTheme.isDark(context)) DARK_FRAME else LIGHT_FRAME)
        unavailable.setTextColor(ReaderTheme.secondaryInk(ReaderTheme.isDark(context)))
        addView(image, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(spinner, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        addView(unavailable, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    fun show(item: GalleryIllustration) {
        image.contentDescription = item.accessibilityDescription
        aspectRatio = item.aspectRatio
        requestLayout()
        if (key == item.s3Key && image.drawable != null) return
        key = item.s3Key
        image.setImageDrawable(null)
        spinner.isVisible = true
        unavailable.isVisible = false
        val application = context.applicationContext
        val s3Key = item.s3Key
        executor.execute {
            val bitmap = decode(application, s3Key)
            main.post {
                if (key != s3Key) return@post
                image.setImageBitmap(bitmap)
                spinner.isVisible = false
                unavailable.isVisible = bitmap == null
            }
        }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        super.onMeasure(
            MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec((width / aspectRatio).toInt(), MeasureSpec.EXACTLY),
        )
    }
}

private val executor = Executors.newFixedThreadPool(2)
private val main = Handler(Looper.getMainLooper())

@Volatile
private var sharedLoader: PerekIllustrationImageLoader? = null

private fun loader(context: Context): PerekIllustrationImageLoader = sharedLoader ?: synchronized(executor) {
    sharedLoader ?: PerekIllustrationImageLoader(
        File(context.cacheDir, PerekIllustrationImageLoader.CACHE_DIRECTORY),
        AndroidAppConfigurationFactory.create(context).assetsBaseUrl(),
    ).also { sharedLoader = it }
}

/** Null on any failure; an undecodable cache entry is dropped so a later load retries. */
private fun decode(context: Context, s3Key: String): Bitmap? {
    val file = loader(context).load(s3Key) ?: return null
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, options)
    var sample = 1
    while (options.outWidth / sample > MAX_DECODE_WIDTH_PX) sample *= 2
    val bitmap = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
    if (bitmap == null) file.delete()
    return bitmap
}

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
private const val MAX_DECODE_WIDTH_PX = 1600
private const val LIGHT_FRAME = 0xFFDCE7F4.toInt()
private const val DARK_FRAME = 0xFF243C5D.toInt()
