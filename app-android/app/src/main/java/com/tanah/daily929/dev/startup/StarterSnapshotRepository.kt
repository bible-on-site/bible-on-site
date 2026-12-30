package com.tanah.daily929.dev.startup

import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.content.AtomicTextFile
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.GraphQLJson
import com.tanah.daily929.dev.network.GraphQLOperationException
import java.io.File
import java.io.IOException
import java.util.concurrent.Executor
import kotlinx.serialization.json.JsonObject

internal class StarterSnapshotRepository(
    private val background: Executor,
    private val getRevision: () -> String?,
    private val getStarter: () -> GetStarterOperation.StarterSnapshot,
    private val persist: (GetStarterOperation.StarterSnapshot) -> Unit,
    private val onRefresh: (GetStarterOperation.StarterSnapshot) -> Unit,
) {
    private val listeners = mutableListOf<(StarterSnapshotCache.StarterSnapshot?) -> Unit>()
    private var refreshing = false

    fun refresh(
        cached: StarterSnapshotCache.StarterSnapshot?,
        completed: (StarterSnapshotCache.StarterSnapshot?) -> Unit,
    ) {
        synchronized(this) {
            listeners.add(completed)
            if (refreshing) return
            refreshing = true
        }
        background.execute {
            val snapshot = load(cached)
            val callbacks = synchronized(this) {
                refreshing = false
                listeners.toList().also { listeners.clear() }
            }
            callbacks.forEach { it(snapshot) }
        }
    }

    private fun load(cached: StarterSnapshotCache.StarterSnapshot?): StarterSnapshotCache.StarterSnapshot? {
        val revision = cached?.content?.revision
        if (revision != null) {
            val probedRevision = fetchOrNull(getRevision)
            if (probedRevision == revision && cached.currentGeneration) return cached
        }
        return fetchOrNull {
            val snapshot = getStarter()
            persist(snapshot)
            onRefresh(snapshot)
            StarterSnapshotCache.StarterSnapshot(
                perekArticlesCounters = snapshot.perekArticlesCounters,
                content = snapshot,
                currentGeneration = true,
                authors = snapshot.authors.map { author ->
                    StarterSnapshotCache.CachedAuthor(author.id, author.name, author.details)
                },
            )
        }
    }

    private fun <T> fetchOrNull(fetch: () -> T): T? = try {
        fetch()
    } catch (_: IOException) {
        null
    } catch (_: GraphQLOperationException) {
        null
    }

    companion object {
        /** Persists [snapshot] through the platform atomic-replacement edge supplied by the caller. */
        fun persist(
            directory: File,
            snapshot: GetStarterOperation.StarterSnapshot,
            atomicRename: AtomicFileRename,
        ) {
            val target = File(directory, StarterSnapshotCache.CACHE_FILE_NAME)
            val serializer = GetStarterOperation.StarterSnapshot.serializer()
            val json = GraphQLJson.format.encodeToJsonElement(serializer, snapshot)
            AtomicTextFile.write(target, JsonObject(mapOf("starter" to json)).toString(), atomicRename)
        }
    }
}
