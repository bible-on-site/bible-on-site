package com.tanah.daily929.dev.articles.ui

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.core.content.res.ResourcesCompat
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.articles.ArticleMediaType
import com.tanah.daily929.dev.reader.ui.ProductionAutomation
import com.tanah.daily929.dev.shell.FluentIcons

/** Speech/media routing shared by the focus request and the tap-created platform player. */
private fun articleMediaAudioAttributes(): AudioAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_MEDIA)
    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
    .build()

/**
 * The deferred native surface of one article audio/video fragment. Constructing
 * the platform player activates media playback machinery, so the surface starts
 * as the reference app's inert play affordance and creates its `MediaPlayer`
 * only after an explicit tap. The prepared player receives the article-lessons
 * volume channel.
 */
internal class ArticleMediaPlayerView(
    context: Context,
    private val mediaType: ArticleMediaType,
    private val mediaUrl: String,
    initialVolume: Float,
) : FrameLayout(context) {
    private val shape = GradientDrawable().apply { cornerRadius = dp(CORNER_RADIUS_DP).toFloat() }
    private val play = TextView(context)
    private var playback: ArticleTexturePlayer? = null
    private var volume = initialVolume.coerceIn(0f, 1f)
    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        if (change < 0) playback?.pause()
    }
    private val focusRequest = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(articleMediaAudioAttributes())
            .setOnAudioFocusChangeListener(focusListener)
            .build()
    } else {
        null
    }
    private var focusHeld = false

    init {
        background = shape
        clipToOutline = true
        ProductionAutomation.apply(
            this,
            if (mediaType == ArticleMediaType.VIDEO) VIDEO_SURFACE_ID else AUDIO_SURFACE_ID,
        )
        configurePlayAffordance()
        showPlaceholder()
    }

    /** Applies the surrounding article surface palette to the deferred affordance. */
    fun updateColors(surfaceColor: Int, controlColor: Int, outlineColor: Int) {
        if (mediaType == ArticleMediaType.VIDEO) {
            shape.setColor(Color.BLACK)
            shape.setStroke(0, Color.TRANSPARENT)
            play.setTextColor(Color.WHITE)
        } else {
            shape.setColor(surfaceColor)
            shape.setStroke(dp(STROKE_WIDTH_DP), outlineColor)
            play.setTextColor(controlColor)
        }
    }

    /** Updates the lessons channel before or after the platform player is prepared. */
    fun updateVolume(value: Float) {
        volume = value.coerceIn(0f, 1f)
        playback?.updateVolume(volume)
    }

    /** Stops playback and releases the platform player owned by this surface. */
    fun release() {
        playback?.release()
        playback = null
        abandonAudioFocus()
    }

    override fun onDetachedFromWindow() {
        release()
        super.onDetachedFromWindow()
    }

    private fun configurePlayAffordance() {
        play.text = FluentIcons.PLAY_CIRCLE
        play.typeface = ResourcesCompat.getFont(context, R.font.fluent_system_icons_regular)
        play.textSize = if (mediaType == ArticleMediaType.VIDEO) VIDEO_PLAY_SIZE_SP else AUDIO_PLAY_SIZE_SP
        play.gravity = Gravity.CENTER
        play.minWidth = dp(MIN_TOUCH_DP)
        play.minHeight = dp(MIN_TOUCH_DP)
        play.contentDescription = if (mediaType == ArticleMediaType.VIDEO) {
            VIDEO_PLAY_DESCRIPTION
        } else {
            AUDIO_PLAY_DESCRIPTION
        }
        play.isClickable = true
        play.isFocusable = true
        ProductionAutomation.apply(
            play,
            if (mediaType == ArticleMediaType.VIDEO) VIDEO_PLAY_ID else AUDIO_PLAY_ID,
        )
        play.setOnClickListener { beginPlayback() }
    }

    private fun showPlaceholder() {
        removeAllViews()
        addView(
            play,
            LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER),
        )
    }

    private fun beginPlayback() {
        if (playback != null) return
        val playbackSpec = ArticleTexturePlaybackSpec(
            mediaType = mediaType,
            audioAttributes = articleMediaAudioAttributes(),
            initialVolume = volume,
            claimAudioFocus = { claimAudioFocus() },
            abandonAudioFocus = { abandonAudioFocus() },
        )
        val next = ArticleTexturePlayer(context, mediaUrl, playbackSpec)
        if (!next.begin()) return
        next.view.layoutParams = LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        removeAllViews()
        addView(next.view)
        playback = next
    }

    /** Transient focus makes playback displace competing audio only for the lesson's playback interval. */
    @Suppress("DEPRECATION")
    private fun claimAudioFocus(): Boolean {
        if (focusHeld) return true
        val result = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            audioManager.requestAudioFocus(requireNotNull(focusRequest))
        } else {
            audioManager.requestAudioFocus(
                focusListener,
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT,
            )
        }
        focusHeld = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        return focusHeld
    }

    @Suppress("DEPRECATION")
    private fun abandonAudioFocus() {
        if (!focusHeld) return
        focusHeld = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            audioManager.abandonAudioFocusRequest(requireNotNull(focusRequest))
        } else {
            audioManager.abandonAudioFocus(focusListener)
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private companion object {
        const val VIDEO_SURFACE_ID = "ArticleVideoPlayer"
        const val AUDIO_SURFACE_ID = "ArticleAudioPlayer"
        const val VIDEO_PLAY_ID = "ArticleVideoPlay"
        const val AUDIO_PLAY_ID = "ArticleAudioPlay"
        const val VIDEO_PLAY_DESCRIPTION = "הפעלת הסרטון"
        const val AUDIO_PLAY_DESCRIPTION = "השמעת השיעור"
        const val VIDEO_PLAY_SIZE_SP = 48f
        const val AUDIO_PLAY_SIZE_SP = 30f
        const val CORNER_RADIUS_DP = 8
        const val STROKE_WIDTH_DP = 1
        const val MIN_TOUCH_DP = 48
    }
}
