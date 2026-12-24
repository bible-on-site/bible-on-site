package com.tanah.daily929.dev.shell.home

import com.tanah.daily929.dev.navigation.ShellRoute

/** Home affordance taps routed to the shell binder. */
internal interface HomeScreenCallbacks {
    /** The preferences header affordance. */
    fun onPreferences()

    /** The global search fake field — pushes the search host. */
    fun onSearch()

    /** The resolved featured card — pushes the reader at the featured perek. */
    fun onFeaturedOpen()

    /** The featured-card retry affordance after a load failure. */
    fun onFeaturedRetry()

    /** A destination tile. */
    fun onTile(destination: ShellRoute.ScaffoldDestination)

    /** The ניווט בתנ"ך tile — opens the cascading 929 index. */
    fun onIndexPicker()
}
