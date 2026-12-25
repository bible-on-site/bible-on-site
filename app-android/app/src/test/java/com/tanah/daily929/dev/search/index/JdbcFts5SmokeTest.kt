package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.content.withTemporaryDirectory
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Probes the host JDBC SQLite build for the FTS5 capabilities the engine depends on. */
internal class JdbcFts5SmokeTest {
    /** Verifies fts5 external-content tables, fts5vocab, bm25 and parameterized ATTACH all work. */
    @Test
    fun jdbcSqliteSupportsTheSearchIndexFeatureSet() = withTemporaryDirectory { directory ->
        val connection = JdbcSearchIndexConnection.Factory.open(File(directory, "probe.sqlite").absolutePath)
        connection.execute("CREATE TABLE docs (rowid INTEGER PRIMARY KEY, Text TEXT)")
        connection.execute("CREATE VIRTUAL TABLE verses USING fts5(Text, content='docs', content_rowid='rowid')")
        connection.execute("INSERT INTO docs VALUES (1, 'שלום עולם')")
        connection.execute("INSERT INTO verses (rowid, Text) VALUES (1, 'שלום עולם')")
        connection.execute("CREATE VIRTUAL TABLE verses_vocab USING fts5vocab(verses, 'row')")
        val hits = connection.queryRows("SELECT rowid FROM verses WHERE verses MATCH ?", listOf("\"שלום\""))
        assertEquals(1, hits.size)
        val vocab = connection.queryRows("SELECT term FROM verses_vocab")
        assertTrue(vocab.isNotEmpty())
        val ranked = connection.queryRows(
            "SELECT bm25(verses) AS rank FROM verses WHERE verses MATCH ?",
            listOf("\"שלום\""),
        )
        assertEquals(1, ranked.size)

        val staged = File(directory, "staged.sqlite").absolutePath
        val stagedConnection = JdbcSearchIndexConnection.Factory.open(staged)
        stagedConnection.execute("CREATE TABLE marker (id INTEGER)")
        stagedConnection.close()
        connection.execute("ATTACH DATABASE ? AS staged", listOf(staged))
        val attached = connection.queryRows("SELECT COUNT(*) AS c FROM staged.marker")
        assertEquals(1, attached.size)
        connection.execute("DETACH DATABASE staged")
        connection.close()
    }
}
