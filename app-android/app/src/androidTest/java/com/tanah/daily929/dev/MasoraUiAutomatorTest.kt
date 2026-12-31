package com.tanah.daily929.dev

import android.content.Context
import android.content.Intent
import android.database.sqlite.SQLiteDatabase
import android.util.TypedValue
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.masora.MasoraUnitLoader
import com.tanah.daily929.dev.masora.MasoraUnitText
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.reader.perushim.PerushNoteBlobCodec
import com.tanah.daily929.dev.reader.perushim.PerushNoteRecord
import com.tanah.daily929.dev.reader.perushim.PerushimNotesService
import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Walks the real internal product shell and bundled Masora corpus on a device. */
@RunWith(AndroidJUnit4::class)
class MasoraUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val device = UiDevice.getInstance(instrumentation)

    /** Opens Masora from home, moves in both directions, and picks a unit in a different sefer. */
    @Test
    fun opensAndNavigatesMasoraFromHome() {
        val preferences = AppPreferences(AndroidPreferenceKeyValueStore(context))
        val original = preferences.masoraMenuEnabled
        val originalPerek = preferences.lastLearntPerek
        preferences.masoraMenuEnabled = true
        preferences.lastLearntPerek = null
        try {
            launchMasoraFromHome()
            assertHeading("בראשית פרשה א")
            assertFalse(resource(PREVIOUS_UNIT).isEnabled)
            assertTrue(resource("MasoraClosingBreak").text == "פרשה פתוחה")
            assertTrue(device.wait(Until.hasObject(By.textStartsWith("בְּרֵאשִׁ֖ית")), CONTENT_TIMEOUT_MS))

            resource("MasoraNextUnitButton").click()
            assertHeading("בראשית פרשה ב")
            resource(PREVIOUS_UNIT).click()
            assertHeading("בראשית פרשה א")

            resource("MasoraUnitPickerButton").click()
            resource(MASORA_PICKER_DIALOG)
            text("שמות").click()
            text("שמות פרשה ב").click()
            assertHeading("שמות פרשה ב")
            assertTrue(resource("MasoraClosingBreak").text == "פרשה סתומה")

            device.pressBack()
            resource(HOME_SCROLL_ID)
        } finally {
            preferences.masoraMenuEnabled = original
            preferences.lastLearntPerek = originalPerek
        }
    }

    /** The opt-in reader opens commentary for the same canonical pasuk even where it starts mid-pasuk. */
    @Test
    fun opensCommentaryForClippedBoundaryAndDistinguishesEmptyFromUnavailable() {
        val preferences = AppPreferences(AndroidPreferenceKeyValueStore(context))
        val original = preferences.masoraMenuEnabled
        val originalPerek = preferences.lastLearntPerek
        val originalFontFactor = preferences.fontFactor
        val originalPerushFontPercent = preferences.perushFontPercent
        try {
            preferences.masoraMenuEnabled = false
            preferences.lastLearntPerek = null
            assertFalse(launchHome().scrollIntoView(UiSelector().resourceId(id(HOME_MASORA_ID))))

            context.withMasoraNotesFixture { removedMarker ->
                preferences.masoraMenuEnabled = true
                preferences.lastLearntPerek = 36
                preferences.fontFactor = MASTER_FONT_FACTOR
                preferences.perushFontPercent = PERUSH_FONT_PERCENT
                launchMasoraFromHome()
                assertHeading("בראשית פרשה עב")
                resource(PREVIOUS_UNIT).click()
                assertHeading("בראשית פרשה עא")

                resource("MasoraRowsList").children.first().click()
                text(COMMENTARY_ACTION).click()
                text("תרגום אונקלוס")
                val note = text(BOUNDARY_COMMENTARY)
                val minimumHeight = TypedValue.applyDimension(
                    TypedValue.COMPLEX_UNIT_SP, MIN_SCALED_NOTE_HEIGHT_SP, context.resources.displayMetrics,
                )
                assertTrue(
                    "Commentary did not scale with both font settings",
                    note.visibleBounds.height() >= minimumHeight,
                )
                val wrappedTitleHeight = TypedValue.applyDimension(
                    TypedValue.COMPLEX_UNIT_SP, MIN_WRAPPED_TITLE_HEIGHT_SP, context.resources.displayMetrics,
                )
                assertTrue(
                    "Wrapped commentary title did not reserve space for the enlarged lines",
                    text(LONG_PERUSH_NAME).visibleBounds.height() >= wrappedTitleHeight,
                )
                text(CLOSE_COMMENTARY).click()

                checkNotNull(device.wait(Until.findObject(By.textStartsWith("בְּנֵ֣י לֵאָ֔ה")), CONTENT_TIMEOUT_MS))
                    .click()
                text(COMMENTARY_ACTION).click()
                text("אין פירושים לפסוק זה")
                text(CLOSE_COMMENTARY).click()

                removedMarker.writeText("test")
                text(COMMENTARY_ACTION).click()
                text("הפירושים אינם זמינים. ניתן לבדוק את חבילת הפירושים בהגדרות.")
                text(CLOSE_COMMENTARY).click()
            }
        } finally {
            preferences.masoraMenuEnabled = original
            preferences.lastLearntPerek = originalPerek
            preferences.fontFactor = originalFontFactor
            preferences.perushFontPercent = originalPerushFontPercent
        }
    }

    /** The opt-in reader clips a mid-pasuk unit to its exact canonical segment window. */
    @Test
    fun readerOpensWithSegmentAccurateRanges() {
        val preferences = AppPreferences(AndroidPreferenceKeyValueStore(context))
        val original = preferences.masoraMenuEnabled
        try {
            val expectations = loadBoundaryExpectations(context)
            preferences.masoraMenuEnabled = true
            launchMasoraFromHome()
            resource("MasoraHeading").click()
            resource(MASORA_PICKER_DIALOG)
            text(PICKER_SEFER).click()
            scrollPickerTo(device, MID_PASUK_UNIT_HEADING).click()
            assertHeading(MID_PASUK_UNIT_HEADING)

            assertTrue(
                "the unit did not render its exact mid-pasuk segment window: ${expectations.rowText}",
                device.wait(Until.hasObject(By.textContains(expectations.rowText)), CONTENT_TIMEOUT_MS) == true,
            )
            assertFalse(
                "omitted pre-range words leaked into the reader: ${expectations.omittedOpening}",
                device.hasObject(By.textContains(expectations.omittedOpening)),
            )
            assertFalse(
                "omitted post-range words leaked into the reader: ${expectations.omittedEnding}",
                device.hasObject(By.textContains(expectations.omittedEnding)),
            )
        } finally {
            preferences.masoraMenuEnabled = original
        }
    }

    private fun launchMasoraFromHome() {
        assertTrue(launchHome().scrollIntoView(UiSelector().resourceId(id(HOME_MASORA_ID))))
        resource(HOME_MASORA_ID).click()
        resource("MasoraReaderSurface")
    }

    private fun launchHome(): UiScrollable {
        context.startActivity(
            Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
        )
        resource(HOME_SCROLL_ID, STARTUP_TIMEOUT_MS)
        return UiScrollable(UiSelector().resourceId(id(HOME_SCROLL_ID)))
    }

    private fun assertHeading(heading: String) {
        assertTrue(
            "Masora heading did not change to $heading",
            device.wait(Until.hasObject(By.res(id("MasoraHeading")).text(heading)), CONTENT_TIMEOUT_MS),
        )
    }

    private fun text(label: String): UiObject2 =
        checkNotNull(device.wait(Until.findObject(By.text(label)), CONTENT_TIMEOUT_MS)) { "Missing text $label" }

    private fun resource(name: String, timeout: Long = CONTENT_TIMEOUT_MS): UiObject2 =
        checkNotNull(device.wait(Until.findObject(By.res(id(name))), timeout)) { "Missing resource $name" }

    private fun id(name: String): String = "com.tanah.daily929:id/$name"

    private companion object {
        const val HOME_MASORA_ID = "HomeMasora"
        const val HOME_SCROLL_ID = "HomeScrollView"
        const val STARTUP_TIMEOUT_MS = 30_000L
        const val CONTENT_TIMEOUT_MS = 5_000L
    }
}

/** Derives the clipped rendering of the mid-pasuk unit exactly as the reader renders it. */
private fun loadBoundaryExpectations(context: Context): MasoraBoundaryExpectations {
    val sourceVersion = "${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}"
    val bundled = AndroidContentDatabaseFactory.create(
        context,
        BundledContentDatabaseContracts.TANAH_VIEW,
        sourceVersion,
    )
    val opened = bundled.open()
    check(opened is ContentDatabaseOpenResult.Ready) { "packaged database unavailable" }
    return opened.database.use { database ->
        val catalog = MasoraUnitLoader.load(database)
        val unit = checkNotNull(catalog.unitById[MID_PASUK_UNIT_ID]) { "unit $MID_PASUK_UNIT_ID missing" }
        val payload = MasoraUnitText.buildPayload(unit) { PesukimLoader.load(database, it, context.assets) }
        boundaryExpectations(unit, payload)
    }
}

/** Scrolls the unit picker forward until [heading] is visible, then returns it. */
private fun scrollPickerTo(device: UiDevice, heading: String): UiObject2 {
    val dialog = checkNotNull(
        device.wait(Until.findObject(By.res("com.tanah.daily929:id/" + MASORA_PICKER_DIALOG)), PICKER_WAIT_MS),
    ) { "missing picker dialog" }
    val bounds = dialog.visibleBounds
    val centerX = bounds.centerX()
    val startY = (bounds.bottom - (bounds.height() * PICKER_SWIPE_EDGE_RATIO)).toInt()
    val endY = (bounds.top + (bounds.height() * PICKER_SWIPE_EDGE_RATIO)).toInt()
    repeat(MAX_PICKER_SWIPES) {
        val found = device.wait(Until.findObject(By.text(heading)), PICKER_SETTLE_MS)
        if (found != null) {
            return found
        }
        device.swipe(centerX, startY, centerX, endY, PICKER_SWIPE_STEPS)
    }
    error("unit heading $heading never appeared in the picker")
}

private const val MASORA_PICKER_DIALOG = "MasoraUnitPickerDialog"
private const val MID_PASUK_UNIT_ID = 155
private const val MID_PASUK_UNIT_HEADING = "שמות פרשה סב"
private const val PICKER_SEFER = "שמות"
private const val MAX_PICKER_SWIPES = 30
private const val PICKER_SWIPE_STEPS = 40
private const val PICKER_SETTLE_MS = 400L
private const val PICKER_WAIT_MS = 5_000L
private const val PICKER_SWIPE_EDGE_RATIO = 0.2f

/** The clipped boundary rendering one segment-bounded unit must show, plus the words it must omit. */
private class MasoraBoundaryExpectations(
    val rowText: String,
    val omittedOpening: String,
    val omittedEnding: String,
)

/**
 * Compares the clipped boundary rows against their unclipped canonical pesukim: the rendering
 * must differ at both edges, and the omitted words must be distinctive inside the unit so their
 * absence is meaningful evidence rather than coincidence.
 */
private fun boundaryExpectations(
    unit: com.tanah.daily929.dev.masora.MasoraUnit,
    payload: com.tanah.daily929.dev.masora.MasoraUnitPayload,
): MasoraBoundaryExpectations {
    val range = unit.ranges.single()
    val startSegment = checkNotNull(range.startSegmentIndex) { "test data precondition: start is segment-clipped" }
    val endSegment = checkNotNull(range.endSegmentIndex) { "test data precondition: end is segment-clipped" }

    val rows = payload.rows.map { it.pasuk }
    check(rows.size == 1) { "test data precondition: the mid-pasuk unit is a single row" }
    val rowText = MasoraUnitText.buildText(rows.single().segments)
    val startRowText = rowText
    val endRowText = rowText

    val fullStart = checkNotNull(payload.pasukim[range.startPerekId]).first { it.pasukNum == range.startPasuk }
    val fullEnd = checkNotNull(payload.pasukim[range.endPerekId]).first { it.pasukNum == range.endPasuk }
    val omittedOpeningText = MasoraUnitText.buildText(fullStart.segments.subList(0, startSegment))
    val omittedEndingText = MasoraUnitText.buildText(fullEnd.segments.subList(endSegment + 1, fullEnd.segments.size))
    check(omittedOpeningText.isNotBlank()) { "test data precondition: the start omits real words" }
    check(omittedEndingText.isNotBlank()) { "test data precondition: the end omits real words" }
    check(!startRowText.contains(omittedOpeningText)) { "test data precondition: clipped start drops the opening" }
    check(!endRowText.contains(omittedEndingText)) { "test data precondition: clipped end drops the ending" }

    val corpus = rows.map { MasoraUnitText.buildText(it.segments) }
    return MasoraBoundaryExpectations(
        rowText = rowText,
        omittedOpening = distinctiveOmittedWords(omittedOpeningText, corpus, leading = false),
        omittedEnding = distinctiveOmittedWords(omittedEndingText, corpus, leading = true),
    )
}

/**
 * The shortest distinctive word sequence of [omitted] adjacent to the rendered window: any leak
 * of the omitted edge into the rendering must contain the words nearest the window boundary.
 */
private fun distinctiveOmittedWords(omitted: String, corpus: List<String>, leading: Boolean): String {
    val words = omitted.split(' ').filter { it.any { char -> char in 'א'..'ת' } }
    check(words.isNotEmpty()) { "test data precondition: the omitted edge carries words" }
    for (length in 1..words.size) {
        val candidate = when {
            leading -> words.take(length).joinToString(" ")
            else -> words.takeLast(length).joinToString(" ")
        }
        if (corpus.none { candidate in it }) {
            return candidate
        }
    }
    error("test data precondition: no distinctive omitted sequence inside the unit")
}

private const val BOUNDARY_COMMENTARY = "פירוש לפסוק כב"
private const val COMMENTARY_ACTION = "פירושים"
private const val CLOSE_COMMENTARY = "סגירה"
private const val PREVIOUS_UNIT = "MasoraPrevUnitButton"
private const val BOUNDARY_PEREK = 35
private const val BOUNDARY_PASUK = 22
private const val ONKELOS_ID = 101
private const val LONG_PERUSH_ID = 89
private const val LONG_PERUSH_NAME = "שיעורים במנהיגות; מהדורה עברית"
private const val MASTER_FONT_FACTOR = 1.4
private const val PERUSH_FONT_PERCENT = 140.0
private const val MIN_SCALED_NOTE_HEIGHT_SP = 35f
private const val MIN_WRAPPED_TITLE_HEIGHT_SP = 58f

private fun Context.withMasoraNotesFixture(test: (File) -> Unit) {
    val notes = File(filesDir, PerushimNotesService.NOTES_DB_NAME)
    val removed = File(filesDir, PerushimNotesService.REMOVED_MARKER_NAME)
    val backup = Files.createTempDirectory(filesDir.toPath(), "masora-notes-").toFile()
    val saved = mutableListOf<File>()
    var replacing = false
    try {
        for (file in listOf(notes, removed)) {
            if (file.exists()) {
                check(file.renameTo(File(backup, file.name)))
                saved.add(file)
            }
        }
        replacing = true
        SQLiteDatabase.openOrCreateDatabase(notes, null).use { it.writeMasoraNotes(readCatalogBuildTimestamp()) }
        test(removed)
    } finally {
        for (file in listOf(notes, removed)) {
            val original = File(backup, file.name)
            if (file in saved) {
                check(original.renameTo(file))
            } else if (replacing && file.exists()) {
                check(file.delete())
            }
        }
        check(backup.delete())
    }
}

private fun Context.readCatalogBuildTimestamp(): Long {
    val environment = AndroidPerushimEnvironment(this)
    return try {
        check(environment.catalogService.initialize())
        checkNotNull(environment.catalogService.buildTimestamp())
    } finally {
        environment.close()
    }
}

private fun SQLiteDatabase.writeMasoraNotes(buildTimestamp: Long) {
    execSQL("CREATE TABLE _metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    execSQL("INSERT INTO _metadata VALUES ('schema_version', ?)", arrayOf(PerushNoteBlobCodec.SCHEMA_VERSION))
    execSQL("INSERT INTO _metadata VALUES ('build_timestamp', ?)", arrayOf(buildTimestamp.toString()))
    execSQL("CREATE TABLE note_blob (perek_id INTEGER PRIMARY KEY, data BLOB NOT NULL)")
    val note = PerushNoteRecord(ONKELOS_ID, BOUNDARY_PASUK, 0, "<b>$BOUNDARY_COMMENTARY</b>")
    val longTitleNote = PerushNoteRecord(LONG_PERUSH_ID, BOUNDARY_PASUK, 0, "פירוש נוסף")
    execSQL(
        "INSERT INTO note_blob VALUES (?, ?)",
        arrayOf(BOUNDARY_PEREK, PerushNoteBlobCodec.encode(listOf(note, longTitleNote))),
    )
}
