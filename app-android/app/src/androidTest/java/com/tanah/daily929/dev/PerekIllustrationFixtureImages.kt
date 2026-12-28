package com.tanah.daily929.dev

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import java.io.File

/** Writes a real WebP fixture with a deterministic hue and large ordinal mark. */
@Suppress("DEPRECATION") // API 24-29 expose only the original WebP encoder constant.
internal fun writePerekIllustrationWebpFixture(target: File, number: Int) {
    target.parentFile?.mkdirs()
    val bitmap = Bitmap.createBitmap(FIXTURE_WIDTH, FIXTURE_HEIGHT, Bitmap.Config.ARGB_8888)
    try {
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.HSVToColor(floatArrayOf(number * 100f, 0.5f, 0.8f)))
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = 240f
            textAlign = Paint.Align.CENTER
        }
        canvas.drawText(number.toString(), FIXTURE_WIDTH / 2f, 310f, paint)
        target.outputStream().use { output ->
            check(bitmap.compress(Bitmap.CompressFormat.WEBP, FIXTURE_QUALITY, output)) {
                "WebP fixture compression failed"
            }
        }
    } finally {
        bitmap.recycle()
    }
}

internal const val FIXTURE_WIDTH = 800
internal const val FIXTURE_HEIGHT = 450
private const val FIXTURE_QUALITY = 95
