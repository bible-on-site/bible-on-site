package com.tanah.daily929.dev.reader.ui.perushim

import android.os.Handler
import com.tanah.daily929.dev.reader.perushim.PerushNoteDisplay
import com.tanah.daily929.dev.reader.perushim.PerushimReaderSnapshot
import java.util.concurrent.Executor

/** Android-edge inputs needed to render lazily loaded inline commentary below pasuk rows. */
class InlinePerushimRenderContext(
    /** The immutable commentary generation this render consumes; null for a non-displayed page. */
    val contentSnapshot: PerushimReaderSnapshot?,

    /** Checked commentary displays of one pasuk in catalog order. */
    val displaysForPasuk: (Int) -> List<PerushNoteDisplay>,

    /** Whether the commentary chapter generation feeding [displaysForPasuk] has finished loading. */
    val chapterLoadSettled: Boolean,

    /** The per-block bind inputs every inline block shares. */
    val bindInputs: InlinePerushimBindInputs,
)

/** Bind-time edge inputs of one inline commentary block, grouped so block binding stays readable. */
class InlinePerushimBindInputs(
    /** Commentary typography factor: master font factor × the perush percent. */
    val fontFactor: Double,

    /** Background executor where blocking compressed-note inflation runs. */
    val background: Executor,

    /** Main-lane publication handler. */
    val handler: Handler,

    /** Conservative commentary-link router. */
    val onLink: (String) -> Unit,

    /** Main-lane progress invalidation after the loading slot publishes final content. */
    val onContentReady: () -> Unit = {},
)
