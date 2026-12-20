package com.tanah.daily929.dev.contract

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** Coverage for the monotonic store integer-version contract. */
class VersioningTest {
    /** Verifies the shared MAUI formula at release and boundary values. */
    @Test
    fun `versionCode applies the shared MAUI formula`() {
        assertEquals(50_100_083, Versioning.versionCode(major = 5, minor = 1, patch = 83))
        assertEquals(50_100_000, Versioning.versionCode(major = 5, minor = 1, patch = 0))
        assertEquals(50_000_224, Versioning.versionCode(major = 5, minor = 0, patch = 224))
        assertEquals(40_000_035, Versioning.versionCode(major = 4, minor = 0, patch = 35))
        assertEquals(9_999_999, Versioning.versionCode(major = 0, minor = 99, patch = 99_999))
    }

    /** Verifies parsing of a numeric three-component display version. */
    @Test
    fun `versionCode parses numeric display versions`() {
        assertEquals(50_100_083, Versioning.versionCode("5.1.83"))
    }

    /** Verifies rejection of negative version components. */
    @Test
    fun `versionCode rejects negative components`() {
        assertThrows(IllegalArgumentException::class.java) {
            Versioning.versionCode(major = -1, minor = 0, patch = 0)
        }
        assertThrows(IllegalArgumentException::class.java) {
            Versioning.versionCode(major = 0, minor = -1, patch = 0)
        }
        assertThrows(IllegalArgumentException::class.java) {
            Versioning.versionCode(major = 0, minor = 0, patch = -1)
        }
    }

    /** Verifies rejection of minor and patch values that would collide in the integer formula. */
    @Test
    fun `versionCode rejects component ceiling collisions`() {
        assertThrows(IllegalArgumentException::class.java) {
            Versioning.versionCode(major = 0, minor = 100, patch = 0)
        }
        assertThrows(IllegalArgumentException::class.java) {
            Versioning.versionCode(major = 0, minor = 0, patch = 100_000)
        }
        assertThrows(IllegalArgumentException::class.java) {
            Versioning.versionCode("0.100.0")
        }
    }

    /** Verifies rejection of display strings outside the exact numeric shape. */
    @Test
    fun `versionCode rejects malformed display versions`() {
        for (versionName in listOf("", "5.1", "5.1.83.1", "5.1.x", "5,1,83", "5.1.83-dev")) {
            assertThrows(versionName, IllegalArgumentException::class.java) {
                Versioning.versionCode(versionName)
            }
        }
    }

    /** Verifies rejection when the computed value exceeds the platform integer range. */
    @Test
    fun `versionCode rejects values outside the Android integer range`() {
        assertThrows(IllegalArgumentException::class.java) {
            Versioning.versionCode(major = 215, minor = 0, patch = 0)
        }
    }
}
