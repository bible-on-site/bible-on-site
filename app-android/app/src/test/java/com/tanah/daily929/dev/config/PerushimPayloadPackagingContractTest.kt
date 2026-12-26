package com.tanah.daily929.dev.config

import com.tanah.daily929.dev.content.repositoryFile
import com.tanah.daily929.dev.reader.perushim.PerushimNotesService
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Packaging contract of the offline notes payload. AGP's asset merge silently
 * decompresses literal `.gz` assets and strips that suffix, so the runtime asset
 * name and generated copy must stay aligned on a suffix the merge preserves.
 */
class PerushimPayloadPackagingContractTest {

    /** The runtime and build-script asset names both use the merge-stable `.gzip` payload. */
    @Test
    fun `offline payload asset name survives AGP asset merge`() {
        assertFalse(PerushimNotesService.NOTES_PAYLOAD_ASSET_NAME.endsWith(".gz"))
        assertTrue(PerushimNotesService.NOTES_PAYLOAD_ASSET_NAME.endsWith(".gzip"))

        val buildScript = repositoryFile("app-android/app/build.gradle.kts").readText()
        val packagedNameDeclaration =
            "perushimPayloadPackagedAssetName = \"${PerushimNotesService.NOTES_PAYLOAD_ASSET_NAME}\""
        assertTrue(
            "Build packaging must generate the exact runtime asset name",
            buildScript.contains(packagedNameDeclaration),
        )
        assertTrue(
            "The generated copy must rename the shared .gz payload instead of packaging that suffix directly",
            buildScript.contains("rename(perushimPayloadSource.asFile.name, perushimPayloadPackagedAssetName)"),
        )
        assertTrue(
            "Already-compressed payload bytes must not be deflated a second time",
            buildScript.contains("noCompress.add(\"gzip\")"),
        )
    }
}
