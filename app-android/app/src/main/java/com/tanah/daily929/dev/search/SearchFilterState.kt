package com.tanah.daily929.dev.search

/** Selected and total counts of currently available kinds in a filter sheet. */
data class AvailableKindSelection(
    /** Selected count. */
    val selected: Int,
    /** Total available count. */
    val total: Int,
)

/**
 * Selected search kinds and sefarim — the filter state machine of the
 * reference surface: every kind starts selected, unavailable kinds keep
 * their stored intent while skipped, and בחר הכל only toggles
 * currently-available kinds.
 */
class SearchFilterState {
    private val kinds = SearchKind.entries.toMutableSet()
    private val sefarim = (FIRST_SEFER_ID..LAST_SEFER_ID).toMutableSet()

    /** Selected kinds — the stored intent regardless of current availability. */
    @Synchronized
    fun enabledKinds(): Set<SearchKind> = kinds.toSet()

    /** Selected sefer ids. */
    @Synchronized
    fun enabledSefarim(): Set<Int> = sefarim.toSet()

    /** Whether [kind] is selected. */
    @Synchronized
    fun isKindEnabled(kind: SearchKind): Boolean = kind in kinds

    /** Whether [seferId] is selected. */
    @Synchronized
    fun isSeferEnabled(seferId: Int): Boolean = seferId in sefarim

    /** Toggles [kind] to [enabled]; a kind outside the active scope can only turn off. */
    @Synchronized
    fun setKindEnabled(kind: SearchKind, enabled: Boolean) {
        if (enabled) {
            if (kind in scope.visibleKinds()) {
                kinds += kind
            }
        } else {
            kinds -= kind
        }
    }

    /** Toggles [seferId] to [enabled]. */
    @Synchronized
    fun setSeferEnabled(seferId: Int, enabled: Boolean) {
        if (enabled) {
            sefarim += seferId
        } else {
            sefarim -= seferId
        }
    }

    /**
     * בחר הכל for the kinds sheet — toggles every currently-available kind and
     * leaves unavailable ones with their stored intent.
     */
    @Synchronized
    fun setAvailableKindsEnabled(enabled: Boolean, isAvailable: (SearchKind) -> Boolean) {
        for (kind in scope.visibleKinds()) {
            if (isAvailable(kind)) {
                setKindEnabled(kind, enabled)
            }
        }
    }

    /** בחר הכל for the books sheet — toggles every sefer. */
    @Synchronized
    fun setAllSefarimEnabled(enabled: Boolean) {
        sefarim.clear()
        if (enabled) {
            sefarim += FIRST_SEFER_ID..LAST_SEFER_ID
        }
    }

    /** Number of selected sefarim — the books master row's tri-state input. */
    @Synchronized
    fun selectedSeferCount(): Int = sefarim.size

    /**
     * Clear-all reset of the active context: local visible kinds on, remote
     * kinds off. Enabling a network-backed kind remains an explicit choice.
     */
    @Synchronized
    fun resetKindsToDefaults() {
        val visible = scope.visibleKinds().toSet()
        kinds.clear()
        kinds += visible.filter { !it.requiresNetwork() }
    }

    /** The kinds-scope state machine — the in-reader floating search narrows through it. */
    val scope = SearchKindsScope()

    /**
     * The kinds-scope state machine — the exact reference contract: entering
     * parks the global selection, first entry defaults to allowed non-network
     * kinds, later entries restore the scoped selection the user last left.
     */
    inner class SearchKindsScope {
        private var allowedKinds: Set<SearchKind>? = null
        private var parkedGlobalKinds: Set<SearchKind>? = null
        private val rememberedScopedKinds = mutableSetOf<SearchKind>()
        private var hasScopedMemory = false

        /** Whether a scope is active. */
        val scoped: Boolean
            @Synchronized get() = allowedKinds != null

        /** Kinds visible in the sheets — the scope when scoped, every kind otherwise. */
        @Synchronized
        fun visibleKinds(): List<SearchKind> {
            val scope = allowedKinds
            return if (scope != null) {
                SearchKind.sheetOrder.filter { it in scope }
            } else {
                SearchKind.sheetOrder
            }
        }

        /** Enters the scope, parking the global selection exactly like the reference. */
        @Synchronized
        fun enter(allowed: Collection<SearchKind>) {
            if (allowedKinds != null) {
                return
            }
            allowedKinds = allowed.toSet()
            parkedGlobalKinds = enabledKinds()
            if (!hasScopedMemory) {
                rememberedScopedKinds += allowed.filter { !it.requiresNetwork() }
                hasScopedMemory = true
            }
            for (kind in SearchKind.entries) {
                setKindEnabled(kind, kind in rememberedScopedKinds)
            }
        }

        /** Leaves the scope — the scoped selection is remembered and the parked selection restores. */
        @Synchronized
        fun exit() {
            if (allowedKinds == null) {
                return
            }
            rememberedScopedKinds.clear()
            rememberedScopedKinds += enabledKinds()
            hasScopedMemory = true
            val restore = parkedGlobalKinds.orEmpty()
            // The parked global selection intentionally includes kinds outside
            // the scope; lift the scope before restoring so the scope guard
            // does not mistake them for a user opt-in.
            allowedKinds = null
            for (kind in SearchKind.entries) {
                setKindEnabled(kind, kind in restore)
            }
            parkedGlobalKinds = null
        }
    }

    /** Sefer-range constants of the filter default. */
    companion object {
        /** First canonical sefer id. */
        const val FIRST_SEFER_ID = 1

        /** Last canonical sefer id — the 35-sefer range of the reference default. */
        const val LAST_SEFER_ID = 35
    }
}

/** Selected/total counts of visible currently-available kinds — the master row's tri-state input. */
fun SearchFilterState.availableKindSelection(isAvailable: (SearchKind) -> Boolean): AvailableKindSelection =
    synchronized(this) {
        val availableKinds = scope.visibleKinds().filter(isAvailable)
        AvailableKindSelection(
            selected = availableKinds.count { isKindEnabled(it) },
            total = availableKinds.size,
        )
    }
