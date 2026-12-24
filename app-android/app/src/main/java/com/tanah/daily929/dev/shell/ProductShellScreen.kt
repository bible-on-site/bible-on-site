package com.tanah.daily929.dev.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import com.tanah.daily929.dev.navigation.BackNavigationPolicy
import com.tanah.daily929.dev.navigation.ExitConfirmationController
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.shell.home.HomeScreen
import com.tanah.daily929.dev.shell.home.HomeScreenCallbacks

/**
 * The declarative product shell. Compose observes [ShellState]; the navigator
 * and Back pipeline remain the behavioral edges. One root semantics opt-in
 * exposes every nested test tag through the UiAutomator resource-id channel,
 * preserving the migration-critical `id/<Name>` contract.
 */
@Composable
internal fun ProductShellScreen(
    state: ShellState,
    navigator: ShellNavigator,
    backPipeline: ShellBackPipeline,
) {
    Surface(
        modifier = Modifier
            .fillMaxSize()
            .semantics { testTagsAsResourceId = true },
        color = MaterialTheme.colorScheme.background,
    ) {
        Box(modifier = Modifier.fillMaxSize()) {
            if (!state.startupComplete) {
                LoadingScreen()
            } else {
                val capsuleVisible = state.preferences?.inAppBackButton == AppPreferences.IN_APP_BACK_SHOW
                val capsuleBackEnabled = BackNavigationPolicy.backEnabled(
                    navigationHistoryPresent = state.navigationModel.canPop(),
                    transientSurfacePresent = state.indexPickerVisible,
                )
                key(state.navigationVersion) {
                    when (val route = state.navigationModel.currentRoute()) {
                        is ShellRoute.Home -> HomeScreen(
                            featuredState = state.featuredCard,
                            masoraVisible = state.preferences?.masoraMenuEnabled == true,
                            capsuleVisible = capsuleVisible,
                            preferenceVersion = state.preferenceVersion,
                            callbacks = homeCallbacks(navigator),
                        )
                        else -> ScaffoldScreen(
                            route = route,
                            resolutionSummary = state.scaffoldResolutionSummary,
                        )
                    }
                }
                ShellCapsuleOverlay(
                    visible = capsuleVisible,
                    backEnabled = capsuleBackEnabled,
                    onBack = backPipeline::handleBackPress,
                    onHome = navigator::navigateHome,
                )
            }
        }
        if (state.indexPickerVisible) {
            state.catalog?.let { catalog ->
                IndexPickerDialog(
                    catalog = catalog,
                    onDismiss = navigator::closeIndexPicker,
                    onPerekChosen = navigator::chooseIndexPerek,
                )
            }
        }
        if (state.exitPromptVisible) {
            ExitConfirmationPrompt(backPipeline::resolveExitPrompt)
        }
    }
}

@Composable
private fun ShellCapsuleOverlay(
    visible: Boolean,
    backEnabled: Boolean,
    onBack: () -> Unit,
    onHome: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .windowInsetsPadding(WindowInsets.safeDrawing),
    ) {
        if (visible) {
            CapsuleTopBar(
                backEnabled = backEnabled,
                onBack = onBack,
                onHome = onHome,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(8.dp),
            )
        }
    }
}

/** Creates the route-binding callbacks exactly like the imperative home binder did. */
private fun homeCallbacks(navigator: ShellNavigator): HomeScreenCallbacks =
    object : HomeScreenCallbacks {
        override fun onPreferences() =
            navigator.pushUser(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES))

        override fun onSearch() = navigator.pushUser(ShellRoute.HomeSearch)

        override fun onFeaturedOpen() {
            navigator.featuredBinder?.openFeatured()
        }

        override fun onFeaturedRetry() {
            navigator.featuredBinder?.retry()
        }

        override fun onTile(destination: ShellRoute.ScaffoldDestination) =
            navigator.pushUser(ShellRoute.Scaffold(destination))

        override fun onIndexPicker() = navigator.openIndexPicker()
    }

@Composable
private fun ExitConfirmationPrompt(resolve: (Boolean) -> Unit) {
    AlertDialog(
        onDismissRequest = { resolve(false) },
        properties = DialogProperties(dismissOnClickOutside = false),
        title = {
            Text(ExitConfirmationController.TITLE)
        },
        text = {
            Text(ExitConfirmationController.MESSAGE)
        },
        confirmButton = {
            TextButton(onClick = { resolve(true) }) {
                Text(ExitConfirmationController.EXIT_LABEL)
            }
        },
        dismissButton = {
            TextButton(onClick = { resolve(false) }) {
                Text(ExitConfirmationController.STAY_LABEL)
            }
        },
    )
}
