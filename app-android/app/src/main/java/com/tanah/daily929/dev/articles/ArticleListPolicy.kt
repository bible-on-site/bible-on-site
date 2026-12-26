package com.tanah.daily929.dev.articles

import com.tanah.daily929.dev.network.GetStarterOperation

internal object ArticleListPolicy {
    data class LearningDate(val month: Int, val day: Int, val scheduledPerek: Int)
    data class Group(
        val perekId: Int?,
        val articles: List<GetStarterOperation.StarterArticle>,
        val further: Boolean = false,
    )

    private val order = compareBy<GetStarterOperation.StarterArticle>({ it.priority }, { it.name }, { it.id })

    fun rows(
        snapshot: GetStarterOperation.StarterSnapshot,
        perekId: Int?,
        authorId: Int?,
        dates: List<LearningDate> = emptyList(),
    ): List<GetStarterOperation.StarterArticle> {
        val overrideId = dates.firstNotNullOfOrNull { date ->
            if (date.scheduledPerek != perekId || authorId != null) null else {
                snapshot.articleHebrewDateOverrides.firstOrNull {
                    it.hebrewMonth == date.month && it.hebrewDay == date.day
                }?.articleId
            }
        }
        return snapshot.articles.filter {
            if (overrideId != null) it.id == overrideId else {
                (perekId == null || it.perekId == perekId) && (authorId == null || it.authorId == authorId)
            }
        }.sortedWith(order)
    }

    fun grouped(rows: List<GetStarterOperation.StarterArticle>): Map<Int, List<GetStarterOperation.StarterArticle>> =
        rows.groupBy { it.perekId }

    fun groups(
        snapshot: GetStarterOperation.StarterSnapshot,
        perekId: Int?,
        authorId: Int?,
        dates: List<LearningDate>,
    ): List<Group> {
        val primary = rows(snapshot, perekId, authorId, dates)
        if (perekId == null || authorId != null) {
            return grouped(primary).map { (perek, articles) -> Group(perek, articles) }
        }
        val primaryIds = primary.mapTo(mutableSetOf()) { it.id }
        val further = snapshot.articles.filter { article ->
            article.perekId != perekId && article.id !in primaryIds && article.coverageVerified &&
                article.coveringSources.any { it.perekId == perekId }
        }.sortedWith(order)
        return listOf(Group(null, primary), Group(null, further, further = true)).filter { it.articles.isNotEmpty() }
    }
}
