package com.tanah.daily929.dev.search

import java.util.concurrent.BlockingQueue

/**
 * Shared harness of the pipeline orchestration tests — one controllable
 * service fake with inline-completing remote merges, plus the small input
 * builder every case shares.
 */
internal fun pipelineInput(
    phrase: String,
    kinds: Set<SearchKind> = setOf(SearchKind.SCREEN),
    sort: SearchSort = SearchSort.RELEVANCE,
) = SearchInput(
    rawPhrase = phrase,
    enabledKinds = kinds,
    enabledSefarim = setOf(1),
    sort = sort,
    limits = SearchResultLimits(10),
)

/** Runs one pipeline version synchronously, collecting every publication. */
internal fun runPipelineCollecting(
    phrase: String,
    services: PipelineFakeServices,
    kinds: Set<SearchKind> = setOf(SearchKind.SCREEN),
): List<SearchPublication> {
    val publications = mutableListOf<SearchPublication>()
    SearchPipelineCore.run(
        input = pipelineInput(phrase, kinds),
        services = services,
        isCurrent = { true },
        isCancelled = { false },
        publish = { publications += it },
    )
    return publications
}

/** Controllable service fake — inline-completing remote merges and canned local data. */
internal class PipelineFakeServices(
    override val indexEngine: com.tanah.daily929.dev.search.index.SearchIndexEngine? = null,
) : SearchServices {
    override var catalog: com.tanah.daily929.dev.catalog.PerekCatalog? = null
    var online = true
    var packAvailable = true
    var authors = emptyList<SearchAuthorRow>()
    var articleOutcome: RemoteSearchOutcome? = null
    var tanahpediaOutcome: RemoteSearchOutcome? = null
    var articleSearchStarted = false
    var tanahpediaSearchStarted = false
    var articlePhrase: String? = null
    var tanahpediaPhrase: String? = null
    var articleLimit: Int? = null
    var tanahpediaLimit: Int? = null
    var articleCancellationProbe: (() -> Boolean)? = null
    var tanahpediaCancellationProbe: (() -> Boolean)? = null
    var beforeRemoteComplete: () -> Unit = {}
    var completeArticle: (() -> Unit) -> Unit = { complete -> complete() }

    override fun networkProbe(): Boolean = online

    override fun commentaryPackProbe(): Boolean = packAvailable

    override fun authors(): List<SearchAuthorRow> = authors

    override fun commentaryPriorities(): Map<Int, Int> = emptyMap()

    override fun perushName(perushId: Int): String? = null

    override fun startArticleSearch(
        phrase: String,
        limit: Int,
        completions: BlockingQueue<SearchRemoteMerge>,
        isCancelled: () -> Boolean,
    ): SearchRemoteMerge {
        articleSearchStarted = true
        articlePhrase = phrase
        articleLimit = limit
        articleCancellationProbe = isCancelled
        beforeRemoteComplete()
        val merge = InlinePipelineMerge(articleOutcome ?: RemoteSearchOutcome.Hits(emptyList()))
        completeArticle { completions.put(merge) }
        return merge
    }

    override fun startTanahpediaSearch(
        phrase: String,
        limit: Int,
        completions: BlockingQueue<SearchRemoteMerge>,
        isCancelled: () -> Boolean,
    ): SearchRemoteMerge {
        tanahpediaSearchStarted = true
        tanahpediaPhrase = phrase
        tanahpediaLimit = limit
        tanahpediaCancellationProbe = isCancelled
        val merge = InlinePipelineMerge(tanahpediaOutcome ?: RemoteSearchOutcome.Hits(emptyList()))
        completions.put(merge)
        return merge
    }
}

/** An immediately-completed merge — the inline fake. */
internal class InlinePipelineMerge(private val result: RemoteSearchOutcome?) : SearchRemoteMerge {
    override fun outcome(): RemoteSearchOutcome? = result
}
