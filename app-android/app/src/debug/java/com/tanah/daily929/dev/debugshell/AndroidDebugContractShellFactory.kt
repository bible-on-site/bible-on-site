package com.tanah.daily929.dev.debugshell

import android.content.Context
import android.database.DatabaseErrorHandler
import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.composition.ReaderGraphQLServiceFactory
import com.tanah.daily929.dev.config.AndroidAppConfigurationFactory
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.content.AndroidSqliteDatabase
import com.tanah.daily929.dev.diagnostics.AndroidPlatformDiagnostics
import com.tanah.daily929.dev.migration.FirebasePersistenceContract
import com.tanah.daily929.dev.network.AndroidApiNetworkFactory
import com.tanah.daily929.dev.network.AndroidPackagedAssetReader
import com.tanah.daily929.dev.network.ApiSigningCredentialProvider

internal object AndroidDebugContractShellFactory {
    fun create(
        context: Context,
        continuitySeamBudgetMs: Long = AndroidFirebaseSdkSnapshotLoader.DEFAULT_SEAM_BUDGET_MS,
    ): DebugContractShell {
        val applicationContext = context.applicationContext
        val configuration = AndroidAppConfigurationFactory.create(applicationContext)
        val serviceFactory = ReaderGraphQLServiceFactory(
            configuration = configuration,
            transport = AndroidApiNetworkFactory.createSigningTransport(applicationContext),
            diagnosticLogger = AndroidPlatformDiagnostics.createLogger(),
        )
        val metadata = DebugShellApplicationMetadata(
            applicationId = BuildConfig.APPLICATION_ID,
            buildType = BuildConfig.BUILD_TYPE,
            versionName = BuildConfig.VERSION_NAME,
            versionCode = BuildConfig.VERSION_CODE,
        )
        return DebugContractShell(
            probes = createProbes(applicationContext, serviceFactory, continuitySeamBudgetMs),
            configurationSnapshot = LayeredConfigurationSnapshot(
                configuration = configuration,
                metadata = metadata,
            ),
        )
    }

    private fun createProbes(
        applicationContext: Context,
        serviceFactory: ReaderGraphQLServiceFactory,
        continuitySeamBudgetMs: Long,
    ): DebugShellProbes = DebugShellProbes(
        signedApiProbe = SignedApiProbe(
            starterRevisionProbe = StarterRevisionProbe {
                serviceFactory.create().getStarterRevision()
            },
            credentialProvider = signingCredentialProvider(applicationContext),
        ),
        contentProbes = createContentProbes(applicationContext),
        firebaseContinuityProbe = firebaseContinuityProbe(applicationContext, continuitySeamBudgetMs),
        diagnosticsProbe = DiagnosticsProbe(),
    )

    private fun createContentProbes(applicationContext: Context): DebugContentProbes = DebugContentProbes(
        bundledContentProbe = BundledContentProbe(
            databaseFactory = DebugContentDatabaseFactory { contract ->
                AndroidContentDatabaseFactory.create(
                    context = applicationContext,
                    contract = contract,
                    // Debug reinstalls may replace a same-version catalog asset;
                    // null keeps the installer's hash comparison authoritative.
                    sourceVersion = null,
                )
            },
        ),
        storageRoundTripProbe = StorageRoundTripProbe(
            preferenceStorage = SharedPreferencesDebugShellPreferenceStorage(applicationContext),
            namesFileStorage = AppFileDebugShellTextFileStorage(applicationContext.filesDir),
        ),
        legacyMigrationProbe = LegacyMigrationProbe(
            legacyPreferencesFile = LegacyMigrationProbe.legacyPreferencesFile(applicationContext.dataDir),
            bookmarkNamesFile = LegacyMigrationProbe.bookmarkNamesFile(applicationContext.filesDir),
            reportFile = LegacyMigrationProbe.reportFile(applicationContext.filesDir),
            applicationId = BuildConfig.APPLICATION_ID,
            atomicRename = AndroidAtomicFileRename,
            liveStore = AndroidPreferenceKeyValueStore(applicationContext),
        ),
        contentReferencesProbe = ContentReferencesProbe(
            filesDirectory = applicationContext.filesDir,
            cacheDirectory = applicationContext.cacheDir,
            reportFile = ContentReferencesProbe.reportFile(applicationContext.filesDir),
            applicationId = BuildConfig.APPLICATION_ID,
            atomicRename = AndroidAtomicFileRename,
            // The probe measures foreign content it must never destroy: the default
            // corruption handler deletes a corrupt database even on a read-only
            // connection, so measurement opens carry an explicit no-op handler and
            // corruption degrades to unreadable metadata instead.
            sqliteDatabaseFactory = AndroidSqliteDatabase.Factory(
                errorHandler = DatabaseErrorHandler { },
            ),
        ),
    )

    private fun signingCredentialProvider(context: Context): ApiSigningCredentialProvider {
        val assetReader = AndroidPackagedAssetReader(context)
        return ApiSigningCredentialProvider(
            packagedAssetReader = {
                assetReader.readTrimmed(ApiSigningCredentialProvider.PACKAGED_ASSET_NAME)
            },
        )
    }

    private fun firebaseContinuityProbe(context: Context, seamBudgetMs: Long): FirebaseContinuityProbe {
        val persistenceKey = FirebasePersistenceContract.persistenceKey(
            FirebasePersistenceContract.DEFAULT_FIREBASE_APP_NAME,
            FirebasePersistenceContract.PRODUCTION_MOBILESDK_APP_ID,
        )
        return FirebaseContinuityProbe(
            files = FirebaseContinuityProbe.ProbeFiles(
                authStoreFile = FirebaseContinuityProbe.authStoreFile(context.dataDir, persistenceKey),
                installationFile = FirebaseContinuityProbe.installationFile(context.filesDir, persistenceKey),
                reportFile = FirebaseContinuityProbe.reportFile(context.filesDir),
            ),
            applicationId = BuildConfig.APPLICATION_ID,
            persistenceKey = persistenceKey,
            atomicRename = AndroidAtomicFileRename,
            sdkSnapshotLoader = {
                val configuration = AndroidFirebaseSdkSnapshotLoader.loadConfiguration(context)
                if (configuration == null) {
                    FirebaseSdkSnapshot(
                        authUserUid = null,
                        authUserAnonymous = null,
                        installationsFid = null,
                        sdkError = "google-services asset unparseable",
                    )
                } else {
                    AndroidFirebaseSdkSnapshotLoader.loadSnapshot(context, configuration, seamBudgetMs)
                }
            },
        )
    }
}
