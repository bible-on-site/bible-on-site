package com.tanah.daily929.dev.reminders

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.tanah.daily929.dev.shell.ShellStartupBinder

/** Receives local alarms and restores the rolling window when Android invalidates it. */
class DailyReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val scheduler = DailyReminderScheduler(context)
        val readCatalog = ShellStartupBinder.catalogRead(context.applicationContext).blockingRead
        when (intent.action) {
            DailyReminderScheduler.ACTION_DELIVER -> {
                val pendingResult = goAsync()
                scheduler.deliver(intent, readCatalog, pendingResult::finish)
            }
            DailyReminderScheduler.ACTION_EXPIRE -> {
                val pendingResult = goAsync()
                scheduler.expire(intent, pendingResult::finish)
            }
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED,
            Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED,
            -> {
                val pendingResult = goAsync()
                scheduler.refresh(readCatalog, pendingResult::finish)
            }
        }
    }
}
