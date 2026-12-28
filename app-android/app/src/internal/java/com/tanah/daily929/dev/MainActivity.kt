package com.tanah.daily929.dev

import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.shell.ProductShellActivity

/** The internal validation lane launches the native product shell. */
class MainActivity : ProductShellActivity() {
    override val articleService: ReaderGraphQLService? get() = articleServiceOverride

    internal companion object {
        @Volatile
        var articleServiceOverride: ReaderGraphQLService? = null
    }
}
