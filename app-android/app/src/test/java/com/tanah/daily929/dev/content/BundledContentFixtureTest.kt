package com.tanah.daily929.dev.content

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Shared-repository golden coverage proving the Kotlin contract against the current bundled snapshots. */
class BundledContentFixtureTest {
    /** Verifies the production Tanah snapshot has the full client schema and canonical 929-perek inventory. */
    @Test
    fun `shared tanah snapshot satisfies the native schema contract`() {
        val database = JdbcSqliteDatabase.Factory.openReadOnly(
            repositoryFile("app/BibleOnSite/Resources/Raw/${BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME}"),
        )

        database.use { opened ->
            assertTrue(
                ContentDatabaseValidator.validate(opened, BundledContentDatabaseContracts.TANAH_VIEW)
                    is ContentDatabaseValidation.Valid,
            )
            val perekCount = opened.query("SELECT COUNT(*) AS count FROM tanah_perek") { row ->
                row.long("count")
            }.single()
            assertEquals(929L, perekCount)
        }
    }

    /** Verifies the production catalog snapshot exposes a valid timestamp and priority-ordered commentary metadata. */
    @Test
    fun `shared catalog snapshot satisfies the native schema and fingerprint contract`() {
        val database = JdbcSqliteDatabase.Factory.openReadOnly(
            bundledFixture(BundledContentDatabaseContracts.PERUSHIM_CATALOG_FILE_NAME),
        )

        database.use { opened ->
            val validation = ContentDatabaseValidator.validate(opened, BundledContentDatabaseContracts.PERUSHIM_CATALOG)
            val valid = validation as ContentDatabaseValidation.Valid
            assertTrue(valid.fingerprint!!.toLong() > 0)
            val first = opened.query("SELECT name, priority FROM perush ORDER BY priority ASC LIMIT 1") { row ->
                row.string("name") to row.long("priority")
            }.single()
            assertEquals("תרגום" to 0L, first)
        }
    }

    private fun bundledFixture(fileName: String) = repositoryFile("app/BibleOnSite/Resources/Raw/$fileName")
}
