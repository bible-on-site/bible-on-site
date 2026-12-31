package com.tanah.daily929.dev

import android.content.Intent
import android.database.sqlite.SQLiteDatabase
import android.icu.util.HebrewCalendar
import android.icu.util.TimeZone
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import java.io.File
import java.util.Calendar
import java.util.Date
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Device evidence for the cold-start reader resolution and the retryable
 * first-load failure surface. The oracle is independent of the product's
 * resolution code: the learning date comes from the platform ICU Hebrew
 * calendar in the Jerusalem timezone, and the schedule/catalog facts come
 * straight out of the bundled SQLite rows.
 */
@RunWith(AndroidJUnit4::class)
class PerekColdStartUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** AC-1: default cold start opens today's perek; last-learnt mode reopens the last-read perek after restart. */
    @Test
    fun coldStartOpensTodaysPerekAndLastLearntReopensAfterRestart() {
        harness.assumeProductShellLane()
        val robot = HomeShellRobot(instrumentation)
        val oracle = ScheduleOracle(
            File(harness.context.filesDir, BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME),
        )
        try {
            robot.startOffline()
            assertTrue("schedule data does not cover today", oracle.coversToday())

            val todayCandidates = oracle.todayCandidates()
            robot.resource(FEATURED_CARD).click()
            assertTrue(
                "reader surface did not open from the featured card",
                harness.waitForResource(ID_READER_SURFACE, ADAPTIVE_STARTUP_TIMEOUT_MS),
            )
            val header = awaitHeader()
            assertTrue(
                "cold start opened '${header.text}' instead of today's perek $todayCandidates",
                header.text in todayCandidates.values,
            )

            val todayPerek = todayCandidates.entries.first { it.value == header.text }.key
            val lastRead = if (todayPerek == DISTINCT_PEREK) DISTINCT_PEREK + 1 else DISTINCT_PEREK
            harness.launchReader(lastRead)
            assertTrue(
                "the distinct perek did not render its own header",
                device.wait(
                    Until.hasObject(headerSelector(oracle.sourceOf(lastRead))),
                    ADAPTIVE_CONTENT_TIMEOUT_MS,
                ) == true,
            )

            robot.preferences.perekToLoad = PEREK_TO_LOAD_LAST_LEARNT
            // CLEAR_TASK relaunch reconstructs the activity and resolution chain —
            // the repo's restart pattern, since in-process tests cannot force-stop themselves.
            relaunchHome()
            robot.resource(FEATURED_CARD).click()
            assertTrue(
                "reader surface did not reopen after restart",
                harness.waitForResource(ID_READER_SURFACE, ADAPTIVE_STARTUP_TIMEOUT_MS),
            )
            assertTrue(
                "restart did not reopen the last-read perek ${oracle.sourceOf(lastRead)}",
                device.wait(
                    Until.hasObject(headerSelector(oracle.sourceOf(lastRead))),
                    ADAPTIVE_CONTENT_TIMEOUT_MS,
                ) == true,
            )
        } finally {
            robot.restore()
        }
    }

    /** AC-9: a failed foreground load renders the retryable error panel and a successful retry renders the perek. */
    @Test
    fun failedFirstLoadShowsRetryableErrorAndRetryRecovers() {
        harness.assumeProductShellLane()
        harness.launchReader(LOAD_BASE_PEREK)
        val databaseFile = File(harness.context.filesDir, BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME)
        renameSegmentsTable(databaseFile, hide = true)
        try {
            swipeForward()
            awaitSettledReader()
            swipeForward()

            val retry = device.wait(Until.findObject(By.text(RETRY_LABEL)), ADAPTIVE_CONTENT_TIMEOUT_MS)
            checkNotNull(retry) { "the failed load never rendered the retryable error panel" }

            renameSegmentsTable(databaseFile, hide = false)
            retry.click()
            assertTrue(
                "the perek did not render after the retry",
                harness.waitForResource(ID_PASUK_TEXT, ADAPTIVE_CONTENT_TIMEOUT_MS),
            )
        } finally {
            renameSegmentsTable(databaseFile, hide = false)
        }
    }

    private fun awaitHeader(): androidx.test.uiautomator.UiObject2 {
        val header = device.wait(
            Until.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "PerekHeader")),
            ADAPTIVE_CONTENT_TIMEOUT_MS,
        )
        return checkNotNull(header) { "reader header never rendered" }
    }

    private fun headerSelector(source: String) =
        By.res(ADAPTIVE_AUTOMATION_PACKAGE, "PerekHeader").text(source)

    private fun relaunchHome() {
        val launch = checkNotNull(
            harness.context.packageManager.getLaunchIntentForPackage(harness.targetPackage),
        ) { "launcher intent missing" }
        harness.context.startActivity(
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
        )
        checkNotNull(
            device.wait(
                Until.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "HomeScrollView")),
                ADAPTIVE_STARTUP_TIMEOUT_MS,
            ),
        ) { "home did not reopen after restart" }
        HomeShellRobot(instrumentation).scrollTo(FEATURED_CARD)
        assertTrue(
            "featured card did not become clickable after restart",
            device.wait(
                Until.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, FEATURED_CARD).clickable(true)),
                ADAPTIVE_STARTUP_TIMEOUT_MS,
            ) == true,
        )
    }

    private fun swipeForward() {
        val viewport = harness.requireBounds("PasukimCollection")
        val margin = viewport.width() / SWIPE_MARGIN_DIVISOR
        val y = viewport.centerY()
        assertTrue(
            "could not swipe toward the next perek",
            device.swipe(viewport.right - margin, y, viewport.left + margin, y, SWIPE_STEPS),
        )
    }

    private fun awaitSettledReader() {
        assertTrue(
            "the middle perek did not render before the second swipe",
            harness.waitForResource(ID_PASUK_TEXT, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
    }

    private fun renameSegmentsTable(file: File, hide: Boolean) {
        val from = if (hide) SEGMENTS_TABLE else HIDDEN_SEGMENTS_TABLE
        val to = if (hide) HIDDEN_SEGMENTS_TABLE else SEGMENTS_TABLE
        SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READWRITE).use { db ->
            val exists = db.rawQuery(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
                arrayOf(from),
            ).use { it.moveToFirst() }
            if (exists) {
                db.execSQL("ALTER TABLE $from RENAME TO $to")
            }
        }
    }

    private companion object {
        private const val FEATURED_CARD = "HomeDailyPerek"
        private const val DISTINCT_PEREK = 500
        private const val LOAD_BASE_PEREK = 100
        private const val PEREK_TO_LOAD_LAST_LEARNT = 1
        private const val SWIPE_MARGIN_DIVISOR = 6
        private const val SWIPE_STEPS = 18
        private const val RETRY_LABEL = "נסה שוב"
        private const val SEGMENTS_TABLE = "tanah_pasuk_segment"
        private const val HIDDEN_SEGMENTS_TABLE = "tanah_pasuk_segment_hidden"
    }
}

/**
 * Independent cold-start oracle: today's learning date from the platform ICU
 * Hebrew calendar in Asia/Jerusalem, mapped into the uniform month numbering
 * of the bundled schedule rows, then exact/review/fallback resolution straight
 * over the raw SQLite rows. Around the dusk boundary both candidate learning
 * dates are accepted since only the product's tzeit arithmetic pins the exact
 * minute — a boundary already pinned by host tests.
 */
private class ScheduleOracle(private val file: File) {
    private fun database(): SQLiteDatabase =
        SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY)

    /** Whether confirmed schedule rows reach today's earliest candidate learning date. */
    fun coversToday(): Boolean = database().use { db ->
        val maxDate = maxScheduleDate(db)
        learningDateCandidates().min() <= maxDate
    }

    /** Candidate perek ids of today's learning date keyed to their header source strings. */
    fun todayCandidates(): Map<Int, String> {
        val accepted = mutableMapOf<Int, String>()
        database().use { db ->
            for (dateNumber in learningDateCandidates()) {
                accepted[resolvePerek(db, dateNumber)] = ""
            }
        }
        return accepted.keys.associateWith { sourceOf(it) }
    }

    /** The header source string of [perekId] composed from raw catalog rows. */
    fun sourceOf(perekId: Int): String = database().use { db ->
        val row = perekRow(db, perekId)
        val additional = row.additional?.let { "${gematria(it)} " }.orEmpty()
        "${row.seferName} $additional${gematria(row.perekNumber)}"
    }

    private fun resolvePerek(db: SQLiteDatabase, dateNumber: Int): Int {
        exactPerek(db, dateNumber)?.let { return it }
        return reviewedPerek(db, dateNumber) ?: FIRST_PEREK_ID
    }

    /** Candidate uniform date numbers of today's learning date — one outside the dusk window, two inside it. */
    private fun learningDateCandidates(): List<Int> {
        val jerusalem = TimeZone.getTimeZone(JERUSALEM_ID)
        val now = Calendar.getInstance(java.util.TimeZone.getTimeZone(JERUSALEM_ID))
        val minuteOfDay = now.get(Calendar.HOUR_OF_DAY) * MINUTES_PER_HOUR + now.get(Calendar.MINUTE)
        val insideDuskWindow = minuteOfDay in DUSK_WINDOW_START_MINUTES until DUSK_WINDOW_END_MINUTES
        val afterDusk = minuteOfDay >= DUSK_WINDOW_END_MINUTES
        return when {
            insideDuskWindow -> listOf(
                hebrewDateNumber(now.time, jerusalem, 0),
                hebrewDateNumber(now.time, jerusalem, 1),
            ).distinct()
            afterDusk -> listOf(hebrewDateNumber(now.time, jerusalem, 1))
            else -> listOf(hebrewDateNumber(now.time, jerusalem, 0))
        }
    }

    /** The uniform date number of the Jerusalem civil date [dayOffset] days after [instant]. */
    private fun hebrewDateNumber(instant: Date, jerusalem: TimeZone, dayOffset: Int): Int {
        val hebrew = HebrewCalendar(jerusalem)
        hebrew.timeInMillis = instant.time + dayOffset * MILLIS_PER_DAY
        val year = hebrew.get(HebrewCalendar.YEAR)
        val month = uniformMonth(hebrew.get(HebrewCalendar.MONTH), isLeapYear(year))
        val day = hebrew.get(HebrewCalendar.DAY_OF_MONTH)
        return year * DATE_YEAR_FACTOR + month * DATE_MONTH_FACTOR + day
    }

    /**
     * ICU month index to uniform month numbering, empirically pinned on Android:
     * ICU counts 0=Tishrei..4=Shevat, 5=Adar I (leap only), 6=Adar/Adar II,
     * 7=Nisan..12=Elul, while the uniform numbering runs 1=Tishrei..5=Shevat,
     * 6=Adar, 7=Nisan..12=Elul, 13/14=Adar I/II.
     */
    private fun uniformMonth(icuMonth: Int, leap: Boolean): Int = when {
        icuMonth <= ICU_SHEVAT -> icuMonth + 1
        icuMonth == ICU_ADAR_FIRST -> ADAR_FIRST_UNIFORM
        icuMonth == ICU_ADAR -> if (leap) ADAR_SECOND_UNIFORM else ADAR_UNIFORM
        else -> icuMonth
    }

    private fun isLeapYear(year: Int): Boolean =
        (LEAP_CYCLE_FACTOR * year + 1) % LEAP_CYCLE_YEARS < LEAP_YEARS_PER_CYCLE

    private companion object {
        private const val FIRST_PEREK_ID = 1
        private const val JERUSALEM_ID = "Asia/Jerusalem"
        private const val MINUTES_PER_HOUR = 60
        private const val MILLIS_PER_DAY = 86_400_000L
        private const val DUSK_WINDOW_START_MINUTES = 15 * 60 + 30
        private const val DUSK_WINDOW_END_MINUTES = 21 * 60
        private const val DATE_YEAR_FACTOR = 10_000
        private const val DATE_MONTH_FACTOR = 100
        private const val ICU_SHEVAT = 4
        private const val ICU_ADAR_FIRST = 5
        private const val ICU_ADAR = 6
        private const val ADAR_UNIFORM = 6
        private const val ADAR_FIRST_UNIFORM = 13
        private const val ADAR_SECOND_UNIFORM = 14
        private const val LEAP_CYCLE_FACTOR = 7
        private const val LEAP_CYCLE_YEARS = 19
        private const val LEAP_YEARS_PER_CYCLE = 7
    }
}

/** One catalog row of the oracle — the display composition facts of a perek. */
private data class PerekRow(
    val seferName: String,
    val perekNumber: Int,
    val additional: Int?,
)

private fun exactPerek(db: SQLiteDatabase, dateNumber: Int): Int? = db.rawQuery(
    "SELECT perek_id FROM tanah_perek_date WHERE hebdate = ?",
    arrayOf(dateNumber.toString()),
).use { cursor ->
    if (cursor.moveToFirst()) cursor.getInt(0) else null
}

private fun reviewedPerek(db: SQLiteDatabase, dateNumber: Int): Int? = db.rawQuery(
    "SELECT perek_id FROM tanah_perek_date WHERE hebdate < ? ORDER BY hebdate DESC LIMIT 1",
    arrayOf(dateNumber.toString()),
).use { cursor ->
    if (cursor.moveToFirst()) cursor.getInt(0) else null
}

private fun maxScheduleDate(db: SQLiteDatabase): Int = db.rawQuery(
    "SELECT MAX(hebdate) FROM tanah_perek_date",
    emptyArray<String>(),
).use { cursor ->
    cursor.moveToFirst()
    cursor.getInt(0)
}

private fun perekRow(db: SQLiteDatabase, perekId: Int): PerekRow = db.rawQuery(
    "SELECT p.perek AS raw_perek, " +
        "CASE WHEN a.id IS NOT NULL THEN p.id - a.perek_from + 1 ELSE p.id - s.perek_id_from + 1 END AS ordinal, " +
        "s.name AS sefer_name, a.letter AS additional_letter " +
        "FROM tanah_perek p " +
        "JOIN tanah_sefer s ON p.id BETWEEN s.perek_id_from AND s.perek_id_to " +
        "LEFT JOIN tanah_additional a ON a.sefer_id = s.id AND p.id BETWEEN a.perek_from AND a.perek_to " +
        "WHERE p.id = ?",
    arrayOf(perekId.toString()),
).use { cursor ->
    check(cursor.moveToFirst()) { "perek $perekId missing from the catalog rows" }
    PerekRow(
        seferName = cursor.getString(2),
        perekNumber = cursor.getInt(1),
        additional = cursor.getString(3)?.trim()?.singleOrNull()?.let { additionalValue(it) },
    )
}

private fun additionalValue(letter: Char): Int? = when (letter) {
    'א' -> 1
    'ב' -> 2
    'ע' -> 70
    'נ' -> 50
    else -> null
}

/** Standard gematria numerals for the small ordinals of the perek catalog. */
private fun gematria(value: Int): String {
    val letters = listOf(
        400 to "ת", 300 to "ש", 200 to "ר", 100 to "ק",
        90 to "צ", 80 to "פ", 70 to "ע", 60 to "ס", 50 to "נ", 40 to "מ",
        30 to "ל", 20 to "כ", 10 to "י", 9 to "ט", 8 to "ח", 7 to "ז",
        6 to "ו", 5 to "ה", 4 to "ד", 3 to "ג", 2 to "ב", 1 to "א",
    )
    var remaining = value
    val result = StringBuilder()
    for ((amount, letter) in letters) {
        while (remaining >= amount) {
            result.append(letter)
            remaining -= amount
        }
    }
    // יה/יו spell divine names — 15/16 are written טו/טז by universal convention.
    return result.toString().replace("יה", "טו").replace("יו", "טז")
}
