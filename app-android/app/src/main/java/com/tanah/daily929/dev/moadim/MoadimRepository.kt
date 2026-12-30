package com.tanah.daily929.dev.moadim

import android.content.Context
import com.tanah.daily929.dev.composition.AndroidReaderGraphQLFactory
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.network.GraphQLOperationException
import com.tanah.daily929.dev.network.ReaderGraphQLService
import java.io.IOException

internal data class MoadimState<T>(
    val content: T? = null,
    val loading: Boolean = false,
    val failed: Boolean = false,
)

internal class MoadimRepository(
    private val cache: MoadimCache,
    private val fetchCatalogue: () -> MoadimCatalogue,
    private val fetchMoed: (String) -> Moed?,
) {
    private var catalogue: MoadimCatalogue? = null

    @Synchronized
    fun cachedCatalogue(): MoadimCatalogue? {
        val snapshot = catalogue ?: cache.read()?.published()
        catalogue = snapshot
        return snapshot
    }

    @Synchronized
    fun refreshCatalogue(): MoadimState<MoadimCatalogue> = refresh(::cachedCatalogue) {
        fetchCatalogue().published().also(::replace)
    }

    @Synchronized
    fun refreshMoed(slug: String): MoadimState<Moed> = refresh({ cachedCatalogue()?.find(slug) }) {
        val fresh = fetchMoed(slug)?.takeIf { it.published && it.slug == slug }
        val others = cachedCatalogue()?.moadim.orEmpty().filterNot { it.slug == slug || it.id == fresh?.id }
        replace(MoadimCatalogue(others + listOfNotNull(fresh)).published())
        fresh
    }

    private fun replace(snapshot: MoadimCatalogue) {
        cache.write(snapshot)
        catalogue = snapshot
    }

    private inline fun <T> refresh(cached: () -> T?, fetch: () -> T?): MoadimState<T> = try {
        MoadimState(content = fetch())
    } catch (_: IOException) {
        MoadimState(content = cached(), failed = true)
    } catch (_: GraphQLOperationException) {
        MoadimState(content = cached(), failed = true)
    } catch (_: IllegalArgumentException) {
        MoadimState(content = cached(), failed = true)
    }

    companion object {
        @Volatile
        var serviceOverride: ReaderGraphQLService? = null
    }
}

internal fun createMoadimRepository(context: Context): MoadimRepository {
    val app = context.applicationContext
    val serviceOverride = MoadimRepository.serviceOverride
    val api by lazy { MoadimGraphQL(serviceOverride ?: AndroidReaderGraphQLFactory.create(app)) }
    return MoadimRepository(
        MoadimCache(app.filesDir, AndroidAtomicFileRename),
        { api.getMoadim() },
        { api.getMoed(it) },
    )
}
