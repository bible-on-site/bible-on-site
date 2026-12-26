package com.tanah.daily929.dev.tanahpedia

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.shell.automationResourceId
import kotlin.math.hypot
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

internal data class PediaMapPoint(val longitude: Double, val latitude: Double) {
    companion object {
        fun from(lon: Double?, lat: Double?): PediaMapPoint? {
            val longitude = lon?.takeIf { it in -MAX_LONGITUDE..MAX_LONGITUDE } ?: return null
            return lat?.takeIf { it in -MAX_LATITUDE..MAX_LATITUDE }?.let { PediaMapPoint(longitude, it) }
        }

        fun fromGeoJson(vertex: JsonElement): PediaMapPoint? {
            val position = vertex as? JsonArray ?: return null
            return from(position.getOrNull(0).numberOrNull(), position.getOrNull(1).numberOrNull())
        }

        private fun JsonElement?.numberOrNull(): Double? =
            (this as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull
    }
}

internal data class PediaMapPolygon(val rings: List<List<PediaMapPoint>>)

internal data class PediaMapPlace(
    val name: String,
    val modernName: String?,
    val entrySlug: String?,
    val pin: PediaMapPoint?,
    val polygons: List<PediaMapPolygon>,
) {
    val points: List<PediaMapPoint> get() = polygons.flatMap { it.rings.flatten() } + listOfNotNull(pin)
    val label: String get() = listOfNotNull(name, modernName).distinct().joinToString(" · ")
}

internal fun PediaPlaceGeometry.toMapPlace(): PediaMapPlace? {
    val pin = PediaMapPoint.from(lng, lat)
    val polygons = polygon?.let(::parsePediaGeoJson).orEmpty()
    if (pin == null && polygons.isEmpty()) return null
    return PediaMapPlace(placeName, modernName, entryUniqueName?.takeIf(::validPediaSlug), pin, polygons)
}

internal fun parsePediaGeoJson(geometry: PediaGeoJson): List<PediaMapPolygon> = when (geometry.type) {
    "Polygon" -> listOfNotNull(parseMapPolygon(geometry.coordinates))
    "MultiPolygon" -> (geometry.coordinates as? JsonArray)?.mapNotNull(::parseMapPolygon).orEmpty()
    else -> emptyList()
}

private fun parseMapPolygon(coordinates: JsonElement): PediaMapPolygon? {
    val rings = (coordinates as? JsonArray)?.takeIf { it.isNotEmpty() } ?: return null
    val parsed = rings.mapNotNull(::parseMapRing)
    return PediaMapPolygon(parsed).takeIf { parsed.size == rings.size }
}

private fun parseMapRing(element: JsonElement): List<PediaMapPoint>? {
    val vertices = element as? JsonArray ?: return null
    val points = vertices.mapNotNull(PediaMapPoint.Companion::fromGeoJson)
    return points.takeIf { it.size == vertices.size && it.size >= MIN_RING_POINTS && it.first() == it.last() }
}

private const val MIN_RING_POINTS = 4
private const val MAX_LONGITUDE = 180.0
private const val MAX_LATITUDE = 90.0
private const val INSET_DP = 20
private const val PIN_RADIUS_DP = 6
private const val HIT_RADIUS_DP = 18
private const val MAP_HEIGHT_DP = 240
private const val MAX_CANVAS_ACCESSIBILITY_ACTIONS = 31

private fun Modifier.placeAccessibility(places: List<PediaMapPlace>, select: (PediaMapPlace) -> Unit) = semantics {
    // Compose rejects 32 or more actions on one node; the picker exposes the full list.
    val visiblePlaces = places.take(MAX_CANVAS_ACCESSIBILITY_ACTIONS)
    customActions = visiblePlaces.zip(uniqueMapActionLabels(visiblePlaces.map { it.name })) { place, label ->
        CustomAccessibilityAction(label = label) {
            select(place)
            true
        }
    }
}

internal data class PediaMapPixel(val x: Double, val y: Double)

internal class PediaMapBounds(points: List<PediaMapPoint>) {
    private val west = points.minOf { it.longitude }
    private val east = points.maxOf { it.longitude }
    private val south = points.minOf { it.latitude }
    private val north = points.maxOf { it.latitude }

    fun fit(width: Double, height: Double, inset: Double): PediaMapProjection {
        val availableWidth = (width - 2 * inset).coerceAtLeast(0.0)
        val availableHeight = (height - 2 * inset).coerceAtLeast(0.0)
        val horizontal = east - west
        val vertical = north - south
        val scale = minOf(
            if (horizontal > 0) availableWidth / horizontal else Double.POSITIVE_INFINITY,
            if (vertical > 0) availableHeight / vertical else Double.POSITIVE_INFINITY,
        )
        return PediaMapProjection(
            PediaMapPoint((west + east) / 2, (north + south) / 2),
            PediaMapPixel(width / 2, height / 2),
            if (scale.isFinite()) scale else 0.0,
        )
    }
}

internal class PediaMapProjection(
    private val center: PediaMapPoint,
    private val viewportCenter: PediaMapPixel,
    private val scale: Double,
) {
    fun project(point: PediaMapPoint): PediaMapPixel = PediaMapPixel(
        viewportCenter.x + (point.longitude - center.longitude) * scale,
        viewportCenter.y - (point.latitude - center.latitude) * scale,
    )
}

private fun PediaMapPolygon.path(projection: PediaMapProjection): Path = Path().apply {
    fillType = PathFillType.EvenOdd
    for (ring in rings) {
        val start = projection.project(ring.first())
        moveTo(start.x.toFloat(), start.y.toFloat())
        for (point in ring.drop(1)) {
            val pixel = projection.project(point)
            lineTo(pixel.x.toFloat(), pixel.y.toFloat())
        }
        close()
    }
}

internal fun PediaMapPolygon.contains(tap: PediaMapPixel, projection: PediaMapProjection): Boolean {
    var inside = false
    for (ring in rings) {
        for ((first, second) in ring.zipWithNext()) {
            val a = projection.project(first)
            val b = projection.project(second)
            if ((a.y > tap.y) != (b.y > tap.y) && tap.x < (b.x - a.x) * (tap.y - a.y) / (b.y - a.y) + a.x) {
                inside = !inside
            }
        }
    }
    return inside
}

private fun hitPlace(
    places: List<PediaMapPlace>,
    projection: PediaMapProjection,
    tap: PediaMapPixel,
    hitRadius: Float,
): PediaMapPlace? =
    places.mapNotNull { place ->
        val pin = place.pin?.let(projection::project) ?: return@mapNotNull null
        val distance = hypot(tap.x - pin.x, tap.y - pin.y)
        (place to distance).takeIf { distance <= hitRadius }
    }.minByOrNull { it.second }?.first
        ?: places.lastOrNull { place -> place.polygons.any { it.contains(tap, projection) } }

@Composable
internal fun TanahpediaPlaceMapSection(
    repository: TanahpediaRepository,
    entryId: String?,
    openEntry: ((String) -> Unit)? = null,
) {
    var load by remember(repository, entryId) { mutableStateOf<PediaLoad<List<PediaMapPlace>>>(PediaLoad.Loading) }
    var attempt by remember(repository, entryId) { mutableIntStateOf(0) }
    LaunchedEffect(repository, entryId, attempt) {
        load = PediaLoad.Loading
        load = loadPedia { repository.placeGeometries(entryId) }
    }
    when (val state = load) {
        is PediaLoad.Ready -> if (state.value.isNotEmpty()) TanahpediaPlaceMap(state.value, openEntry)
        else -> PediaLoadStatus(state) { attempt++ }
    }
}

@Composable
private fun TanahpediaPlaceMap(places: List<PediaMapPlace>, openEntry: ((String) -> Unit)?) {
    val bounds = remember(places) { PediaMapBounds(places.flatMap { it.points }) }
    var selected by remember(places) { mutableStateOf(places.singleOrNull()) }
    val select by rememberUpdatedState<(PediaMapPlace?) -> Unit> { place ->
        selected = place
        place?.entrySlug?.let { openEntry?.invoke(it) }
    }
    val colors = MaterialTheme.colorScheme
    Column {
        PediaHeading("מפת מקומות")
        Canvas(
            Modifier.fillMaxWidth().height(MAP_HEIGHT_DP.dp).background(colors.surfaceVariant)
                .automationResourceId("TanahpediaPlaceMap", description = "מפה גאוגרפית")
                .placeAccessibility(places, select)
                .pointerInput(places) {
                    detectTapGestures { offset ->
                        val projection = bounds.fit(
                            size.width.toDouble(), size.height.toDouble(), INSET_DP.dp.toPx().toDouble(),
                        )
                        val place = hitPlace(
                            places, projection, PediaMapPixel(offset.x.toDouble(), offset.y.toDouble()),
                            HIT_RADIUS_DP.dp.toPx(),
                        )
                        select(place)
                    }
                },
        ) {
            val projection = bounds.fit(size.width.toDouble(), size.height.toDouble(), INSET_DP.dp.toPx().toDouble())
            for (place in places) {
                val color = if (place == selected) colors.tertiary else colors.primary
                for (polygon in place.polygons) {
                    val path = polygon.path(projection)
                    drawPath(path, color.copy(alpha = 0.30f))
                    drawPath(path, color, style = Stroke(2.dp.toPx()))
                }
            }
            for (place in places) {
                val pin = place.pin ?: continue
                val color = if (place == selected) colors.tertiary else colors.primary
                val projected = projection.project(pin)
                val center = Offset(projected.x.toFloat(), projected.y.toFloat())
                drawCircle(colors.surface, radius = PIN_RADIUS_DP.dp.toPx() + 2.dp.toPx(), center = center)
                drawCircle(color, radius = PIN_RADIUS_DP.dp.toPx(), center = center)
            }
        }
        val place = selected
        if (place == null) {
            PediaText("נקודה: זיהוי מקום · שטח מסומן: תחום גאוגרפי")
        } else {
            PediaText(place.label)
        }
        TanahpediaMapPlacePicker(places, select)
    }
}
