package com.tanah.daily929.dev

import android.content.res.Configuration
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationGalleryView
import kotlinx.coroutines.Job

/** Runs the protected detach path of a view that a direct view test never added to a window. */
internal fun detachPerekIllustrationGallery(gallery: PerekIllustrationGalleryView) {
    val detach = PerekIllustrationGalleryView::class.java.getDeclaredMethod("onDetachedFromWindow")
    detach.isAccessible = true
    detach.invoke(gallery)
}

/**
 * Reads the frame's current pixel-load job. A detached gallery's resource use is not
 * user-visible, so this lifecycle regression probe intentionally inspects the frame.
 */
internal fun perekIllustrationFrameLoadJob(gallery: PerekIllustrationGalleryView): Job? {
    val frame = checkNotNull(gallery.getChildAt(0)) { "gallery frame is missing" }
    val loadJob = frame.javaClass.getDeclaredField("loadJob")
    loadJob.isAccessible = true
    return loadJob.get(frame) as Job?
}

/** Runs the production configuration-change path with a controlled night mode. */
internal fun changePerekIllustrationGalleryNightMode(gallery: PerekIllustrationGalleryView, dark: Boolean) {
    val configuration = Configuration(gallery.resources.configuration)
    val nightMode = if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
    configuration.uiMode = (configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or nightMode
    gallery.dispatchConfigurationChanged(configuration)
}
