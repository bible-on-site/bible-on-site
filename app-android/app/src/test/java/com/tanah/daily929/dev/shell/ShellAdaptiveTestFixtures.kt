package com.tanah.daily929.dev.shell

internal fun adaptiveTestWindow(
    width: Float,
    heightDp: Float = 800f,
    hinge: ShellHingeMetrics? = null,
): ShellWindowMetrics = ShellWindowMetrics(
    widthDp = width,
    heightDp = heightDp,
    widthClass = ShellAdaptive.widthClass(width),
    hinge = hinge,
)

internal fun adaptiveTestHinge(
    leftDp: Float = 0f,
    topDp: Float = 0f,
    rightDp: Float = 0f,
    bottomDp: Float = 0f,
    orientation: ShellHingeOrientation,
    separating: Boolean = true,
    occluding: Boolean = true,
): ShellHingeMetrics = ShellHingeMetrics(
    leftDp = leftDp,
    topDp = topDp,
    rightDp = rightDp,
    bottomDp = bottomDp,
    orientation = orientation,
    separating = separating,
    occluding = occluding,
)
