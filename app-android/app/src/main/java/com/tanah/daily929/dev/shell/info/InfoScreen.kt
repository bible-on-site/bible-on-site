package com.tanah.daily929.dev.shell.info

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.config.AndroidAppConfigurationFactory
import com.tanah.daily929.dev.navigation.ShellRoute.ScaffoldDestination
import com.tanah.daily929.dev.shell.HingeClearAlertContent
import com.tanah.daily929.dev.shell.HingeClearAlertDialog
import com.tanah.daily929.dev.shell.ShellAdaptive
import com.tanah.daily929.dev.shell.ShellWindowMetrics
import com.tanah.daily929.dev.support.SupportDiagnosticsExporter

/** The destinations [InfoScreen] renders. */
internal val INFO_DESTINATIONS = setOf(
    ScaffoldDestination.BULLETIN,
    ScaffoldDestination.CONTACT,
    ScaffoldDestination.DONATIONS,
    ScaffoldDestination.TERMS,
)

/**
 * The static contact, donations, terms and daily-bulletin pages. Everything
 * renders offline; only opening an external target leaves the app.
 */
@Composable
internal fun InfoScreen(
    destination: ScaffoldDestination,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    onContact: () -> Unit,
) {
    val context = LocalContext.current
    val configuration = remember(context) { AndroidAppConfigurationFactory.create(context.applicationContext) }
    var failureMessage by rememberSaveable { mutableStateOf<String?>(null) }
    val open: (String, String) -> Unit = { url, failure ->
        if (!openExternal(context, url)) {
            failureMessage = failure
        }
    }
    val openLink: (InfoLink) -> Unit = { link -> open(link.url(configuration), link.failureMessage) }
    InfoColumn(capsuleVisible, windowMetrics) {
        when (destination) {
            ScaffoldDestination.CONTACT -> ContactContent(openLink) {
                if (SupportDiagnosticsExporter.export(context, configuration).isFailure) {
                    failureMessage = "לא הצלחנו לייצא את הלוגים לתמיכה. נסו שוב."
                }
            }
            ScaffoldDestination.DONATIONS -> DonationsContent(onContact)
            ScaffoldDestination.TERMS -> TermsBlocks(openLink)
            ScaffoldDestination.BULLETIN -> BulletinContent { channel ->
                open(channel.joinUrl, channel.failureMessage)
            }
            else -> Unit
        }
    }
    failureMessage?.let { message ->
        FailureDialog(message) { failureMessage = null }
    }
}

@Composable
private fun InfoColumn(
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp)
            .padding(top = if (capsuleVisible) CAPSULE_CLEARANCE_DP.dp else 20.dp, bottom = 20.dp),
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = ShellAdaptive.scaffoldContentMaxWidthDp(windowMetrics).dp)
                .fillMaxWidth()
                .align(Alignment.CenterHorizontally),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            content = content,
        )
    }
}

@Composable
internal fun PageTitle(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.headlineSmall,
        color = MaterialTheme.colorScheme.primary,
        textAlign = TextAlign.Center,
        modifier = Modifier
            .fillMaxWidth()
            .semantics { heading() },
    )
}

@Composable
private fun FailureDialog(message: String, onDismiss: () -> Unit) {
    HingeClearAlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.semantics { testTagsAsResourceId = true },
        content = HingeClearAlertContent(
            title = { Text("שגיאה") },
            text = { Text(message) },
            confirmButton = {
                TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) {
                    Text("אישור")
                }
            },
        ),
    )
}

private const val CAPSULE_CLEARANCE_DP = 80
