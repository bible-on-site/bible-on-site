package com.tanah.daily929.dev.debugshell

import android.content.Context
import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.composition.ReaderGraphQLServiceFactory
import com.tanah.daily929.dev.config.AndroidAppConfigurationFactory
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.diagnostics.AndroidPlatformDiagnostics
import com.tanah.daily929.dev.network.AndroidApiNetworkFactory
import com.tanah.daily929.dev.network.AndroidPackagedAssetReader
import com.tanah.daily929.dev.network.ApiSigningCredentialProvider

internal object AndroidDebugContractShellFactory {
    fun create(context: Context): DebugContractShell {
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
            signedApiProbe = SignedApiProbe(
                starterRevisionProbe = StarterRevisionProbe {
                    serviceFactory.create().getStarterRevision()
                },
                credentialProvider = signingCredentialProvider(applicationContext),
            ),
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
            ),
            diagnosticsProbe = DiagnosticsProbe(),
            configurationSnapshot = LayeredConfigurationSnapshot(
                configuration = configuration,
                metadata = metadata,
            ),
        )
    }

    private fun signingCredentialProvider(context: Context): ApiSigningCredentialProvider {
        val assetReader = AndroidPackagedAssetReader(context)
        return ApiSigningCredentialProvider(
            packagedAssetReader = {
                assetReader.readTrimmed(ApiSigningCredentialProvider.PACKAGED_ASSET_NAME)
            },
        )
    }
}
