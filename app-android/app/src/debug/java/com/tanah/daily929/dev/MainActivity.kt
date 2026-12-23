package com.tanah.daily929.dev

import android.app.Activity
import android.os.Bundle
import com.tanah.daily929.dev.debugshell.DebugShellActivityController

/** Debug-only launchable shell for exercising the native contract layer. */
class MainActivity : Activity() {
    private lateinit var controller: DebugShellActivityController

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        controller = DebugShellActivityController(this)
        controller.onCreate()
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
