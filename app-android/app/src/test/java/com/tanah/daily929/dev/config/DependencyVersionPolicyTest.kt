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
private const val BUILDTOOL_LIBRARY_PREFIX = "buildtool-"
private const val BUILDTOOL_SECURITY_BUNDLE = "buildtool-security"
private const val ROOT_BUILD_SCRIPT = "app-android/build.gradle.kts"
private const val APP_BUILD_SCRIPT = "app-android/app/build.gradle.kts"
private const val BOUNCYCASTLE_VERSION_REFERENCE = "bouncycastle"
private const val FIREBASE_AUTH_VERSION_REFERENCE = "firebase-auth"
private const val ENCRYPTION_BOUNDARY_MAJOR = 23
private const val ENCRYPTION_BOUNDARY_MINOR = 2
private const val ENCRYPTION_BOUNDARY_PATCH = 1

private val VERSION_ENTRY = Regex("""^([A-Za-z0-9_-]+)\s*=\s*\x22([^\x22]+)\x22""")
private val VERSION_REFERENCE = Regex("""version\.ref\s*=\s*\x22([^\x22]+)\x22""")
private val MODULE_ENTRY = Regex("""module\s*=\s*\x22([^\x22]+)\x22""")
private val PLUGIN_ID_ENTRY = Regex("""id\s*=\s*\x22([^\x22]+)\x22""")
private val LOCKED_MODULE_ENTRY = Regex("""^[^:=\s]+:[^:=\s]+:[^:=\s]+=.+$""")

private val EXPECTED_BUILDTOOL_MODULES = mapOf(
    "buildtool-bouncycastle-bcpkix" to "org.bouncycastle:bcpkix-jdk18on",
    "buildtool-bouncycastle-bcprov" to "org.bouncycastle:bcprov-jdk18on",
    "buildtool-bouncycastle-bcutil" to "org.bouncycastle:bcutil-jdk18on",
    "buildtool-commons-lang3" to "org.apache.commons:commons-lang3",
    "buildtool-guava" to "com.google.guava:guava",
    "buildtool-httpclient" to "org.apache.httpcomponents:httpclient",
    "buildtool-jdom2" to "org.jdom:jdom2",
    "buildtool-jose4j" to "org.bitbucket.b_c:jose4j",
    "buildtool-lz4-java" to "at.yawk.lz4:lz4-java",
    "buildtool-opentelemetry-api" to "io.opentelemetry:opentelemetry-api",
    "buildtool-opentelemetry-context" to "io.opentelemetry:opentelemetry-context",
)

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

private fun catalogEntryAlias(entry: String): String = entry.substringBefore('=').trim()

private fun lockedCoordinatePrefix(coordinate: String): String = "$coordinate="

private fun lockfileLines(relativePath: String): List<String> {
    val file = repositoryFile(relativePath)
    assertTrue("Missing generated Gradle lockfile: $relativePath", file.isFile)
    return file.readLines().filter { line -> line.isNotBlank() && !line.startsWith("#") }
}

private fun isExactVersion(version: String): Boolean =
    version.none { character -> character in "[](),*+" } &&
        !version.startsWith("latest.") &&
        !version.contains("snapshot", ignoreCase = true)

private fun semanticVersionParts(version: String): List<Int>? =
    version.split('.')
        .map { segment -> segment.toIntOrNull() ?: return null }

/**
 * firebase-auth 23.2.1 introduced encryption of the persisted anonymous session,
 * which is what breaks plaintext uid continuity across the MAUI→native upgrade.
 * The pin policy is an upper bound — patch movement inside the plaintext era is
 * welcome — so the comparison is semantic, not a string freeze.
 */
private fun isWithinPreEncryptionBoundary(version: String): Boolean {
    val parts = semanticVersionParts(version) ?: return false
    val major = parts.getOrElse(0) { 0 }
    val minor = parts.getOrElse(1) { 0 }
    val patch = parts.getOrElse(2) { 0 }
    return major < ENCRYPTION_BOUNDARY_MAJOR ||
        (major == ENCRYPTION_BOUNDARY_MAJOR && minor < ENCRYPTION_BOUNDARY_MINOR) ||
        (
            major == ENCRYPTION_BOUNDARY_MAJOR && minor == ENCRYPTION_BOUNDARY_MINOR &&
                patch < ENCRYPTION_BOUNDARY_PATCH
        )
}

/** Host-test coverage for the centralized exact Gradle dependency/version policy. */
class DependencyVersionPolicyTest {
    /** Verifies every catalog version is an exact immutable coordinate rather than a dynamic selector. */
    @Test
    fun `catalog versions are exact immutable pins`() {
        val dynamicVersions = catalogVersions().filterValues { version -> !isExactVersion(version) }

        assertEquals(emptyMap<String, String>(), dynamicVersions)
    }

    /**
     * Machine-enforces the continuity-critical pin: firebase-auth must stay within the
     * pre-encryption boundary (< 23.2.1). Bots do not read catalog comments, and the
     * encryption era is exactly what destroys plaintext uid continuity — the boundary
     * analysis and the upgrade-matrix gate for crossing it live in
     * docs/app/android-firebase-continuity.md section 4.
     */
    @Test
    fun `firebase auth stays within the pre-encryption boundary`() {
        val version = catalogVersions().getValue(FIREBASE_AUTH_VERSION_REFERENCE)

        assertTrue(
            "firebase-auth $version crosses the encryption boundary (23.2.1). " +
                "The plaintext persistence contract is the uid-continuity mechanism; " +
                "crossing requires the encryption-migration design in " +
                "docs/app/android-firebase-continuity.md section 4.",
            isWithinPreEncryptionBoundary(version),
        )
        assertTrue(
            "self-check: the boundary itself must reject 23.2.1 and newer",
            !isWithinPreEncryptionBoundary("23.2.1") && !isWithinPreEncryptionBoundary("24.0.0"),
        )
        assertTrue(
            "self-check: the boundary must accept the plaintext era",
            isWithinPreEncryptionBoundary("23.0.0") && isWithinPreEncryptionBoundary("23.2.0"),
        )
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
                    ROOT_BUILD_SCRIPT,
                    "app-android/settings.gradle.kts",
                    APP_BUILD_SCRIPT,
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
        val rootScript = repositoryFile(ROOT_BUILD_SCRIPT).readText()
        val appScript = repositoryFile(APP_BUILD_SCRIPT).readText()

        assertTrue(rootScript.contains("configurations.classpath"))
        assertTrue(rootScript.contains("resolutionStrategy {"))
        assertTrue(rootScript.contains("activateDependencyLocking()"))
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

    /** Verifies build-tool security constraints use one complete catalog-owned bundle. */
    @Test
    fun `build tool security constraints use the catalog bundle`() {
        val catalog = repositoryFile("app-android/gradle/libs.versions.toml").readText()
        val rootScript = repositoryFile(ROOT_BUILD_SCRIPT).readText()
        val appScript = repositoryFile(APP_BUILD_SCRIPT).readText()
        val buildToolEntries = catalogSectionLines(LIBRARIES_SECTION)
            .filter { entry -> catalogEntryAlias(entry).startsWith(BUILDTOOL_LIBRARY_PREFIX) }
        val buildToolAliases = buildToolEntries
            .map(::catalogEntryAlias)
            .toSet()
        val actualBuildToolModules = buildToolEntries.associate { entry ->
            val module = MODULE_ENTRY.find(entry)?.groupValues?.get(1) ?: error("Library module missing: $entry")
            catalogEntryAlias(entry) to module
        }
        val bundleLines = catalog.lineSequence()
            .dropWhile { line -> line.trim() != "$BUILDTOOL_SECURITY_BUNDLE = [" }
            .drop(1)
            .takeWhile { line -> line.trim() != "]" }
            .map { line -> line.trim().removeSuffix(",").removeSurrounding("\"") }
            .toSet()

        assertEquals(EXPECTED_BUILDTOOL_MODULES, actualBuildToolModules)
        assertEquals(buildToolAliases, bundleLines)
        assertTrue(rootScript.contains("libs.bundles.buildtool.security"))
        assertTrue(rootScript.contains("classpath(dependencyConstraint)"))
        assertTrue(appScript.contains("libs.bundles.buildtool.security"))
        assertTrue(appScript.contains("add(configurationName, dependencyConstraint)"))
        assertTrue(appScript.contains("androidLintTool"))
        assertTrue(appScript.contains("detekt"))
        for (script in listOf(rootScript, appScript)) {
            assertTrue(script.contains("substitute(module(\"org.lz4:lz4-java\"))"))
            assertTrue(script.contains("at.yawk.lz4:lz4-java"))
        }
    }

    /** Verifies the strict buildscript lock pins the reviewed secure tool-chain floors. */
    @Test
    fun `buildscript lockfile pins secure build tool versions`() {
        val versions = catalogVersions()
        val buildscriptLines = lockfileLines(BUILDSCRIPT_LOCKFILE)
        val expectedModules = mapOf(
            "com.google.guava:guava" to "guava",
            "org.apache.commons:commons-lang3" to "commons-lang3",
            "org.apache.httpcomponents:httpclient" to "httpclient",
            "org.bitbucket.b_c:jose4j" to "jose4j",
            "org.bouncycastle:bcpkix-jdk18on" to BOUNCYCASTLE_VERSION_REFERENCE,
            "org.bouncycastle:bcprov-jdk18on" to BOUNCYCASTLE_VERSION_REFERENCE,
            "org.bouncycastle:bcutil-jdk18on" to BOUNCYCASTLE_VERSION_REFERENCE,
            "org.jdom:jdom2" to "jdom2",
        )
        val expectedCoordinates = expectedModules.map { (module, reference) ->
            "$module:${versions.getValue(reference)}"
        }

        assertEquals(
            emptyList<String>(),
            expectedCoordinates.filterNot { coordinate ->
                buildscriptLines.any { line -> line.startsWith(lockedCoordinatePrefix(coordinate)) }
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
            if (catalogEntryAlias(entry).startsWith(BUILDTOOL_LIBRARY_PREFIX)) {
                continue
            }
            val module = MODULE_ENTRY.find(entry)?.groupValues?.get(1) ?: error("Library module missing: $entry")
            val reference = VERSION_REFERENCE.find(entry)?.groupValues?.get(1)
                ?: error("Library version reference missing: $entry")
            val coordinate = "$module:${versions.getValue(reference)}"
            assertTrue(
                "Application lockfile does not pin $coordinate",
                applicationLines.any { line ->
                    line.startsWith(lockedCoordinatePrefix(coordinate)) &&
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
                buildscriptLines.any { line -> line.startsWith(lockedCoordinatePrefix(coordinate)) },
            )
        }
    }
}
