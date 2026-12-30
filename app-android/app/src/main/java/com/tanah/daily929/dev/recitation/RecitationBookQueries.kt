package com.tanah.daily929.dev.recitation

// Read-only per-sefer install queries derived from the verified catalog and
// disk snapshot. They stay outside [RecitationLibrary] because they never
// mutate state; extension syntax keeps every call site unchanged.

/** Whether the verified audio of [perekId] is on disk. */
fun RecitationLibrary.isInstalled(perekId: Int): Boolean = track(perekId)?.playbackFileName in installed

/** Number of catalogued recordings carried by [book]. */
fun RecitationLibrary.bookTrackCount(book: RecitationBookPack): Int =
    catalog?.content?.tracks?.count { it.perekId in book.perekIds } ?: 0

/** Number of verified recordings already installed from [book]. */
fun RecitationLibrary.bookInstalledCount(book: RecitationBookPack): Int =
    catalog?.content?.tracks?.count { it.perekId in book.perekIds && it.playbackFileName in installed } ?: 0

/** Three-state install summary of one sefer pack. */
fun RecitationLibrary.bookInstallState(book: RecitationBookPack): RecitationInstallState =
    when (bookInstalledCount(book)) {
        0 -> RecitationInstallState.NOT_INSTALLED
        bookTrackCount(book) -> RecitationInstallState.INSTALLED
        else -> RecitationInstallState.PARTIAL
    }
