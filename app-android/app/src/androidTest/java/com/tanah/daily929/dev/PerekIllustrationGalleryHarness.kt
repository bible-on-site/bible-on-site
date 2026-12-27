package com.tanah.daily929.dev

import android.content.res.Configuration
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationGalleryView

/** Runs the protected detach path of a view that a direct view test never added to a window. */
internal fun detachPerekIllustrationGallery(gallery: PerekIllustrationGalleryView) {
    val detach = PerekIllustrationGalleryView::class.java.getDeclaredMethod("onDetachedFromWindow")
    detach.isAccessible = true
    detach.invoke(gallery)
}

/** Runs the production configuration-change path with a controlled night mode. */
internal fun changePerekIllustrationGalleryNightMode(gallery: PerekIllustrationGalleryView, dark: Boolean) {
    val configuration = Configuration(gallery.resources.configuration)
    val nightMode = if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
    configuration.uiMode = (configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or nightMode
    gallery.dispatchConfigurationChanged(configuration)
}
