package com.tanah.daily929.dev.shell

import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.navigation.ExitConfirmationController

@Composable
internal fun ExitConfirmationPrompt(resolve: (Boolean) -> Unit) {
    HingeClearAlertDialog(
        onDismissRequest = { resolve(false) },
        modifier = Modifier
            .widthIn(max = EXIT_DIALOG_MAX_WIDTH.dp)
            .semantics {
                testTagsAsResourceId = true
                testTag = ShellAutomation.resourceId("ExitConfirmationCard")
                paneTitle = ExitConfirmationController.TITLE
                contentDescription = ExitConfirmationController.TITLE
            },
        content = exitConfirmationContent(resolve),
    )
}

/** The exit confirmation's Material alert anatomy — each action resolving the prompt in one direction. */
private fun exitConfirmationContent(resolve: (Boolean) -> Unit): HingeClearAlertContent = HingeClearAlertContent(
    title = {
        Text(
            text = ExitConfirmationController.TITLE,
            modifier = Modifier
                .automationResourceId("ExitConfirmationTitle", ExitConfirmationController.TITLE)
                .semantics { heading() },
        )
    },
    text = {
        Text(
            text = ExitConfirmationController.MESSAGE,
            modifier = Modifier.automationResourceId(
                "ExitConfirmationMessage",
                ExitConfirmationController.MESSAGE,
            ),
        )
    },
    confirmButton = {
        TextButton(
            onClick = { resolve(true) },
            modifier = Modifier
                .heightIn(min = MIN_TOUCH_TARGET.dp)
                .automationResourceId(
                    "ExitConfirmationExit",
                    ExitConfirmationController.EXIT_LABEL,
                ),
            colors = ButtonDefaults.textButtonColors(
                contentColor = MaterialTheme.colorScheme.error,
            ),
        ) {
            Text(ExitConfirmationController.EXIT_LABEL)
        }
    },
    dismissButton = {
        TextButton(
            onClick = { resolve(false) },
            modifier = Modifier
                .heightIn(min = MIN_TOUCH_TARGET.dp)
                .automationResourceId(
                    "ExitConfirmationStay",
                    ExitConfirmationController.STAY_LABEL,
                ),
        ) {
            Text(ExitConfirmationController.STAY_LABEL)
        }
    },
)

private const val EXIT_DIALOG_MAX_WIDTH = 400
private const val MIN_TOUCH_TARGET = 48
