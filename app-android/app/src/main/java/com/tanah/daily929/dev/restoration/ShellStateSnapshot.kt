package com.tanah.daily929.dev.restoration

import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellRoute

/**
 * Versioned serialization of the shell navigation stack for Android process
 * death and recreation. The contract mirrors the cross-platform restoration
 * discipline: a versioned schema with bounded depth, validated targets, and
 * atomic discard — corrupt or semantically invalid snapshots restore nothing
 * rather than partially applying.
 */
object ShellStateSnapshot {
    /** Current snapshot schema version — bump when the shape changes; mismatch discards. */
    const val SCHEMA_VERSION = 1

    /** Deepest restorable stack — the reference never grows unbounded either. */
    const val MAX_DEPTH = 16

    private const val ENTRY_SEPARATOR = ";"
    private const val FIELD_SEPARATOR = ","
    private const val VERSION_PREFIX = "v$SCHEMA_VERSION$ENTRY_SEPARATOR"

    /**
     * Serializes the stack (root first). The home root is implicit and not
     * written — restoration always rebuilds it, so a snapshot of the bare
     * root is the empty payload.
     */
    fun serialize(stack: List<ShellRoute>): String {
        val entries = stack.filter { it !is ShellRoute.Home }.map { route ->
            when (route) {
                is ShellRoute.Home -> error("home is filtered above")
                is ShellRoute.HomeSearch -> route.routeName
                is ShellRoute.Scaffold -> route.routeName
                is ShellRoute.PerekReader -> buildList {
                    add(route.routeName)
                    add(route.perekId?.toString().orEmpty())
                    add(route.pasukNumber?.toString().orEmpty())
                    add(route.articleId?.toString().orEmpty())
                }.joinToString(FIELD_SEPARATOR)
            }
        }
        return VERSION_PREFIX + entries.joinToString(ENTRY_SEPARATOR)
    }

    /**
     * Validates and restores a snapshot. Returns null — discarding the whole
     * snapshot atomically — for a version mismatch, over-deep stacks, unknown
     * routes, or out-of-range reader parameters.
     */
    fun deserialize(payload: String?): List<ShellRoute>? {
        val body = payload
            ?.takeIf { it.startsWith(VERSION_PREFIX) }
            ?.removePrefix(VERSION_PREFIX)
        return body?.let { deserializeEntries(it) }
    }

    private fun deserializeEntries(body: String): List<ShellRoute>? = when {
        body.isEmpty() -> emptyList()
        else -> {
            val entries = body.split(ENTRY_SEPARATOR)
            entries.takeIf { it.size <= MAX_DEPTH }?.let { parseAll(it) }
        }
    }

    /** Parses every entry, discarding the whole snapshot atomically when any one is invalid. */
    private fun parseAll(entries: List<String>): List<ShellRoute>? {
        val routes = entries.map { parseEntry(it) }
        return if (routes.any { it == null }) null else routes.filterNotNull()
    }

    private fun parseEntry(entry: String): ShellRoute? {
        val scaffold = ShellRoute.ScaffoldDestination.entries.firstOrNull { it.routeName == entry }
        return when {
            entry == ShellRoute.HomeSearch.routeName -> ShellRoute.HomeSearch
            scaffold != null -> ShellRoute.Scaffold(scaffold)
            else -> parseReaderEntry(entry)
        }
    }

    private fun parseReaderEntry(entry: String): ShellRoute? {
        val fields = entry.split(FIELD_SEPARATOR)
        val kind = fields.takeIf { it.size == READER_FIELD_COUNT }
            ?.let { parts -> ShellRoute.PerekReader.Kind.entries.firstOrNull { it.routeName == parts[0] } }
        return kind?.let { buildReaderRoute(it, fields) }
    }

    private fun buildReaderRoute(kind: ShellRoute.PerekReader.Kind, fields: List<String>): ShellRoute? {
        val perekId = fields[1].toIntOrNull()
        val pasuk = fields[2].toIntOrNull()
        val article = fields[3].toIntOrNull()
        val validPerek = perekId == null || perekId in 1..AppLink.LAST_PEREK_ID
        val validPasuk = pasuk == null || pasuk >= 1
        val validArticle = article == null || article >= 1
        return if (validPerek && validPasuk && validArticle) {
            ShellRoute.PerekReader(kind, perekId, pasuk, article)
        } else {
            null
        }
    }

    private const val READER_FIELD_COUNT = 4
}
