package com.tanah.daily929.dev.tanahpedia

import com.tanah.daily929.dev.network.ApiHttpResponse
import com.tanah.daily929.dev.network.GraphQLOperationClient
import com.tanah.daily929.dev.network.ReaderGraphQLService
import java.net.URI
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Geometry queries, GeoJSON parsing, and the map coordinate system. */
class TanahpediaPlaceMapTest {
    /** An existing numbered name keeps its label when another name repeats. */
    @Test
    fun `assigns distinct action labels without colliding with original place names`() {
        val name = "בית אל"
        val numberedName = "$name (2)"
        val other = "בית לחם"

        assertEquals(
            listOf(name, "$name (3)", other, numberedName, "$name (4)", "$numberedName (2)"),
            uniqueMapActionLabels(listOf(name, name, other, numberedName, name, numberedName)),
        )
        assertTrue(uniqueMapActionLabels(emptyList()).isEmpty())
    }

    /** The entry-scoped query retains pins, polygons, and both together. */
    @Test
    fun `decodes mixed geometry rows from the entry query`() = runBlocking {
        val places = TanahpediaRepository(api(MIXED_RESPONSE) { body ->
            val request = Json.parseToJsonElement(body).jsonObject
            assertEquals("TanahpediaPlaceGeometries", request.getValue("operationName").jsonPrimitive.content)
            assertEquals(JsonPrimitive("entry"), request.getValue("variables").jsonObject[ENTRY_ID])
            assertTrue(request.getValue("query").jsonPrimitive.content.contains("polygon { type coordinates }"))
        }).placeGeometries("entry")

        assertEquals(listOf("Pin", "Area", "Both"), places.map { it.name })
        assertEquals(PediaMapPoint(35.2, 31.7), places[0].pin)
        assertTrue(places[0].polygons.isEmpty())
        assertNull(places[1].pin)
        assertEquals(PediaMapPoint(34.0, 30.0), places[1].polygons.single().rings.single().first())
        assertNotNull(places[2].pin)
        assertEquals(2, places[2].polygons.size)
        assertEquals("ירושלים", places[2].entrySlug)
    }

    /** Category lookup requires no entry scope and empty results need no map. */
    @Test
    fun `requests the full places category without an entry ID`() = runBlocking {
        val places = TanahpediaRepository(api(EMPTY_RESPONSE) { body ->
            val variables = Json.parseToJsonElement(body).jsonObject.getValue("variables").jsonObject
            assertTrue(variables[ENTRY_ID] == null || variables[ENTRY_ID] == JsonNull)
        }).placeGeometries(null)
        assertTrue(places.isEmpty())
    }

    /** A bad shape does not displace a valid pin. */
    @Test
    fun `rejects malformed or unsupported GeoJSON and invalid pin coordinates`() {
        val invalidPolygon = PediaGeoJson("Polygon", Json.parseToJsonElement("[[[34,30],[36,30],[36,32],[35,31]]]"))
        val invalidType = PediaGeoJson("LineString", Json.parseToJsonElement(RING))
        assertTrue(parsePediaGeoJson(invalidPolygon).isEmpty())
        assertTrue(parsePediaGeoJson(invalidType).isEmpty())
        assertNull(PediaPlaceGeometry("none", "None", lat = 95.0, lng = 35.2, polygon = invalidPolygon).toMapPlace())
        assertEquals(
            PediaMapPoint(35.2, 31.7),
            PediaPlaceGeometry("pin", "Pin", lat = 31.7, lng = 35.2, polygon = invalidPolygon).toMapPlace()?.pin,
        )
    }

    /** Polygon holes remain excluded and zero-extent inputs stay centered. */
    @Test
    fun `fits all points within the viewport with north up`() {
        val geometry = PediaGeoJson("Polygon", Json.parseToJsonElement("[$RING,$HOLE]"))
        val polygon = parsePediaGeoJson(geometry).single()
        val points = polygon.rings.flatten()
        val projection = PediaMapBounds(points).fit(200.0, 100.0, 10.0)
        val northwest = PediaMapPoint(34.0, 32.0)
        val southeast = PediaMapPoint(36.0, 30.0)
        assertEquals(PediaMapPixel(60.0, 10.0), projection.project(northwest))
        assertEquals(PediaMapPixel(140.0, 90.0), projection.project(southeast))
        assertTrue(polygon.contains(projection.project(PediaMapPoint(34.1, 31.9)), projection))
        assertFalse(polygon.contains(projection.project(PediaMapPoint(35.0, 31.0)), projection))
        val singlePin = PediaMapBounds(listOf(northwest)).fit(200.0, 100.0, 10.0)
        assertEquals(PediaMapPixel(100.0, 50.0), singlePin.project(northwest))
    }

    private fun api(response: String, verify: (String) -> Unit) = TanahpediaGraphQL(
        ReaderGraphQLService(GraphQLOperationClient(URI("https://example.org/graphql"), { request ->
            verify(request.body.toString(Charsets.UTF_8))
            ApiHttpResponse(200, response.toByteArray())
        })),
    )
}

private const val RING = "[[34,30],[36,30],[36,32],[34,32],[34,30]]"
private const val ENTRY_ID = "entryId"
private const val HOLE = "[[34.5,30.5],[35.5,30.5],[35.5,31.5],[34.5,31.5],[34.5,30.5]]"
private const val EMPTY_RESPONSE = """{"data":{"tanahpediaPlaceGeometries":[]}}"""
private const val MIXED_RESPONSE = """
    {"data":{"tanahpediaPlaceGeometries":[
      {"placeId":"pin","placeName":"Pin","lat":31.7,"lng":35.2},
      {"placeId":"area","placeName":"Area","lat":null,"lng":null,
       "polygon":{"type":"Polygon","coordinates":[$RING]}},
      {"placeId":"both","placeName":"Both","lat":31.7,"lng":35.2,"entryUniqueName":"ירושלים",
       "polygon":{"type":"MultiPolygon","coordinates":[[$RING],[$HOLE]]}}
    ]}}
"""
