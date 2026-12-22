package com.tanah.daily929.dev.config

/** `android.os.Build` naming identity signals inspected by the MAUI Essentials virtual-device heuristic. */
data class AndroidBuildNaming(
    /** Value of `android.os.Build.BRAND`. */
    val brand: String,
    /** Value of `android.os.Build.DEVICE`. */
    val device: String,
    /** Value of `android.os.Build.FINGERPRINT`. */
    val fingerprint: String,
    /** Value of `android.os.Build.MODEL`. */
    val model: String,
)

/** `android.os.Build` platform signals inspected by the MAUI Essentials virtual-device heuristic. */
data class AndroidBuildPlatform(
    /** Value of `android.os.Build.HARDWARE`. */
    val hardware: String,
    /** Value of `android.os.Build.MANUFACTURER`. */
    val manufacturer: String,
    /** Value of `android.os.Build.PRODUCT`. */
    val product: String,
)

/**
 * Immutable snapshot of the `android.os.Build` signals the MAUI Essentials
 * virtual-device heuristic inspects. Keeping the snapshot plain values keeps
 * the classification host-testable without the Android runtime.
 */
data class AndroidBuildSignals(
    /** Naming identity signals of the build. */
    val naming: AndroidBuildNaming,
    /** Platform signals of the build. */
    val platform: AndroidBuildPlatform,
)

/**
 * Host-testable port of the MAUI Essentials Android `DeviceType.Virtual`
 * heuristic. Every comparison is ordinal and case-sensitive exactly like the
 * MAUI implementation. Several upstream product signals overlap (`sdk`
 * contains the more specific sdk-prefixed products); they are kept verbatim so
 * the port can be diffed line by line against the MAUI Essentials source.
 */
object VirtualDeviceClassification {
    private const val GENERIC = "generic"
    private const val GOOGLE_SDK = "google_sdk"

    private val SIGNAL_PREDICATES: List<(AndroidBuildSignals) -> Boolean> = listOf(
        { it.naming.brand.startsWith(GENERIC) && it.naming.device.startsWith(GENERIC) },
        { it.naming.fingerprint.startsWith(GENERIC) },
        { it.naming.fingerprint.startsWith("unknown") },
        { it.platform.hardware.contains("goldfish") },
        { it.platform.hardware.contains("ranchu") },
        { it.naming.model.contains(GOOGLE_SDK) },
        { it.naming.model.contains("Emulator") },
        { it.naming.model.contains("Android SDK built for x86") },
        { it.platform.manufacturer.contains("Genymotion") },
        { it.platform.manufacturer.contains("VS Emulator") },
        { it.platform.product.contains("emulator") },
        { it.platform.product.contains(GOOGLE_SDK) },
        { it.platform.product.contains("sdk") },
        { it.platform.product.contains("sdk_google") },
        { it.platform.product.contains("sdk_x86") },
        { it.platform.product.contains("simulator") },
        { it.platform.product.contains("vbox86p") },
    )

    /** Returns whether [signals] match any MAUI Essentials emulator signal. */
    fun isVirtualDevice(signals: AndroidBuildSignals): Boolean =
        SIGNAL_PREDICATES.any { predicate -> predicate(signals) }
}
