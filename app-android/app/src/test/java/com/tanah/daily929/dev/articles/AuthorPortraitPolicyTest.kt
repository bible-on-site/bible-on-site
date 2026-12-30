package com.tanah.daily929.dev.articles

import org.junit.Assert.assertEquals
import org.junit.Test

internal class AuthorPortraitPolicyTest {
    @Test
    fun resolvesTheHighResolutionAssetUnderTheConfiguredBase() {
        assertEquals(
            "https://assets.example/authors/high-res/12.jpg",
            AuthorPortraitPolicy.url("https://assets.example/", 12),
        )
        assertEquals(
            "http://10.0.2.2:4566/prefix/authors/high-res/1.jpg",
            AuthorPortraitPolicy.url("http://10.0.2.2:4566/prefix", 1),
        )
    }

    @Test
    fun usesTheFirstTwoNameInitialsAfterHonorifics() {
        for (prefix in listOf("", "הרב ", "ד\"ר ", "ד״ר ", "פרופ' ", "ר׳ ", "הרב ד\"ר ")) {
            assertEquals("אי", AuthorPortraitPolicy.initials("  ${prefix}אַהֲרֹן  יצחק כהן "))
        }
    }

    @Test
    fun handlesSingleAndEmptyNames() {
        assertEquals("מ", AuthorPortraitPolicy.initials("משה"))
        assertEquals("?", AuthorPortraitPolicy.initials("  "))
        assertEquals("?", AuthorPortraitPolicy.initials("הרב"))
    }
}
