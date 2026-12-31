package com.tanah.daily929.dev

import android.app.Activity
import android.app.Instrumentation
import android.os.Bundle
import android.os.Process
import android.util.Log
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import androidx.test.uiautomator.waitForStableInActiveWindow
import com.tanah.daily929.dev.articles.ArticleContentCache
import com.tanah.daily929.dev.articles.SqliteArticleContentStore
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.network.ApiHttpResponse
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.GetStarterRevisionOperation
import com.tanah.daily929.dev.network.GraphQLOperationClient
import com.tanah.daily929.dev.network.ReaderAuthor
import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.startup.StarterSnapshotCache
import com.tanah.daily929.dev.startup.StarterSnapshotRepository
import java.io.File
import java.net.URI
import java.util.concurrent.CountDownLatch
import kotlin.concurrent.thread
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeNotNull
import org.junit.Test
import org.junit.runner.RunWith

/** Host-driven probes around a real startup-refresh process kill. */
@RunWith(AndroidJUnit4::class)
class StartupCacheKillUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val appContext = instrumentation.targetContext

    /** Dispatches the sacrificial kill and post-restart verification phases selected by the host. */
    @Test
    fun probeStartupCacheAtomicity() {
        val arguments = InstrumentationRegistry.getArguments()
        val phase = arguments.getString("startupCachePhase")
        assumeNotNull(phase)
        val runId = arguments.getString("startupCacheRun").orEmpty()
        when (phase) {
            "kill" -> instrumentation.killDuringStartupRefresh(runId)
            "after" -> instrumentation.verifyStartupCacheAfterKill(runId)
            else -> error("Unknown startup cache phase: $phase")
        }
    }

    private fun Instrumentation.killDuringStartupRefresh(runId: String) {
        val store = SqliteArticleContentStore(appContext.filesDir)
        store.put(STALE_ARTICLE_ID, ArticleContentCache.Row(STALE_ARTICLE_REVISION, STALE_ARTICLE_PAYLOAD))
        store.put(REMOVED_ARTICLE_ID, ArticleContentCache.Row(STALE_ARTICLE_REVISION, STALE_ARTICLE_PAYLOAD))
        StarterSnapshotRepository.persist(
            appContext.filesDir,
            startupSnapshot(OLD_REVISION, CACHED_COUNT, fillerChars = 0),
            AndroidAtomicFileRename,
        )
        val fixture = StartupCacheFixture(KILLED_REVISION, KILLED_COUNT, KILL_PAYLOAD_CHARS)
        MainActivity.articleServiceOverride = startupService(fixture, runId)
        armStartupKillWatcher(appContext.filesDir, runId)
        val scenario = ActivityScenario.launch(MainActivity::class.java)
        scenario.onActivity { fixture.launchedActivity = it }
        assertNotNull("The sacrificial startup activity did not launch", fixture.launchedActivity)
        CountDownLatch(1).await()
    }

    private fun Instrumentation.verifyStartupCacheAfterKill(runId: String) {
        PostKillVerifier(this).verify(runId)
    }

    private inner class PostKillVerifier(
        private val instrumentation: Instrumentation,
    ) {
        fun verify(runId: String) {
            val atomicCache = verifyCompleteAtomicCache()
            val store = SqliteArticleContentStore(appContext.filesDir)
            val refreshFixture = verifyChangedStartupRefresh(store)
            val unchangedFixture = verifyUnchangedStartupRefresh()
            MainActivity.articleServiceOverride = null
            instrumentation.emitStartupCacheEvidence(
                runId,
                atomicCache,
                refreshFixture,
                unchangedFixture,
                store.revisions().size,
            )
        }

        private fun verifyCompleteAtomicCache(): AtomicCacheState {
            val cacheFile = File(appContext.filesDir, StarterSnapshotCache.CACHE_FILE_NAME)
            val persisted = cacheFile.takeIf(File::isFile)?.readText()?.let(StarterSnapshotCache::parse)
            assertNotNull("The starter cache is missing or half-written after the process kill", persisted)
            val snapshot = checkNotNull(persisted)
            val atomicRevision = snapshot.content?.revision
            assertTrue(
                "The killed refresh published an unexpected cache revision: $atomicRevision",
                atomicRevision == OLD_REVISION || atomicRevision == KILLED_REVISION,
            )
            val revision = checkNotNull(atomicRevision)
            assertEquals(PEREK_COUNT, snapshot.perekArticlesCounters.size)
            val expectedCount = when (revision) {
                OLD_REVISION -> CACHED_COUNT
                KILLED_REVISION -> KILLED_COUNT
                else -> error("Unexpected atomic revision: $revision")
            }
            assertTrue(
                "The atomic cache mixed per-perek counts from different snapshots",
                snapshot.perekArticlesCounters.all { it == expectedCount },
            )
            assertTrue(snapshot.currentGeneration)
            val orphanedTemporaryFiles = appContext.filesDir.listFiles().orEmpty()
                .count { it.name.startsWith(ATOMIC_TEMPORARY_PREFIX) }
            return AtomicCacheState(revision, expectedCount, orphanedTemporaryFiles)
        }

        private fun verifyChangedStartupRefresh(store: SqliteArticleContentStore): StartupCacheFixture {
            val fixture = StartupCacheFixture(REFRESHED_REVISION, REFRESHED_COUNT, fillerChars = 0)
            MainActivity.articleServiceOverride = startupService(fixture)
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                var original: Activity? = null
                scenario.onActivity { original = it }
                device.awaitArticleCount(REFRESHED_COUNT)
                scenario.onActivity { assertSame(original, it) }
                assertTrue(
                    "The changed snapshot never fetched the full starter payload",
                    fixture.starterCalls > 0,
                )
                assertTrue(
                    "The changed snapshot never probed the durable revision",
                    fixture.revisionCalls > 0,
                )
                instrumentation.await("stale article-body cleanup") { store.revisions().isEmpty() }
            }
            return fixture
        }

        private fun verifyUnchangedStartupRefresh(): StartupCacheFixture {
            val fixture = StartupCacheFixture(REFRESHED_REVISION, REFRESHED_COUNT, fillerChars = 0)
            MainActivity.articleServiceOverride = startupService(fixture)
            ActivityScenario.launch(MainActivity::class.java).use {
                device.awaitArticleCount(REFRESHED_COUNT)
                instrumentation.await("the unchanged-startup revision probe") { fixture.revisionCalls > 0 }
                assertEquals(
                    "An unchanged current-generation snapshot fetched the full payload",
                    0,
                    fixture.starterCalls,
                )
            }
            return fixture
        }

        private fun Instrumentation.emitStartupCacheEvidence(
            runId: String,
            atomicCache: AtomicCacheState,
            refreshFixture: StartupCacheFixture,
            unchangedFixture: StartupCacheFixture,
            staleRowsAfterRefresh: Int,
        ) {
            val evidence = "run=$runId pid=${Process.myPid()} atomicRevision=${atomicCache.revision} " +
                "orphanedTemporaryFiles=${atomicCache.orphanedTemporaryFiles} " +
                "cacheCount=${atomicCache.expectedCount} refreshFullCalls=${refreshFixture.starterCalls} " +
                "unchangedProbeCalls=${unchangedFixture.revisionCalls} " +
                "unchangedFullCalls=${unchangedFixture.starterCalls} " +
                "staleRowsAfterRefresh=$staleRowsAfterRefresh"
            sendStatus(
                2,
                Bundle().apply {
                    putString(
                        "startupCacheMeasurement",
                        listOf(
                            Process.myPid(),
                            atomicCache.revision,
                            atomicCache.orphanedTemporaryFiles,
                            refreshFixture.starterCalls,
                            unchangedFixture.revisionCalls,
                            unchangedFixture.starterCalls,
                        ).joinToString(","),
                    )
                    putString("startupCacheEvidence", evidence)
                },
            )
        }
    }

    private data class AtomicCacheState(
        val revision: String,
        val expectedCount: Int,
        val orphanedTemporaryFiles: Int,
    )

    private fun armStartupKillWatcher(directory: File, runId: String) {
        thread(name = "startup-cache-kill-watcher") {
            val deadline = System.currentTimeMillis() + KILL_WATCH_TIMEOUT_MS
            while (System.currentTimeMillis() < deadline) {
                val temporary = directory.listFiles().orEmpty()
                    .firstOrNull { it.name.startsWith(ATOMIC_TEMPORARY_PREFIX) }
                if (temporary != null) {
                    Log.i(
                        STARTUP_KILL_LOG_TAG,
                        "STARTUP_CACHE_TEMP_OBSERVED run=$runId name=${temporary.name} " +
                            "size=${temporary.length()} pid=${Process.myPid()}",
                    )
                    Process.killProcess(Process.myPid())
                }
                Thread.sleep(KILL_WATCH_POLL_MS)
            }
            Log.w(STARTUP_KILL_LOG_TAG, "STARTUP_CACHE_TEMP_NOT_OBSERVED run=$runId pid=${Process.myPid()}")
        }
    }

    private fun startupService(fixture: StartupCacheFixture, fetchStartedRunId: String? = null): ReaderGraphQLService {
        val endpoint = URI("https://startup-cache-fixture.example/graphql")
        val client = GraphQLOperationClient(endpoint, transport = { request ->
            val operation = Json.parseToJsonElement(request.body.decodeToString())
                .jsonObject.getValue("operationName").jsonPrimitive.content
            val payload = when (operation) {
                GetStarterRevisionOperation.OPERATION_NAME -> {
                    fixture.revisionCalls++
                    Json.encodeToString(GetStarterRevisionOperation.ResponseData(fixture.revision))
                }
                GetStarterOperation.OPERATION_NAME -> {
                    fixture.starterCalls++
                    if (fetchStartedRunId != null) {
                        instrumentation.sendStatus(
                            2,
                            Bundle().apply {
                                putString("startupCacheKill", "fetch-started")
                                putString("startupCacheRun", fetchStartedRunId)
                                putString("startupCachePid", Process.myPid().toString())
                            },
                        )
                    }
                    Json.encodeToString(
                        GetStarterOperation.ResponseData(
                            startupSnapshot(fixture.revision, fixture.count, fixture.fillerChars),
                        ),
                    )
                }
                else -> error("Unexpected startup cache operation: $operation")
            }
            ApiHttpResponse(HTTP_SUCCESS, """{"data":$payload}""".encodeToByteArray())
        })
        return ReaderGraphQLService(client)
    }

    private fun startupSnapshot(revision: String, count: Int, fillerChars: Int) = GetStarterOperation.StarterSnapshot(
        revision = revision,
        authors = listOf(
            ReaderAuthor(
                AUTHOR_ID,
                articlesCount = 1,
                details = if (fillerChars == 0) AUTHOR_DETAILS else AUTHOR_FILLER.repeat(fillerChars),
                name = AUTHOR_NAME,
            ),
        ),
        articles = listOf(
            GetStarterOperation.StarterArticle(
                STALE_ARTICLE_ID,
                PEREK_ID,
                AUTHOR_ID,
                null,
                ARTICLE_NAME,
                priority = 0,
                revision = REFRESHED_ARTICLE_REVISION,
            ),
        ),
        perekArticlesCounters = List(PEREK_COUNT) { count },
        articleHebrewDateOverrides = emptyList(),
        perekIllustrations = emptyList(),
    )

    private class StartupCacheFixture(
        val revision: String,
        val count: Int,
        val fillerChars: Int,
    ) {
        @Volatile var revisionCalls = 0
        @Volatile var starterCalls = 0
        @Volatile var launchedActivity: Activity? = null
    }

    private fun UiDevice.awaitArticleCount(count: Int) {
        awaitSettled(startupResource("HomeArticleCount").textStartsWith("$count "))
    }

    private fun UiDevice.awaitSettled(selector: BySelector): UiObject2 {
        assertNotNull("Missing $selector", wait(Until.findObject(selector), ADAPTIVE_STARTUP_TIMEOUT_MS))
        assertFalse(
            "Layout did not settle for $selector",
            waitForStableInActiveWindow(requireStableScreenshot = false).isTimeout,
        )
        return checkNotNull(findObject(selector)) { "$selector disappeared after layout settled" }
    }

    private fun startupResource(id: String): BySelector = By.res(ADAPTIVE_AUTOMATION_PACKAGE, id)

    private companion object {
        private const val PEREK_COUNT = 929
        private const val PEREK_ID = 1
        private const val AUTHOR_ID = 7
        private const val AUTHOR_NAME = "רבי מאיר"
        private const val AUTHOR_DETAILS = "ביוגרפיה"
        private const val AUTHOR_FILLER = "ח"
        private const val ARTICLE_NAME = "מאמר בדיקת הפעלה"
        private const val STALE_ARTICLE_ID = 701
        private const val REMOVED_ARTICLE_ID = 702
        private const val STALE_ARTICLE_REVISION = 1
        private const val REFRESHED_ARTICLE_REVISION = 2
        private const val STALE_ARTICLE_PAYLOAD = "{}"
        private const val OLD_REVISION = "old"
        private const val KILLED_REVISION = "killed"
        private const val REFRESHED_REVISION = "refreshed"
        private const val CACHED_COUNT = 4
        private const val KILLED_COUNT = 8
        private const val REFRESHED_COUNT = 11
        private const val KILL_PAYLOAD_CHARS = 4_000_000
        private const val KILL_WATCH_TIMEOUT_MS = 20_000L
        private const val KILL_WATCH_POLL_MS = 1L
        private const val ATOMIC_TEMPORARY_PREFIX = ".atomic-text-"
        private const val STARTUP_KILL_LOG_TAG = "StartupCacheKill"
        private const val HTTP_SUCCESS = 200
    }
}
