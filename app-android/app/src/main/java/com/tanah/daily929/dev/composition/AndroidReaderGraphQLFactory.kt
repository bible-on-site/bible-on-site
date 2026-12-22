package com.tanah.daily929.dev.composition

import android.content.Context
import com.tanah.daily929.dev.config.AndroidAppConfigurationFactory
import com.tanah.daily929.dev.diagnostics.AndroidPlatformDiagnostics
import com.tanah.daily929.dev.network.AndroidApiNetworkFactory
import com.tanah.daily929.dev.network.ReaderGraphQLService

/** Factory for the Android runtime composition of the reader GraphQL contract. */
object AndroidReaderGraphQLFactory {
    /**
     * Creates the reader service wired to the layered endpoint configuration,
     * packaged/environment signing credential channel, platform HTTP transport,
     * and Android structured diagnostics edge. No network exchange is started
     * here, and no production credential is embedded by this factory.
     */
    fun create(context: Context): ReaderGraphQLService {
        val applicationContext = context.applicationContext
        return ReaderGraphQLServiceFactory(
            configuration = AndroidAppConfigurationFactory.create(applicationContext),
            transport = AndroidApiNetworkFactory.createSigningTransport(applicationContext),
            diagnosticLogger = AndroidPlatformDiagnostics.createLogger(),
        ).create()
    }
}
