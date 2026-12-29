package com.tanah.daily929.dev

import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationStore

/** Deterministic metadata of [count] fixture illustrations for בראשית יא. */
internal fun perekIllustrationFixture(
    count: Int,
    keyPrefix: String = FIXTURE_NAMESPACE,
): List<GetStarterOperation.PerekIllustration> =
    (1..count).map { number ->
        val key = "$keyPrefix/illustration-$number.webp"
        GetStarterOperation.PerekIllustration(
            id = number,
            perekId = 11,
            sortOrder = number,
            altText = "איור בדיקה $number",
            caption = "איור בדיקה $number",
            captionMarkdown = "**איור** בדיקה $number",
            description = null,
            credit = "בדיקה",
            variants = listOf(
                GetStarterOperation.PerekIllustrationVariant("display", "webp", 800, 450, key, bytes = null),
            ),
        )
    }

/** Empties process-wide fixture metadata before and after store-owning instrumentation tests. */
internal fun resetPerekIllustrationStore() {
    PerekIllustrationStore.publish(perekIllustrationStarterSnapshot(emptyList()))
}

/** Publishes fixture metadata in the same starter shape production startup uses. */
internal fun publishPerekIllustrationFixture(count: Int, keyPrefix: String = FIXTURE_NAMESPACE) {
    PerekIllustrationStore.publish(
        perekIllustrationStarterSnapshot(perekIllustrationFixture(count, keyPrefix)),
    )
}

private const val FIXTURE_NAMESPACE = "android-test"

private fun perekIllustrationStarterSnapshot(illustrations: List<GetStarterOperation.PerekIllustration>) =
    GetStarterOperation.StarterSnapshot(
        revision = FIXTURE_NAMESPACE,
        authors = emptyList(),
        articles = emptyList(),
        perekArticlesCounters = emptyList(),
        articleHebrewDateOverrides = emptyList(),
        perekIllustrations = illustrations,
    )
