package com.tanah.daily929.dev.shell

import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag

internal object ShellAutomation {
    /** Returns the fully qualified UiAutomator resource id for a stable automation name. */
    fun resourceId(name: String): String = "$PRODUCTION_RESOURCE_PREFIX$name"

    private const val PRODUCTION_RESOURCE_PREFIX = "com.tanah.daily929:id/"
}

/**
 * Applies the exact automation test tag and its optional Hebrew accessibility
 * label as one Compose semantics configuration.
 */
internal fun Modifier.automationResourceId(name: String, description: String? = null): Modifier =
    semantics {
        testTag = ShellAutomation.resourceId(name)
        if (description != null) {
            this.contentDescription = description
        }
    }
