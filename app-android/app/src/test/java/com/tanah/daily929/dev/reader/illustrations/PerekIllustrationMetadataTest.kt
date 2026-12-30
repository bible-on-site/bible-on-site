package com.tanah.daily929.dev.reader.illustrations

import com.tanah.daily929.dev.network.GetStarterOperation.PerekIllustration
import com.tanah.daily929.dev.network.GetStarterOperation.PerekIllustrationVariant
import org.junit.Assert.assertEquals
import org.junit.Test

/** Gallery participation, ordering and text rules. */
class PerekIllustrationMetadataTest {
    private companion object {
        const val DISPLAY = "display"
        const val WEBP = "webp"
        const val CAPTION = "caption"
        const val PLAIN = "plain"
    }

    /** Only WebP display variants participate. */
    @Test
    fun `gallery keeps webp display entries in editorial order with their widest variant`() {
        val galleries = galleriesByPerek(
            listOf(
                illustration(id = 3, sortOrder = 2, variant(DISPLAY, WEBP, 100, "c")),
                illustration(id = 2, sortOrder = 1, variant(DISPLAY, WEBP, 100, "b")),
                illustration(
                    id = 1,
                    sortOrder = 2,
                    variant(DISPLAY, WEBP, 100, "a-small"),
                    variant(DISPLAY, WEBP, 900, "a-large"),
                    variant("thumbnail", WEBP, 2000, "a-thumb"),
                ),
                illustration(id = 4, sortOrder = 0, variant(DISPLAY, "png", 100, "d")),
            ),
        )

        assertEquals(listOf("b", "a-large", "c"), galleries.getValue(1).map { it.s3Key })
    }

    /** Image description and default frame shape. */
    @Test
    fun `accessibility text falls back from alt text to description to caption`() {
        val item = galleriesByPerek(listOf(illustration(1, 0, variant(DISPLAY, WEBP, 0, "a"))))
            .getValue(1).single()

        assertEquals("alt", item.accessibilityDescription)
        assertEquals("description", item.copy(altText = " ").accessibilityDescription)
        assertEquals(CAPTION, item.copy(altText = "", description = null).accessibilityDescription)
        assertEquals(16.0 / 9.0, item.aspectRatio, 0.0001)
    }

    /** The bounded markdown subset. */
    @Test
    fun `caption bolds only emphasis spans and appends the credit`() {
        val caption = galleryCaption(PLAIN, "a **bold** _x_", "credit")

        assertEquals("a bold _x_ · credit", caption.text)
        assertEquals(listOf(2..5), caption.bold)
        assertEquals(PLAIN, galleryCaption(PLAIN, "", " ").text)
    }

    private fun illustration(id: Int, sortOrder: Int, vararg variants: PerekIllustrationVariant) =
        PerekIllustration(
            id = id,
            perekId = 1,
            sortOrder = sortOrder,
            altText = "alt",
            caption = CAPTION,
            captionMarkdown = null,
            description = "description",
            credit = null,
            variants = variants.toList(),
        )

    private fun variant(role: String, format: String, width: Int, key: String) =
        PerekIllustrationVariant(role, format, width, height = 0, s3Key = key, bytes = null)
}
