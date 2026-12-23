package com.tanah.daily929.dev.debugshell

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Build

private const val LOCAL_NETWORK_PERMISSION_REQUEST_CODE = 929

/**
 * Android runtime edge for the debug shell's local-network permission prompt.
 * The dispatch decision itself remains in [LocalNetworkPermissionPlanner] for host tests.
 */
internal class LocalNetworkPermissionCoordinator(
    private val activity: Activity,
    private val apiEndpointProvider: () -> String,
    private val dispatchProbes: (List<DebugShellProbeKind>) -> Unit,
    private val reportProbeResult: (DebugShellProbeResult) -> Unit,
) {
    private var pendingProbeKinds: List<DebugShellProbeKind>? = null

    fun dispatch(probeKinds: List<DebugShellProbeKind>) {
        val plan = LocalNetworkPermissionPlanner.plan(
            probeKinds = probeKinds,
            apiEndpoint = apiEndpointProvider(),
            deviceSdkInt = Build.VERSION.SDK_INT,
            permissionGranted = isLocalNetworkPermissionGranted(),
            enforcementSdkInt = Build.VERSION_CODES.CINNAMON_BUN,
        )
        dispatchProbes(plan.immediateProbeKinds)
        if (plan.permissionGatedProbeKinds.isNotEmpty()) {
            requestLocalNetworkPermission(plan.permissionGatedProbeKinds)
        }
    }

    fun onRequestPermissionsResult(requestCode: Int, grantResults: IntArray) {
        val pendingKinds = pendingProbeKinds
        if (requestCode != LOCAL_NETWORK_PERMISSION_REQUEST_CODE || pendingKinds == null) {
            return
        }
        pendingProbeKinds = null
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            dispatchProbes(pendingKinds)
        } else {
            reportProbeResult(LocalNetworkPermissionPlanner.permissionDeniedResult())
        }
    }

    private fun requestLocalNetworkPermission(probeKinds: List<DebugShellProbeKind>) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.CINNAMON_BUN) {
            dispatchProbes(probeKinds)
            return
        }
        val pendingKinds = pendingProbeKinds
        if (pendingKinds == null) {
            pendingProbeKinds = probeKinds
            activity.requestPermissions(
                arrayOf(Manifest.permission.ACCESS_LOCAL_NETWORK),
                LOCAL_NETWORK_PERMISSION_REQUEST_CODE,
            )
        } else {
            pendingProbeKinds = (pendingKinds + probeKinds).distinct()
        }
    }

    private fun isLocalNetworkPermissionGranted(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.CINNAMON_BUN &&
            activity.checkSelfPermission(Manifest.permission.ACCESS_LOCAL_NETWORK) == PackageManager.PERMISSION_GRANTED
}
