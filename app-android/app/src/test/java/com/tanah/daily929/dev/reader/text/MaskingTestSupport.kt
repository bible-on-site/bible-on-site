package com.tanah.daily929.dev.reader.text

import java.text.Normalizer
import org.junit.Assert.assertEquals

/** Shared fixtures of the masking parity suites — the four name families split across files. */
internal object MaskingTestSupport {

    /** NFC-normalizes so input-method combining-mark order can never falsify a golden pin. */
    fun nfc(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFC)

    /** An enabled masking snapshot with the contractual per-name defaults unless overridden. */
    fun enabled(
        elohim: NameReplacement = NameReplacement(DivineNameMaskOption.HYPHEN),
        yhwh: NameReplacement = NameReplacement(DivineNameMaskOption.HEH),
        el: NameReplacement = NameReplacement(DivineNameMaskOption.HYPHEN),
        shaddai: NameReplacement = NameReplacement(DivineNameMaskOption.HYPHEN),
    ) = DivineNameMaskingOptions(enabled = true, elohim = elohim, yhwh = yhwh, el = el, shaddai = shaddai)

    /** Asserts [value] masks to [expected] under [options], NFC-compared. */
    fun assertMasked(expected: String, value: String, options: DivineNameMaskingOptions) {
        assertEquals(nfc(expected), nfc(DivineNameMasking.maskValue(value, options)))
    }

    /** Asserts [value] passes through unchanged under [options], NFC-compared. */
    fun assertUnchanged(value: String, options: DivineNameMaskingOptions) = assertMasked(value, value, options)
}
