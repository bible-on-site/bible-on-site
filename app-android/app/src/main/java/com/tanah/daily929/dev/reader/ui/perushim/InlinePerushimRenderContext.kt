package com.tanah.daily929.dev.reader.ui.perushim

import android.os.Handler
import com.tanah.daily929.dev.reader.perushim.PerushNoteDisplay
import java.util.concurrent.Executor

/** Android-edge inputs needed to render lazily loaded inline commentary below pasuk rows. */
class InlinePerushimRenderContext(
    /** Checked commentary displays of one pasuk in catalog order. */
    val displaysForPasuk: (Int) -> List<PerushNoteDisplay>,

    /** Whether the commentary chapter generation feeding [displaysForPasuk] has finished loading. */
    val chapterLoadSettled: Boolean,

    /** Background executor where blocking compressed-note inflation runs. */
    val background: Executor,

    /** Main-lane publication handler. */
    val handler: Handler,

    /** Commentary typography factor: master font factor × the perush percent. */
    val fontFactor: Double,

    /** Conservative commentary-link router. */
    val onLink: (String) -> Unit,

    /** Main-lane progress invalidation after any loading slot publishes final content. */
    val onContentReady: () -> Unit,
) {
    /** The per-block bind inputs carried by this render context. */
    fun bindInputs(): InlinePerushimBindInputs = InlinePerushimBindInputs(
        fontFactor = fontFactor,
        background = background,
        handler = handler,
        onLink = onLink,
        onContentReady = onContentReady,
    )
}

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
