package com.tanah.daily929.dev.shell

import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.Window
import android.window.BackEvent
import android.window.OnBackAnimationCallback
import android.window.OnBackInvokedDispatcher
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import com.tanah.daily929.dev.analytics.AndroidAnalytics
import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.reader.ui.ReaderKeyCommand
import com.tanah.daily929.dev.reader.ui.ReaderScrollView
import com.tanah.daily929.dev.reader.ui.readerKeyCommand
import com.tanah.daily929.dev.reader.ui.readerKeyPreemptsFocusDispatch
import com.tanah.daily929.dev.shell.theme.BibleOnSiteTheme
import com.tanah.daily929.dev.startup.StartupPipeline
import java.util.UUID

/**
 * The product shell activity — the native offline shell's host. It is a thin
 * lifecycle edge over [ProductShellController]: every behavioral decision
 * lives in the controller's pure collaborators, while this class forwards
 * creation, deep-link intents, process-death state, and destruction and hosts
 * the Compose Material 3 surface.
 *
 * Rotation and resizing never recreate the surface. Font-scale changes rebuild
 * the native reader's cached text metrics through the normal restoration path.
 *
 * Back handling keeps the platform's dual mechanism. The manifest opts into
 * `OnBackInvokedDispatcher`, so on API 33+ every back invocation (gesture or
 * key) reaches the registered callback; on older levels every back press —
 * button or gesture — arrives as a `KEYCODE_BACK` key event through the
 * activity's key dispatch. Either way the shell's single consumption pipeline
 * sees every press, so predictive Back can never bypass the exit-confirmation
 * contract.
 */
open class ProductShellActivity : ComponentActivity() {
    internal open val articleService: ReaderGraphQLService? get() = null

    /** The startup catalog read; validation lanes can gate this edge without changing startup ordering. */
    internal open fun startupCatalogRead(): StartupPipeline.LocalRead<CatalogLanePayload> =
        ShellStartupBinder.catalogRead(this)

    private lateinit var controller: ProductShellController
    private var fontScale = 1f

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        fontScale = resources.configuration.fontScale
        val recreationSessionId = ViewModelProvider(this)[ReaderRecreationSession::class.java].id
        AndroidAnalytics.configure(this)
        AndroidAnalytics.noteShellSession(recreationSessionId)
        controller = ProductShellController(this, recreationSessionId)
        controller.onCreate(savedInstanceState)
        lifecycle.addObserver(controller.connectivity)
        setContent {
            BibleOnSiteTheme {
                ProductShellScreen(
                    state = controller.state,
                    navigator = controller.navigator,
                    backPipeline = controller.backPipeline,
                )
            }
        }
        window.callback = ReaderKeyCallback(window.callback)
        registerPlatformBackCallback()
    }

    private fun registerPlatformBackCallback() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            // API 34+ reports gesture progress as well as completion. Feeding
            // that progress into Compose gives the live predictive-back visual
            // while completion still enters exactly the same shell pipeline.
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                object : OnBackAnimationCallback {
                    override fun onBackStarted(backEvent: BackEvent) {
                        controller.setPredictiveBackProgress(
                            backEvent.progress,
                            ShellMotion.predictiveEdgeDirection(backEvent.swipeEdge),
                        )
                    }

                    override fun onBackProgressed(backEvent: BackEvent) {
                        controller.setPredictiveBackProgress(
                            backEvent.progress,
                            ShellMotion.predictiveEdgeDirection(backEvent.swipeEdge),
                        )
                    }

                    override fun onBackCancelled() {
                        controller.setPredictiveBackProgress(0f, 0f)
                    }

                    override fun onBackInvoked() {
                        controller.setPredictiveBackProgress(0f, 0f)
                        controller.handleBackPress()
                    }
                },
            )
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            // API 33 has the dispatcher without animation callbacks. It still
            // replaces the legacy override for gesture Back under this target.
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
            ) {
                controller.handleBackPress()
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // A singleTop reuse can be the first launch edge after instrumentation
        // marked this app data, so re-apply the lane/E2E policy before any
        // link-driven navigation can report from the reused activity.
        AndroidAnalytics.configure(this)
        controller.onNewIntent(intent)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (fontScale != newConfig.fontScale) {
            fontScale = newConfig.fontScale
            recreate()
            return
        }
        // The manifest handles uiMode/rotation without recreation, so the
        // edge-to-edge system-bar contrast is re-applied against the live
        // configuration when dark/light mode or display metrics change.
        enableEdgeToEdge()
    }

    override fun onResume() {
        super.onResume()
        controller.onResume()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        controller.onSaveInstanceState(outState)
    }

    private inner class ReaderKeyCallback(private val delegate: Window.Callback) : Window.Callback by delegate {
        private val ownedKeys = mutableSetOf<Int>()

        override fun dispatchKeyEvent(event: KeyEvent): Boolean {
            val focusedOnScripture = hasScriptureFocus()
            return when {
                event.keyCode in ownedKeys -> {
                    if (event.action == KeyEvent.ACTION_UP) ownedKeys.remove(event.keyCode)
                    true
                }
                event.keyCode == KeyEvent.KEYCODE_ESCAPE && dismissOnEscape(event) -> true
                readerKeyPreemptsFocusDispatch(
                    event.keyCode,
                    focusedOnScripture = focusedOnScripture,
                    initialUnmodifiedDown =
                        event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0 && event.hasNoModifiers(),
                ) && handleReaderKey(event, focusedOnScripture) -> true
                delegate.dispatchKeyEvent(event) -> true
                event.action != KeyEvent.ACTION_DOWN || !event.hasNoModifiers() -> false
                else -> handleReaderKey(event, focusedOnScripture)
            }
        }

        private fun hasScriptureFocus(): Boolean {
            val focus = currentFocus ?: return false
            return focus is ReaderScrollView || focus === controller.state.readerSurface?.carousel
        }

        private fun dismissOnEscape(event: KeyEvent): Boolean =
            event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0 && event.hasNoModifiers() &&
                controller.backPipeline.dismissTransient().also { handled ->
                    if (handled) ownedKeys.add(event.keyCode)
                }

        private fun handleReaderKey(event: KeyEvent, focusedOnScripture: Boolean): Boolean {
            val state = controller.state
            val command = readerKeyCommand(event.keyCode, focusedOnScripture)
            return when {
                state.indexPickerVisible || state.exitPromptVisible || currentFocus?.onCheckIsTextEditor() == true ->
                    false
                command == null || (command != ReaderKeyCommand.SCROLL && event.repeatCount != 0) ->
                    false
                else -> (state.readerSurface?.readerInput?.key(event, command) == true).also { handled ->
                    if (handled && command != ReaderKeyCommand.SCROLL) ownedKeys.add(event.keyCode)
                }
            }
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (!isPreDispatcherBack(keyCode)) {
            return super.onKeyDown(keyCode, event)
        }
        // Pre-API-33 channel only — inactive on 33+, so a press can never be
        // consumed twice. Down repeats and the paired up are both consumed so
        // no half-press leaks into the default finish behavior.
        if (event.repeatCount == 0) {
            controller.handleBackPress()
        }
        return true
    }

    override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean {
        if (!isPreDispatcherBack(keyCode)) {
            return super.onKeyUp(keyCode, event)
        }
        return true
    }

    override fun onDestroy() {
        controller.onDestroy()
        super.onDestroy()
    }
}

/** Identity retained by the same Activity across recreation, but not across process death. */
internal class ReaderRecreationSession : ViewModel() {
    val id: String = UUID.randomUUID().toString()
}

private fun isPreDispatcherBack(keyCode: Int): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU && keyCode == KeyEvent.KEYCODE_BACK
