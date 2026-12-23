package com.tanah.daily929.dev.debugshell

import android.content.Context
import java.io.File
import java.io.IOException

private const val PREFERENCE_FILE_NAME = "native_contract_shell_debug"
private const val PREFERENCE_ROUND_TRIP_KEY = "roundtrip-value"
private const val FILE_STORE_DIRECTORY = "debug-contract-shell"
private const val BOOKMARK_NAMES_ROUND_TRIP_FILE = "bookmarked-perek-names.roundtrip.json"

internal interface DebugShellPreferenceStorage {
    @Throws(IOException::class)
    fun writeRoundTripValue(value: String)

    fun readRoundTripValue(): String?

    @Throws(IOException::class)
    fun clearRoundTripValue()
}

internal interface DebugShellTextFileStorage {
    @Throws(IOException::class)
    fun writeText(content: String)

    @Throws(IOException::class)
    fun readText(): String?

    @Throws(IOException::class)
    fun delete()
}

internal class SharedPreferencesDebugShellPreferenceStorage(
    context: Context,
) : DebugShellPreferenceStorage {
    private val preferences = context.applicationContext.getSharedPreferences(
        PREFERENCE_FILE_NAME,
        Context.MODE_PRIVATE,
    )

    override fun writeRoundTripValue(value: String) {
        val committed = preferences.edit().putString(PREFERENCE_ROUND_TRIP_KEY, value).commit()
        if (!committed) {
            throw IOException("Debug shell preference write did not commit")
        }
    }

    override fun readRoundTripValue(): String? = preferences.getString(PREFERENCE_ROUND_TRIP_KEY, null)

    override fun clearRoundTripValue() {
        val committed = preferences.edit().remove(PREFERENCE_ROUND_TRIP_KEY).commit()
        if (!committed) {
            throw IOException("Debug shell preference removal did not commit")
        }
    }
}

internal class AppFileDebugShellTextFileStorage(
    rootDirectory: File,
) : DebugShellTextFileStorage {
    private val storageDirectory = File(rootDirectory, FILE_STORE_DIRECTORY)
    private val roundTripFile = File(storageDirectory, BOOKMARK_NAMES_ROUND_TRIP_FILE)

    override fun writeText(content: String) {
        if (!storageDirectory.isDirectory && !storageDirectory.mkdirs()) {
            throw IOException("Could not create debug shell file storage directory")
        }
        roundTripFile.writeText(content, Charsets.UTF_8)
    }

    override fun readText(): String? =
        if (roundTripFile.isFile) roundTripFile.readText(Charsets.UTF_8) else null

    override fun delete() {
        if (roundTripFile.exists() && !roundTripFile.delete()) {
            throw IOException("Could not delete debug shell round-trip file")
        }
    }
}
