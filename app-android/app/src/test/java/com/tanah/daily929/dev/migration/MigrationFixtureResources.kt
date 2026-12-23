package com.tanah.daily929.dev.migration

internal object MigrationFixtureResources {
    private const val ROOT = "migration/"
    private val classLoader = requireNotNull(MigrationFixtureResources::class.java.classLoader)

    fun bytes(name: String): ByteArray = requireNotNull(
        classLoader.getResource(ROOT + name),
    ) { "Missing migration fixture: $name" }.readBytes()

    fun text(name: String): String = bytes(name).toString(Charsets.UTF_8)
}
