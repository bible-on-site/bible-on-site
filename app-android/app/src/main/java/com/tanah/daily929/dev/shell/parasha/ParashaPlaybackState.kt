package com.tanah.daily929.dev.shell.parasha

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import com.tanah.daily929.dev.parasha.ParashaRecitation
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.recitation.DivisionRecitationPlanner
import com.tanah.daily929.dev.recitation.DivisionRecitationSegment
import com.tanah.daily929.dev.recitation.RecitationState
import com.tanah.daily929.dev.shell.DivisionRecitationController
import com.tanah.daily929.dev.shell.ShellState

/** Controller, planned segments and button state of one parasha unit. */
internal class ParashaPlaybackState(
    val controller: DivisionRecitationController?,
    val key: String,
    val segments: List<DivisionRecitationSegment>,
    val data: ParashaPlaybackData,
) {
    fun play() {
        controller?.playQueue(
            key = key,
            continuous = true,
            requests = segments.map { it.request(key) },
        )
    }
}

@Composable
internal fun rememberParashaPlayback(
    unit: ParashaUnit,
    uiState: ParashaUiState,
    state: ShellState,
): ParashaPlaybackState {
    val environment = state.recitationEnvironment
    val preferences = state.preferences
    val preferenceVersion = state.preferenceVersion
    val key = ParashaRecitation.playbackKey(unit)
    val controller = remember(unit.unitId, environment, preferences) {
        if (environment != null && preferences != null) {
            DivisionRecitationController(environment, preferences)
        } else {
            null
        }
    }
    DisposableEffect(controller) {
        onDispose { controller?.release() }
    }
    LaunchedEffect(controller, preferenceVersion) {
        controller?.preferenceChanged()
    }
    val verificationRevision = controller?.verificationRevision ?: 0
    val segments = remember(
        unit,
        uiState.haftaraCustom,
        uiState.playbackPasukim,
        verificationRevision,
        preferenceVersion,
    ) {
        if (environment == null || preferences?.qriynotEnabled != true) {
            emptyList()
        } else {
            DivisionRecitationPlanner.plan(
                slices = ParashaRecitation.playbackSlices(unit, uiState.haftaraCustom),
                pasukimFor = { uiState.playbackPasukim[it].orEmpty() },
                trackFor = environment.library::track,
                isInstalled = environment.library::isInstalled,
                versePause = preferences.recitationVersePauseMs >= 0,
            )
        }
    }
    val active = controller?.active(key) == true
    val engineState = controller?.engineState
    return ParashaPlaybackState(
        controller = controller,
        key = key,
        segments = segments,
        data = ParashaPlaybackData(
            visible = preferences?.qriynotEnabled == true &&
                environment?.library?.available == true &&
                (segments.isNotEmpty() || active),
            enabled = segments.isNotEmpty() || active,
            active = active,
            playing = active && engineState == RecitationState.PLAYING,
            loading = active && engineState == RecitationState.LOADING,
        ),
    )
}
