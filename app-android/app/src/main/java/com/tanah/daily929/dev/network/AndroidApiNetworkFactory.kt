package com.tanah.daily929.dev.network

import android.content.Context
import android.util.Log
import java.io.IOException

/**
 * Android runtime edge for reading trimmed packaged asset values.
 * Missing or unreadable assets degrade to `null`, matching the MAUI packaged
 * configuration fallback; no asset content is logged.
 */
class AndroidPackagedAssetReader(context: Context) {
    private val assets = context.applicationContext.assets

    /** Reads [assetName] as UTF-8 text and trims surrounding whitespace. */
    fun readTrimmed(assetName: String): String? = try {
        val value = assets.open(assetName).bufferedReader(Charsets.UTF_8).use { input -> input.readText() }.trim()
        if (value.isEmpty()) null else value
    } catch (ex: IOException) {
        Log.w(TAG, "Packaged config '$assetName' unreadable: ${ex.message}")
        null
    }

    private companion object {
        private const val TAG = "AndroidPackagedAsset"
    }
}

/** Factory for the Android runtime edge of the API network contract. */
object AndroidApiNetworkFactory {
    /**
     * Creates the signing transport wired to the packaged-asset credential
     * channel and the platform HTTP transport. It contains no production
     * credential; unsigned development builds pass through unchanged.
     */
    fun createSigningTransport(context: Context): ApiTransport {
        val assetReader = AndroidPackagedAssetReader(context)
        return SigningApiTransport(
            credentialProvider = ApiSigningCredentialProvider(
                packagedAssetReader = {
                    assetReader.readTrimmed(ApiSigningCredentialProvider.PACKAGED_ASSET_NAME)
                },
            ),
            delegate = JavaNetApiTransport(),
        )
    }
}
