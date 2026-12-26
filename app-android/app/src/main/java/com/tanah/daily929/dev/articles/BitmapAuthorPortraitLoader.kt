package com.tanah.daily929.dev.articles

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import com.tanah.daily929.dev.config.AndroidAppConfigurationFactory
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException

internal typealias BitmapAuthorPortraitLoader = AuthorPortraitLoader<Bitmap>

internal fun createAuthorPortraitLoader(context: Context): BitmapAuthorPortraitLoader =
    AuthorPortraitLoader(
        AndroidAppConfigurationFactory.create(context).assetsBaseUrl(),
        File(context.cacheDir, "author-portraits"),
        ::decodePortrait,
    )

internal fun decodePortrait(bytes: ByteArray): Bitmap? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    if (options.outWidth <= 0 || options.outHeight <= 0) return null
    val maxSide = maxOf(options.outWidth, options.outHeight)
    options.inSampleSize = (Integer.highestOneBit((maxSide - 1) / MAX_DECODE_SIDE) * 2).coerceAtLeast(1)
    options.inJustDecodeBounds = false
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)?.let { bitmap ->
        orientPortrait(bitmap, portraitOrientation(bytes))
    }
}

private fun portraitOrientation(bytes: ByteArray): Int = try {
    ExifInterface(ByteArrayInputStream(bytes))
        .getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_UNDEFINED)
} catch (_: IOException) {
    ExifInterface.ORIENTATION_UNDEFINED
}

private fun orientPortrait(bitmap: Bitmap, orientation: Int): Bitmap {
    val matrix = Matrix()
    when (orientation) {
        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
        ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(HALF_TURN)
        ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.setScale(1f, -1f)
        ExifInterface.ORIENTATION_TRANSPOSE -> {
            matrix.setRotate(QUARTER_TURN)
            matrix.postScale(-1f, 1f)
        }
        ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(QUARTER_TURN)
        ExifInterface.ORIENTATION_TRANSVERSE -> {
            matrix.setRotate(-QUARTER_TURN)
            matrix.postScale(-1f, 1f)
        }
        ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(-QUARTER_TURN)
        else -> return bitmap
    }
    val oriented = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    if (oriented !== bitmap) bitmap.recycle()
    return oriented
}

private const val MAX_DECODE_SIDE = 384
private const val QUARTER_TURN = 90f
private const val HALF_TURN = 180f
