package com.tanah.daily929.dev.shell

import android.view.KeyEvent
import android.view.Window
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider

/** Compose dialogs and modal sheets have their own key dispatch, outside the host activity. */
@Composable
internal fun DismissDialogOnEscape(onDismiss: () -> Unit) {
    val view = LocalView.current
    val dismiss = rememberUpdatedState(onDismiss)
    DisposableEffect(view) {
        val window = (view as? DialogWindowProvider)?.window ?: generateSequence(view.parent) { it.parent }
            .filterIsInstance<DialogWindowProvider>().firstOrNull()?.window
        val delegate = window?.callback
        if (window == null || delegate == null) return@DisposableEffect onDispose {}
        val callback = object : Window.Callback by delegate {
            override fun dispatchKeyEvent(event: KeyEvent): Boolean = when {
                event.keyCode != KeyEvent.KEYCODE_ESCAPE || !event.hasNoModifiers() ->
                    delegate.dispatchKeyEvent(event)
                else -> {
                    if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) dismiss.value()
                    true
                }
            }
        }
        window.callback = callback
        onDispose {
            if (window.callback === callback) window.callback = delegate
        }
    }
}
