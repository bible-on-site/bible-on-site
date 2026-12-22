package com.tanah.daily929.dev.config

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val PHYSICAL_DEVICE = "shiba"
private const val GENERIC = "generic"
private const val GOOGLE = "google"
private const val GOOGLE_MANUFACTURER = "Google"

private fun physicalSignals(): AndroidBuildSignals = AndroidBuildSignals(
    naming = AndroidBuildNaming(
        brand = GOOGLE,
        device = PHYSICAL_DEVICE,
        fingerprint = "google/shiba/shiba:15/AP4A.250205.002/12897444:user/release-keys",
        model = "Pixel 8",
    ),
    platform = AndroidBuildPlatform(
        hardware = PHYSICAL_DEVICE,
        manufacturer = GOOGLE_MANUFACTURER,
        product = PHYSICAL_DEVICE,
    ),
)

private fun AndroidBuildSignals.withNaming(
    brand: String = naming.brand,
    device: String = naming.device,
    fingerprint: String = naming.fingerprint,
    model: String = naming.model,
): AndroidBuildSignals = copy(
    naming = AndroidBuildNaming(brand = brand, device = device, fingerprint = fingerprint, model = model),
)

private fun AndroidBuildSignals.withPlatform(
    hardware: String = platform.hardware,
    manufacturer: String = platform.manufacturer,
    product: String = platform.product,
): AndroidBuildSignals = copy(
    platform = AndroidBuildPlatform(hardware = hardware, manufacturer = manufacturer, product = product),
)

/** Coverage for the MAUI Essentials virtual-device heuristic port. */
class VirtualDeviceClassificationTest {
    /** Verifies a representative physical device matches no emulator signal. */
    @Test
    fun `physical device signals do not match any emulator signal`() {
        assertFalse(VirtualDeviceClassification.isVirtualDevice(physicalSignals()))
    }

    /** Verifies a representative stock emulator matches the heuristic. */
    @Test
    fun `stock android emulator signals classify as virtual`() {
        val emulator = AndroidBuildSignals(
            naming = AndroidBuildNaming(
                brand = GOOGLE,
                device = "emu64a",
                fingerprint = "google/sdk_gphone64_arm64/emu64a:15/AE1A.240806.005/12228871:user/release-keys",
                model = "sdk_gphone64_arm64",
            ),
            platform = AndroidBuildPlatform(
                hardware = "ranchu",
                manufacturer = GOOGLE_MANUFACTURER,
                product = "sdk_gphone64_arm64",
            ),
        )

        assertTrue(VirtualDeviceClassification.isVirtualDevice(emulator))
    }

    /** Verifies every upstream signal in isolation against an otherwise physical device. */
    @Test
    fun `each upstream emulator signal classifies the device as virtual`() {
        val physical = physicalSignals()
        val cases = mapOf(
            "generic brand and device pair" to physical.withNaming(brand = GENERIC, device = GENERIC),
            "generic fingerprint" to physical.withNaming(
                fingerprint = "generic/aosp_x86/unknown:11/x:userdebug/test-keys",
            ),
            "unknown fingerprint" to physical.withNaming(
                fingerprint = "unknown/aosp_x86/unknown:11/x:userdebug/test-keys",
            ),
            "goldfish hardware" to physical.withPlatform(hardware = "goldfish"),
            "ranchu hardware" to physical.withPlatform(hardware = "ranchu"),
            "google_sdk model" to physical.withNaming(model = "google_sdk"),
            "Emulator model" to physical.withNaming(model = "Emulator"),
            "Android SDK built for x86 model" to physical.withNaming(model = "Android SDK built for x86"),
            "Genymotion manufacturer" to physical.withPlatform(manufacturer = "Genymotion"),
            "VS Emulator manufacturer" to physical.withPlatform(manufacturer = "VS Emulator"),
            "emulator product" to physical.withPlatform(product = "emulator"),
            "google_sdk product" to physical.withPlatform(product = "google_sdk"),
            "sdk product" to physical.withPlatform(product = "sdk"),
            "sdk_google product" to physical.withPlatform(product = "sdk_google"),
            "sdk_x86 product" to physical.withPlatform(product = "sdk_x86"),
            "simulator product" to physical.withPlatform(product = "simulator"),
            "vbox86p product" to physical.withPlatform(product = "vbox86p"),
        )

        for ((name, signals) in cases) {
            assertTrue(name, VirtualDeviceClassification.isVirtualDevice(signals))
        }
    }

    /** Verifies the generic brand/device signal requires both values together. */
    @Test
    fun `the generic brand device pair requires both signals`() {
        assertFalse(VirtualDeviceClassification.isVirtualDevice(physicalSignals().withNaming(brand = GENERIC)))
        assertFalse(VirtualDeviceClassification.isVirtualDevice(physicalSignals().withNaming(device = GENERIC)))
    }

    /** Verifies the upstream ordinal comparisons stay case-sensitive. */
    @Test
    fun `signal comparisons are case sensitive`() {
        val physical = physicalSignals()

        assertFalse(VirtualDeviceClassification.isVirtualDevice(physical.withNaming(model = "emulator")))
        assertFalse(VirtualDeviceClassification.isVirtualDevice(physical.withPlatform(manufacturer = "genymotion")))
        val mixedCaseFingerprint = physical.withNaming(fingerprint = "Generic/unknown/unknown")
        assertFalse(VirtualDeviceClassification.isVirtualDevice(mixedCaseFingerprint))
    }
}
