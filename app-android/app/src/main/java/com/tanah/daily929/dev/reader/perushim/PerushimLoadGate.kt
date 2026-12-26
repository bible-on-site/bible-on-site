package com.tanah.daily929.dev.reader.perushim

import java.util.concurrent.atomic.AtomicLong

/**
 * Pure generation/currency arbitration of per-perek commentary loads. A newer
 * chapter navigation or explicit invalidation immediately retires every older
 * load, including another load for the same perek, so background results can
 * never republish across rapid swipes.
 */
class PerushimLoadGate {
    private val generation = AtomicLong(0)

    @Volatile
    private var currentPerekId = 0

    /** Starts a new load generation for [perekId] and returns its stamp. */
    fun beginLoad(perekId: Int): Long {
        currentPerekId = perekId
        return generation.incrementAndGet()
    }

    /** Retires every in-flight load without selecting a new chapter. */
    fun invalidate() {
        currentPerekId = 0
        generation.incrementAndGet()
    }

    /** Whether [stamp] still belongs to the latest load of [perekId]. */
    fun isCurrent(stamp: Long, perekId: Int): Boolean =
        stamp == generation.get() && perekId == currentPerekId

    /** The perek the latest generation belongs to, or zero while invalidated. */
    fun currentPerek(): Int = currentPerekId
}
