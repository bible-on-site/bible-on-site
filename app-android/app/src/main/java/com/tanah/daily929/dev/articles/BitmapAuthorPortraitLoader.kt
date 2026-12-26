package com.tanah.daily929.dev.articles

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.tanah.daily929.dev.config.AndroidAppConfigurationFactory
import java.io.File

internal typealias BitmapAuthorPortraitLoader = AuthorPortraitLoader<Bitmap>

internal fun createAuthorPortraitLoader(context: Context): BitmapAuthorPortraitLoader =
    AuthorPortraitLoader(
        AndroidAppConfigurationFactory.create(context).assetsBaseUrl(),
        File(context.cacheDir, "author-portraits"),
        ::decodePortrait,
    )

private fun decodePortrait(bytes: ByteArray): Bitmap? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    if (options.outWidth <= 0 || options.outHeight <= 0) return null
    val maxSide = maxOf(options.outWidth, options.outHeight)
    options.inSampleSize = (Integer.highestOneBit((maxSide - 1) / MAX_DECODE_SIDE) * 2).coerceAtLeast(1)
    options.inJustDecodeBounds = false
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
}

private const val MAX_DECODE_SIDE = 384
