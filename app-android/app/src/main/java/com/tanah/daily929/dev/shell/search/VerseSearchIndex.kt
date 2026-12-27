package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.reader.perushim.SearchText
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.ensureActive

internal typealias ReadVerseChapters = (List<Int>, (List<Pasuk>) -> Unit) -> Unit

internal fun SearchConnection.ensureVerseIndex(
    fingerprint: String,
    context: CoroutineContext,
    catalog: PerekCatalog,
    readChapters: ReadVerseChapters,
) {
    execute("CREATE TABLE IF NOT EXISTS search_metadata (name TEXT PRIMARY KEY, fingerprint TEXT)")
    if (fingerprint(SearchTable.VERSES) == fingerprint) return
    execute("BEGIN IMMEDIATE")
    var committed = false
    try {
        recreateVerseTables()
        fillVerseIndex(context, catalog, readChapters)
        execute("CREATE VIRTUAL TABLE verses_vocab USING fts5vocab(verses, 'row')")
        execute("INSERT INTO verses(verses) VALUES ('optimize')")
        execute("INSERT OR REPLACE INTO search_metadata VALUES ('verses', ?)", fingerprint)
        execute("COMMIT")
        committed = true
    } finally {
        if (!committed) execute("ROLLBACK")
    }
}

internal fun SearchConnection.fingerprint(table: SearchTable): String? =
    rows("SELECT fingerprint FROM search_metadata WHERE name = ?", listOf(table.sql)) { it.getText(0) }.firstOrNull()

private fun SearchConnection.recreateVerseTables() {
    execute("DROP TABLE IF EXISTS verses_vocab")
    execute("DROP TABLE IF EXISTS verses")
    execute("DROP TABLE IF EXISTS verses_documents")
    execute(
        "CREATE TABLE verses_documents (rowid INTEGER PRIMARY KEY, Text TEXT, " +
            "PerekId INTEGER, PasukNum INTEGER, PerushId INTEGER, SeferId INTEGER)",
    )
    execute("CREATE VIRTUAL TABLE verses USING fts5(Text, content='verses_documents', content_rowid='rowid')")
}

private fun SearchConnection.fillVerseIndex(
    context: CoroutineContext,
    catalog: PerekCatalog,
    readChapters: ReadVerseChapters,
) {
    prepare("INSERT INTO verses_documents VALUES (?, ?, ?, ?, 0, ?)").use { documents ->
        prepare("INSERT INTO verses(rowid, Text) VALUES (?, ?)").use { fts ->
            var id = 0L
            readChapters(catalog.perakim.keys.sorted()) { chapter ->
                context.ensureActive()
                for (pasuk in chapter) {
                    val sefer = catalog.getPerek(pasuk.perekId)?.seferId ?: continue
                    for (text in pasuk.searchVariants()) {
                        id++
                        documents.bind(
                            listOf(
                                id.toString(),
                                text,
                                pasuk.perekId.toString(),
                                pasuk.pasukNum.toString(),
                                sefer.toString(),
                            ),
                        )
                        documents.step()
                        documents.reset()
                        fts.bind(listOf(id.toString(), text))
                        fts.step()
                        fts.reset()
                    }
                }
            }
        }
    }
}

private fun Pasuk.searchVariants(): List<String> {
    val hasVariants = segments.any { it.type == PasukSegment.Type.KTIV || it.isQriDifferentThanKtiv }
    return if (hasVariants) {
        listOf(variantText { !it.isQriDifferentThanKtiv }, variantText { it.type != PasukSegment.Type.KTIV })
            .filter(String::isNotEmpty).distinct()
    } else {
        listOf(SearchText.normalize(text)).filter(String::isNotEmpty)
    }
}

private fun Pasuk.variantText(include: (PasukSegment) -> Boolean): String = SearchText.normalize(buildString {
    for (segment in segments) {
        if (include(segment)) PesukimLoader.appendSegmentText(this, segment.type, segment.value)
    }
})
