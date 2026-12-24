package com.tanah.daily929.dev.navigation

import com.tanah.daily929.dev.links.AppLink

/**
 * The deep-link pending-target channel. Port of the reference semantics:
 * links arriving before the reader loads are stored as a pending target and
 * consumed during the reader's initial load; links arriving while the app
 * runs retarget the running reader through the queued navigation path; a
 * target whose delivery fails is kept for the next appearance rather than
 * dropped.
 */
class PendingAppLinkChannel {
    private var pendingTarget: AppLink.Target? = null
    private val listeners = mutableListOf<(AppLink.Target) -> Unit>()

    /** The stored target awaiting a reader, or null when none is pending. */
    fun pendingTarget(): AppLink.Target? = pendingTarget

    /**
     * Records a link target arriving before any reader consumed it. A newer
     * link replaces an older unconsumed target — the reader only ever owes
     * the user the latest request.
     */
    fun store(target: AppLink.Target) {
        pendingTarget = target
    }

    /**
     * Consumes the pending target during a reader's initial load — the store
     * clears even when the target is null so consumption is idempotent.
     */
    fun consume(): AppLink.Target? {
        val target = pendingTarget
        pendingTarget = null
        return target
    }

    /**
     * Restores a target whose consumption failed — the reference keeps the
     * pending target for the next appearance when navigation or load fails.
     * A target already replaced by a newer link is not resurrected.
     */
    fun restore(target: AppLink.Target) {
        if (pendingTarget == null) {
            pendingTarget = target
        }
    }

    /** Subscribes to targets arriving while the app runs; returns an unsubscribe edge. */
    fun addListener(listener: (AppLink.Target) -> Unit): () -> Unit {
        listeners.add(listener)
        return { listeners.remove(listener) }
    }

    /**
     * Delivers a target arriving while the app is running to every subscriber.
     * Subscribers perform the queued-navigation retarget; failures are their
     * own boundary and never drop the stored target of record.
     */
    fun deliver(target: AppLink.Target) {
        for (listener in listeners.toList()) {
            listener(target)
        }
    }

    /**
     * The unified arrival entry point: cold-start links (no live shell yet)
     * store; running links deliver to subscribers. The caller knows whether
     * the shell is already running.
     */
    fun onLinkArrived(target: AppLink.Target, shellRunning: Boolean) {
        if (shellRunning) {
            deliver(target)
        } else {
            store(target)
        }
    }
}
