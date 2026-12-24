package com.tanah.daily929.dev.shell

import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.window.OnBackInvokedDispatcher
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.tanah.daily929.dev.shell.theme.BibleOnSiteTheme

/**
 * The product shell activity — the native offline shell's host. It is a thin
 * lifecycle edge over [ProductShellController]: every behavioral decision
 * lives in the controller's pure collaborators, while this class forwards
 * creation, deep-link intents, process-death state, and destruction and hosts
 * the Compose Material 3 surface.
 *
 * Configuration changes are fully handled (see the manifest) exactly like the
 * reference — rotation never recreates the surface, while genuine process
 * death restores through the versioned navigation snapshot.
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
    private lateinit var controller: ProductShellController

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        controller = ProductShellController(this)
        controller.onCreate(savedInstanceState)
        setContent {
            BibleOnSiteTheme {
                ProductShellScreen(
                    state = controller.state,
                    navigator = controller.navigator,
                    backPipeline = controller.backPipeline,
                )
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            // The platform dispatcher replaces the legacy callback entirely on
            // API 33+ — targeting 36+ means gesture Back never reaches the
            // legacy override there, so this registration is the only channel
            // that keeps the consumption pipeline complete.
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
            ) {
                controller.handleBackPress()
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        controller.onNewIntent(intent)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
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

    private fun isPreDispatcherBack(keyCode: Int): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU && keyCode == KeyEvent.KEYCODE_BACK

    override fun onDestroy() {
        controller.onDestroy()
        super.onDestroy()
    }
}
