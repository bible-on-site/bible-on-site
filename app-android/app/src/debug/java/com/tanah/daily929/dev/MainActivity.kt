package com.tanah.daily929.dev

import android.app.Activity
import android.content.res.Configuration
import android.os.Bundle
import com.tanah.daily929.dev.debugshell.DebugShellActivityController

/** Debug-only launchable shell for exercising the native contract layer. */
class MainActivity : Activity() {
    private lateinit var controller: DebugShellActivityController
    private var fontScale = 0f

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        fontScale = resources.configuration.fontScale
        controller = DebugShellActivityController(this)
        controller.onCreate()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (fontScale != newConfig.fontScale) {
            fontScale = newConfig.fontScale
            recreate()
        }
    }

    override fun onDestroy() {
        controller.onDestroy()
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        controller.onRequestPermissionsResult(requestCode, grantResults)
    }
}
