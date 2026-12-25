package com.tanah.daily929.dev.reader.perushim

/** Preloaded compressed chapter plus its catalog metadata for one adjacent perek. */
internal data class PreloadedPerushimData(
    val chapter: PerushNoteChapter?,
    val perushim: List<Perush>,
    val noteProgressUnitsByPerush: Map<Int, List<ReadingProgressUnit>>,
)

/** Bounded adjacent-chapter compressed-data cache behind the generation-gated reader loader. */
internal class PerushimChapterPreloader(
    private val notesService: PerushimNotesService,
    private val catalogService: PerushimCatalogService,
) {
    private val preloadCache = LinkedHashMap<Int, PreloadedPerushimData>()

    /** Loads current or adjacent chapter data, reusing only the bounded preload cache. */
    fun loadChapterData(perekId: Int): PreloadedPerushimData = cached(perekId) ?: loadChapterDataUncached(perekId)

    /** Preloads immediate neighbors while [isCurrent] still belongs to the initiating generation. */
    fun preloadAdjacent(perekId: Int, isCurrent: () -> Boolean) {
        for (adjacent in listOf(perekId - 1, perekId + 1)) {
            if (!isCurrent()) {
                return
            }
            if (adjacent in 1..LAST_PEREK_ID && cached(adjacent) == null) {
                store(adjacent, loadChapterDataUncached(adjacent))
            }
        }
    }

    /** Drops adjacent payloads when availability changes so stale generation data cannot survive reinstall. */
    fun clear() {
        synchronized(preloadCache) { preloadCache.clear() }
    }

    private fun loadChapterDataUncached(perekId: Int): PreloadedPerushimData {
        val chapter = notesService.loadChapter(perekId)
        val perushIds = chapter?.perushIds.orEmpty()
        val metrics = notesService.getPerushMetricsForPerek(perekId)
        val perushim = catalogService.allPerushim()
            .filter { it.id in perushIds }
            .map { it.withReadingMetric(metrics[it.id]) }
        val noteUnits = notesService.getNoteProgressUnitsForPerek(perekId, perushIds)
        return PreloadedPerushimData(chapter, perushim, noteUnits)
    }

    private fun cached(perekId: Int): PreloadedPerushimData? = synchronized(preloadCache) {
        preloadCache[perekId]
    }

    private fun store(perekId: Int, data: PreloadedPerushimData) {
        synchronized(preloadCache) {
            preloadCache[perekId] = data
            while (preloadCache.size > ADJACENT_CACHE_ENTRIES) {
                val eldest = preloadCache.entries.firstOrNull()?.key ?: break
                preloadCache.remove(eldest)
            }
        }
    }

    private companion object {
        private const val LAST_PEREK_ID = 929
        private const val ADJACENT_CACHE_ENTRIES = 3
    }
}
