package com.tanah.daily929.dev.content

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** Contract coverage for database diagnostic identities. */
class BundledContentDatabaseContractTest {
    /** Verifies the exact stable database identities used in degradation diagnostics. */
    @Test
    fun `bundled contracts pin stable diagnostic identities`() {
        assertEquals("tanah-view", BundledContentDatabaseContracts.TANAH_VIEW.diagnosticName)
        assertEquals("perushim-catalog", BundledContentDatabaseContracts.PERUSHIM_CATALOG.diagnosticName)
    }

    /** Verifies diagnostic identities cannot carry prose, user content, or unbounded runtime values. */
    @Test
    fun `contract rejects invalid diagnostic identities`() {
        for (invalid in listOf("user content", "/tmp/database", "a".repeat(97))) {
            assertThrows(invalid, IllegalArgumentException::class.java) {
                BundledContentDatabaseContracts.TANAH_VIEW.copy(diagnosticName = invalid)
            }
        }
    }
}
