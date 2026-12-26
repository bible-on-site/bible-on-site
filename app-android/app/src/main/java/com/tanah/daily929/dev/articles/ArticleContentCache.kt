package com.tanah.daily929.dev.articles

import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteException
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.network.ArticleByIdOperation.ArticleDetail
import com.tanah.daily929.dev.network.GraphQLJson
import com.tanah.daily929.dev.network.ReaderReadingMetric
import com.tanah.daily929.dev.network.ReaderReadingProgressUnit
import java.io.File
import kotlinx.serialization.Serializable

internal class ArticleContentCache(private val store: Store) {
    data class Row(val revision: Int, val payload: String)

    interface Store {
        fun get(id: Int): Row?
        fun put(id: Int, row: Row)
        fun delete(id: Int)
        fun revisions(): Map<Int, Int>
    }

    @Synchronized
    fun read(id: Int, expected: Int?): ArticleDetail? = safely {
        val row = if (expected == null) null else store.get(id)
        row?.let {
            val detail = if (it.revision == expected) decode(it.payload)?.detail(id, it.revision) else null
            if (detail != null) detail else {
                store.delete(id)
                null
            }
        }
    }

    @Synchronized
    fun write(detail: ArticleDetail, expected: Int?) {
        val revision = detail.revision ?: return
        if (expected == null || expected == revision) safely {
            val payload = CachedArticlePayload(
                detail.abstract, detail.articleContent, detail.authorId, detail.perekId,
                detail.priority, detail.name, detail.readingMetric, detail.progressUnits,
            )
            val json = GraphQLJson.format.encodeToString(CachedArticlePayload.serializer(), payload)
            store.put(detail.id, Row(revision, json))
        }
    }

    @Synchronized
    fun prune(expected: Map<Int, Int?>) {
        safely {
            store.revisions().forEach { (id, revision) ->
                if (!expected.containsKey(id) || expected[id]?.let { it != revision } == true) store.delete(id)
            }
        }
    }

    private fun decode(payload: String): CachedArticlePayload? = try {
        GraphQLJson.format.decodeFromString(CachedArticlePayload.serializer(), payload)
            .takeIf { it.perekId in 1..AppLink.LAST_PEREK_ID && it.authorId > 0 }
    } catch (_: IllegalArgumentException) {
        null
    }

    private fun <T> safely(operation: () -> T): T? = try {
        operation()
    } catch (_: SQLiteException) {
        null
    }
}

@Serializable
private data class CachedArticlePayload(
    val abstract: String?,
    val articleContent: String?,
    val authorId: Int,
    val perekId: Int,
    val priority: Int?,
    val name: String,
    val readingMetric: ReaderReadingMetric?,
    val progressUnits: List<ReaderReadingProgressUnit> = emptyList(),
) {
    fun detail(id: Int, revision: Int) = ArticleDetail(
        id, perekId, authorId, abstract, articleContent, name, priority ?: 0, revision, readingMetric, progressUnits,
    )
}

internal class SqliteArticleContentStore(directory: File) : ArticleContentCache.Store {
    private val file = File(directory, "article-content-cache.sqlite")

    override fun get(id: Int): ArticleContentCache.Row? = database { db ->
        db.rawQuery("SELECT revision, payload FROM article_content_cache WHERE article_id = ?", arrayOf(id.toString()))
            .use { if (it.moveToFirst()) ArticleContentCache.Row(it.getInt(0), it.getString(1)) else null }
    }

    override fun put(id: Int, row: ArticleContentCache.Row) = database { db ->
        db.execSQL(
            "INSERT OR REPLACE INTO article_content_cache VALUES (?, ?, ?)",
            arrayOf<Any>(id, row.revision, row.payload),
        )
    }

    override fun delete(id: Int) = database { db ->
        db.execSQL("DELETE FROM article_content_cache WHERE article_id = ?", arrayOf(id))
    }

    override fun revisions(): Map<Int, Int> = database { db ->
        db.rawQuery("SELECT article_id, revision FROM article_content_cache", null).use {
            buildMap { while (it.moveToNext()) put(it.getInt(0), it.getInt(1)) }
        }
    }

    private fun <T> database(action: (SQLiteDatabase) -> T): T = SQLiteDatabase.openOrCreateDatabase(file, null).use {
        it.execSQL("CREATE TABLE IF NOT EXISTS article_content_cache (article_id INTEGER PRIMARY KEY, " +
            "revision INTEGER NOT NULL, payload TEXT NOT NULL)")
        action(it)
    }
}
