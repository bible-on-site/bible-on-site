# עשרת הדברות cantillation variants — source and attribution

The shared `web/shared/taamim/aseret-hadibrot.json` mapping drives the
טעם תחתון / טעם עליון display choices in the website and native app.
It covers שמות כ ב-יד and דברים ה ו-יח from the Tiberian-masora table in
Hebrew Wikisource:

- **Source title**: `עשרת הדברות בסיס/טעמים`
- **Source URL**: <https://he.wikisource.org/wiki/עשרת_הדברות_בסיס/טעמים>
- **Attribution**: תורמי ויקיטקסט העברי, `עשרת הדברות בסיס/טעמים`
- **License**: [Creative Commons Attribution-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/) (CC BY-SA 4.0)

Hebrew Wikisource publishes contributions under CC BY-SA 4.0 and the GNU
Free Documentation License; this artifact credits the Wikisource
contributors and uses the CC BY-SA 4.0 path. The artifact's own `source`
block repeats the attribution, license, and adaptation notice so the
metadata survives embedding in the native app.

## Adaptation

The two source columns — `הטעם התחתון מול הטעם העליון (לפי המסורה
הטברנית)` — were decomposed into word-level mappings keyed by the
repository's canonical perek/pasuk/segment coordinates. The mashulav
text is not copied into the artifact: it remains the existing canonical
dual-marked corpus. Keys, references, recitation timing, and segment
identity therefore stay canonical while the selected variant is applied
only at display time.

The Hebrew-letter stream of every mapped variant must match the
canonical corpus exactly. Accent, niqqud, maqaf, sof-pasuk, and
alternative-division punctuation may differ; those differences are the
variant data rather than independent text. Any future correction must be
made in the shared artifact together with this attribution block — never
in only one consumer.
