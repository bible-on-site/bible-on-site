package com.tanah.daily929.dev.navigation

import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor

/**
 * The shell navigation back-stack as a pure state machine. The root entry is
 * always the home screen — the shipping navigation model has no flyout and no
 * reader-at-root legacy shape. All behavioral decisions (what Back does,
 * whether the capsule is enabled, how a deep link routes) are computed here
 * so host tests pin them without a device.
 */
class ShellNavigationModel {
    private val entries = mutableListOf<ShellRoute>(ShellRoute.Home)

    /** The current visible route — the top of the stack. */
    fun currentRoute(): ShellRoute = entries.last()

    /** Snapshot of the stack from root to top, unmodifiable. */
    fun stackSnapshot(): List<ShellRoute> = entries.toList()

    /** Whether in-app navigation history exists above the root. */
    val canPop: Boolean
        get() = entries.size > 1

    /** Pushes [route] above the current stack. */
    fun push(route: ShellRoute) {
        require(route !is ShellRoute.Home) { "Home is the root — navigateHome pops to it instead of pushing" }
        entries.add(route)
    }

    /**
     * Pops one level. Returns false at the root, where Back instead reaches
     * the exit-confirmation step of the shared pipeline.
     */
    fun pop(): Boolean {
        if (!canPop) {
            return false
        }
        entries.removeAt(entries.lastIndex)
        return true
    }

    /**
     * The capsule home action — an absolute navigation that pops the entire
     * stack back to the root in one action. Returns false when already at
     * the root because a no-op navigation never arms the settle gate.
     */
    fun navigateHome(): Boolean {
        if (!canPop) {
            return false
        }
        while (entries.size > 1) {
            entries.removeAt(entries.lastIndex)
        }
        return true
    }

    /**
     * Replaces the entry at [index] — the in-place retarget a live reader
     * performs when it owns an arriving deep link. The root can never be
     * replaced: the home root is structural.
     */
    fun replaceAt(index: Int, route: ShellRoute) {
        require(index in 1 until entries.size) { "replaceAt targets live entries above the root" }
        entries[index] = route
    }

    /**
     * Rail destination switches replace the visible rail destination instead
     * of accumulating alternating top-level entries. Non-rail context beneath
     * the rail destination stays intact as the Back target.
     */
    fun navigateRailDestination(route: ShellRoute): Boolean {
        require(isRailDestination(route)) { "navigateRailDestination only accepts rail destinations" }
        val current = currentRoute()
        if (current == route) {
            return false
        }
        if (isRailDestination(current)) {
            entries[entries.lastIndex] = route
        } else {
            entries.add(route)
        }
        return true
    }

    /** Index of the reader nearest the visible top of the stack, or -1 when none exists. */
    fun topmostReaderIndex(): Int = entries.indexOfLast { it is ShellRoute.PerekReader }

    /**
     * Re-points the visible reader at a live target while keeping its
     * pasuk/article anchor durable for process-death reconstruction. The target
     * may come from an in-content link or from the user's current pasuk anchor.
     * Null anchors deliberately consume a stale link/search landing after
     * user-driven carousel or chrome navigation.
     */
    fun updateCurrentReaderTarget(
        perekId: Int,
        pasukAnchor: PasukViewportAnchor?,
        articleId: Int?,
        preserveSegment: Boolean = false,
    ): Boolean {
        val current = currentRoute() as? ShellRoute.PerekReader
        val retargeted = current?.retarget(
            perekId = perekId,
            pasukNumber = pasukAnchor?.pasukNum,
            articleId = articleId,
            pasukAnchorFractionMilli = pasukAnchor?.intraPasukFractionMilli,
            pasukAnchorCopyIndex = pasukAnchor?.copyIndex,
        )
        val sameLogicalTarget = current?.perekId == perekId &&
            current.pasukNumber == pasukAnchor?.pasukNum && current.articleId == articleId
        val updated = if (preserveSegment && sameLogicalTarget && retargeted != null) {
            retargeted.copy(segmentStart = current.segmentStart, segmentEnd = current.segmentEnd)
        } else {
            retargeted
        }
        val changed = updated != null && updated != current
        if (changed) {
            entries[entries.lastIndex] = updated
        }
        return changed
    }

    /**
     * Shell-side routing decision for an app link exactly as the reference
     * home-navigation model makes it: while any perek reader exists in the
     * stack the reader owns the link (the shell delivers the target and
     * performs no navigation); otherwise the shell itself pushes
     * `calendarReader` and the new reader consumes the pending target.
     */
    fun appLinkRouting(): AppLinkRouting =
        if (entries.any { it is ShellRoute.PerekReader }) {
            AppLinkRouting.RETARGET_EXISTING_READER
        } else {
            AppLinkRouting.PUSH_CALENDAR_READER
        }

    /** How the shell routes an incoming app link. */
    enum class AppLinkRouting {
        /** No reader exists — the shell pushes `calendarReader` for the target. */
        PUSH_CALENDAR_READER,

        /** A live reader owns the link — deliver the target without navigating. */
        RETARGET_EXISTING_READER,
    }
}

/** Opens an in-content link through the reader-owning navigation policy. */
internal fun ShellNavigationModel.openLinkedTarget(target: AppLink.Target) {
    val index = topmostReaderIndex()
    val anchor = target.pasukNumber.takeIf { target.articleId == null }
    if (index < 0) {
        push(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, target.perekId, anchor))
    } else {
        val reader = stackSnapshot()[index] as ShellRoute.PerekReader
        replaceAt(index, reader.retarget(target.perekId, anchor, articleId = null))
        while (stackSnapshot().lastIndex > index) pop()
    }
    target.articleId?.let { push(ShellRoute.ArticleDetail(it, target.perekId)) }
}

internal fun ShellRoute.PerekReader.retarget(
    perekId: Int,
    pasukNumber: Int?,
    articleId: Int?,
    pasukAnchorFractionMilli: Int? = null,
    pasukAnchorCopyIndex: Int? = null,
) = copy(
    perekId = perekId,
    pasukNumber = pasukNumber,
    articleId = articleId,
    segmentStart = null,
    segmentEnd = null,
    pasukAnchorFractionMilli = pasukAnchorFractionMilli,
    pasukAnchorCopyIndex = pasukAnchorCopyIndex,
)

/** Search and preferences are the rail's push-capable top-level destinations. */
private fun isRailDestination(route: ShellRoute): Boolean =
    route is ShellRoute.HomeSearch ||
        route == ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES)
