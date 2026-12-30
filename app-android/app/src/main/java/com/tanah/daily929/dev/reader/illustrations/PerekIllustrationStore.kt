package com.tanah.daily929.dev.reader.illustrations

import com.tanah.daily929.dev.network.GetStarterOperation
import java.util.concurrent.CopyOnWriteArraySet

/** One gallery entry: the metadata the reader renders for a participating illustration. */
internal data class GalleryIllustration(
    val s3Key: String,
    val width: Int,
    val height: Int,
    val altText: String,
    val caption: String,
    val captionMarkdown: String?,
    val description: String?,
    val credit: String?,
) {
    /** Reserved frame shape before pixels arrive; 16:9 when dimensions are absent. */
    val aspectRatio: Double
        get() = if (width > 0 && height > 0) width.toDouble() / height else DEFAULT_ASPECT_RATIO

    val accessibilityDescription: String
        get() = altText.takeUnless { it.isBlank() }
            ?: description?.takeUnless { it.isBlank() }
            ?: caption

    private companion object {
        const val DEFAULT_ASPECT_RATIO = 16.0 / 9.0
    }
}

/**
 * The perek's gallery in editorial order (sortOrder, then id). Only entries with
 * a WebP display variant participate, each through its widest one.
 */
internal fun galleriesByPerek(
    illustrations: List<GetStarterOperation.PerekIllustration>,
): Map<Int, List<GalleryIllustration>> = illustrations
    .sortedWith(compareBy({ it.sortOrder }, { it.id }))
    .mapNotNull { illustration ->
        val variant = illustration.variants
            .filter { it.role == "display" && it.format == "webp" && it.s3Key.isNotBlank() }
            .maxByOrNull { it.width }
            ?: return@mapNotNull null
        illustration.perekId to GalleryIllustration(
            s3Key = variant.s3Key,
            width = variant.width,
            height = variant.height,
            altText = illustration.altText,
            caption = illustration.caption,
            captionMarkdown = illustration.captionMarkdown,
            description = illustration.description,
            credit = illustration.credit,
        )
    }
    .groupBy({ it.first }, { it.second })

/** Process-wide illustration metadata, fed by the starter cache read and refresh. */
internal object PerekIllustrationStore {
    @Volatile
    private var galleries: Map<Int, List<GalleryIllustration>> = emptyMap()
    private val listeners = CopyOnWriteArraySet<() -> Unit>()

    fun forPerek(perekId: Int): List<GalleryIllustration> = galleries[perekId].orEmpty()

    /** A snapshot without readable content leaves the current metadata in place. */
    fun publish(content: GetStarterOperation.StarterSnapshot?) {
        if (content == null) return
        galleries = galleriesByPerek(content.perekIllustrations)
        listeners.forEach { it() }
    }

    /** Listeners run on the publishing thread. */
    fun addListener(listener: () -> Unit) {
        listeners.add(listener)
    }

    fun removeListener(listener: () -> Unit) {
        listeners.remove(listener)
    }
}
