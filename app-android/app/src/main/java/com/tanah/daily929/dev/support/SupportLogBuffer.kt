package com.tanah.daily929.dev.support

import java.util.Date

internal class SupportLogBuffer(private val capacity: Int = DEFAULT_CAPACITY) {
    private val events = ArrayDeque<String>()

    init {
        require(capacity > 0)
    }

    @Synchronized
    fun append(message: String, timestampMillis: Long = System.currentTimeMillis()) {
        if (events.size == capacity) events.removeFirst()
        val timestamp = supportUtcFormat(SUPPORT_TIMESTAMP_FORMAT).format(Date(timestampMillis))
        events.addLast("$timestamp ${SupportLogRedactor.redact(message)}")
    }

    @Synchronized
    fun snapshot(): List<String> = events.map(SupportLogRedactor::redact)

    companion object {
        val runtime = SupportLogBuffer()
        private const val DEFAULT_CAPACITY = 100
    }
}
