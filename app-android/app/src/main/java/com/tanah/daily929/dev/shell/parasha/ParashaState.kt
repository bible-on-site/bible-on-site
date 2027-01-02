package com.tanah.daily929.dev.shell.parasha

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.parasha.HaftarahScroll
import com.tanah.daily929.dev.parasha.HaftarahScrollLayout
import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.parasha.ParashaCatalog
import com.tanah.daily929.dev.parasha.ParashaCatalogLoader
import com.tanah.daily929.dev.parasha.ParashaCustomPreferences
import com.tanah.daily929.dev.parasha.ParashaDisplayBuilder
import com.tanah.daily929.dev.parasha.ParashaDisplayRow
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.parasha.ScrollColumn
import com.tanah.daily929.dev.parasha.TorahScrollLayout
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.reader.text.DivineNameMaskOption
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.NameReplacement
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.TaamimVariantsTable
import com.tanah.daily929.dev.reader.ui.scriptureTaamimMode
import com.tanah.daily929.dev.shell.DivisionReaderActions
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** User actions emitted by [ParashaReaderContent]. */
internal class ParashaNavigation(
    val onSelectParasha: (Int) -> Unit,
    val onOpenPerek: (Int) -> Unit,
)

internal fun parashaReaderActions(
    adjacent: Pair<ParashaUnit?, ParashaUnit?>,
    onSelectParasha: (Int) -> Unit,
): DivisionReaderActions {
    val (previous, next) = adjacent
    return DivisionReaderActions(
        previous = previous?.let { unit -> { onSelectParasha(unit.unitId) } },
        next = next?.let { unit -> { onSelectParasha(unit.unitId) } },
    )
}

/** Aliyah and Haftarah custom-selection actions. */
internal class ParashaCustomSelectionActions(
    val onSelectAliyahCustom: (String) -> Unit,
    val onSelectHaftaraCustom: (String) -> Unit,
)

internal class ParashaReaderCallbacks(
    val onShowPicker: () -> Unit,
    val onOpenPerek: (Int) -> Unit,
    val unitActions: DivisionReaderActions,
    val customActions: ParashaCustomSelectionActions,
    val onWeeklyParasha: () -> Unit,
    val onPlayUnit: () -> Unit,
)

/** Render facts of the whole-parasha recitation button. */
internal class ParashaPlaybackData(
    val visible: Boolean,
    val enabled: Boolean,
    val active: Boolean,
    val playing: Boolean,
    val loading: Boolean,
)

internal class ParashaScrollState {
    val catalog = LazyListState()
    val readingModes = ParashaReadingModes()
    val selection = ParashaSelection()
    private var readerUnitId: Int? = null
    private var readerState = LazyListState()

    fun readerFor(unitId: Int): LazyListState {
        if (readerUnitId != unitId) {
            readerUnitId = unitId
            readerState = LazyListState()
        }
        return readerState
    }

    fun openPerek(perekId: Int, navigate: (Int) -> Unit) {
        readerState = LazyListState(readerState.firstVisibleItemIndex, readerState.firstVisibleItemScrollOffset)
        navigate(perekId)
    }
}

/** Observable UI state and background loader for the native Parasha list and reader. */
internal class ParashaUiState(
    context: Context,
    private val perekCatalog: PerekCatalog?,
    preferenceStore: PreferenceKeyValueStore,
) {
    private val appContext = context.applicationContext
    private val mainThread = MainThreadPoster()
    private val executor: ExecutorService = Executors.newSingleThreadExecutor()
    private val customPreferences = ParashaCustomPreferences(preferenceStore)
    private val payloadCache = object : LinkedHashMap<ParashaUnitKey, ParashaUnitPayload>(
        PAYLOAD_CACHE_LIMIT,
        0.75f,
        true,
    ) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<ParashaUnitKey, ParashaUnitPayload>?): Boolean =
            size > PAYLOAD_CACHE_LIMIT
    }
    private var loadGeneration = 0

    /** Whether the initial parasha catalog load is still running. */
    var catalogLoading by mutableStateOf(true)
        private set

    /** The loaded 54-unit parasha catalog, or null while loading or unavailable. */
    var catalog by mutableStateOf<ParashaCatalog?>(null)
        private set

    /** Currently open parasha unit id, or null while showing the 54-unit list. */
    var selectedUnitId by mutableStateOf<Int?>(null)
        private set

    /** Whether the active parasha's scripture rows are loading. */
    var rowsLoading by mutableStateOf(false)
        private set

    /** Ordered display rows for the currently open parasha unit. */
    var rows by mutableStateOf<List<ParashaDisplayRow>>(emptyList())
        private set

    /** Complete canonical text of the perakim in the open unit, keyed by perek id. */
    var playbackPasukim by mutableStateOf<Map<Int, List<Pasuk>>>(emptyMap())
        private set

    /** Persisted aliyah custom selection. */
    var aliyahCustom by mutableStateOf(customPreferences.aliyahCustom)
        private set

    /** Persisted Haftarah custom selection. */
    var haftaraCustom by mutableStateOf(customPreferences.haftaraCustom)
        private set

    /** Scroll columns and scroll choices of the open parasha. */
    val tiqqun = TiqqunState(preferenceStore)

    /** Bundled עשרת הדברות cantillation variants table for Tachton/Elyon modes. */
    var taamimTable by mutableStateOf<TaamimVariantsTable?>(null)
        private set

    /** Starts loading the parasha catalog and taamim variants table off the main thread. */
    fun loadCatalog() {
        catalogLoading = true
        executor.execute {
            val loaded = openTanahDatabase(appContext) { database -> ParashaCatalogLoader.load(database) }
            val loadedTaamim = runCatching {
                appContext.assets.open(TaamimVariantsTable.ASSET_NAME).use { TaamimVariantsTable.load(it) }
            }.getOrNull()
            mainThread.post {
                catalog = loaded
                taamimTable = loadedTaamim
                catalogLoading = false
            }
        }
    }

    /** Opens [unitId] in the parasha reader and loads its scripture rows. */
    fun openParasha(unitId: Int) {
        selectedUnitId = unitId
        reloadSelectedUnitRows()
    }

    /** Returns from the parasha reader to the 54-unit list. */
    fun closeParasha() {
        loadGeneration += 1
        selectedUnitId = null
        rows = emptyList()
        playbackPasukim = emptyMap()
        rowsLoading = false
    }

    /** Updates and persists the aliyah custom, rebuilding the open parasha rows if needed. */
    fun selectAliyahCustom(custom: String) {
        val normalized = MinhagPreferences.normalizeAliyahCustom(custom)
        if (normalized == aliyahCustom) {
            return
        }
        customPreferences.aliyahCustom = normalized
        aliyahCustom = normalized
        if (selectedUnitId != null) {
            reloadSelectedUnitRows()
        }
    }

    /** Updates and persists the Haftarah custom, rebuilding the open parasha rows if needed. */
    fun selectHaftaraCustom(custom: String) {
        val normalized = MinhagPreferences.normalizeHaftaraCustom(custom)
        if (normalized == haftaraCustom) {
            return
        }
        customPreferences.haftaraCustom = normalized
        haftaraCustom = normalized
        if (selectedUnitId != null) {
            reloadSelectedUnitRows()
        }
    }

    /** Pulls edits made in the preferences screen from the shared store into this live reader. */
    fun refreshCustomsFromStore() {
        val storedAliyah = customPreferences.aliyahCustom
        val storedHaftara = customPreferences.haftaraCustom
        if (storedAliyah == aliyahCustom && storedHaftara == haftaraCustom) {
            return
        }
        aliyahCustom = storedAliyah
        haftaraCustom = storedHaftara
        if (selectedUnitId != null) {
            reloadSelectedUnitRows()
        }
    }

    /** Releases the background loader thread. */
    fun dispose() {
        mainThread.dispose()
        executor.shutdown()
    }

    /** Loads the Torah and Haftarah scroll columns of [unit] for [tiqqun], unless they are already there. */
    fun loadTiqqun(unit: ParashaUnit) {
        if (tiqqun.isLoaded(unit.unitId)) return
        val loadedPasukim = playbackPasukim
        executor.execute {
            val payload = openTanahDatabase(appContext) { database ->
                val layout = appContext.assets.open(TorahScrollLayout.ASSET_NAME).use(TorahScrollLayout::load)
                val cache = mutableMapOf<Int, List<Pasuk>>()
                val loadPasukim = { perekId: Int ->
                    cache.getOrPut(perekId) {
                        loadedPasukim[perekId] ?: PesukimLoader.load(database, perekId, appContext.assets)
                    }
                }
                val columns = layout.columnsFor(unit.torahRange, loadPasukim)
                val haftarahScrolls = unit.haftarot.map { reading ->
                    HaftarahScroll(
                        reading,
                        HaftarahScrollLayout.columnsFor(reading.ranges, loadPasukim, layout),
                    )
                }
                TiqqunPayload(columns, haftarahScrolls)
            }
            mainThread.post {
                if (selectedUnitId == unit.unitId) {
                    tiqqun.show(unit.unitId, payload?.columns.orEmpty(), payload?.haftarahScrolls.orEmpty())
                }
            }
        }
    }

    private fun reloadSelectedUnitRows() {
        val unit = selectedUnitId?.let { catalog?.getParasha(it) } ?: return
        val generation = ++loadGeneration
        val activeAliyah = aliyahCustom
        val activeHaftara = haftaraCustom
        rowsLoading = true
        executor.execute {
            val built = buildUnitRows(unit, activeAliyah, activeHaftara)
            mainThread.post {
                if (generation == loadGeneration) {
                    rows = built.rows
                    playbackPasukim = built.pasukim
                    rowsLoading = false
                }
            }
        }
    }

    private fun buildUnitRows(
        unit: ParashaUnit,
        activeAliyah: String,
        activeHaftara: String,
    ): ParashaUnitPayload {
        val key = ParashaUnitKey(unit.unitId, activeAliyah, activeHaftara)
        payloadCache[key]?.let { return it }
        val built = openTanahDatabase(appContext) { database ->
            val cache = mutableMapOf<Int, List<Pasuk>>()
            val rows = ParashaDisplayBuilder.buildRows(
                unit = unit,
                catalog = perekCatalog,
                aliyahCustom = activeAliyah,
                haftaraCustom = activeHaftara,
                loadPasukim = { perekId ->
                    cache.getOrPut(perekId) { PesukimLoader.load(database, perekId, appContext.assets) }
                },
            )
            ParashaUnitPayload(rows, cache.toMap())
        } ?: ParashaUnitPayload(emptyList(), emptyMap())
        if (built.rows.isNotEmpty() || built.pasukim.isNotEmpty()) {
            payloadCache[key] = built
        }
        return built
    }

    private data class ParashaUnitKey(
        val unitId: Int,
        val aliyahCustom: String,
        val haftaraCustom: String,
    )

    private data class ParashaUnitPayload(
        val rows: List<ParashaDisplayRow>,
        val pasukim: Map<Int, List<Pasuk>>,
    )

    private data class TiqqunPayload(
        val columns: List<ScrollColumn>,
        val haftarahScrolls: List<HaftarahScroll>,
    )

    private companion object {
        const val PAYLOAD_CACHE_LIMIT = 6
    }
}

/** Posts loader results on the main thread until its owner is disposed. */
private class MainThreadPoster {
    private val handler = Handler(Looper.getMainLooper())
    private var disposed = false

    fun post(action: () -> Unit) {
        handler.post {
            if (!disposed) {
                action()
            }
        }
    }

    fun dispose() {
        disposed = true
    }
}

/** Opens the bundled Tanah content database, or null when this build cannot serve it. */
private fun <T> openTanahDatabase(
    context: Context,
    block: (com.tanah.daily929.dev.content.SqliteDatabase) -> T,
): T? {
    val sourceVersion = "${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}"
    val bundled = AndroidContentDatabaseFactory.create(
        context,
        BundledContentDatabaseContracts.TANAH_VIEW,
        sourceVersion,
    )
    return when (val opened = bundled.open()) {
        is ContentDatabaseOpenResult.Unavailable -> null
        is ContentDatabaseOpenResult.Ready -> opened.database.use(block)
    }
}

/** Builds a [PasukDisplayInputs] snapshot from durable [AppPreferences] and [taamim]. */
internal fun parashaDisplayInputs(
    preferences: AppPreferences?,
    taamim: TaamimVariantsTable? = null,
): PasukDisplayInputs {
    if (preferences == null) {
        return PasukDisplayInputs(
            masking = DivineNameMaskingOptions(
                enabled = true,
                elohim = NameReplacement(DivineNameMaskOption.HYPHEN),
                yhwh = NameReplacement(DivineNameMaskOption.HEH),
                el = NameReplacement(DivineNameMaskOption.HYPHEN),
                shaddai = NameReplacement(DivineNameMaskOption.AS_IS),
            ),
            taamim = taamim,
            taamimMode = preferences.scriptureTaamimMode(),
        )
    }
    return PasukDisplayInputs(
        masking = DivineNameMaskingOptions(
            enabled = preferences.divineNameMaskingEnabled,
            elohim = NameReplacement(
                parseMaskOption(preferences.divineNameMaskOption(AppPreferences.KEY_MASK_ELOHIM, MASK_HYPHEN)),
                preferences.divineNameMaskCustom(AppPreferences.KEY_MASK_ELOHIM_CUSTOM),
            ),
            yhwh = NameReplacement(
                parseMaskOption(preferences.divineNameMaskOption(AppPreferences.KEY_MASK_YHWH, MASK_HEH)),
                preferences.divineNameMaskCustom(AppPreferences.KEY_MASK_YHWH_CUSTOM),
            ),
            el = NameReplacement(
                parseMaskOption(preferences.divineNameMaskOption(AppPreferences.KEY_MASK_EL, MASK_HYPHEN)),
            ),
            shaddai = NameReplacement(
                parseMaskOption(preferences.divineNameMaskOption(AppPreferences.KEY_MASK_SHADDAI, MASK_ASIS)),
                preferences.divineNameMaskCustom(AppPreferences.KEY_MASK_SHADDAI_CUSTOM),
            ),
        ),
        taamim = taamim,
        taamimMode = preferences.scriptureTaamimMode(),
    )
}

private fun parseMaskOption(raw: String): DivineNameMaskOption = when (raw) {
    MASK_ELOKIM -> DivineNameMaskOption.ELOKIM
    MASK_HYPHEN -> DivineNameMaskOption.HYPHEN
    MASK_HEH -> DivineNameMaskOption.HEH
    MASK_DALET -> DivineNameMaskOption.DALET
    MASK_CUSTOM -> DivineNameMaskOption.CUSTOM
    else -> DivineNameMaskOption.AS_IS
}

private const val MASK_ELOKIM = "elokim"
private const val MASK_HYPHEN = "hyphen"
private const val MASK_HEH = "heh"
private const val MASK_DALET = "dalet"
private const val MASK_CUSTOM = "custom"
private const val MASK_ASIS = "asIs"
