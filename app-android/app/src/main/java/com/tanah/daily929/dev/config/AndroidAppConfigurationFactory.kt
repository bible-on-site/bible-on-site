package com.tanah.daily929.dev.config

import android.content.Context
import android.os.Build
import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.network.AndroidPackagedAssetReader

/** Captures the live platform `android.os.Build` signals for virtual-device classification. */
fun currentAndroidBuildSignals(): AndroidBuildSignals = AndroidBuildSignals(
    naming = AndroidBuildNaming(
        brand = Build.BRAND,
        device = Build.DEVICE,
        fingerprint = Build.FINGERPRINT,
        model = Build.MODEL,
    ),
    platform = AndroidBuildPlatform(
        hardware = Build.HARDWARE,
        manufacturer = Build.MANUFACTURER,
        product = Build.PRODUCT,
    ),
)

/** Factory for the Android runtime edge of the layered configuration contract. */
object AndroidAppConfigurationFactory {
    /**
     * Creates the layered configuration wired to the compile-time build lane,
     * the platform build-signal virtual-device heuristic, the packaged-asset
     * channel, and the process environment. It contains no production
     * credential or store capability.
     */
    fun create(context: Context): LayeredAppConfiguration {
        val assetReader = AndroidPackagedAssetReader(context)
        return LayeredAppConfiguration(
            buildConfiguration = currentBuildConfiguration(),
            deviceKind = currentDeviceKind(),
            packagedValueReader = assetReader::readTrimmed,
        )
    }

    private fun currentBuildConfiguration(): AppBuildConfiguration =
        if (BuildConfig.DEBUG) {
            AppBuildConfiguration.DEBUG
        } else {
            AppBuildConfiguration.RELEASE
        }

    private fun currentDeviceKind(): AppDeviceKind =
        if (VirtualDeviceClassification.isVirtualDevice(currentAndroidBuildSignals())) {
            AppDeviceKind.VIRTUAL
        } else {
            AppDeviceKind.PHYSICAL
        }
}
