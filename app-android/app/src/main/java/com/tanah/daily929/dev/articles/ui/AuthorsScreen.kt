package com.tanah.daily929.dev.articles.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.articles.AuthorsIndex
import com.tanah.daily929.dev.articles.AuthorsListState
import com.tanah.daily929.dev.articles.AuthorsPolicy
import com.tanah.daily929.dev.navigation.ShellRoute.ScaffoldDestination
import com.tanah.daily929.dev.network.ReaderAuthor
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.scaffoldTitle

@Composable
internal fun AuthorsScreen(
    authors: List<ReaderAuthor>?,
    loading: Boolean,
    capsuleVisible: Boolean,
    contentMaxWidthDp: Float,
    onRetry: () -> Unit,
    onOpenAuthor: (Int) -> Unit,
) {
    var phrase by rememberSaveable { mutableStateOf("") }
    val query = AuthorsPolicy.query(phrase)
    val index = remember(authors) { authors?.let(::AuthorsIndex) }
    val matching = remember(index, query) { index?.find(query) }
    LaunchedEffect(Unit) {
        if (authors == null && !loading) onRetry()
    }
    Column(
        modifier = Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing).imePadding()
            .padding(top = if (capsuleVisible) 64.dp else 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(Modifier.widthIn(max = contentMaxWidthDp.dp).fillMaxWidth()) {
            AuthorsSearchField(phrase, onChange = { phrase = it })
            when (val state = AuthorsPolicy.state(matching, loading, query)) {
                AuthorsListState.Loading -> {
                    CircularProgressIndicator(Modifier.padding(20.dp))
                    AuthorsStatus("מתחבר לרבנים...")
                }
                AuthorsListState.Failed -> {
                    AuthorsStatus("לא ניתן לטעון את הרבנים")
                    TextButton(onRetry, Modifier.padding(horizontal = 12.dp)) { Text("נסה שוב") }
                }
                is AuthorsListState.Empty -> AuthorsStatus(state.message)
                is AuthorsListState.Ready -> AuthorRows(state.authors, onOpenAuthor)
            }
        }
    }
}

@Composable
private fun AuthorsSearchField(phrase: String, onChange: (String) -> Unit) {
    val focus = remember { FocusRequester() }
    Column(Modifier.padding(horizontal = 20.dp)) {
        Text(
            ScaffoldDestination.AUTHORS.scaffoldTitle,
            Modifier.semantics { heading() },
            style = MaterialTheme.typography.headlineSmall,
        )
        OutlinedTextField(
            value = phrase,
            onValueChange = onChange,
            modifier = Modifier.fillMaxWidth().padding(top = 12.dp).focusRequester(focus)
                .automationResourceId("AuthorsSearchInput"),
            label = { Text("חיפוש רבנים...") },
            singleLine = true,
            trailingIcon = if (phrase.isEmpty()) null else {
                {
                    TextButton(
                        onClick = {
                            onChange("")
                            focus.requestFocus()
                        },
                        modifier = Modifier.automationResourceId("ClearAuthorsSearchButton"),
                    ) { Text("ניקוי") }
                }
            },
        )
    }
}

@Composable
private fun AuthorRows(authors: List<ReaderAuthor>, onOpenAuthor: (Int) -> Unit) {
    LazyColumn(Modifier.fillMaxWidth().automationResourceId("AuthorsCollectionView")) {
        items(authors, key = { it.id }) { author ->
            ListItem(
                leadingContent = { AuthorPortrait(author, 48.dp) },
                supportingContent = { Text(author.details) },
                overlineContent = { Text(AuthorsPolicy.countLabel(author.articlesCount)) },
                modifier = Modifier.clickable(role = Role.Button) { onOpenAuthor(author.id) },
            ) {
                Text(author.name)
            }
        }
    }
}

@Composable
private fun AuthorsStatus(message: String) {
    Text(
        message,
        Modifier.padding(horizontal = 20.dp, vertical = 12.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
    )
}
