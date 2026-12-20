package com.tanah.daily929.dev.contract

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class VersioningTest {
    @Test
    fun `versionCode applies the shared MAUI formula`() {
        assertEquals(50_100_083, Versioning.versionCode(major = 5, minor = 1, patch = 83))
        assertEquals(50_100_000, Versioning.versionCode(major = 5, minor = 1, patch = 0))
        assertEquals(50_000_224, Versioning.versionCode(major = 5, minor = 0, patch = 224))
        assertEquals(40_000_035, Versioning.versionCode(major = 4, minor = 0, patch = 35))
    }

    @Test
    fun `versionCode parses numeric display versions`() {
        assertEquals(50_100_083, Versioning.versionCode("5.1.83"))
    }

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

    @Test
    fun `versionCode rejects malformed display versions`() {
        for (versionName in listOf("", "5.1", "5.1.83.1", "5.1.x", "5,1,83", "5.1.83-dev")) {
            assertThrows(versionName, IllegalArgumentException::class.java) {
                Versioning.versionCode(versionName)
            }
        }
    }

    @Test
    fun `versionCode rejects values outside the Android integer range`() {
        assertThrows(IllegalArgumentException::class.java) {
            Versioning.versionCode(major = 215, minor = 0, patch = 0)
        }
    }
}
