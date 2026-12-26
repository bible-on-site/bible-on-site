package com.tanah.daily929.dev.tanahpedia

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun PediaImageCard(image: PediaImage) {
    val bitmap by produceState<ImageBitmap?>(null, image.url) {
        value = withContext(Dispatchers.IO) { fetchPediaImage(image.url) }
    }
    Column {
        bitmap?.let {
            Image(
                it, image.altText ?: image.caption, Modifier.fillMaxWidth().heightIn(max = 320.dp),
                contentScale = ContentScale.Fit,
            )
        }
        image.caption?.let { PediaText(it) }
        listOfNotNull(image.creditLine ?: image.creator, image.sourceName, image.licenseName)
            .takeIf { it.isNotEmpty() }?.joinToString(" - ")?.let { PediaText(it) }
    }
}

private fun fetchPediaImage(url: String): ImageBitmap? {
    val uri = runCatching { URI(url) }.getOrNull()
        ?.takeIf { it.scheme == "https" && !it.host.isNullOrBlank() } ?: return null
    return try {
        val connection = uri.toURL().openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = IMAGE_TIMEOUT_MILLIS
            connection.readTimeout = IMAGE_TIMEOUT_MILLIS
            connection.inputStream.use { BitmapFactory.decodeStream(it)?.asImageBitmap() }
        } finally {
            connection.disconnect()
        }
    } catch (_: IOException) {
        null
    }
}

private const val IMAGE_TIMEOUT_MILLIS = 5_000
