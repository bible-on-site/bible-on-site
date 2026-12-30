package com.tanah.daily929.dev.preferences

import android.content.SharedPreferences
import java.lang.reflect.Proxy
import org.junit.Assert.assertEquals
import org.junit.Test

/** Verifies the Android SharedPreferences type boundary used by preference migration. */
class AndroidPreferenceKeyValueStoreTest {
    /** Keeps MAUI's native Long watermark without coercing unrelated values. */
    @Test
    fun readsNativeDonorLongAsStringWithoutChangingOtherTypes() {
        val floor = "cloudSyncFloor.v1"
        val fallback = "default"
        val values = mapOf(floor to 1_725_000_000_000L, "string" to "stored", "int" to 17)
        val preferences = Proxy.newProxyInstance(
            SharedPreferences::class.java.classLoader,
            arrayOf(SharedPreferences::class.java),
        ) { _, method, args ->
            when (method.name) {
                "getString" -> (values[args[0]] ?: args[1]) as String
                "getAll" -> values
                else -> error("Unexpected SharedPreferences call: ${method.name}")
            }
        } as SharedPreferences
        val store = AndroidPreferenceKeyValueStore(preferences)

        assertEquals("1725000000000", store.getString(floor, fallback))
        assertEquals("stored", store.getString("string", fallback))
        assertEquals(fallback, store.getString("int", fallback))
        assertEquals(fallback, store.getString("missing", fallback))
    }
}
