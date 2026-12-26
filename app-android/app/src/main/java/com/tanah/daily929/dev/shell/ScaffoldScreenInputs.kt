package com.tanah.daily929.dev.shell

/** Grouped shell inputs shared by every temporary scaffold destination. */
internal data class ScaffoldScreenInputs(
    /** Live shell state — reader surface ownership and feature dependencies. */
    val state: ShellState,

    /** Deterministic launch/channel evidence rendered while scaffold destinations remain temporary. */
    val resolutionSummary: List<Pair<String, String>>,

    /** Whether the floating back/home capsule overlays the destination's top edge. */
    val capsuleVisible: Boolean,

    /** Live window geometry after the persistent rail is subtracted. */
    val windowMetrics: ShellWindowMetrics,

    /** The shell navigation coordinator used to create and bind the real reader surface. */
    val navigator: ShellNavigator,
)
