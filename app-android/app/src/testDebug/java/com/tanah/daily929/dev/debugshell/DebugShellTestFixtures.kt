package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.config.AppBuildConfiguration
import com.tanah.daily929.dev.config.AppDeviceKind
import com.tanah.daily929.dev.config.LayeredAppConfiguration
import com.tanah.daily929.dev.content.BundledContentDatabase
import com.tanah.daily929.dev.content.BundledContentPlatformEdges
import com.tanah.daily929.dev.content.JavaAtomicFileRename
import com.tanah.daily929.dev.content.JdbcSqliteDatabase
import com.tanah.daily929.dev.content.PackagedBinarySource
import com.tanah.daily929.dev.content.createSqliteDatabase
import java.io.File

internal const val SYNTHETIC_KEY_ID = "shell-fixture"
internal const val STARTER_REVISION_RESPONSE = """{"data":{"starterRevision":"fixture-revision"}}"""

private const val CONTENT_SOURCE_VERSION = "0.1+100000"
private const val APPLICATION_ID = "com.tanah.daily929.dev"
private const val DEBUG_BUILD_TYPE = "debug"
private const val VERSION_NAME = "0.1"
private const val VERSION_CODE = 100000
private const val GENERATED_FIXTURE_PART = "fixture"
private const val GENERATED_FIXTURE_REPETITIONS = 5
private const val CATALOG_SCHEMA_FILE = "perushim_catalog_structure.sql"

private val FIXTURE_CATALOG_STATEMENTS = listOf(
    "INSERT INTO _metadata (key, value) VALUES ('build_timestamp', '1700000000')",
    "INSERT INTO parshan (id, name, birth_year, has_pic) VALUES (1, 'רשי', NULL, 0)",
    "INSERT INTO perush (id, name, parshan_id, comp_date, pub_date, priority) " +
        "VALUES (1, 'תרגום', 1, NULL, NULL, 0)",
)

internal class MemoryDebugShellPreferenceStorage : DebugShellPreferenceStorage {
    private var value: String? = null

    override fun writeRoundTripValue(value: String) {
        this.value = value
    }

    override fun readRoundTripValue(): String? = value

    override fun clearRoundTripValue() {
        value = null
    }
}

internal fun testDebugShellApplicationMetadata(): DebugShellApplicationMetadata = DebugShellApplicationMetadata(
    applicationId = APPLICATION_ID,
    buildType = DEBUG_BUILD_TYPE,
    versionName = VERSION_NAME,
    versionCode = VERSION_CODE,
)

internal fun testLayeredConfiguration(
    packagedValues: Map<String, String> = emptyMap(),
    environment: (String) -> String? = { null },
): LayeredAppConfiguration = LayeredAppConfiguration(
    buildConfiguration = AppBuildConfiguration.DEBUG,
    deviceKind = AppDeviceKind.VIRTUAL,
    packagedValueReader = packagedValues::get,
    environment = environment,
)

internal fun syntheticSigningCredential(): String {
    val generatedKeyMaterial = buildString {
        repeat(GENERATED_FIXTURE_REPETITIONS) {
            append(GENERATED_FIXTURE_PART)
        }
    }
    return "$SYNTHETIC_KEY_ID:$generatedKeyMaterial"
}

internal fun createCatalogFixture(packageFile: File) {
    createSqliteDatabase(packageFile, CATALOG_SCHEMA_FILE, FIXTURE_CATALOG_STATEMENTS)
}

internal fun catalogDatabaseFactory(
    packageFile: File,
    workingDirectory: File,
): DebugContentDatabaseFactory = catalogDatabaseFactory(
    packagedSource = FilePackagedBinarySource(packageFile),
    workingDirectory = workingDirectory,
)

internal fun catalogDatabaseFactory(
    packagedSource: PackagedBinarySource,
    workingDirectory: File,
): DebugContentDatabaseFactory = DebugContentDatabaseFactory { contract ->
    BundledContentDatabase(
        contract = contract,
        packagedSource = packagedSource,
        databaseFactory = JdbcSqliteDatabase.Factory,
        sourceVersion = CONTENT_SOURCE_VERSION,
        workingDirectory = workingDirectory,
        platformEdges = BundledContentPlatformEdges(atomicRename = JavaAtomicFileRename),
    )
}

private class FilePackagedBinarySource(
    private val file: File,
) : PackagedBinarySource {
    override fun open() = file.inputStream()
}
