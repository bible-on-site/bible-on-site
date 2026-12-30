package com.tanah.daily929.dev.moadim

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.DivisionStep
import com.tanah.daily929.dev.shell.divisionNeighbor
import kotlinx.serialization.Serializable

@Serializable
internal data class MoadimCatalogue(val moadim: List<Moed>) {
    fun published() = MoadimCatalogue(
        moadim.filter { it.published && ShellRoute.MoedDetail.isValidSlug(it.slug) }.sortedBy { it.annualOrder },
    )

    fun months(): Map<String, List<Moed>> = published().moadim.groupBy {
        it.hebrewMonth?.takeUnless(String::isBlank) ?: "ללא חודש"
    }

    fun find(slug: String): Moed? = moadim.firstOrNull { it.slug == slug && it.published }

    fun neighbor(slug: String, step: DivisionStep): Moed? = published().moadim.let { ordered ->
        ordered.divisionNeighbor(ordered.indexOfFirst { it.slug == slug }, step)
    }
}

@Serializable
internal data class Moed(
    val id: Int,
    val slug: String,
    val name: String,
    val summary: String? = null,
    val hebrewMonth: String? = null,
    val dateLabel: String? = null,
    val annualOrder: Int,
    val published: Boolean,
    val sections: List<MoedSection>? = null,
    val explicitArticleIds: List<Int>? = null,
    val articles: List<MoedArticleRef>? = null,
) {
    /** Server-resolved range/explicit article union, deduplicated defensively in API order. */
    fun articleIds(): List<Int> = articles.orEmpty().map { it.id }.distinct()
}

@Serializable
internal data class MoedSection(val id: Int, val label: String, val position: Int, val ranges: List<MoedRange>?)

@Serializable
internal data class MoedRange(
    val id: Int,
    val position: Int,
    val perekIdStart: Int,
    val pasukStart: Int,
    val perekIdEnd: Int,
    val pasukEnd: Int,
)

@Serializable
internal data class MoedArticleRef(val id: Int)
