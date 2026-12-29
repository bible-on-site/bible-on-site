package com.tanah.daily929.dev.masora.ui

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.recitation.AndroidRecitationEnvironment
import com.tanah.daily929.dev.recitation.DivisionRecitationSegment
import com.tanah.daily929.dev.recitation.RecitationState
import com.tanah.daily929.dev.shell.DivisionPlaybackButton
import com.tanah.daily929.dev.shell.DivisionPlaybackButtonState
import com.tanah.daily929.dev.shell.DivisionRecitationController

@Composable
internal fun MasoraPlaybackControl(
    controller: DivisionRecitationController?,
    key: String,
    segments: List<DivisionRecitationSegment>,
    preferences: AppPreferences?,
    environment: AndroidRecitationEnvironment?,
) {
    val active = controller?.active(key) == true
    val engineState = controller?.engineState
    val visible = preferences?.qriynotEnabled == true &&
        environment?.library?.available == true &&
        (segments.isNotEmpty() || active)
    if (visible) {
        Row(Modifier.fillMaxWidth()) {
            DivisionPlaybackButton(
                automationId = "MasoraPlayUnitButton",
                state = DivisionPlaybackButtonState(
                    active,
                    active && engineState == RecitationState.PLAYING,
                    active && engineState == RecitationState.LOADING,
                    segments.isNotEmpty() || active,
                ),
            ) {
                controller?.playQueue(
                    key = key,
                    continuous = true,
                    requests = segments.map { it.request(key) },
                )
            }
        }
    }
}

@Composable
internal fun rememberMasoraPlaybackController(
    unitId: Int,
    environment: AndroidRecitationEnvironment?,
    preferences: AppPreferences?,
): DivisionRecitationController? {
    val controller = remember(unitId, environment, preferences) {
        if (environment != null && preferences != null) {
            DivisionRecitationController(environment, preferences)
        } else {
            null
        }
    }
    DisposableEffect(controller) {
        onDispose { controller?.release() }
    }
    return controller
}
