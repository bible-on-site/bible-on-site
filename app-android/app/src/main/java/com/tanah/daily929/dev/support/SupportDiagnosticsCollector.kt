package com.tanah.daily929.dev.support

import android.content.Context
import android.os.Build
import android.view.View
import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.config.LayeredAppConfiguration
import com.tanah.daily929.dev.migration.LegacyDownloadedContentReferences
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import com.tanah.daily929.dev.reader.perushim.PerushimNotesService
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

internal const val SUPPORT_TIMESTAMP_FORMAT = "yyyy-MM-dd'T'HH:mm:ss'Z'"

internal fun supportUtcFormat(pattern: String): SimpleDateFormat = SimpleDateFormat(pattern, Locale.ROOT).apply {
    timeZone = TimeZone.getTimeZone("UTC")
}

internal object SupportDiagnosticsCollector {
    fun collect(context: Context, configuration: LayeredAppConfiguration): String =
        collect(configuration, SupportLogBuffer.runtime) { environment, events ->
            collectPlatformReport(context, environment, events)
        }

    fun collect(
        configuration: LayeredAppConfiguration,
        buffer: SupportLogBuffer,
        collectReport: (String, List<String>) -> String,
    ): String {
        val events = buffer.snapshot()
        return collectReport(environment(configuration), events)
    }

    private fun collectPlatformReport(context: Context, environment: String, events: List<String>): String {
        val resources = context.resources.configuration
        val app = mapOf(
            "package" to context.packageName,
            "versionName" to BuildConfig.VERSION_NAME,
            "versionCode" to BuildConfig.VERSION_CODE,
            "lane" to BuildConfig.BUILD_TYPE,
            "environment" to environment,
        )
        val device = mapOf(
            "sdk" to Build.VERSION.SDK_INT,
            "release" to Build.VERSION.RELEASE,
            "abi" to Build.SUPPORTED_ABIS.joinToString(),
            "manufacturer" to Build.MANUFACTURER,
            "model" to Build.MODEL,
            "locale" to resources.locales.toLanguageTags(),
            "layoutDirection" to if (resources.layoutDirection == View.LAYOUT_DIRECTION_RTL) "RTL" else "LTR",
        )
        return render(
            app,
            device,
            storage(context.filesDir, context.cacheDir),
            preferences(AndroidPreferenceKeyValueStore(context)),
            events,
        )
    }

    fun environment(configuration: LayeredAppConfiguration): String = when (configuration.apiUrl()) {
        LayeredAppConfiguration.PRODUCTION_API_URL -> "production"
        LayeredAppConfiguration.DEVELOPMENT_API_URL -> "development"
        else -> "custom"
    }

    fun storage(files: File?, cache: File?): Map<String, Any> {
        val recitation = files?.let { File(it, LegacyDownloadedContentReferences.RECITATION_DIRECTORY) }
        return mapOf(
            "filesDirAvailable" to (files?.isDirectory == true),
            "cacheDirAvailable" to (cache?.isDirectory == true),
            "perushimFiles" to if (files.hasFile(PerushimNotesService.NOTES_DB_NAME)) 1 else 0,
            "perushimRemoved" to files.hasFile(PerushimNotesService.REMOVED_MARKER_NAME),
            "perushimRejected" to files.hasFile(PerushimNotesService.REJECTED_MARKER_NAME),
            "recitationDirectoryPresent" to (recitation?.isDirectory == true),
            "recitationFiles" to (recitation?.walkTopDown()?.count { it.isFile } ?: 0),
        )
    }

    private fun File?.hasFile(name: String): Boolean = this != null && File(this, name).isFile

    fun preferences(store: PreferenceKeyValueStore): Map<String, Boolean> = mapOf(
        AppPreferences.KEY_MASORA_MENU_ENABLED to store.getBoolean(AppPreferences.KEY_MASORA_MENU_ENABLED, false),
        AppPreferences.KEY_RECITATION_AUTO_SCROLL to store.getBoolean(AppPreferences.KEY_RECITATION_AUTO_SCROLL, true),
    )

    fun render(
        app: Map<String, Any>,
        device: Map<String, Any>,
        storage: Map<String, Any>,
        preferences: Map<String, Boolean>,
        events: List<String>,
        timestampMillis: Long = System.currentTimeMillis(),
    ): String = SupportLogRedactor.redact(buildString {
        appendLine("Tanah support diagnostics")
        appendLine("utc=${supportUtcFormat(SUPPORT_TIMESTAMP_FORMAT).format(Date(timestampMillis))}")
        appendSection("App", app)
        appendSection("Device", device)
        appendSection("Storage", storage)
        appendSection("Preferences", preferences)
        appendLine()
        appendLine("[Recent events]")
        if (events.isEmpty()) appendLine("(none)") else events.forEach { appendLine(it) }
    })

    private fun StringBuilder.appendSection(title: String, values: Map<String, Any>) {
        appendLine()
        appendLine("[$title]")
        values.forEach { (key, value) -> appendLine("$key=$value") }
    }
}
