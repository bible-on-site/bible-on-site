package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.catalog.PerekSchedule
import com.tanah.daily929.dev.navigation.NavigationGate
import com.tanah.daily929.dev.navigation.PendingAppLinkChannel
import com.tanah.daily929.dev.navigation.ShellNavigationModel
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.shell.home.HomeScreenView
import com.tanah.daily929.dev.startup.StarterSnapshotCache

/**
 * Mutable shell runtime state shared by the shell's collaborators. Pure data —
 * every behavioral decision lives in the navigation/startup collaborators;
 * this holder only exists so the Android-side wiring classes share one truth
 * without circular construction.
 */
internal class ShellState {
    /** The navigation back-stack state machine. */
    val navigationModel = ShellNavigationModel()

    /** The navigation input gate — absorb user repeats, queue dependent navigation. */
    val gate = NavigationGate()

    /** The deep-link pending-target channel. */
    val linkChannel = PendingAppLinkChannel()

    /** The validated catalog once startup resolves it, null while unavailable. */
    var catalog: PerekCatalog? = null

    /** The resolved schedule once startup resolves it, null while unavailable. */
    var schedule: PerekSchedule? = null

    /** Durable preferences once startup loads them. */
    var preferences: AppPreferences? = null

    /** Shell-scoped perushim services shared by reader appearances and preferences. */
    var perushimEnvironment: AndroidPerushimEnvironment? = null

    /** One-shot request carried from the reader sheet into the preferences pack row. */
    var perushimDownloadRequested = false

    /** One-shot reader interaction restoration payload consumed by the next reader construction. */
    var readerInteractionRestore: ReaderInteractionRestore? = null

    /** The offline starter snapshot when a valid cache exists. */
    var starterSnapshot: StarterSnapshotCache.StarterSnapshot? = null

    /** Whether startup completed — the shell renders loading until it does. */
    var startupComplete = false

    /** The live home screen instance while home renders. */
    var homeScreen: HomeScreenView? = null

    /** The live index-picker transient while it shows. */
    var indexPicker: IndexPickerDialog? = null

    /** The live perek reader surface while a reader route renders — the Back pipeline consults it. */
    var readerSurface: com.tanah.daily929.dev.reader.ui.PerekReaderSurface? = null
}
