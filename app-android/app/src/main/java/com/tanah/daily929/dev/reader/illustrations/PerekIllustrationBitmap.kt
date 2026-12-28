package com.tanah.daily929.dev.reader.illustrations

import android.graphics.Bitmap
import android.graphics.BitmapFactory

/** Decodes display bytes with both pixel dimensions bounded before allocation. */
internal fun decodeIllustration(bytes: ByteArray): Bitmap? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    if (options.outWidth <= 0 || options.outHeight <= 0) return null
    options.inSampleSize = illustrationSampleSize(
        options.outWidth,
        options.outHeight,
        MAX_DECODE_WIDTH_PX,
        MAX_DECODE_HEIGHT_PX,
    )
    options.inJustDecodeBounds = false
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
}

/** Smallest power-of-two sample that keeps both scaled dimensions within their caps. */
internal fun illustrationSampleSize(width: Int, height: Int, maxWidth: Int, maxHeight: Int): Int {
    if (minOf(width, height, maxWidth, maxHeight) <= 0) return 1
    val ratio = maxOf(ceilDiv(width, maxWidth), ceilDiv(height, maxHeight))
    var sample = 1
    while (sample < ratio && sample <= Int.MAX_VALUE / 2) {
        sample *= 2
    }
    return sample
}

private fun ceilDiv(size: Int, bound: Int): Int = (size - 1) / bound + 1

internal const val MAX_DECODE_WIDTH_PX = 1600
internal const val MAX_DECODE_HEIGHT_PX = 1600
