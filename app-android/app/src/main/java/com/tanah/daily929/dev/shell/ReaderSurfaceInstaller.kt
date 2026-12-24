package com.tanah.daily929.dev.shell

import android.app.Activity
import android.os.Handler
import com.tanah.daily929.dev.calendar.LearningDateResolver
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.restoration.ReaderLaunchResolution
import java.util.concurrent.ExecutorService
import java.util.TimeZone

/**
 * The reader surface's construction and launch-resolution wiring — extracted
 * from the navigator so each collaborator stays small and the resolution
 * chain remains a pure tested unit the Android edge only assembles.
 */
internal class ReaderSurfaceInstaller(
    private val activity: Activity,
    private val state: ShellState,
    private val handler: Handler,
    private val background: ExecutorService,
) {
    /** The picker-opening callback the surface's title button invokes — wired by the navigator. */
    var onOpenPicker: () -> Unit = {}

    /**
     * Builds the reader surface for [route] with its launch resolution
     * applied — the caller only adds it to the view hierarchy.
     */
    fun createSurface(route: ShellRoute.PerekReader): PerekReaderSurface? {
        val catalog = state.catalog
        val prefs = state.preferences
        if (catalog == null || prefs == null) {
            return null
        }
        val controller = PerekReaderController(activity, handler, background, prefs, catalog)
        val surface = PerekReaderSurface(activity, controller, prefs, catalog, handler, background)
        val openPicker: () -> Unit = { onOpenPicker() }
        surface.callbacks = object : PerekReaderSurface.Callbacks {
            override fun onOpenPicker() = openPicker()
            override fun todaysPerekId(): Int = resolveTodaysPerekId()
        }
        val resolution = resolveReaderLaunch(route)
        surface.pendingPasukLanding = resolution.pasukNumber
        surface.openAt(resolution.perekId)
        return surface
    }

    /** The launch-chain input assembly — pending links consume exactly once, here. */
    private fun resolveReaderLaunch(route: ShellRoute.PerekReader): ReaderLaunchResolution.Resolution {
        val prefs = state.preferences
        val input = ReaderLaunchResolution.Input(
            navigationPerekId = route.perekId,
            searchLandingPerekId = if (route.kind == ShellRoute.PerekReader.Kind.SEARCH) route.perekId else null,
            searchLandingPasuk = if (route.kind == ShellRoute.PerekReader.Kind.SEARCH) route.pasukNumber else null,
            pendingLinkTarget = state.linkChannel.consume(),
            perekToLoadMode = prefs?.perekToLoad ?: 0,
            lastLearntPerek = prefs?.lastLearntPerek,
            todaysPerekId = resolveTodaysPerekId(),
        )
        return ReaderLaunchResolution.resolve(input)
    }

    /** Today's scheduled perek — the Jerusalem-clock learning date through the schedule. */
    private fun resolveTodaysPerekId(): Int {
        val schedule = state.schedule ?: return 1
        val timezone = TimeZone.getTimeZone(LearningDateResolver.JERUSALEM_TIMEZONE_ID)
        val nowUtc = System.currentTimeMillis()
        val hebrewDate = LearningDateResolver.learningHebrewDate(nowUtc) { utcMillis ->
            timezone.getOffset(utcMillis).toLong()
        }
        return schedule.todaysPerekId(hebrewDate.toDateNumber())
    }
}
