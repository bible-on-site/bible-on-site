package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.os.Handler
import com.tanah.daily929.dev.calendar.HebrewDateFormatting
import com.tanah.daily929.dev.calendar.LearningDateResolver
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.content.SqliteDatabase
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.reader.data.ReadingMetricsLoader
import com.tanah.daily929.dev.reader.progress.ReadingProgressUnit
import java.util.concurrent.ExecutorService

/**
 * The reader's loading pipeline — generation-gated perek reads over the
 * bundled SQLite with adjacent preload. Extracted from the controller so
 * each collaborator carries one responsibility: this class owns the database
 * lifetime, the load-state map, and the stale-suppression generation exactly
 * like the reference `LoadGate`; the controller owns session state and
 * display inputs.
 */
class PerekLoadPipeline(
    context: Context,
    private val handler: Handler,
    private val background: ExecutorService,
    private val publish: (Int, PerekReaderController.LoadState) -> Unit,
) {
    private val appContext = context.applicationContext
    private var database: SqliteDatabase? = null
    private var databaseFailed = false
    private var generation = 0
    private val loadStates = mutableMapOf<Int, PerekReaderController.LoadState>()

    /** The current load state of a perek. */
    fun loadState(perekId: Int): PerekReaderController.LoadState =
        loadStates[perekId] ?: PerekReaderController.LoadState.Idle

    /** Starts the load of [perekId] unless a fresher state already exists. */
    fun startLoad(perekId: Int) {
        if (loadStates[perekId] is PerekReaderController.LoadState.Loaded) {
            return
        }
        val attemptGeneration = ++generation
        publishState(perekId, PerekReaderController.LoadState.Loading)
        background.execute {
            val result = runCatching { loadPayload(perekId) }
            handler.post {
                // Stale suppression: a superseded load never publishes.
                if (attemptGeneration != generation) {
                    return@post
                }
                result.fold(
                    onSuccess = { payload ->
                        publishState(perekId, PerekReaderController.LoadState.Loaded(payload))
                    },
                    onFailure = { error ->
                        publishState(
                            perekId,
                            PerekReaderController.LoadState.Failed(error.message ?: LOAD_ERROR_FALLBACK),
                        )
                    },
                )
            }
        }
        preloadAdjacent(perekId)
    }

    /** Adjacent-perek preload — background reads that never block swiping. */
    private fun preloadAdjacent(perekId: Int) {
        for (adjacent in listOf(perekId - 1, perekId + 1)) {
            val state = loadStates[adjacent]
            if (adjacent in 1..929 && state !is PerekReaderController.LoadState.Loaded &&
                state !is PerekReaderController.LoadState.Loading
            ) {
                loadStates[adjacent] = PerekReaderController.LoadState.Loading
                background.execute {
                    val result = runCatching { loadPayload(adjacent) }
                    handler.post {
                        result.fold(
                            onSuccess = { payload ->
                                publishState(adjacent, PerekReaderController.LoadState.Loaded(payload))
                            },
                            onFailure = {
                                // Adjacent preload failure degrades to Idle — swiping there retries honestly.
                                loadStates[adjacent] = PerekReaderController.LoadState.Idle
                            },
                        )
                    }
                }
            }
        }
    }

    /** The blocking payload read — pesukim plus metrics plus the header date, one round-trip each. */
    private fun loadPayload(perekId: Int): PerekReaderController.PerekPayload {
        val db = openDatabase()
        val pesukim = PesukimLoader.load(db, perekId)
        val metric = ReadingMetricsLoader.loadPerekMetric(db, perekId)
        val pasukMetrics = ReadingMetricsLoader.loadPasukMetrics(db, perekId)
        val units = pasukMetrics.map { ReadingProgressUnit(it.pasuk.toString(), it.wordCount, it.cumulativeWords) }
        return PerekReaderController.PerekPayload(
            perekId = perekId,
            pesukim = pesukim,
            progressUnits = units,
            totalWords = metric?.wordCount,
            estimatedSeconds = metric?.estimatedSeconds,
            hebrewDateText = loadHebrewDateText(db, perekId),
        )
    }

    /**
     * The perek's Hebrew date for the scrolling header — the nearest scheduled
     * occurrence to today's tzeit-aware learning date, formatted exactly like
     * the reference `HebDate`. A perek with no schedule row shows no date.
     */
    private fun loadHebrewDateText(db: SqliteDatabase, perekId: Int): String {
        val rows = runCatching {
            db.query(
                "SELECT hebdate FROM tanah_perek_date WHERE perek_id = ? ORDER BY cycle",
                listOf(perekId.toString()),
            ) { row -> row.long("hebdate")?.toInt() ?: 0 }
        }.getOrDefault(emptyList())
        if (rows.isEmpty()) {
            return ""
        }
        val todayNumeric = todayHebrewDateNumeric()
        val nearest = rows.filter { it > 0 }.minByOrNull { kotlin.math.abs(it - todayNumeric) } ?: return ""
        return HebrewDateFormatting.formatDateNumber(nearest)
    }

    /** Today's tzeit-aware learning date as YYYYMMDD — the Jerusalem-clock edge. */
    private fun todayHebrewDateNumeric(): Int {
        val timezone = java.util.TimeZone.getTimeZone(LearningDateResolver.JERUSALEM_TIMEZONE_ID)
        val nowUtc = System.currentTimeMillis()
        val date = LearningDateResolver.learningHebrewDate(nowUtc) { utcMillis ->
            timezone.getOffset(utcMillis).toLong()
        }
        return date.year * 10000 + date.month * 100 + date.day
    }

    /** Opens the bundled database once — the reader holds its connection for its lifetime. */
    private fun openDatabase(): SqliteDatabase {
        database?.let { return it }
        check(!databaseFailed) { DB_UNAVAILABLE }
        val bundled = AndroidContentDatabaseFactory.create(
            appContext,
            BundledContentDatabaseContracts.TANAH_VIEW,
            null,
        )
        return when (val opened = bundled.open()) {
            is ContentDatabaseOpenResult.Unavailable -> {
                databaseFailed = true
                throw IllegalStateException(DB_UNAVAILABLE)
            }
            is ContentDatabaseOpenResult.Ready -> {
                database = opened.database
                opened.database
            }
        }
    }

    private fun publishState(perekId: Int, state: PerekReaderController.LoadState) {
        loadStates[perekId] = state
        publish(perekId, state)
    }

    /** Releases the database connection. */
    fun close() {
        database?.close()
        database = null
    }

    /** Pipeline constants. */
    companion object {
        /** The user-facing load failure fallback. */
        private const val LOAD_ERROR_FALLBACK = "שגיאה בטעינת הפרק"

        /** The unrecoverable-database message. */
        private const val DB_UNAVAILABLE = "מסד הנתונים אינו זמין"
    }
}
