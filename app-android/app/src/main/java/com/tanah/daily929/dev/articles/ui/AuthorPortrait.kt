package com.tanah.daily929.dev.articles.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.articles.AuthorPortraitPolicy
import com.tanah.daily929.dev.articles.BitmapAuthorPortraitLoader
import com.tanah.daily929.dev.network.ReaderAuthor

internal val LocalAuthorPortraitLoader = staticCompositionLocalOf<BitmapAuthorPortraitLoader?> { null }

@Composable
internal fun AuthorPortrait(author: ReaderAuthor, size: Dp) {
    val portraits = LocalAuthorPortraitLoader.current
    val bitmap = if (portraits == null) null else key(portraits, author.id) {
        val loaded by produceState(portraits.cached(author.id)) { value = portraits.load(author.id) }
        loaded
    }
    Box(
        Modifier.size(size).clip(CircleShape).background(MaterialTheme.colorScheme.secondaryContainer),
        contentAlignment = Alignment.Center,
    ) {
        if (bitmap != null) {
            Image(
                bitmap = bitmap.asImageBitmap(),
                contentDescription = null,
                modifier = Modifier.matchParentSize(),
                contentScale = ContentScale.Crop,
            )
        } else {
            Text(
                AuthorPortraitPolicy.initials(author.name),
                color = MaterialTheme.colorScheme.onSecondaryContainer,
                style = MaterialTheme.typography.labelSmall,
                maxLines = 1,
                modifier = Modifier.clearAndSetSemantics {},
            )
        }
    }
}

@Composable
internal fun AuthorPortraitButton(
    author: ReaderAuthor,
    onOpenAuthor: (Int) -> Unit,
) {
    TextButton(onClick = { onOpenAuthor(author.id) }) {
        AuthorPortrait(author, 28.dp)
        Spacer(Modifier.width(8.dp))
        Text(author.name)
    }
}
