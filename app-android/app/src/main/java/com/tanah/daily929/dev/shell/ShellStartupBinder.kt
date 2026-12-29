package com.tanah.daily929.dev.shell

import android.content.Context
import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.catalog.PerekCatalogLoader
import com.tanah.daily929.dev.catalog.PerekSchedule
import com.tanah.daily929.dev.catalog.PerekScheduleLoader
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.diagnostics.AndroidPlatformDiagnostics
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.BookmarkNameStore
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationStore
import com.tanah.daily929.dev.startup.StarterSnapshotCache
import com.tanah.daily929.dev.startup.StartupPipeline
import java.io.File
import java.io.IOException
import kotlinx.serialization.json.jsonObject

/**
 * The catalog lane's blocking payload: one-time bundled-database adoption —
 * copy-once bootstrap plus content verification through the existing
 * atomic-refresh infrastructure — followed by the catalog and schedule reads
 * in reference order (schedule first, then the catalog is independent here;
 * both derive from the same validated connection).
 */
internal class CatalogLanePayload(
    /** The validated catalog, or null when the database was unavailable. */
    val catalog: PerekCatalog?,

    /** The resolved schedule, or null when the database was unavailable. */
    val schedule: PerekSchedule?,
)

/** The snapshot lane's blocking payload — offline caches and durable preferences. */
internal class SnapshotLanePayload(
    /** Durable application preferences, always constructible. */
    val preferences: AppPreferences,

    /** The offline starter snapshot when a valid cache exists. */
    val starterSnapshot: StarterSnapshotCache.StarterSnapshot?,

    /** Whether a parseable moadim cache exists — the third startup-gate read. */
    val moadimCachePresent: Boolean,
)

/**
 * Builds and interprets the startup pipeline's stage set for the product
 * shell. Network work is deliberately absent: the offline shell slice carries
 * no refresh behavior, and the specification requires that first readable
 * navigation never waits for the network — the fire-and-forget refresh seams
 * arrive with the sync slice against this same lane structure.
 */
internal object ShellStartupBinder {

    /** The catalog-lane blocking read: adopt, verify, open, and load the catalog and schedule. */
    fun catalogRead(context: Context): StartupPipeline.LocalRead<CatalogLanePayload> =
        StartupPipeline.LocalRead("catalog") {
            val sourceVersion = "${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}"
            val bundled = AndroidContentDatabaseFactory.create(
                context,
                BundledContentDatabaseContracts.TANAH_VIEW,
                sourceVersion,
            )
            when (val opened = bundled.open()) {
                is ContentDatabaseOpenResult.Unavailable -> CatalogLanePayload(null, null)
                is ContentDatabaseOpenResult.Ready -> opened.database.use { database ->
                    val schedule = PerekScheduleLoader.load(database)
                    val catalog = PerekCatalogLoader.load(database)
                    CatalogLanePayload(catalog, schedule)
                }
            }
        }

    /** The snapshot-lane reads: durable preferences plus the two offline cache files. */
    fun snapshotReads(context: Context, store: PreferenceKeyValueStore): List<StartupPipeline.LocalRead<Any?>> {
        val filesDir = context.applicationContext.filesDir
        return listOf(
            StartupPipeline.LocalRead("preferences") {
                AppPreferences(store, File(filesDir, BookmarkNameStore.FILE_NAME))
                    .apply { diagnosticLogger = AndroidPlatformDiagnostics.createLogger() }
            },
            StartupPipeline.LocalRead("starter-cache") { readStarterSnapshot(filesDir) },
            StartupPipeline.LocalRead("moadim-cache") { readMoadimPresence(filesDir) },
        )
    }

    private fun readStarterSnapshot(filesDir: File): StarterSnapshotCache.StarterSnapshot? =
        readCacheText(File(filesDir, StarterSnapshotCache.CACHE_FILE_NAME))
            ?.let { StarterSnapshotCache.parse(it) }
            ?.also { PerekIllustrationStore.publish(it.content) }

    private fun readMoadimPresence(filesDir: File): Boolean {
        val text = readCacheText(File(filesDir, MOADIM_CACHE_FILE_NAME))
        // The moadim model itself arrives with the moadim slice; the startup
        // gate only requires that the cache read completes — corrupt payloads
        // degrade to absence exactly like a cache miss.
        val parsed = text?.let { payload ->
            try {
                kotlinx.serialization.json.Json.parseToJsonElement(payload).jsonObject
            } catch (_: IllegalArgumentException) {
                null
            }
        }
        return parsed?.isNotEmpty() == true
    }

    /** Reads a cache file leniently: a missing or unreadable file degrades to cache-miss. */
    private fun readCacheText(file: File): String? {
        if (!file.isFile) {
            return null
        }
        return try {
            file.readText()
        } catch (_: IOException) {
            null
        }
    }

    private const val MOADIM_CACHE_FILE_NAME = "moadim_cache.json"
}
