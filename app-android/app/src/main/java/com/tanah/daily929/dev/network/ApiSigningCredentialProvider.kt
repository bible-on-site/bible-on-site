package com.tanah.daily929.dev.network

import com.tanah.daily929.dev.contract.ApiSigningCredential

/**
 * Resolves the packaged API signing credential through the same channel as the
 * MAUI client: the `API_SIGNING_KEY` environment override first, then the
 * packaged `api-signing-key.txt` asset. Resolution happens once because a
 * packaged asset cannot appear mid-run; absence is cached too, preserving the
 * unsigned pass-through behavior of development builds.
 *
 * The asset reader owns Android/runtime error handling and returns `null` when
 * the asset is absent or unreadable.
 */
class ApiSigningCredentialProvider(
    private val packagedAssetReader: () -> String?,
    private val environment: (String) -> String? = { name -> System.getenv(name) },
) {
    private var credential: ApiSigningCredential? = null
    private var resolved = false

    /** Returns the cached signing credential, or `null` for the unsigned pass-through lane. */
    @Synchronized
    fun resolve(): ApiSigningCredential? {
        if (!resolved) {
            credential = ApiSigningCredential.parse(environment(ENVIRONMENT_VARIABLE))
                ?: ApiSigningCredential.parse(packagedAssetReader())
            resolved = true
        }
        return credential
    }

    /** Credential-channel constants shared with the MAUI packaging contract. */
    companion object {
        /** Environment override used for local signing tests. */
        const val ENVIRONMENT_VARIABLE = "API_SIGNING_KEY"

        /** Exact packaged asset filename used by CI secret injection. */
        const val PACKAGED_ASSET_NAME = "api-signing-key.txt"
    }
}
