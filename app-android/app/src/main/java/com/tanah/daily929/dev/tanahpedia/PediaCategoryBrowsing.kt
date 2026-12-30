package com.tanah.daily929.dev.tanahpedia

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.navigation.ShellRoute

internal class PediaCategoryBrowsing(val route: ShellRoute.TanahpediaCategory) {
    private var filter: String? = null
    private var listing = PediaCategoryListing()

    fun forFilter(sub: String?): PediaCategoryListing {
        if (filter != sub) {
            filter = sub
            listing = PediaCategoryListing()
        }
        return listing
    }
}

internal class PediaCategoryTrails {
    private val categories = mutableMapOf<Pair<Int, ShellRoute.TanahpediaCategory>, PediaCategoryBrowsing>()

    fun at(depth: Int, route: ShellRoute.TanahpediaCategory) =
        categories.getOrPut(depth to route) { PediaCategoryBrowsing(route) }

    fun retain(stack: List<ShellRoute>) {
        categories.keys.removeAll { (depth, route) -> stack.getOrNull(depth - 1) != route }
    }
}

internal class PediaCategoryListing {
    var pagination by mutableStateOf(PediaPagination())
        private set
    var load by mutableStateOf<PediaLoad<Unit>>(PediaLoad.Loading)

    suspend fun fetch(page: suspend (Int) -> List<PediaEntity>) {
        load = when (val result = loadPedia { page(pagination.offset) }) {
            is PediaLoad.Ready -> {
                pagination = pagination.append(result.value)
                PediaLoad.Ready(Unit)
            }
            else -> PediaLoad.Failed
        }
    }
}

internal data class PediaPagination(
    val rows: List<PediaEntity> = emptyList(),
    val offset: Int = 0,
    val hasMore: Boolean = true,
) {
    fun append(next: List<PediaEntity>) = PediaPagination(
        mergePediaPage(rows, next), offset + next.size, next.size == TanahpediaRepository.PAGE_SIZE,
    )
}
