package com.tanah.daily929.dev.shell

import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.navigation.BackNavigationPolicy

private const val CAPSULE_HEIGHT_DP = 40f
private const val CAPSULE_CORNER_DP = 20f
private const val CAPSULE_PADDING_DP = 6f
private const val BUTTON_WIDTH_DP = 52f
private const val GLYPH_SIZE_SP = 18f
private const val CAPSULE_MARGIN_DP = 8f

/**
 * The cross-platform capsule chrome — Back and Home affordances floating at
 * the top of every non-home surface. Back re-enters the single Back pipeline
 * and is enabled exactly when navigation history or a transient surface
 * exists; Home performs the absolute root navigation. Visibility of the
 * whole capsule follows the platform default plus the Android-only
 * `inAppBackButton` tri-state override — visibility only, never behavior.
 */
internal class CapsuleTopBar(
    context: Context,
    private val onBack: () -> Unit,
    private val onHome: () -> Unit,
) {
    /** The capsule view for insertion into a screen's overlay layer. */
    val view: View

    private val backButton: TextView
    private val homeButton: TextView

    init {
        val capsule = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = ShellDimensions.dpFloat(context, CAPSULE_CORNER_DP)
                setColor(CAPSULE_BACKGROUND)
            }
            val capsulePadding = ShellDimensions.dp(context, CAPSULE_PADDING_DP)
            setPadding(capsulePadding, 0, capsulePadding, 0)
        }
        backButton = capsuleButton(context, BACK_GLYPH, R.id.TopBarBackButton, "חזרה") { onBack() }
        homeButton = capsuleButton(context, HOME_GLYPH, R.id.TopBarHomeButton, "מסך הבית") { onHome() }
        capsule.addView(backButton)
        capsule.addView(homeButton)
        view = FrameLayout(context).apply {
            addView(
                capsule,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    ShellDimensions.dp(context, CAPSULE_HEIGHT_DP),
                    Gravity.TOP or Gravity.END,
                ).apply {
                    topMargin = ShellDimensions.dp(context, CAPSULE_MARGIN_DP)
                    marginEnd = ShellDimensions.dp(context, CAPSULE_MARGIN_DP)
                },
            )
        }
    }

    /**
     * Re-derives capsule state for the current shell. Back is enabled exactly
     * when navigation history or a transient surface exists; home is always
     * enabled — pressing it at the root is a no-op that never arms the gate,
     * but the affordance itself never disables.
     */
    fun update(navigationHistoryPresent: Boolean, transientSurfacePresent: Boolean, visible: Boolean) {
        view.visibility = if (visible) View.VISIBLE else View.GONE
        val backEnabled = BackNavigationPolicy.backEnabled(navigationHistoryPresent, transientSurfacePresent)
        backButton.isEnabled = backEnabled
        backButton.alpha = if (backEnabled) ENABLED_ALPHA else DISABLED_ALPHA
        homeButton.isEnabled = true
        homeButton.alpha = ENABLED_ALPHA
    }

    private fun capsuleButton(
        context: Context,
        glyph: String,
        automationId: Int,
        description: String,
        onClick: () -> Unit,
    ): TextView = TextView(context).apply {
        text = glyph
        id = automationId
        contentDescription = description
        textSize = GLYPH_SIZE_SP
        gravity = Gravity.CENTER
        setTextColor(ShellColors.ON_PRIMARY)
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(
            ShellDimensions.dp(context, BUTTON_WIDTH_DP),
            LinearLayout.LayoutParams.MATCH_PARENT,
        )
    }

    private companion object {
        private const val CAPSULE_BACKGROUND = 0xAA0D3D7A.toInt()
        private const val BACK_GLYPH = "→"
        private const val HOME_GLYPH = "⌂"
        private const val ENABLED_ALPHA = 1f
        private const val DISABLED_ALPHA = 0.4f
    }
}
