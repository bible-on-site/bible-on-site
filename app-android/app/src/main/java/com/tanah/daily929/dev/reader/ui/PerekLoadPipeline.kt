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
import com.tanah.daily929.dev.reader.ui.PerekLoadStateMachine.StartResult
import java.util.concurrent.ExecutorService

/**
 * The reader's loading pipeline — per-perek memoized reads over the bundled
 * SQLite with adjacent preload. Loading dedupes concurrent requests for one
 * perek, Loaded reuses the payload, and Failed remains retryable exactly like
 * the reference `LoadGate`; no unrelated perek can invalidate another perek's
 * in-flight result. This class owns the database lifetime and background
 * execution while [PerekLoadStateMachine] owns lifecycle arbitration.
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
    private var closed = false
    private val stateMachine = PerekLoadStateMachine()
    private val resultPublisher = ResultPublisher()

    /** The current load state of a perek. */
    fun loadState(perekId: Int): PerekReaderController.LoadState = stateMachine.state(perekId)

    /**
     * Starts the foreground load of [perekId] unless it is already loading or
     * memoized, then schedules adjacent preloads. Joining an in-flight preload
     * promotes it so a failure surfaces as a retryable reader error.
     */
    fun startLoad(perekId: Int) {
        when (val start = stateMachine.start(perekId, foreground = true)) {
            is StartResult.Started -> {
                resultPublisher.loading(perekId)
                executeLoad(perekId, start.token)
            }
            StartResult.Joined -> resultPublisher.loading(perekId)
            StartResult.AlreadyLoaded -> Unit
        }
        handler.post { preloadAdjacent(perekId) }
    }

    /** Adjacent-perek preload — background reads that never block swiping. */
    private fun preloadAdjacent(perekId: Int) {
        for (adjacent in listOf(perekId - 1, perekId + 1)) {
            if (adjacent !in 1..LAST_PEREK_ID) {
                continue
            }
            val start = stateMachine.start(adjacent, foreground = false)
            if (start is StartResult.Started) {
                executeLoad(adjacent, start.token)
            }
        }
    }

    /** Runs one attempt in the background and returns its result to the main thread. */
    private fun executeLoad(perekId: Int, token: Int) {
        background.execute {
            val result = runCatching { loadPayload(perekId) }
            handler.post {
                resultPublisher.result(perekId, token, result)
            }
        }
    }

    /** The blocking payload read — pesukim plus metrics plus the header date, one round-trip each. */
    private fun loadPayload(perekId: Int): PerekReaderController.PerekPayload {
        val db = openDatabase()
        val pesukim = PesukimLoader.load(db, perekId, appContext.assets)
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
        val nearest = rows.filter { it > 0 }.minByOrNull { kotlin.math.abs(it - todayNumeric) }
        return nearest?.let(HebrewDateFormatting::formatDateNumber).orEmpty()
    }

    /** Today's tzeit-aware learning date as YYYYMMDD — the Jerusalem-clock edge. */
    private fun todayHebrewDateNumeric(): Int {
        val timezone = java.util.TimeZone.getTimeZone(LearningDateResolver.JERUSALEM_TIMEZONE_ID)
        val nowUtc = System.currentTimeMillis()
        val date = LearningDateResolver.learningHebrewDate(nowUtc) { utcMillis ->
            timezone.getOffset(utcMillis).toLong()
        }
        return date.toDateNumber()
    }

    /** Opens the bundled database once — the reader holds its connection for its lifetime. */
    @Synchronized
    private fun openDatabase(): SqliteDatabase {
        database?.let { return it }
        check(!closed && !databaseFailed) { DB_UNAVAILABLE }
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

    /** Releases the database connection and prevents retired background work from reopening it. */
    @Synchronized
    fun close() {
        closed = true
        database?.close()
        database = null
    }

    /** Main-thread publication of loading and terminal states, separated from payload retrieval. */
    private inner class ResultPublisher {
        /** Publishes Loading after the input-critical navigation turn without reviving a superseded state. */
        fun loading(perekId: Int) {
            handler.post {
                if (stateMachine.state(perekId) is PerekReaderController.LoadState.Loading) {
                    publish(perekId, PerekReaderController.LoadState.Loading)
                }
            }
        }

        /** Applies one attempt's result only while it is still the live attempt of its own perek. */
        fun result(
            perekId: Int,
            token: Int,
            result: Result<PerekReaderController.PerekPayload>,
        ) {
            result.fold(
                onSuccess = { payload ->
                    val state = PerekReaderController.LoadState.Loaded(payload)
                    if (stateMachine.finish(perekId, token, state)) {
                        publish(perekId, state)
                    }
                },
                onFailure = { error ->
                    val foregroundConsumer = stateMachine.isForeground(perekId)
                    val state = if (foregroundConsumer) {
                        PerekReaderController.LoadState.Failed(error.message ?: LOAD_ERROR_FALLBACK)
                    } else {
                        PerekReaderController.LoadState.Idle
                    }
                    if (stateMachine.finish(perekId, token, state) && foregroundConsumer) {
                        publish(perekId, state)
                    }
                },
            )
        }
    }

    /** Pipeline constants. */
    companion object {
        /** The user-facing load failure fallback. */
        private const val LOAD_ERROR_FALLBACK = "שגיאה בטעינת הפרק"

        /** The unrecoverable-database message. */
        private const val DB_UNAVAILABLE = "מסד הנתונים אינו זמין"
    }
}
