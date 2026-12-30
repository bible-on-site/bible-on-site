package com.tanah.daily929.dev.recitation

// Read-only per-sefer install queries derived from the verified catalog and
// disk snapshot. They stay outside [RecitationLibrary] because they never
// mutate state.

/** Number of catalogued recordings carried by [book]. */
fun RecitationLibrary.bookTrackCount(book: RecitationBookPack): Int = book.perekIds.size

/** Number of verified recordings already installed from [book]. */
fun RecitationLibrary.bookInstalledCount(book: RecitationBookPack): Int =
    book.perekIds.count { isInstalled(it) }

/** Three-state install summary of one sefer pack. */
fun RecitationLibrary.bookInstallState(book: RecitationBookPack): RecitationInstallState =
    when (bookInstalledCount(book)) {
        0 -> RecitationInstallState.NOT_INSTALLED
        bookTrackCount(book) -> RecitationInstallState.INSTALLED
        else -> RecitationInstallState.PARTIAL
    }
