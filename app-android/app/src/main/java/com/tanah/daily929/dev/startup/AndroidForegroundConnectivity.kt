package com.tanah.daily929.dev.startup

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import androidx.annotation.MainThread
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner

internal class AndroidForegroundConnectivity(
    private val connectivity: ConnectivityManager,
    private val mainHandler: Handler,
    onRecovered: () -> Unit,
) : DefaultLifecycleObserver {
    private val transitions = ConnectivityTransitions(onRecovered)
    private var callback: ConnectivityManager.NetworkCallback? = null
    private var started = false
    private var startupComplete = false

    override fun onStart(owner: LifecycleOwner) {
        started = true
        start()
    }

    override fun onStop(owner: LifecycleOwner) {
        started = false
        stop()
    }

    @MainThread
    fun onStartupComplete() {
        startupComplete = true
        start()
    }

    private fun start() {
        if (!started || !startupComplete || callback != null) return

        var currentNetwork: Network? = null
        lateinit var observe: (Boolean, Boolean) -> Unit
        val registration = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                // Before API 26, availability need not be followed by capabilities.
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                    mainHandler.post {
                        if (network == connectivity.activeNetwork) {
                            currentNetwork = network
                            val capabilities = connectivity.getNetworkCapabilities(network)
                            observe(capabilities.hasInternet(), capabilities.isValidated())
                        }
                    }
                }
            }

            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                mainHandler.post {
                    currentNetwork = network
                    observe(capabilities.hasInternet(), capabilities.isValidated())
                }
            }

            override fun onLost(network: Network) {
                mainHandler.post {
                    if (network == currentNetwork) {
                        currentNetwork = null
                        observe(false, false)
                    }
                }
            }
        }
        connectivity.registerDefaultNetworkCallback(registration)
        currentNetwork = connectivity.activeNetwork
        val capabilities = currentNetwork?.let(connectivity::getNetworkCapabilities)
        observe = transitions.start(capabilities.hasInternet(), capabilities.isValidated())
        callback = registration
    }

    private fun stop() {
        val registration = callback ?: return
        callback = null
        transitions.stop()
        connectivity.unregisterNetworkCallback(registration)
    }
}

private fun NetworkCapabilities?.hasInternet(): Boolean =
    this?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true

private fun NetworkCapabilities?.isValidated(): Boolean =
    this?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
