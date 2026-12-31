package com.tanah.daily929.dev

import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.shell.CatalogLanePayload
import com.tanah.daily929.dev.shell.ProductShellActivity
import com.tanah.daily929.dev.startup.StartupPipeline

/** The internal validation lane launches the native product shell. */
class MainActivity : ProductShellActivity() {
    override val articleService: ReaderGraphQLService? get() = articleServiceOverride

    override fun startupCatalogRead(): StartupPipeline.LocalRead<CatalogLanePayload> =
        startupCatalogReadOverride?.invoke(this) ?: super.startupCatalogRead()

    internal companion object {
        @Volatile
        var articleServiceOverride: ReaderGraphQLService? = null

        @Volatile
        var startupCatalogReadOverride: (
            (ProductShellActivity) -> StartupPipeline.LocalRead<CatalogLanePayload>
        )? = null
    }
}
