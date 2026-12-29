package com.tanah.daily929.dev.tanahpedia

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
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

internal typealias PediaImageLoader = (String) -> ImageBitmap?

/** Image loading is a composition dependency so entry signatures stay stable and tests can substitute pixels. */
internal val LocalPediaImageLoader = staticCompositionLocalOf<PediaImageLoader> { ::fetchPediaImage }

@Composable
internal fun PediaImageCard(image: PediaImage, openLink: (String) -> Unit) {
    val imageLoader = LocalPediaImageLoader.current
    val bitmap by produceState<ImageBitmap?>(null, image.url, imageLoader) {
        value = withContext(Dispatchers.IO) { imageLoader(image.url) }
    }
    Column {
        bitmap?.let {
            Image(
                it, image.altText ?: image.caption, Modifier.fillMaxWidth().heightIn(max = 320.dp),
                contentScale = ContentScale.Fit,
            )
        }
        image.caption?.let { PediaText(it) }
        ImageAttribution(image, openLink)
    }
}

@Composable
private fun ImageAttribution(image: PediaImage, openLink: (String) -> Unit) {
    val attribution = pediaImageAttribution(image)
    if (attribution.isEmpty()) return
    var expanded by rememberSaveable { mutableStateOf(false) }
    TextButton(onClick = { expanded = !expanded }) {
        Text(if (expanded) "הסתרת פרטי ייחוס" else "פרטי ייחוס לתמונה")
    }
    if (expanded) {
        attribution.forEach { (label, url) ->
            if (url == null) PediaText(label) else TextButton(onClick = { openLink(url) }) { Text(label) }
        }
    }
}

internal fun pediaImageAttribution(image: PediaImage): List<Pair<String, String?>> = buildList {
    (image.creditLine?.takeIf(String::isNotBlank) ?: image.creator?.takeIf(String::isNotBlank))?.let {
        add(it to null)
    }
    attributionLink("מקור", image.sourceName, image.sourceUrl)?.let(::add)
    val license = image.licenseName?.takeIf(String::isNotBlank) ?: "נחלת הכלל".takeIf { image.isPublicDomain }
    attributionLink("רישיון", license, image.licenseUrl)?.let(::add)
    image.modifications?.takeIf(String::isNotBlank)?.let { add("שינויים: $it" to null) }
}

private fun attributionLink(title: String, name: String?, url: String?): Pair<String, String?>? {
    val displayName = name?.takeIf(String::isNotBlank)
    val link = url?.takeIf(String::isNotBlank)
    if (displayName == null && link == null) return null
    return (displayName?.let { "$title: $it" } ?: title) to link
}

internal fun fetchPediaImage(url: String): ImageBitmap? {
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
