package com.tanah.daily929.dev.reader.ui

internal class ReaderScrollOrigin {
    var userDriven: Boolean = false
        private set

    fun <T> during(userDriven: Boolean, action: () -> T): T {
        val previous = this.userDriven
        this.userDriven = userDriven
        return try {
            action()
        } finally {
            this.userDriven = previous
        }
    }
}
