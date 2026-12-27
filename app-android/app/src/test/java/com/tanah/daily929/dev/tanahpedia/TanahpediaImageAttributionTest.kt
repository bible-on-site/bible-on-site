package com.tanah.daily929.dev.tanahpedia

import org.junit.Assert.assertEquals
import org.junit.Test

/** Attribution content displayed by the expandable image details. */
class TanahpediaImageAttributionTest {
    /** Source and license names retain their URL actions alongside the original credits. */
    @Test
    fun `image attribution exposes named links and modification details`() {
        val image = PediaImage(
            imageId = "image",
            url = "https://example.com/image",
            creator = "Creator",
            sourceName = "Archive",
            sourceUrl = "https://example.com/source",
            licenseName = "CC BY",
            licenseUrl = "https://example.com/license",
            isPublicDomain = false,
            modifications = "Cropped",
        )
        assertEquals(
            listOf(
                "Creator" to null,
                "מקור: Archive" to image.sourceUrl,
                "רישיון: CC BY" to image.licenseUrl,
                "שינויים: Cropped" to null,
            ),
            pediaImageAttribution(image),
        )
    }

    /** Missing values do not add empty attribution rows. */
    @Test
    fun `blank attribution is hidden but a public domain image retains its license description`() {
        val image = PediaImage("image", "https://example.com/image", sourceName = " ", isPublicDomain = false)
        assertEquals(emptyList<Pair<String, String?>>(), pediaImageAttribution(image))
        assertEquals(listOf("רישיון: נחלת הכלל" to null), pediaImageAttribution(image.copy(isPublicDomain = true)))
    }
}
