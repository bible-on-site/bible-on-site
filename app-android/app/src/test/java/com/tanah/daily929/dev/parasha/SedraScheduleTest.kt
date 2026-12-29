package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.calendar.GregorianCivilArithmetic
import com.tanah.daily929.dev.calendar.HebrewCalendar
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Hebcal transliterations to the 0-based canonical parasha indexes. */
private val indexByName = mapOf(
    "Bereshit" to 0, "Noach" to 1, "Lech-Lecha" to 2, "Vayera" to 3,
    "Chayei Sara" to 4, "Toldot" to 5, "Vayetzei" to 6, "Vayishlach" to 7,
    "Vayeshev" to 8, "Miketz" to 9, "Vayigash" to 10, "Vayechi" to 11,
    "Shemot" to 12, "Vaera" to 13, "Bo" to 14, "Beshalach" to 15,
    "Yitro" to 16, "Mishpatim" to 17, "Terumah" to 18, "Tetzaveh" to 19,
    "Ki Tisa" to 20, "Vayakhel" to 21, "Pekudei" to 22, "Vayikra" to 23,
    "Tzav" to 24, "Shmini" to 25, "Tazria" to 26, "Metzora" to 27,
    "Achrei Mot" to 28, "Kedoshim" to 29, "Emor" to 30, "Behar" to 31,
    "Bechukotai" to 32, "Bamidbar" to 33, "Nasso" to 34,
    "Beha'alotcha" to 35, "Sh'lach" to 36, "Korach" to 37, "Chukat" to 38,
    "Balak" to 39, "Pinchas" to 40, "Matot" to 41, "Masei" to 42,
    "Devarim" to 43, "Vaetchanan" to 44, "Eikev" to 45, "Re'eh" to 46,
    "Shoftim" to 47, "Ki Teitzei" to 48, "Ki Tavo" to 49, "Nitzavim" to 50,
    "Vayeilech" to 51, "Ha'azinu" to 52, "Vezot Haberakhah" to 53,
)

/** פרשת השבוע arithmetic against representative cases and the published 41-year fixture. */
class SedraScheduleTest {
    /** Every published Shabbat reading in the shared hebcal fixture resolves to the same portions. */
    @Test
    fun `weekly readings match the published schedule for every fixture Shabbat`() {
        val fixture = loadFixture()
        var checked = 0
        for ((side, weeks) in fixture) {
            val israel = side == "il"
            for ((gregorian, name) in weeks) {
                val hebrewDate = hebrewDateNumber(gregorian)
                val reading = SedraSchedule.weeklyReading(hebrewDate, israel)
                assertEquals("$gregorian $side resolves to its own Shabbat", hebrewDate, reading.shabbatDate)
                assertNull("$name on $gregorian $side is an ordinary week", reading.holidayName)
                assertEquals("$name on $gregorian $side", expectedIndexes(name), reading.parashaIndexes)
                checked++
            }
        }
        assertTrue("the fixture covers thousands of published readings", checked > 3900)
    }

    /** Weekdays and Sundays roll forward; Shabbat itself stays in place. */
    @Test
    fun `weekday resolves to upcoming Shabbat and Shabbat resolves to itself`() {
        val reading = SedraSchedule.weeklyReading(57850129)
        assertEquals(57850201, reading.shabbatDate)
        assertEquals(listOf(1), reading.parashaIndexes)
        assertEquals(57850201, SedraSchedule.weeklyReading(57850126).shabbatDate)

        val shabbat = SedraSchedule.weeklyReading(57850124)
        assertEquals(57850124, shabbat.shabbatDate)
        assertEquals(listOf(0), shabbat.parashaIndexes)
    }

    /** Festival Shabbats carry the displacing holiday and no ordinary parasha. */
    @Test
    fun `festival Shabbat reports holiday and next regular reading`() {
        val sukkot = SedraSchedule.weeklyReading(57850117)
        assertFalse(sukkot.hasParasha)
        assertEquals("סוכות", sukkot.holidayName)

        val yomKippur = SedraSchedule.weeklyReading(57850110)
        assertFalse(yomKippur.hasParasha)
        assertEquals("יום כיפור", yomKippur.holidayName)

        val next = SedraSchedule.nextRegularReading(57850117)
        assertTrue(next.hasParasha)
        assertEquals(listOf(0), next.parashaIndexes)
        assertEquals(57850124, next.shabbatDate)
    }

    /** Israel and Diaspora schedules diverge where one holiday is longer outside Israel. */
    @Test
    fun `israel and diaspora schedules resolve different portions where they diverge`() {
        val date = hebrewDateNumber("2022-04-30")
        assertEquals(listOf(29), SedraSchedule.weeklyReading(date, israel = true).parashaIndexes)
        assertEquals(listOf(28), SedraSchedule.weeklyReading(date, israel = false).parashaIndexes)
    }

    /** The festival-name table distinguishes Israel-only and Diaspora-only dates. */
    @Test
    fun `festival table matches Israel and Diaspora holiday boundaries`() {
        assertEquals("שמחת תורה", SedraSchedule.festivalName(1, 22, israel = true))
        assertEquals("שמיני עצרת", SedraSchedule.festivalName(1, 22, israel = false))
        assertEquals("שמחת תורה", SedraSchedule.festivalName(1, 23, israel = false))
        assertNull(SedraSchedule.festivalName(1, 23, israel = true))
        assertEquals("אחרון של פסח", SedraSchedule.festivalName(7, 22, israel = false))
        assertNull(SedraSchedule.festivalName(7, 22, israel = true))
        assertEquals("שבועות", SedraSchedule.festivalName(9, 7, israel = false))
        assertNull(SedraSchedule.festivalName(9, 7, israel = true))
    }

    private fun expectedIndexes(name: String): List<Int> {
        val normalized = name.replace('\u2019', '\'')
        indexByName[normalized]?.let { return listOf(it) }
        return normalized.split('-').map { checkNotNull(indexByName[it]) { "Unknown fixture parasha $it" } }
    }

    private fun hebrewDateNumber(gregorian: String): Int {
        val (year, month, day) = gregorian.split('-').map(String::toInt)
        val unixDays = GregorianCivilArithmetic.gregorianToUnixDays(year, month, day)
        return HebrewCalendar.unixDaysToHebrew(unixDays).toDateNumber()
    }

    private fun loadFixture(): Map<String, Map<String, String>> {
        val file = sequenceOf(
            File("../../app/BibleOnSite.Tests/Fixtures/sedra-schedule.json"),
            File("app/BibleOnSite.Tests/Fixtures/sedra-schedule.json"),
        ).firstOrNull(File::isFile) ?: error("Missing shared sedra schedule fixture")
        val root = Json.parseToJsonElement(file.readText()).jsonObject
        return root.mapValues { (_, weeks) ->
            weeks.jsonObject.mapValues { (_, name) -> name.jsonPrimitive.content }
        }
    }
}
