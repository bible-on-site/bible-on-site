package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.config.LayeredAppConfiguration
import com.tanah.daily929.dev.content.JavaAtomicFileRename
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.content.SqliteDatabaseFactory
import com.tanah.daily929.dev.content.withTemporaryDirectory
import com.tanah.daily929.dev.migration.MigrationFixtureResources
import com.tanah.daily929.dev.network.ApiSigningCredentialProvider
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val STARTER_REVISION = "fixture-starter-revision"
private const val PACKAGE_FILE_NAME = "shell-catalog.sqlite"
private const val CATALOG_WORK_DIRECTORY = "catalog-work"

/** Host coverage for the debug shell orchestration layer shared by the debug launcher UI. */
class DebugContractShellTest {
    /** Verifies each probe kind is dispatched to its matching interaction seam and all kinds run in one batch. */
    @Test
    fun contractShellDispatchesEveryProbeKindAndAggregatesOrderedResults() {
        withTemporaryDirectory { directory ->
            val shell = shell(directory)

            for (kind in DebugShellProbeKind.entries) {
                assertEquals(kind, shell.run(kind).kind)
            }
            val results = shell.runAll()

            assertEquals(DebugShellProbeKind.entries.toList(), results.map { result -> result.kind })
            assertTrue(results.all { result -> result.status == DebugShellProbeStatus.SUCCESS })
        }
    }

    /** Verifies configuration rows are available independently of probe execution. */
    @Test
    fun contractShellExposesConfigurationEntriesWithoutRunningProbes() = withTemporaryDirectory { directory ->
        val entries = shell(directory).configurationEntries()

        assertTrue(entries.any { entry -> entry.label == "Build lane" && entry.value == "debug" })
        assertTrue(entries.any { entry -> entry.label == "GraphQL API" })
    }

    /** Verifies the permission dispatch seam receives the shell's resolved signed-API endpoint. */
    @Test
    fun contractShellExposesSignedApiEndpointForPermissionDispatch() = withTemporaryDirectory { directory ->
        assertEquals(LayeredAppConfiguration.DEVELOPMENT_API_URL, shell(directory).signedApiEndpoint())
    }

    private fun shell(directory: File): DebugContractShell {
        val packageFile = File(directory, PACKAGE_FILE_NAME)
        createCatalogFixture(packageFile)
        val (migrationDataDirectory, migrationFilesDirectory) = writeMigrationFixtures(directory)
        return DebugContractShell(
            probes = DebugShellProbes(
                signedApiProbe = signedApiProbe(),
                contentProbes = contentProbes(
                    directory,
                    packageFile,
                    migrationDataDirectory,
                    migrationFilesDirectory,
                ),
                firebaseContinuityProbe = firebaseContinuityProbe(
                    migrationDataDirectory,
                    migrationFilesDirectory,
                ),
                diagnosticsProbe = DiagnosticsProbe(),
            ),
            configurationSnapshot = LayeredConfigurationSnapshot(
                configuration = testLayeredConfiguration(),
                metadata = testDebugShellApplicationMetadata(),
            ),
        )
    }

    private fun signedApiProbe(): SignedApiProbe = SignedApiProbe(
        starterRevisionProbe = StarterRevisionProbe { STARTER_REVISION },
        credentialProvider = ApiSigningCredentialProvider(
            packagedAssetReader = { null },
            environment = { null },
        ),
    )

    private fun contentProbes(
        directory: File,
        packageFile: File,
        migrationDataDirectory: File,
        migrationFilesDirectory: File,
    ): DebugContentProbes = DebugContentProbes(
        bundledContentProbe = BundledContentProbe(
            databaseFactory = catalogDatabaseFactory(packageFile, File(directory, CATALOG_WORK_DIRECTORY)),
        ),
        storageRoundTripProbe = StorageRoundTripProbe(
            preferenceStorage = MemoryDebugShellPreferenceStorage(),
            namesFileStorage = AppFileDebugShellTextFileStorage(directory),
        ),
        legacyMigrationProbe = LegacyMigrationProbe(
            legacyPreferencesFile = LegacyMigrationProbe.legacyPreferencesFile(migrationDataDirectory),
            bookmarkNamesFile = LegacyMigrationProbe.bookmarkNamesFile(migrationFilesDirectory),
            reportFile = LegacyMigrationProbe.reportFile(migrationFilesDirectory),
            applicationId = testDebugShellApplicationMetadata().applicationId,
            atomicRename = JavaAtomicFileRename,
        ),
        contentReferencesProbe = contentReferencesProbe(directory, migrationFilesDirectory),
    )

    private fun firebaseContinuityProbe(
        migrationDataDirectory: File,
        migrationFilesDirectory: File,
    ): FirebaseContinuityProbe = FirebaseContinuityProbe(
        files = FirebaseContinuityProbe.ProbeFiles(
            authStoreFile = File(migrationDataDirectory, "unused-auth-store.xml"),
            installationFile = File(migrationFilesDirectory, "unused-installation.json"),
            reportFile = FirebaseContinuityProbe.reportFile(migrationFilesDirectory),
        ),
        applicationId = testDebugShellApplicationMetadata().applicationId,
        persistenceKey = "fixture-persistence-key",
        atomicRename = JavaAtomicFileRename,
        sdkSnapshotLoader = {
            FirebaseSdkSnapshot(
                authUserUid = null,
                authUserAnonymous = null,
                installationsFid = null,
                sdkError = null,
            )
        },
    )

    private fun writeMigrationFixtures(directory: File): Pair<File, File> {
        val migrationDataDirectory = File(directory, "migration-data")
        val migrationFilesDirectory = File(directory, "migration-files")
        writeFixture(
            LegacyMigrationProbe.legacyPreferencesFile(migrationDataDirectory),
            "maui-shared-preferences.current.xml",
        )
        writeFixture(
            LegacyMigrationProbe.bookmarkNamesFile(migrationFilesDirectory),
            "bookmarked-perek-names.current.json",
        )
        return migrationDataDirectory to migrationFilesDirectory
    }

    private fun contentReferencesProbe(directory: File, migrationFilesDirectory: File): ContentReferencesProbe =
        ContentReferencesProbe(
            filesDirectory = migrationFilesDirectory,
            cacheDirectory = File(directory, "migration-cache"),
            reportFile = ContentReferencesProbe.reportFile(migrationFilesDirectory),
            applicationId = testDebugShellApplicationMetadata().applicationId,
            atomicRename = JavaAtomicFileRename,
            sqliteDatabaseFactory = SqliteDatabaseFactory { file ->
                throw SqliteAccessException("no sqlite content in the shell fixture", Exception(file.name))
            },
        )

    private fun writeFixture(file: File, fixture: String) {
        file.parentFile?.mkdirs()
        file.writeBytes(MigrationFixtureResources.bytes(fixture))
    }
}
