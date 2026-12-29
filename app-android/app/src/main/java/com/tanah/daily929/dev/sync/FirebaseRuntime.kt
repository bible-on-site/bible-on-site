package com.tanah.daily929.dev.sync

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.tanah.daily929.dev.migration.FirebasePersistenceContract
import com.tanah.daily929.dev.migration.FirebaseServiceConfiguration
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/** Shared programmatic Firebase bootstrap from the bundled `google-services.json`. */
internal object FirebaseRuntime {
    private const val GOOGLE_SERVICES_ASSET_NAME = "google-services.json"

    /** Parses the bundled asset into the production wiring configuration. */
    fun loadConfiguration(context: Context): FirebaseServiceConfiguration.Configuration? {
        val document = runCatching {
            context.assets.open(GOOGLE_SERVICES_ASSET_NAME).use { input ->
                Json.parseToJsonElement(input.readBytes().decodeToString()) as? JsonObject
            }
        }.getOrNull() ?: return null
        return FirebaseServiceConfiguration.parse(document)
    }

    /** Initializes the default Firebase app once from the bundled configuration. */
    @Synchronized
    fun ensureDefaultApp(
        context: Context,
        configuration: FirebaseServiceConfiguration.Configuration,
    ) {
        val existing = FirebaseApp.getApps(context).any { app ->
            app.name == FirebasePersistenceContract.DEFAULT_FIREBASE_APP_NAME
        }
        if (existing) {
            return
        }
        val options = FirebaseOptions.Builder()
            .setApplicationId(configuration.mobileSdkAppId)
            .setApiKey(configuration.apiKey)
            .setProjectId(configuration.projectId)
            .setGcmSenderId(configuration.projectNumber)
            .build()
        FirebaseApp.initializeApp(context, options)
    }
}
