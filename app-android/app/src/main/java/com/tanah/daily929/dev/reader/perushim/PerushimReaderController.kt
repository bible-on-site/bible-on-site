package com.tanah.daily929.dev.reader.perushim

import android.os.Handler
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.preferences.AppPreferences
import java.util.concurrent.ExecutorService

/**
 * Reader-scoped perushim coordinator. It owns session checkbox state,
 * generation-stamped chapter loading, adjacent compressed-chapter preload, and
 * the pure validated progress projection. Every UI-visible publication is
 * arbitrated against [PerushimLoadGate] before it reaches the main lane.
 */
class PerushimReaderController(
    private val handler: Handler,
    private val background: ExecutorService,
    private val preferences: AppPreferences,
    private val catalogService: PerushimCatalogService,
    private val notesService: PerushimNotesService,
) {
    /** Main-lane listener invoked whenever a published snapshot changes. */
    var listener: (() -> Unit)? = null

    @Volatile
    private var snapshot = PerushimReaderSnapshot()

    @Volatile
    private var closed = false

    private val loadGate = PerushimLoadGate()
    private val chapterPreloader = PerushimChapterPreloader(notesService, catalogService)
    private var sessionCheckedIds = emptyList<Int>()
    private val notesOperationListener: () -> Unit = {
        val perekId = loadGate.currentPerek()
        if (!closed && perekId > 0) {
            handler.post {
                if (!closed && loadGate.currentPerek() == perekId) {
                    loadForPerek(perekId)
                }
            }
        }
    }

    init {
        notesService.events.addOperationCompletedListener(notesOperationListener)
    }

    /** Latest immutable published snapshot. */
    val currentSnapshot: PerushimReaderSnapshot
        get() = snapshot

    /** Starts a generation-stamped load for [perekId], retiring every older result. */
    fun loadForPerek(perekId: Int) {
        val stamp = loadGate.beginLoad(perekId)
        snapshot = snapshot.copy(
            notesAvailability = PerushimNotesAvailability.NOT_DETERMINED,
            perushim = emptyList(),
            chapter = null,
            noteProgressUnitsByPerush = emptyMap(),
            progressProjection = PerushProgressProjection.HIDDEN,
            chapterLoadSettled = false,
        )
        lane.notifyLoadStarted(stamp, perekId)
        background.execute {
            try {
                performLoad(stamp, perekId)
            } catch (ex: InvalidPerushNoteBlobException) {
                lane.publishLoadFailure(stamp, perekId, ex)
            } catch (ex: SqliteAccessException) {
                lane.publishLoadFailure(stamp, perekId, ex)
            }
        }
    }

    /** Toggles one perush under the durable cap; cap refusals leave state unchanged. */
    fun toggleCheckedPerush(perushId: Int) {
        val limit = preferences.inlineCommentaryLimit
        val next = PerushimSelectionPolicy.toggle(sessionCheckedIds, perushId, limit)
        if (next == sessionCheckedIds) {
            return
        }
        sessionCheckedIds = next
        snapshot = snapshot.copy(
            checkedPerushim = next,
            progressProjection = PerushProgressProjection.HIDDEN,
        )
        lane.notifyChanged()
    }

    /** Reveals one search-hit perush, evicting selection tail entries when the cap is full. */
    fun showPerushForSearch(perushId: Int) {
        val next = PerushimSelectionPolicy.showForSearch(
            sessionCheckedIds,
            perushId,
            preferences.inlineCommentaryLimit,
        )
        if (next == sessionCheckedIds) {
            return
        }
        sessionCheckedIds = next
        snapshot = snapshot.copy(
            checkedPerushim = next,
            progressProjection = PerushProgressProjection.HIDDEN,
        )
        lane.notifyChanged()
    }

    /** Restores session checked ids atomically; availability reconciliation still applies after the chapter loads. */
    fun restoreCheckedPerushim(ids: List<Int>) {
        val restored = ids.distinct().take(preferences.inlineCommentaryLimit)
        sessionCheckedIds = restored
        snapshot = snapshot.copy(
            checkedPerushim = restored,
            progressProjection = PerushProgressProjection.HIDDEN,
        )
        lane.notifyChanged()
    }

    /** Rebuilds the pure validated commentary axis after payload render or selection changes. */
    fun rebuildProgress(pasukNums: List<Int>) {
        val current = snapshot
        val projection = PerushProgressUnits.forInlineScroller(
            pasukNums = pasukNums,
            selectedPerushim = current.selectedPerushim,
            noteUnitsByPerush = current.noteProgressUnitsByPerush,
        )
        snapshot = current.copy(progressProjection = projection)
    }

    /** Releases listener registration and retires outstanding publications. */
    fun close() {
        closed = true
        loadGate.invalidate()
        notesService.events.removeOperationCompletedListener(notesOperationListener)
    }

    /** The generation-gated publication lane — stale loads never surface. */
    private val lane = PublicationLane()

    private fun performLoad(stamp: Long, perekId: Int) {
        val catalogReady = catalogService.initialize()
        val notesAvailability = notesService.refreshAvailability()
        if (!catalogReady || notesAvailability != PerushimNotesAvailability.AVAILABLE) {
            lane.publishUnavailable(stamp, perekId, catalogReady, notesAvailability)
            return
        }
        val loaded = chapterPreloader.loadChapterData(perekId)
        lane.publishLoaded(stamp, perekId, notesAvailability, loaded)
        chapterPreloader.preloadAdjacent(perekId) { loadGate.isCurrent(stamp, perekId) && !closed }
    }

    /** The generation-gated publication lane — every snapshot mutation publishes on the main lane. */
    private inner class PublicationLane {
        /** Surfaces a degraded unavailable snapshot after a load failure — corruption never interrupts reading. */
        fun publishLoadFailure(stamp: Long, perekId: Int, failure: Exception) {
            // Deliberate failure boundary: validated commentary corruption or SQLite
            // access failure degrades commentary without interrupting scripture reading.
            System.err.println("Perushim load failed for perek $perekId: ${failure.message}")
            publishUnavailable(stamp, perekId, catalogReady = false, PerushimNotesAvailability.MISSING)
        }

        /** Publishes the unavailable snapshot when catalog or pack prerequisites are missing. */
        fun publishUnavailable(
            stamp: Long,
            perekId: Int,
            catalogReady: Boolean,
            notesAvailability: PerushimNotesAvailability,
        ) {
            handler.post {
                if (!loadGate.isCurrent(stamp, perekId) || closed) {
                    return@post
                }
                chapterPreloader.clear()
                sessionCheckedIds = emptyList()
                snapshot = PerushimReaderSnapshot(
                    catalogAvailable = catalogReady,
                    notesAvailability = notesAvailability,
                    chapterLoadSettled = true,
                )
                notifyChanged()
            }
        }

        /** Publishes the loaded chapter snapshot, reconciling the session selection into availability. */
        fun publishLoaded(
            stamp: Long,
            perekId: Int,
            notesAvailability: PerushimNotesAvailability,
            loaded: PreloadedPerushimData,
        ) {
            handler.post {
                if (!loadGate.isCurrent(stamp, perekId) || closed) {
                    return@post
                }
                val availableIds = loaded.perushim.map { it.id }
                sessionCheckedIds = PerushimSelectionPolicy.reconcile(
                    sessionCheckedIds,
                    availableIds,
                    preferences.inlineCommentaryLimit,
                )
                snapshot = PerushimReaderSnapshot(
                    catalogAvailable = true,
                    notesAvailability = notesAvailability,
                    perushim = loaded.perushim,
                    checkedPerushim = sessionCheckedIds,
                    chapter = loaded.chapter,
                    noteProgressUnitsByPerush = loaded.noteProgressUnitsByPerush,
                    chapterLoadSettled = true,
                )
                notifyChanged()
            }
        }

        /** Publishes a load start after the initiating input turn has yielded. */
        fun notifyLoadStarted(stamp: Long, perekId: Int) {
            handler.post {
                if (!closed && loadGate.isCurrent(stamp, perekId)) {
                    notifyChanged()
                }
            }
        }

        /** Notifies the snapshot listener unless the controller already closed. */
        fun notifyChanged() {
            if (!closed) {
                listener?.invoke()
            }
        }
    }
}
