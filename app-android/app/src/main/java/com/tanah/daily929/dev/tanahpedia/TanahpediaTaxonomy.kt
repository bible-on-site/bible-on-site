package com.tanah.daily929.dev.tanahpedia

internal data class TanahpediaCategory(
    val key: String,
    val label: String,
    val entityType: String = key,
    val sub: String? = null,
    val children: List<TanahpediaCategory> = emptyList(),
)

internal object TanahpediaTaxonomy {
    val hierarchy = listOf(
        TanahpediaCategory(PERSON, "אישים", children = listOf(
            TanahpediaCategory("PROPHET", "נביאים", PERSON, "PROPHET"),
            TanahpediaCategory("KING", "מלכים", PERSON, "KING"),
            TanahpediaCategory(COMMENTATOR, "מפרשי התנ\"ך", PERSON, COMMENTATOR),
        )),
        TanahpediaCategory("PLACE", "מקומות"),
        TanahpediaCategory("EVENT", "אירועים", children = listOf(TanahpediaCategory("WAR", "מלחמות"))),
        TanahpediaCategory("SAYING", "אמרות", children = listOf(TanahpediaCategory("PROPHECY", "נבואות"))),
        TanahpediaCategory("OBJECT", "חפצים", children = listOf(
            TanahpediaCategory("TEMPLE_TOOL", "כלי מקדש"),
            TanahpediaCategory("ASTRONOMICAL_OBJECT", "גרמי שמיים"),
        )),
        TanahpediaCategory(ANIMAL, "בעלי חיים", children = listOf(
            TanahpediaCategory("BEHEMA", "בהמות", ANIMAL, "BEHEMA"),
            TanahpediaCategory("CHAYA", "חיות", ANIMAL, "CHAYA"),
            TanahpediaCategory("OF", "עופות", ANIMAL, "OF"),
            TanahpediaCategory("SHERETZ", "שרצים", ANIMAL, "SHERETZ"),
            TanahpediaCategory("TAHOR", "טהורים", ANIMAL, "TAHOR"),
            TanahpediaCategory("TAMEH", "טמאים", ANIMAL, "TAMEH"),
        )),
        TanahpediaCategory("PLANT", "צמחים"),
        TanahpediaCategory("SEFER", "ספרים", children = listOf(TanahpediaCategory("TANAH_SEFER", "ספרי תנ\"ך"))),
        TanahpediaCategory("NATION", "עמים"),
    )
    val all = hierarchy.flatMap { listOf(it) + it.children }
    fun find(key: String) = all.firstOrNull { it.key == key }
    fun filters(entityType: String) =
        find(entityType)?.children.orEmpty().filter { it.sub != null && it.key != COMMENTATOR }

    fun validRoute(entityType: String, sub: String?) =
        all.any { it.entityType == entityType && it.sub == sub }

    fun searchPreset(entityType: String, sub: String?): List<String> {
        val key = sub ?: entityType
        return listOf(key) + find(key)?.children.orEmpty().map { it.key }
    }
}

private const val PERSON = "PERSON"
private const val ANIMAL = "ANIMAL"
private const val COMMENTATOR = "TANAH_COMMENTATOR"
