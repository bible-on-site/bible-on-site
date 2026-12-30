package com.tanah.daily929.dev.calendar.pdf

import com.tanah.daily929.dev.calendar.learning.CalendarSelection
import com.tanah.daily929.dev.calendar.learning.CalendarViewMode
import com.tanah.daily929.dev.network.ApiHttpRequest
import com.tanah.daily929.dev.network.ApiTransport
import java.io.IOException
import java.net.URI
import java.util.Locale
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

internal class CalendarPdfRequest(selection: CalendarSelection) {
    private val month = selection.month.year * 100 + selection.month.month
    private val cycle = (selection.cycle ?: 1).coerceAtLeast(1)
    private val view = selection.view.name.lowercase(Locale.ROOT)
    private val artifactKey = when (selection.view) {
        CalendarViewMode.MONTH -> "month:$month"
        CalendarViewMode.YEAR -> "year:${selection.month.year}"
        CalendarViewMode.CYCLE -> "cycle:$cycle"
    }

    fun resolve(resolver: CalendarPdfAssetResolver, website: String): String {
        val asset = try {
            resolver.tryResolve(artifactKey)
        } catch (error: ExecutionException) {
            System.err.println("Calendar PDF asset resolution failed: ${error.cause?.javaClass?.simpleName}")
            null
        }
        return asset?.toString() ?: "${website.trimEnd('/')}/api/calendar-pdf?month=$month&view=$view&cycle=$cycle"
    }
}

/**
 * Resolves published calendar PDFs against the shared assets base URL.
 *
 * Pass the layered app configuration's assets URL and an unsigned transport.
 * Lookups can block and must run off the UI thread.
 */
class CalendarPdfAssetResolver(
    private val transport: ApiTransport,
    assetsBaseUrl: String,
    private val cacheTtlMillis: Long = MANIFEST_TTL_MILLIS,
    private val nowMillis: () -> Long = { System.nanoTime() / NANOS_PER_MILLI },
) {
    private val assetsBase = ApiHttpRequest.validateHttpUri(URI.create(assetsBaseUrl.trim().trimEnd('/') + "/"))
        .also { require(it.rawQuery == null) }
    private val gate = Any()
    private var cache: CachedManifest? = null
    private var inFlight: FutureTask<Manifest?>? = null

    /** Returns the published PDF URI, or null to let the caller use the website fallback. */
    fun tryResolve(artifactKey: String): URI? {
        val objectKey = manifest()?.artifacts?.get(artifactKey)?.objectKey ?: return null
        return resolveObject(objectKey)
    }

    private fun manifest(): Manifest? {
        val pending = synchronized(gate) {
            val hit = cache
            if (hit != null && nowMillis() - hit.fetchedAt < cacheTtlMillis) {
                return hit.manifest
            }
            inFlight ?: FutureTask(::fetchManifest).also { inFlight = it }
        }
        return try {
            pending.run()
            pending.get()
        } finally {
            synchronized(gate) {
                if (pending.isDone && inFlight === pending) {
                    inFlight = null
                }
            }
        }
    }

    private fun fetchManifest(): Manifest? = try {
        val response = transport.execute(
            ApiHttpRequest(
                method = "GET",
                uri = assetsBase.resolve(MANIFEST_PATH),
                headers = mapOf("Cache-Control" to "no-cache, no-store"),
            ),
        )
        if (response.statusCode in HTTP_SUCCESS_RANGE) {
            json.decodeFromString<Manifest?>(response.body.toString(Charsets.UTF_8))
                ?.takeIf { it.version == MANIFEST_VERSION }
                ?.also { manifest ->
                    synchronized(gate) { cache = CachedManifest(nowMillis(), manifest) }
                }
        } else {
            null
        }
    } catch (_: IOException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }

    private fun resolveObject(objectKey: String): URI? {
        val relative = try {
            URI.create(objectKey)
        } catch (_: IllegalArgumentException) {
            return null
        }
        val path = relative.path.orEmpty()
        val isRelativePath = !relative.isAbsolute && relative.rawAuthority == null &&
            relative.rawQuery == null && relative.rawFragment == null
        val staysUnderBase = path.isNotBlank() && !path.startsWith('/') &&
            path.split('/').none { it == "." || it == ".." }
        return relative.takeIf { isRelativePath && staysUnderBase }?.let(assetsBase::resolve)
    }

    private data class CachedManifest(val fetchedAt: Long, val manifest: Manifest)

    @Serializable
    private data class Manifest(val version: Int, val artifacts: Map<String, Artifact?>? = null)

    @Serializable
    private data class Artifact(@SerialName("object") val objectKey: String? = null)

    private companion object {
        private const val MANIFEST_PATH = "generated/calendar-pdf/manifest.json"
        private const val MANIFEST_VERSION = 1
        private const val MANIFEST_TTL_MILLIS = 60_000L
        private const val NANOS_PER_MILLI = 1_000_000L
        private val HTTP_SUCCESS_RANGE = 200..299
        private val json = Json { ignoreUnknownKeys = true }
    }
}
