package com.tanah.daily929.dev.reader.perushim

import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.content.SqliteAccessException

/** Immutable catalog rows plus the generation fingerprint used for notes validation. */
data class PerushimCatalogSnapshot(
    /** Catalog entries in ascending priority order. */
    val perushim: List<Perush>,
    /** Positive `build_timestamp` generation value, or null when malformed. */
    val buildTimestamp: Long?,
)

/**
 * Read-only access to the always-bundled perushim catalog. The packaged
 * database owns refresh/retention/schema validation; this service materializes
 * the small `perush` table once per app generation and hands out immutable
 * snapshots ordered exactly like the reference.
 */
class PerushimCatalogService(
    private val openCatalog: () -> ContentDatabaseOpenResult,
) {
    private var database: com.tanah.daily929.dev.content.SqliteDatabase? = null
    private var snapshot: PerushimCatalogSnapshot? = null
    private var unavailableDetail: String? = null

    /** Initializes the catalog; returns whether a validated catalog is usable. */
    @Synchronized
    fun initialize(): Boolean {
        if (snapshot != null) {
            return true
        }
        return when (val result = openCatalog()) {
            is ContentDatabaseOpenResult.Ready -> openReadyCatalog(result)
            is ContentDatabaseOpenResult.Unavailable -> {
                unavailableDetail = "${result.reason}: ${result.detail}"
                false
            }
        }
    }

    /** Catalog entries in ascending priority order, empty when unavailable. */
    @Synchronized
    fun allPerushim(): List<Perush> = snapshot?.perushim.orEmpty()

    /** Lookup map by catalog id; shared rows are immutable so no defensive copies are needed. */
    @Synchronized
    fun perushimByIds(ids: Collection<Int>): Map<Int, Perush> {
        val wanted = ids.toSet()
        return snapshot?.perushim.orEmpty().filter { it.id in wanted }.associateBy { it.id }
    }

    /** Generation fingerprint of the opened catalog, null when unavailable or malformed. */
    @Synchronized
    fun buildTimestamp(): Long? = snapshot?.buildTimestamp

    /** Diagnostic detail of a failed catalog open, null when usable or not yet attempted. */
    @Synchronized
    fun unavailableDetail(): String? = unavailableDetail

    /** Closes the retained read-only connection. */
    @Synchronized
    fun close() {
        database?.close()
        database = null
    }

    private fun openReadyCatalog(result: ContentDatabaseOpenResult.Ready): Boolean {
        val opened = result.database
        return try {
            val entries = readEntries(opened)
            database = opened
            snapshot = PerushimCatalogSnapshot(entries, result.fingerprint?.toLongOrNull())
            true
        } catch (ex: SqliteAccessException) {
            opened.close()
            unavailableDetail = "catalog read failed: ${ex.message}"
            false
        }
    }

    private fun readEntries(database: com.tanah.daily929.dev.content.SqliteDatabase): List<Perush> = database.query(
        "SELECT id, name, priority FROM perush ORDER BY priority ASC",
    ) { row ->
        Perush(
            id = row.long("id")?.toInt() ?: 0,
            name = row.string("name").orEmpty(),
            priority = row.long("priority")?.toInt() ?: Int.MAX_VALUE,
        )
    }.filter { it.id > 0 && it.name.isNotBlank() }
}
