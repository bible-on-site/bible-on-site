package com.tanah.daily929.dev.shell.preferences

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.recitation.bookTrackCount
import com.tanah.daily929.dev.recitation.bookInstalledCount
import com.tanah.daily929.dev.recitation.AndroidRecitationEnvironment
import com.tanah.daily929.dev.recitation.RecitationBookPack
import com.tanah.daily929.dev.recitation.RecitationInstallState
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.ceil
import kotlin.math.roundToInt

/** One recitation sefer row as the pack-management screen derives it from verified disk state. */
internal data class RecitationBookRow(
    val pack: RecitationBookPack,
    val name: String,
    val totalCount: Int,
    val installedCount: Int,
    val downloading: Boolean,
    val showCancel: Boolean,
    val actionsEnabled: Boolean,
    /** The active row's completed/total recording transfer count, when known. */
    val transferProgress: Pair<Int, Int>? = null,
    /** A retriable cancellation/failure outcome that belongs on this row. */
    val statusOverride: String? = null,
) {
    val fullyInstalled: Boolean get() = totalCount > 0 && installedCount >= totalCount
    val partiallyInstalled: Boolean get() = installedCount > 0 && !fullyInstalled
    val showDownload: Boolean get() = !downloading && totalCount > 0 && !fullyInstalled
    val showRemove: Boolean get() = !downloading && installedCount > 0
    val downloadLabel: String get() = if (partiallyInstalled) "השלמת הורדה" else "הורדה"

    /** Transfer fraction 0-1, or null before the first completed recording. */
    val downloadProgress: Float?
        get() = transferProgress?.let { (done, total) ->
            if (total <= 0) null else (done.toFloat() / total.toFloat()).coerceIn(0f, 1f)
        }

    /** The readable bar appears once extraction reports a fraction. */
    val showProgressBar: Boolean get() = downloading && (downloadProgress ?: 0f) > 0f

    /** Percentage copy matching the reference row. */
    val progressText: String
        get() = downloadProgress?.takeIf { it > 0f }?.let { "${(it * PERCENT).roundToInt()}%" }.orEmpty()

    /** The row's honest count and pack-size line. */
    val status: String
        get() {
            if (totalCount == 0) return "אין הקלטות זמינות"
            if (statusOverride != null && !fullyInstalled) return statusOverride
            val sizeMb = ceil(pack.sizeBytes / BYTES_PER_MB).toInt()
            return when {
                installedCount == 0 -> "לא מותקן - 0 מתוך $totalCount הקלטות ($sizeMb MB)"
                installedCount < totalCount -> "מותקן חלקית - $installedCount מתוך $totalCount הקלטות ($sizeMb MB)"
                else -> "מותקן - $installedCount מתוך $totalCount הקלטות ($sizeMb MB)"
            }
        }
}

/** A destructive removal choice awaiting explicit confirmation. */
internal data class RecitationRemovalRequest(val seferId: Int?, val bookName: String?) {
    val removesAll: Boolean get() = seferId == null
}

/** The install lifecycle of the sefer packs as the preferences screen observes it. */
internal class RecitationPackInteraction(
    private val environment: AndroidRecitationEnvironment,
) {
    internal val library = environment.library
    private var cancelled: AtomicBoolean? = null

    /** Bumps whenever the installed state on disk may have changed. */
    var revision by mutableIntStateOf(0)
        private set

    /** Completed and total packs while downloading every pack. */
    var progress by mutableStateOf<Pair<Int, Int>?>(null)
        private set

    /** The sefer currently downloading by itself, or null. */
    var activeBookId by mutableStateOf<Int?>(null)
        private set

    /** Completed/total recordings of the active single-sefer extraction. */
    var activeBookProgress by mutableStateOf<Pair<Int, Int>?>(null)
        private set

    /** Retriable row outcome left by the latest download, and the sefer scope it belongs to. */
    private var rowOutcome by mutableStateOf<Pair<Set<Int>, String>?>(null)

    /** Whether the last download failed. */
    var failed by mutableStateOf(false)
        private set

    /** Page-level lifecycle copy, mirroring the reference status line. */
    var message by mutableStateOf("התקינו הקראה לכל הספרים או לספרים שתבחרו.")
        private set

    /** The destructive removal confirmation currently displayed. */
    var removalRequest by mutableStateOf<RecitationRemovalRequest?>(null)
        private set

    /** Whether this build knows any recording. */
    val available: Boolean get() = library.available

    /** Whether any download scope is running. */
    val downloading: Boolean get() = progress != null || activeBookId != null

    /** Whether anything can be removed right now. */
    val canRemove: Boolean get() = !downloading && library.installedCount > 0

    /** Reads the installed state once it is verified. */
    fun refresh() = environment.whenVerified { revision++ }

    /** Per-sefer rows in catalog order. [nameOf] resolves the canonical Hebrew sefer name. */
    fun rows(nameOf: (Int) -> String?): List<RecitationBookRow> = library.books.map { pack ->
        val outcome = rowOutcome?.takeIf { pack.seferId in it.first }?.second
        RecitationBookRow(
            pack = pack,
            name = nameOf(pack.seferId) ?: "ספר ${pack.seferId}",
            totalCount = library.bookTrackCount(pack),
            installedCount = library.bookInstalledCount(pack),
            downloading = activeBookId == pack.seferId || (activeBookId == null && progress != null),
            showCancel = activeBookId == pack.seferId,
            actionsEnabled = !downloading,
            transferProgress = activeBookProgress.takeIf { activeBookId == pack.seferId },
            statusOverride = outcome,
        )
    }

    /** Installs every sefer pack. */
    fun downloadAll() {
        if (downloading) return
        startDownload(activeSeferId = null) { cancel ->
            library.downloadAll(cancel::get) { done, total ->
                environment.main.execute { if (!cancel.get()) progress = done to total }
            }
        }
    }

    /** Installs or completes one sefer pack. */
    fun downloadBook(seferId: Int) {
        if (downloading) return
        startDownload(activeSeferId = seferId) { cancel ->
            library.downloadBook(seferId, cancel::get) { done, total ->
                environment.main.execute {
                    if (!cancel.get() && activeBookId == seferId) activeBookProgress = done to total
                }
            }
        }
    }

    private fun startDownload(activeSeferId: Int?, download: (AtomicBoolean) -> Unit) {
        val cancel = AtomicBoolean()
        cancelled = cancel
        failed = false
        activeBookId = activeSeferId
        activeBookProgress = if (activeSeferId == null) null else 0 to 0
        progress = if (activeSeferId == null) 0 to 0 else null
        rowOutcome = null
        message = "מוריד הקלטות..."
        val outcomeScope = activeSeferId?.let { setOf(it) } ?: library.books.map { it.seferId }.toSet()
        environment.background.execute {
            val installed = runCatching { download(cancel) }.isSuccess
            environment.main.execute {
                progress = null
                activeBookId = null
                activeBookProgress = null
                cancelled = null
                failed = !installed && !cancel.get()
                message = when {
                    installed -> "ההקלטות מותקנות וזמינות גם ללא אינטרנט."
                    cancel.get() -> "ההורדה הופסקה. הקלטות שהושלמו נשמרו להמשך."
                    else -> "לא ניתן להשלים את ההורדה. נסו שוב; הקלטות שהושלמו נשמרו."
                }
                rowOutcome = when {
                    installed -> null
                    cancel.get() -> outcomeScope to "ההורדה הופסקה - ניתן לנסות שוב."
                    else -> outcomeScope to "ההורדה נכשלה - ניתן לנסות שוב."
                }
                revision++
            }
        }
    }

    /** Cancels the running download. */
    fun cancel() {
        cancelled?.set(true)
    }

    /** Opens the whole-pack removal confirmation. */
    fun requestRemoveAll() {
        if (canRemove) removalRequest = RecitationRemovalRequest(null, null)
    }

    /** Opens one sefer's removal confirmation. */
    fun requestRemoveBook(row: RecitationBookRow) {
        if (!downloading && row.installedCount > 0) {
            removalRequest = RecitationRemovalRequest(row.pack.seferId, row.name)
        }
    }

    /** Dismisses the removal confirmation without deleting anything. */
    fun dismissRemoval() {
        removalRequest = null
    }

    /** Removes the confirmed scope. */
    fun confirmRemoval() {
        val request = removalRequest ?: return
        removalRequest = null
        environment.background.execute {
            val removed = runCatching {
                if (request.seferId == null) library.removeAll() else library.removeBook(request.seferId)
            }.isSuccess
            environment.main.execute {
                message = when {
                    !removed -> "לא ניתן להסיר את ההקלטות. נסו שוב."
                    request.seferId == null -> "כל ההקלטות הוסרו. ניתן להתקין אותן שוב בכל עת."
                    else -> "הקלטות ספר ${request.bookName} הוסרו. ניתן להתקין אותן שוב בכל עת."
                }
                revision++
            }
        }
    }
}

private const val BYTES_PER_MB = 1_000_000.0
private const val PERCENT = 100f
