package com.tanah.daily929.dev.config

import com.tanah.daily929.dev.content.repositoryFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val LIBRARIES_SECTION = "libraries"
private const val PLUGINS_SECTION = "plugins"
private const val APP_LOCKFILE = "app-android/app/gradle.lockfile"
private const val BUILDSCRIPT_LOCKFILE = "app-android/buildscript-gradle.lockfile"
private const val SETTINGS_LOCKFILE = "app-android/settings-gradle.lockfile"
private const val EMPTY_LOCK_ENTRY_PREFIX = "empty="

private val VERSION_ENTRY = Regex("""^([A-Za-z0-9_-]+)\s*=\s*\x22([^\x22]+)\x22""")
private val VERSION_REFERENCE = Regex("""version\.ref\s*=\s*\x22([^\x22]+)\x22""")
private val MODULE_ENTRY = Regex("""module\s*=\s*\x22([^\x22]+)\x22""")
private val PLUGIN_ID_ENTRY = Regex("""id\s*=\s*\x22([^\x22]+)\x22""")
private val LOCKED_MODULE_ENTRY = Regex("""^[^:=\s]+:[^:=\s]+:[^:=\s]+=.+$""")
private val APPLICATION_DEPENDENCY_CONFIGURATION =
    Regex("""^(debug|internal|production)(UnitTest|AndroidTest)?(Compile|Runtime)Classpath$""")
private val INLINE_EXTERNAL_DEPENDENCY = Regex(
    """\b(?:api|classpath|annotationProcessor|ksp|detektPlugins|lintChecks|lintPublish|""" +
        """(?:[a-z][A-Za-z0-9]*)?[Ii]mplementation|(?:[a-z][A-Za-z0-9]*)?[Cc]ompileOnly|""" +
        """(?:[a-z][A-Za-z0-9]*)?[Rr]untimeOnly)\s*\(\s*(?:platform\s*\(\s*)?(?:["']|group\s*=)""",
)
private val INLINE_PLUGIN_VERSION = Regex("""(?m)^\s*(?:id|kotlin)\([^)]+\)\s+version\s+""")

private fun catalogSectionLines(section: String): List<String> {
    var inSection = false
    return repositoryFile("app-android/gradle/libs.versions.toml")
        .readLines()
        .mapNotNull { rawLine ->
            val line = rawLine.trim()
            when {
                line.startsWith("[") -> {
                    inSection = line == "[$section]"
                    null
                }
                inSection && line.isNotEmpty() && !line.startsWith("#") -> line
                else -> null
            }
        }
}

private fun catalogVersions(): Map<String, String> = catalogSectionLines("versions").mapNotNull { line ->
    VERSION_ENTRY.find(line)?.destructured?.let { (key, version) -> key to version }
}.toMap()

private fun lockfileLines(relativePath: String): List<String> {
    val file = repositoryFile(relativePath)
    assertTrue("Missing generated Gradle lockfile: $relativePath", file.isFile)
    return file.readLines().filter { line -> line.isNotBlank() && !line.startsWith("#") }
}

private fun isExactVersion(version: String): Boolean =
    version.none { character -> character in "[](),*+" } &&
        !version.startsWith("latest.") &&
        !version.contains("snapshot", ignoreCase = true)

/** Host-test coverage for the centralized exact Gradle dependency/version policy. */
class DependencyVersionPolicyTest {
    /** Verifies every catalog version is an exact immutable coordinate rather than a dynamic selector. */
    @Test
    fun `catalog versions are exact immutable pins`() {
        val dynamicVersions = catalogVersions().filterValues { version -> !isExactVersion(version) }

        assertEquals(emptyMap<String, String>(), dynamicVersions)
    }

    /** Verifies library and plugin entries resolve only through declared catalog version keys. */
    @Test
    fun `catalog entries use declared version references`() {
        val versions = catalogVersions()
        for (section in listOf(LIBRARIES_SECTION, PLUGINS_SECTION)) {
            val entries = catalogSectionLines(section)
            assertTrue("Version catalog section is empty: $section", entries.isNotEmpty())
            assertEquals(
                emptyList<String>(),
                entries.filter { entry -> VERSION_REFERENCE.find(entry) == null },
            )
            assertEquals(
                emptyList<String>(),
                entries.mapNotNull { entry ->
                    VERSION_REFERENCE.find(entry)?.groupValues?.get(1)
                }.filter { reference -> reference !in versions },
            )
        }
    }

    /** Verifies build scripts use catalog accessors instead of inline external coordinates or plugin versions. */
    @Test
    fun `build scripts declare external dependencies through the catalog`() {
        assertTrue(INLINE_EXTERNAL_DEPENDENCY.containsMatchIn("""implementation("example.group:name:1.0")"""))
        assertTrue(
            INLINE_EXTERNAL_DEPENDENCY.containsMatchIn(
                """debugImplementation(platform("example.group:platform:1.0"))""",
            ),
        )
        assertTrue(INLINE_EXTERNAL_DEPENDENCY.containsMatchIn("""detektPlugins("example.group:detekt-rules:1.0")"""))
        assertTrue(
            INLINE_EXTERNAL_DEPENDENCY.containsMatchIn(
                """implementation(group = "example.group", name = "name", version = "1.0")""",
            ),
        )
        assertTrue(INLINE_PLUGIN_VERSION.containsMatchIn("""id("example.plugin") version """))
        assertTrue(INLINE_PLUGIN_VERSION.containsMatchIn("""kotlin("jvm") version """))

        val androidRoot = repositoryFile("app-android").canonicalFile
        val repositoryRoot = androidRoot.parentFile ?: error("app-android must have a repository parent")
        val buildScripts = androidRoot.walkTopDown()
            .onEnter { file -> file.name != "build" && file.name != ".gradle" }
            .filter { file -> file.isFile && file.name.endsWith(".gradle.kts") }
            .map { file -> file to file.relativeTo(repositoryRoot).invariantSeparatorsPath }
            .filterNot { (_, path) ->
                path.split('/').any { segment -> segment == "build" || segment == ".gradle" }
            }
            .associate { (file, path) -> path to file.readText() }
        assertTrue(
            "Expected Gradle build scripts were not discovered",
            buildScripts.keys.containsAll(
                setOf(
                    "app-android/build.gradle.kts",
                    "app-android/settings.gradle.kts",
                    "app-android/app/build.gradle.kts",
                ),
            ),
        )

        assertEquals(
            emptySet<String>(),
            buildScripts.filterValues { script -> INLINE_EXTERNAL_DEPENDENCY.containsMatchIn(script) }.keys,
        )
        assertEquals(
            emptySet<String>(),
            buildScripts.filterValues { script -> INLINE_PLUGIN_VERSION.containsMatchIn(script) }.keys,
        )
    }

    /** Verifies application configurations and the root buildscript classpath both fail closed on stale lock state. */
    @Test
    fun `strict dependency locking is enabled for project and buildscript classpaths`() {
        val rootScript = repositoryFile("app-android/build.gradle.kts").readText()
        val appScript = repositoryFile("app-android/app/build.gradle.kts").readText()

        assertTrue(rootScript.contains("configurations.classpath"))
        assertTrue(rootScript.contains("resolutionStrategy.activateDependencyLocking()"))
        assertTrue(rootScript.contains("dependencyLocking.lockMode.set(LockMode.STRICT)"))
        assertTrue(rootScript.contains("tasks.register(\"validateDependencyResolution\")"))
        assertTrue(rootScript.contains("UnresolvedDependencyResult"))
        assertTrue(appScript.contains("applicationDependencyConfiguration"))
        assertTrue(appScript.contains("resolutionStrategy.activateDependencyLocking()"))
        assertTrue(appScript.contains("(UnitTest|AndroidTest)?(Compile|Runtime)Classpath"))
        assertTrue(appScript.contains("lockMode = LockMode.STRICT"))

        val moduleEntries = lockfileLines(APP_LOCKFILE).filterNot { line ->
            line.startsWith(EMPTY_LOCK_ENTRY_PREFIX)
        }
        assertEquals(
            emptyList<String>(),
            moduleEntries.filter { line ->
                line.substringAfter('=', missingDelimiterValue = "")
                    .split(',')
                    .any { configuration -> configuration == "androidLintTool" || configuration == "detekt" }
            },
        )
    }

    /** Verifies generated lockfiles contain only well-formed exact module pins. */
    @Test
    fun `generated lockfiles contain exact module pins`() {
        for (lockfile in listOf(APP_LOCKFILE, BUILDSCRIPT_LOCKFILE, SETTINGS_LOCKFILE)) {
            val lines = lockfileLines(lockfile)
            assertTrue("Gradle lockfile has no generated state: $lockfile", lines.isNotEmpty())
            assertEquals(
                emptyList<String>(),
                lines.filterNot { line ->
                    line.startsWith(EMPTY_LOCK_ENTRY_PREFIX) || LOCKED_MODULE_ENTRY.matches(line)
                },
            )
            assertEquals(
                emptyList<String>(),
                lines.filterNot { line -> line.startsWith(EMPTY_LOCK_ENTRY_PREFIX) }
                    .map { line -> line.substringBefore('=') }
                    .filter { coordinate ->
                        val parts = coordinate.split(':')
                        parts.size != 3 || !isExactVersion(parts[2])
                    },
            )
        }
    }

    /** Verifies the full-lane regeneration contract retained lock state for resolvable empty configurations. */
    @Test
    fun `lockfiles preserve strict empty configuration state`() {
        val applicationEmptyEntry = lockfileLines(APP_LOCKFILE).singleOrNull { line ->
            line.startsWith(EMPTY_LOCK_ENTRY_PREFIX)
        }
        assertTrue("Application lockfile is missing strict empty-configuration state", applicationEmptyEntry != null)
        assertTrue(
            "Application lockfile does not retain the empty Android-test runtime classpath",
            applicationEmptyEntry.orEmpty().split('=', ',').contains("debugAndroidTestRuntimeClasspath"),
        )
        assertEquals(
            listOf("empty=incomingCatalogForLibs0"),
            lockfileLines(SETTINGS_LOCKFILE),
        )
    }

    /** Verifies lock state stays atomic with every direct catalog dependency and plugin version. */
    @Test
    fun `lockfiles cover the catalog direct dependencies and plugins`() {
        val versions = catalogVersions()
        val applicationLines = lockfileLines(APP_LOCKFILE)
        val buildscriptLines = lockfileLines(BUILDSCRIPT_LOCKFILE)

        for (entry in catalogSectionLines(LIBRARIES_SECTION)) {
            val module = MODULE_ENTRY.find(entry)?.groupValues?.get(1) ?: error("Library module missing: $entry")
            val reference = VERSION_REFERENCE.find(entry)?.groupValues?.get(1)
                ?: error("Library version reference missing: $entry")
            val coordinate = "$module:${versions.getValue(reference)}"
            assertTrue(
                "Application lockfile does not pin $coordinate",
                applicationLines.any { line ->
                    line.startsWith("$coordinate=") &&
                        line.substringAfter('=', missingDelimiterValue = "")
                            .split(',')
                            .any(APPLICATION_DEPENDENCY_CONFIGURATION::matches)
                },
            )
        }
        for (entry in catalogSectionLines(PLUGINS_SECTION)) {
            val pluginId = PLUGIN_ID_ENTRY.find(entry)?.groupValues?.get(1) ?: error("Plugin id missing: $entry")
            val reference = VERSION_REFERENCE.find(entry)?.groupValues?.get(1)
                ?: error("Plugin version reference missing: $entry")
            val coordinate = "$pluginId:$pluginId.gradle.plugin:${versions.getValue(reference)}"
            assertTrue(
                "Buildscript lockfile does not pin $coordinate",
                buildscriptLines.any { line -> line.startsWith("$coordinate=") },
            )
        }
    }
}
