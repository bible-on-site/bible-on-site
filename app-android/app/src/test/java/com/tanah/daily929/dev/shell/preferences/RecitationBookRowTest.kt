package com.tanah.daily929.dev.shell.preferences

import com.tanah.daily929.dev.recitation.RecitationBookPack
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Per-sefer recitation row lifecycle derivation. */
class RecitationBookRowTest {
    private fun row(
        installed: Int,
        total: Int = 4,
        downloading: Boolean = false,
        transferProgress: Pair<Int, Int>? = null,
        statusOverride: String? = null,
    ) = RecitationBookRow(
        pack = RecitationBookPack(1, "0".repeat(64), 2_500_000, listOf(1)),
        name = "בראשית",
        totalCount = total,
        installedCount = installed,
        downloading = downloading,
        showCancel = downloading,
        actionsEnabled = !downloading,
        transferProgress = transferProgress,
        statusOverride = statusOverride,
    )

    /** Missing, partial and complete installations expose the reference labels and actions. */
    @Test
    fun `install state derives status copy labels and visible actions`() {
        val missing = row(installed = 0)
        assertEquals("לא מותקן - 0 מתוך 4 הקלטות (3 MB)", missing.status)
        assertEquals("הורדה", missing.downloadLabel)
        assertTrue(missing.showDownload)
        assertFalse(missing.showRemove)

        val partial = row(installed = 2)
        assertEquals("מותקן חלקית - 2 מתוך 4 הקלטות (3 MB)", partial.status)
        assertEquals("השלמת הורדה", partial.downloadLabel)
        assertTrue(partial.showDownload)
        assertTrue(partial.showRemove)

        val complete = row(installed = 4)
        assertEquals("מותקן - 4 מתוך 4 הקלטות (3 MB)", complete.status)
        assertFalse(complete.showDownload)
        assertTrue(complete.showRemove)
    }

    /** The active row replaces conflicting actions with its own cancellation lifecycle. */
    @Test
    fun `downloading row hides conflicting actions`() {
        val active = row(installed = 2, downloading = true)
        assertFalse(active.showDownload)
        assertFalse(active.showRemove)
    }

    /** A row exposes its transfer bar only after extraction reports completed recordings. */
    @Test
    fun `download progress derives bar visibility and percent copy`() {
        val waiting = row(installed = 0, downloading = true, transferProgress = 0 to 4)
        assertFalse(waiting.showProgressBar)
        assertEquals("", waiting.progressText)

        val active = row(installed = 0, downloading = true, transferProgress = 2 to 4)
        assertTrue(active.showProgressBar)
        assertEquals(0.5f, active.downloadProgress ?: 0f, 0.0001f)
        assertEquals("50%", active.progressText)
    }

    /** Cancellation and failure stay beside the incomplete row whose action retries them. */
    @Test
    fun `row outcome overrides only incomplete install status`() {
        val outcome = "ההורדה נכשלה - ניתן לנסות שוב."
        val incomplete = row(installed = 2, statusOverride = outcome)
        assertEquals(outcome, incomplete.status)

        val complete = row(installed = 4, statusOverride = outcome)
        assertEquals("מותקן - 4 מתוך 4 הקלטות (3 MB)", complete.status)
    }
}
