package com.tanah.daily929.dev.reader.perushim

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Result of validating one notes payload against the installed catalog generation. */
data class PerushimNotesCompatibility(
    /** Whether the payload may be trusted for user-visible attribution. */
    val compatible: Boolean,
    /** Diagnostic status string, matching the reference's internal validation vocabulary. */
    val status: String,
    /** Whether the failure proves the whole pack generation defective rather than local bytes ambiguous. */
    val generationDefect: Boolean,
)

/** Pure notes/catalog compatibility policy — snapshot first, legacy build timestamp second. */
object PerushimNotesCompatibilityValidator {
    /** Validates schema and attribution metadata of one opened notes database. */
    fun validate(
        metadata: Map<String, String>,
        catalogPerushim: List<Perush>?,
        catalogBuildTimestamp: Long?,
    ): PerushimNotesCompatibility {
        val schemaVersion = metadata["schema_version"]
        val snapshot = metadata["perush_catalog"]
        return when {
            schemaVersion != PerushNoteBlobCodec.SCHEMA_VERSION -> PerushimNotesCompatibility(
                compatible = false,
                status = schemaStatus(schemaVersion),
                generationDefect = true,
            )
            catalogPerushim == null -> PerushimNotesCompatibility(
                compatible = true,
                status = "Catalog unavailable; attribution cannot be checked",
                generationDefect = false,
            )
            snapshot != null -> validateSnapshot(snapshot, catalogPerushim)
            else -> validateLegacyTimestamp(metadata["build_timestamp"], catalogBuildTimestamp)
        }
    }

    private fun schemaStatus(schemaVersion: String?): String = if (schemaVersion == null) {
        "Legacy notes schema (no schema_version); a v2 pack is required"
    } else {
        "Unsupported notes schema version $schemaVersion (requires ${PerushNoteBlobCodec.SCHEMA_VERSION})"
    }

    private fun validateSnapshot(snapshot: String, catalogPerushim: List<Perush>): PerushimNotesCompatibility {
        val expected = parseSnapshot(snapshot)
        val compatible = expected != null && expected.size == catalogPerushim.size && catalogPerushim.all { perush ->
            expected[perush.id] == perush.name
        }
        val status = if (compatible) {
            "Compatible catalog mapping (${catalogPerushim.size} entries)"
        } else {
            "Catalog mapping mismatch (notes=${expected?.size ?: 0}, catalog=${catalogPerushim.size})"
        }
        return PerushimNotesCompatibility(compatible, status, generationDefect = true)
    }

    private fun validateLegacyTimestamp(notesValue: String?, catalogTimestamp: Long?): PerushimNotesCompatibility {
        val notesTimestamp = notesValue?.toLongOrNull() ?: 0L
        val compatible = notesTimestamp > 0 && notesTimestamp == catalogTimestamp
        val status = if (compatible) {
            "Compatible legacy build ($notesTimestamp)"
        } else {
            "Legacy build mismatch (notes=$notesTimestamp, catalog=${catalogTimestamp ?: 0}); matching notes pack required"
        }
        return PerushimNotesCompatibility(compatible, status, generationDefect = true)
    }

    private fun parseSnapshot(snapshot: String): Map<Int, String>? = runCatching {
        Json.parseToJsonElement(snapshot).jsonObject.entries.mapNotNull { (key, value) ->
            val id = key.toIntOrNull() ?: value.jsonPrimitive.intOrNull
            val name = value.jsonPrimitive.content.takeIf { it.isNotEmpty() }
            if (id != null && name != null) id to name else null
        }.toMap()
    }.getOrNull()
}
