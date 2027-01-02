package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.content.SqliteDatabase

/**
 * Composes the complete parasha catalog of the bundled database: the weekly units of
 * [ParashaCatalogLoader] plus the special-day readings of [SpecialDayCatalogLoader].
 * Either side degrades to an empty list when its tables are absent from the bundle.
 */
internal fun loadParashaCatalog(database: SqliteDatabase): ParashaCatalog = ParashaCatalog(
    units = ParashaCatalogLoader.load(database).units,
    specialDays = SpecialDayCatalogLoader.load(database),
)
