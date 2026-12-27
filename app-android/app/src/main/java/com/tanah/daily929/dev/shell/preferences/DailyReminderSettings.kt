package com.tanah.daily929.dev.shell.preferences

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import com.tanah.daily929.dev.reminders.DailyReminderScheduler
import com.tanah.daily929.dev.shell.CatalogLanePayload
import com.tanah.daily929.dev.shell.HingeClearAlertContent
import com.tanah.daily929.dev.shell.HingeClearAlertDialog
import com.tanah.daily929.dev.shell.automationResourceId

@Composable
internal fun DailyReminderSettings(catalog: CatalogLanePayload, preferenceStore: PreferenceKeyValueStore) {
    val context = LocalContext.current
    val scheduler = remember(context, preferenceStore) { DailyReminderScheduler(context, preferenceStore) }
    val preferences = scheduler.preferences
    var enabled by remember(scheduler) { mutableStateOf(preferences.enabled) }
    var permissionDenied by remember { mutableStateOf(false) }
    fun save(value: Boolean) {
        preferences.enabled = value
        enabled = preferences.enabled
        scheduler.refresh({ catalog })
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted && scheduler.canNotify()) {
            save(true)
        } else {
            permissionDenied = true
        }
    }
    DailyReminderCard(enabled, preferences.canSchedule) { requested ->
        when {
            !requested -> save(false)
            scheduler.canNotify() -> save(true)
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED ->
                permission.launch(Manifest.permission.POST_NOTIFICATIONS)
            else -> permissionDenied = true
        }
    }
    if (permissionDenied) {
        ReminderPermissionDialog(
            onDismiss = { permissionDenied = false },
            openSettings = {
                permissionDenied = false
                val settings = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                } else {
                    val packageUri = Uri.fromParts("package", context.packageName, null)
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)
                }
                context.startActivity(settings)
            },
        )
    }
}

@Composable
private fun DailyReminderCard(enabled: Boolean, available: Boolean, onCheckedChange: (Boolean) -> Unit) {
    val label = stringResource(R.string.daily_reminder_label)
    val description = if (available) R.string.daily_reminder_description else R.string.daily_reminder_upgrade_pending
    Surface(
        shape = MaterialTheme.shapes.medium,
        tonalElevation = 1.dp,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(
                text = stringResource(R.string.daily_reminder_section),
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.semantics { heading() },
            )
            Row(
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(label, style = MaterialTheme.typography.bodyLarge)
                    Text(
                        stringResource(description),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Switch(
                    checked = enabled,
                    enabled = available || enabled,
                    onCheckedChange = onCheckedChange,
                    modifier = Modifier.automationResourceId("DailyPerekPushSwitch", label),
                )
            }
        }
    }
}

@Composable
private fun ReminderPermissionDialog(onDismiss: () -> Unit, openSettings: () -> Unit) {
    HingeClearAlertDialog(
        onDismissRequest = onDismiss,
        content = HingeClearAlertContent(
            title = { Text(stringResource(R.string.daily_reminder_permission_title)) },
            text = { Text(stringResource(R.string.daily_reminder_permission_body)) },
            confirmButton = {
                TextButton(onClick = openSettings) { Text(stringResource(R.string.daily_reminder_open_settings)) }
            },
            dismissButton = {
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.daily_reminder_cancel)) }
            },
        ),
    )
}
