package com.tanah.daily929.dev.reader.perushim

import android.content.Context
import android.database.DatabaseErrorHandler
import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.content.AndroidAssetBinarySource
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.content.AndroidSqliteDatabase
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts

/**
 * Android composition edge of the perushim services. Shared at shell scope so
 * preferences and reader appearances observe one availability/materialization
 * state while every database access itself remains inside the host-testable
 * service contracts.
 */
class AndroidPerushimEnvironment(
    context: Context,
) {
    private val applicationContext = context.applicationContext

    /** Read-only bundled catalog service. */
    val catalogService = PerushimCatalogService {
        AndroidContentDatabaseFactory.create(
            applicationContext,
            BundledContentDatabaseContracts.PERUSHIM_CATALOG,
            "${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}",
        ).open()
    }

    /** Notes-pack lifecycle/query service backed by app-private storage. */
    val notesService = PerushimNotesService(
        dataDirectory = applicationContext.filesDir,
        packagedPayloadSource = AndroidAssetBinarySource(
            applicationContext,
            PerushimNotesService.NOTES_PAYLOAD_ASSET_NAME,
        ),
        databaseFactory = AndroidSqliteDatabase.Factory(DatabaseErrorHandler { }),
        catalogService = catalogService,
        atomicRename = AndroidAtomicFileRename,
    )

    /** Closes shell-scoped database handles during shell teardown. */
    fun close() {
        notesService.close()
        catalogService.close()
    }
}
