package com.tanah.daily929.dev.shell

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.window.OnBackInvokedDispatcher

/**
 * The product shell activity — the native offline shell's host. It is a thin
 * lifecycle edge over [ProductShellController]: every behavioral decision
 * lives in the controller's pure collaborators, so this class only forwards
 * creation, deep-link intents, process-death state, and destruction.
 *
 * Configuration changes are fully handled (see the manifest) exactly like the
 * reference — rotation never recreates the surface, while genuine process
 * death restores through the versioned navigation snapshot.
 *
 * Back handling uses the platform's own dual mechanism — no androidx needed.
 * The manifest opts into `OnBackInvokedDispatcher`, so on API 33+ every back
 * invocation (gesture or key) reaches the registered callback; on older levels
 * every back press — button or gesture — arrives as a `KEYCODE_BACK` key event
 * through the activity's key dispatch, the exact channel the platform's legacy
 * callback itself was invoked from. Either way the shell's single consumption
 * pipeline sees every press, so the predictive-back gesture can never bypass
 * the exit-confirmation contract.
 */
open class ProductShellActivity : Activity() {
    private lateinit var controller: ProductShellController

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        controller = ProductShellController(this)
        setContentView(controller.onCreate(savedInstanceState))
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

    override fun onResume() {
        super.onResume()
        controller.onResume()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        controller.onSaveInstanceState(outState)
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val isPreDispatcherBack = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU &&
            event.keyCode == KeyEvent.KEYCODE_BACK
        if (!isPreDispatcherBack) {
            return super.dispatchKeyEvent(event)
        }
        // Pre-API-33 channel only — inactive on 33+, so a press can never be
        // consumed twice. Both actions are consumed so no half-press leaks
        // into the default finish behavior.
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
            controller.handleBackPress()
        }
        return true
    }

    override fun onDestroy() {
        controller.onDestroy()
        super.onDestroy()
    }
}
