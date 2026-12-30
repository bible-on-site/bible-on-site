package com.tanah.daily929.dev.recitation

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.Executor
import java.util.concurrent.Executors

private const val TAG = "Recitation"

/** Transient focus, so other audio resumes once recitation is idle. */
private class AndroidRecitationFocus(context: Context) : RecitationFocus {
    private val manager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var onLost: () -> Unit = {}
    private val listener = AudioManager.OnAudioFocusChangeListener { change ->
        if (change < 0) onLost()
    }
    private val request: AudioFocusRequest? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build(),
                )
                .setOnAudioFocusChangeListener(listener)
                .build()
        } else {
            null
        }

    @Suppress("DEPRECATION")
    override fun claim(onLost: () -> Unit): Boolean {
        this.onLost = onLost
        val result = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.requestAudioFocus(requireNotNull(request))
        } else {
            manager.requestAudioFocus(listener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        }
        return result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }

    @Suppress("DEPRECATION")
    override fun abandon() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.abandonAudioFocusRequest(requireNotNull(request))
        } else {
            manager.abandonAudioFocus(listener)
        }
    }
}

/**
 * Android composition edge of recitation, shared at shell scope so the reader
 * and preferences observe one installed state.
 */
class AndroidRecitationEnvironment(
    context: Context,
) {
    private val applicationContext = context.applicationContext
    private val handler = Handler(Looper.getMainLooper())
    private val worker = Executors.newCachedThreadPool()

    /** File and decode lane. */
    val background: Executor = worker

    /** Main lane. */
    val main: Executor = Executor { handler.post(it) }

    /** Installed recordings. */
    val library = RecitationLibrary(
        catalogText = { asset(RECITATION_CATALOG_ASSET)?.use { it.readBytes().decodeToString() } },
        dataDirectory = applicationContext.filesDir,
        packs = ::asset,
        atomicRename = AndroidAtomicFileRename,
    )

    init {
        // An invalid catalog leaves recitation unavailable rather than breaking the shell.
        worker.execute(::verifyInstalled)
    }

    /** Runs [action] on the main lane once the installed state is verified. */
    fun whenVerified(action: () -> Unit) {
        worker.execute {
            verifyInstalled()
            main.execute(action)
        }
    }

    /** Creates the playback engine of one reader surface. */
    fun createEngine(settings: RecitationSettings): RecitationEngine = RecitationEngine(
        library = library,
        settings = settings,
        platform = RecitationPlatform(
            player = AndroidRecitationPlayer(),
            clipper = RecitationClipCache(
                File(applicationContext.cacheDir, "recitation"),
                AndroidRecitationDecoder(),
            ),
            focus = AndroidRecitationFocus(applicationContext),
            scheduler = object : RecitationScheduler {
                override fun postDelayed(task: Runnable, delayMs: Long) {
                    handler.postDelayed(task, delayMs)
                }

                override fun cancel(task: Runnable) {
                    handler.removeCallbacks(task)
                }
            },
            background = background,
            main = main,
        ),
    )

    /** Stops the worker at shell teardown. */
    fun close() {
        worker.shutdownNow()
    }

    private fun verifyInstalled() {
        val failure = runCatching { library.refresh() }.exceptionOrNull()
        if (failure != null) Log.w(TAG, "Recitation is unavailable.", failure)
    }

    private fun asset(name: String): InputStream? = try {
        applicationContext.assets.open(name)
    } catch (_: IOException) {
        null
    }
}
