package com.tanah.daily929.dev.shell.home

/** The state snapshot the home screen renders: featured card, grid flags and the preference generation. */
internal data class HomeScreenSnapshot(
    val featuredState: FeaturedCardUiState,
    val masoraVisible: Boolean,
    val capsuleVisible: Boolean,
    val preferenceVersion: Int,
)
