import com.tanah.buildsrc.GenerateAdIdPrivacyManifest
import org.gradle.api.artifacts.type.ArtifactTypeDefinition
import org.gradle.api.tasks.testing.Test

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.detekt)
    alias(libs.plugins.kotlin.compose.compiler)
    alias(libs.plugins.kotlin.serialization)
}

val versionMajor = 0
val versionMinor = 1
val versionPatch = 0

val debugBuildType = "debug"
val internalBuildType = "internal"
val productionBuildType = "production"
val implicitReleaseBuildType = "release"
val laneBuildTypes = setOf(debugBuildType, internalBuildType, productionBuildType)
val verificationTaskGroup = "verification"
val firebaseAnalyticsDeactivatedPlaceholder = "firebaseAnalyticsCollectionDeactivated"
val debugShellPackagePath = "com/tanah/daily929/dev/debugshell/"
val nonDebugLaneSourceRoots = listOf("src/main", "src/internal", "src/production")
// Opt-in local validation only: `-PfirebaseEmulator` points debug/internal at
// the Firebase Emulator Suite on the Android emulator's host loopback. The
// production-shaped lane always keeps the production endpoint.
val firebaseEmulatorEnabled = project.hasProperty("firebaseEmulator")
val firebaseEmulatorBuildConfigField = "FIREBASE_EMULATOR_ENABLED"
val buildConfigBooleanType = "boolean"

val sharedRawResources = rootProject.layout.projectDirectory.dir("../app/BibleOnSite/Resources/Raw")
// The production Firebase configuration is already public repository content;
// every lane bundles it as an asset for programmatic continuity/sync wiring
// and the analytics edge's default-app initialization.
val googleServicesJsonSource =
    rootProject.layout.projectDirectory.file("../app/BibleOnSite/Platforms/Android/google-services.json")
// CI secret injection writes this gitignored file before packaging exactly as it does
// for the MAUI raw-asset channel. Its deliberate absence is the unsigned development
// lane, so the copy below must tolerate a missing source instead of failing the build.
val apiSigningKeySource =
    rootProject.layout.projectDirectory.file("../app/BibleOnSite/Resources/Raw/api-signing-key.txt")
// The upgrade harness shares one application id and signing identity between
// the MAUI donor artifact and this native target, which is what makes the
// genuine in-place upgrade path exercisable. `-PupgradeHarness` shifts the
// debug lane into that harness namespace for exactly those runs.
val upgradeHarnessApplicationIdSuffix = if (project.hasProperty("upgradeHarness")) ".upgrade" else ""
// Android refuses an in-place upgrade whose versionCode is not strictly higher
// than the installed donor's. The donor built from the pinned release tag
// reports the production-formula versionCode, so harness builds take an
// explicit override (`-PupgradeHarnessVersionCode=...`) instead of the natural
// scaffold ordering.
val upgradeHarnessVersionCodeOverride = (project.findProperty("upgradeHarnessVersionCode") as String?)?.toInt()
val generatedAssetsDirectory = layout.buildDirectory.dir("generated/bundled-content-assets")
val bundledContentFileNames = listOf(
    "sefaria-dump-5784-sivan-4.tanah_view.sqlite",
    "sefaria-dump-5784-sivan-4.perushim_catalog.sqlite",
)
val expectedBuildLaneTasks = listOf(
    "assembleDebug",
    "assembleInternal",
    "assembleProduction",
    "lintDebug",
    "lintInternal",
    "lintProduction",
    "testDebugUnitTest",
    "testInternalUnitTest",
    "testProductionUnitTest",
)
val validateBundledContentAssets = tasks.register("validateBundledContentAssets") {
    doLast {
        val sourceDirectory = sharedRawResources.asFile
        for (fileName in bundledContentFileNames) {
            check(File(sourceDirectory, fileName).isFile) {
                "Missing shared bundled content asset: $fileName"
            }
        }
    }
}
val copyBundledContentAssets = tasks.register<Copy>("copyBundledContentAssets") {
    dependsOn(validateBundledContentAssets)
    from(sharedRawResources) {
        include(bundledContentFileNames)
    }
    into(generatedAssetsDirectory)
    doLast {
        val outputDirectory = generatedAssetsDirectory.get().asFile
        for (fileName in bundledContentFileNames) {
            check(File(outputDirectory, fileName).isFile) {
                "Missing generated bundled content asset: $fileName"
            }
        }
    }
}
// עשרת הדברות variant mapping — the same shared, source-verified bytes the
// website and the MAUI app embed; keyed by canonical coordinates so variant
// display never changes reference identity.
val taamimMappingSource = rootProject.layout.projectDirectory.file("../web/shared/taamim/aseret-hadibrot.json")
val copyTaamimMappingAsset = tasks.register<Copy>("copyTaamimMappingAsset") {
    doFirst {
        check(taamimMappingSource.asFile.isFile) {
            "Missing shared taamim mapping: $taamimMappingSource"
        }
    }
    from(taamimMappingSource.asFile.parent) {
        include(taamimMappingSource.asFile.name)
    }
    into(generatedAssetsDirectory)
}
// The Sefer Torah layout the website renders; both read the same file.
val torahScrollLayoutSource = rootProject.layout.projectDirectory.file(
    "../web/bible-on-site/src/data/parasha/torah-scroll-layout.json",
)
// The layout is third-party MIT data, so its license ships beside it as in the iOS app.
val torahScrollLicenseSource = rootProject.layout.projectDirectory.file(
    "../app-ios/Packages/TanahFoundation/Sources/TanahFeatureState/Resources/torah-scroll-layout-license.txt",
)
val copyTorahScrollLayoutAsset = tasks.register<Copy>("copyTorahScrollLayoutAsset") {
    doFirst {
        for (source in listOf(torahScrollLayoutSource, torahScrollLicenseSource)) {
            check(source.asFile.isFile) { "Missing shared Torah scroll layout file: $source" }
        }
    }
    from(torahScrollLayoutSource.asFile.parent) {
        include(torahScrollLayoutSource.asFile.name)
    }
    from(torahScrollLicenseSource.asFile.parent) {
        include(torahScrollLicenseSource.asFile.name)
    }
    into(generatedAssetsDirectory)
}
val copyNiqqudAsset = tasks.register<Sync>("copyNiqqudAsset") {
    val reading = rootProject.layout.projectDirectory.file("../web/shared/niqqud/reading.json")
    doFirst { check(reading.asFile.isFile) { "Missing shared niqqud data: $reading" } }
    from(reading)
    into(layout.buildDirectory.dir("generated/niqqud-assets"))
}
val sharedFonts = rootProject.layout.projectDirectory.dir("../web/shared/branding/fonts")
val alHeperekFonts = mapOf(
    "AlHeperekUI-Regular.ttf" to "al_heperek_regular.ttf",
    "AlHeperekUI-SemiBold.ttf" to "al_heperek_semibold.ttf",
    "AlHeperekUI-Bold.ttf" to "al_heperek_bold.ttf",
)

private fun Sync.copyAlHeperekFonts(subdirectory: String, resourceNames: Boolean) {
    for (name in alHeperekFonts.keys) {
        val source = sharedFonts.file(name).asFile
        check(source.isFile) { "Missing shared Al Heperek font: $source" }
    }
    from(sharedFonts) {
        include(alHeperekFonts.keys)
        if (resourceNames) rename { alHeperekFonts.getValue(it) }
        into(subdirectory)
    }
}

val copyAlHeperekFontAssets = tasks.register<Sync>("copyAlHeperekFontAssets") {
    copyAlHeperekFonts("fonts", resourceNames = false)
    into(layout.buildDirectory.dir("generated/al-heperek-font-assets"))
}

val copyAlHeperekFontResources = tasks.register<Sync>("copyAlHeperekFontResources") {
    copyAlHeperekFonts("font", resourceNames = true)
    into(layout.buildDirectory.dir("generated/al-heperek-font-resources"))
}

// Reuse the single checked-in Fluent font through a generated, resource-safe
// file name instead of committing a duplicate binary into app-android.
val fluentIconFontSource = rootProject.layout.projectDirectory.file(
    "../app/BibleOnSite/Resources/Fonts/FluentSystemIcons-Regular.ttf",
)
val copyFluentIconFontResources = tasks.register<Sync>("copyFluentIconFontResources") {
    val source = fluentIconFontSource.asFile
    check(source.isFile) { "Missing shared Fluent icon font: $source" }
    from(source.parentFile) {
        include(source.name)
        rename { "fluent_system_icons_regular.ttf" }
        into("font")
    }
    into(layout.buildDirectory.dir("generated/fluent-icon-font-resources"))
}
// The internal/debug validation lanes carry the notes payload compressed. Store
// PAD delivery remains outside this native slice, but explicit download must
// still materialize and validate the real SQLite bytes fully offline.
// The in-APK asset name must not end in `.gz`: the Android asset packaging tool
// silently decompresses such assets and strips the extension, which would ship
// the raw 104 MB database under a name the runtime never looks up. The `.gzip`
// suffix survives packaging and must stay in sync with
// PerushimNotesService.NOTES_PAYLOAD_ASSET_NAME.
val perushimPayloadSource = rootProject.layout.projectDirectory.file(
    "../app/BibleOnSite/Platforms/Android/AssetPacks/perushim_notes/" +
        "sefaria-dump-5784-sivan-4.perushim_notes.sqlite.gz",
)
val perushimPayloadPackagedAssetName = "sefaria-dump-5784-sivan-4.perushim_notes.sqlite.gzip"
val perushimPayloadAssetsDirectory = layout.buildDirectory.dir("generated/perushim-payload-assets")
// Sync, not Copy: the whole generated directory feeds the variant assets, so a
// renamed payload generation must sweep the previous file instead of shipping
// both generations in the APK.
val copyPerushimPayloadAsset = tasks.register<Sync>("copyPerushimPayloadAsset") {
    doFirst {
        check(perushimPayloadSource.asFile.isFile) {
            "Missing shared compressed perushim payload: $perushimPayloadSource"
        }
    }
    from(perushimPayloadSource.asFile.parent) {
        include(perushimPayloadSource.asFile.name)
        include("sefaria-dump-5784-sivan-4.hebrew_search.sqlite")
        rename(perushimPayloadSource.asFile.name, perushimPayloadPackagedAssetName)
    }
    into(perushimPayloadAssetsDirectory)
}
// Recitation payloads are generated by app/devops/prepare_recitation_assets.py and
// never committed, so both copies are empty on a checkout that has not run it.
// Sefer packs are the non-store fallback of the debug and internal lanes.
val recitationCatalogAssetsDirectory = layout.buildDirectory.dir("generated/recitation-catalog-assets")
val copyRecitationCatalogAsset = tasks.register<Sync>("copyRecitationCatalogAsset") {
    from(sharedRawResources) {
        include("recitation-catalog.json")
    }
    into(recitationCatalogAssetsDirectory)
}
val recitationPackAssetsDirectory = layout.buildDirectory.dir("generated/recitation-pack-assets")
val copyRecitationPackAssets = tasks.register<Sync>("copyRecitationPackAssets") {
    from(rootProject.layout.projectDirectory.dir("../app/BibleOnSite/Platforms/Android/AssetPacks")) {
        include("recitation_*/recitation_*.zip")
        eachFile { path = name }
        includeEmptyDirs = false
    }
    into(recitationPackAssetsDirectory)
}
// The delivered prebuilt search index ships exactly like the notes payload:
// gzip-compressed under the `.gzip` suffix so first-use adoption is a rename,
// never the multi-minute device-side notes import. The asset name must stay in
// sync with AndroidSearchIndexContentSources.SEARCH_INDEX_PAYLOAD_ASSET_NAME.
val searchIndexPayloadSource = rootProject.layout.projectDirectory.file(
    "../app/BibleOnSite/Platforms/Android/AssetPacks/perushim_notes/" +
        "sefaria-dump-5784-sivan-4.hebrew_search.sqlite.gz",
)
val searchIndexPayloadAssetName = searchIndexPayloadSource.asFile.name.removeSuffix(".gz") + ".gzip"
val searchIndexPayloadAssetsDirectory = layout.buildDirectory.dir("generated/search-index-payload-assets")
val copySearchIndexPayloadAsset = tasks.register<Sync>("copySearchIndexPayloadAsset") {
    doFirst {
        check(searchIndexPayloadSource.asFile.isFile) {
            "Missing shared compressed search-index payload: $searchIndexPayloadSource"
        }
    }
    from(searchIndexPayloadSource.asFile.parent) {
        include(searchIndexPayloadSource.asFile.name)
        rename(searchIndexPayloadSource.asFile.name, searchIndexPayloadAssetName)
    }
    into(searchIndexPayloadAssetsDirectory)
}
val copyGoogleServicesAsset = tasks.register<Copy>("copyGoogleServicesAsset") {
    doLast {
        check(googleServicesJsonSource.asFile.isFile) {
            "Missing shared google-services.json: $googleServicesJsonSource"
        }
    }
    from(googleServicesJsonSource.asFile.parent) {
        include(googleServicesJsonSource.asFile.name)
    }
    into(generatedAssetsDirectory)
}

// Unlike google-services.json the signing key is optional by contract: packaging it
// when CI materialized the file, and passing through unsigned when it did not. The
// exclusive destination lets Gradle remove a stale key when the source disappears.
val apiSigningKeyAssetsDirectory = layout.buildDirectory.dir("generated/api-signing-key-assets")
val copyApiSigningKeyAsset = tasks.register<Sync>("copyApiSigningKeyAsset") {
    from(apiSigningKeySource.asFile.parent) {
        include(apiSigningKeySource.asFile.name)
    }
    into(apiSigningKeyAssetsDirectory)
}

android {
    namespace = "com.tanah.daily929.dev"
    compileSdk = 37
    compileSdkMinor = 1

    defaultConfig {
        // Deliberately distinct from the production com.tanah.daily929 identity.
        // There is intentionally no signing configuration or store deployment wiring here.
        applicationId = "com.tanah.daily929.dev$upgradeHarnessApplicationIdSuffix"
        minSdk = 24
        targetSdk = 37
        versionCode = upgradeHarnessVersionCodeOverride
            ?: versionMajor * 10_000_000 + versionMinor * 100_000 + versionPatch
        versionName = "$versionMajor.$versionMinor.$versionPatch"
        testInstrumentationRunner = "com.tanah.daily929.dev.AnalyticsSuppressingTestRunner"
        // Device tests exercise the native product shell. The debug lane is a
        // deliberately different contract shell, so AGP's single test lane is internal.
        testBuildType = internalBuildType
    }

    buildTypes {
        getByName(debugBuildType) {
            // The existing debug identity remains exactly com.tanah.daily929.dev.
            isDebuggable = true
            manifestPlaceholders[firebaseAnalyticsDeactivatedPlaceholder] = "true"
            buildConfigField(
                buildConfigBooleanType,
                firebaseEmulatorBuildConfigField,
                firebaseEmulatorEnabled.toString(),
            )
        }
        create(internalBuildType) {
            initWith(getByName(implicitReleaseBuildType))
            applicationIdSuffix = ".internal"
            manifestPlaceholders[firebaseAnalyticsDeactivatedPlaceholder] = false.toString()
            isDebuggable = false
            isMinifyEnabled = false
            // Internal validation stays installable next to the debug lane without
            // granting it production signing or store capability.
            signingConfig = signingConfigs.getByName(debugBuildType)
            buildConfigField(
                buildConfigBooleanType,
                firebaseEmulatorBuildConfigField,
                firebaseEmulatorEnabled.toString(),
            )
        }
        create(productionBuildType) {
            initWith(getByName(implicitReleaseBuildType))
            // This is a non-publishable scaffold identity, not approval to use
            // the owner-gated production com.tanah.daily929 application id.
            applicationIdSuffix = ".production"
            manifestPlaceholders[firebaseAnalyticsDeactivatedPlaceholder] = false.toString()
            isDebuggable = false
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            signingConfig = null
            buildConfigField(buildConfigBooleanType, firebaseEmulatorBuildConfigField, "false")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        // The compile-time build lane is part of the layered configuration contract.
        buildConfig = true
        compose = true
    }

    androidResources {
        // The generated lane asset uses `.gzip` because AGP's asset merge rewrites a
        // literal `.gz` suffix. Keep those already-compressed bytes stored as-is.
        noCompress.add("gzip")
        noCompress.add("hebrew_search.sqlite")
        noCompress.add("zip")
    }
}

private fun dependencyAarFiles(configurationName: String) =
    configurations.getByName(configurationName).incoming.artifactView {
        attributes.attribute(ArtifactTypeDefinition.ARTIFACT_TYPE_ATTRIBUTE, "aar")
    }.artifacts.artifactFiles

androidComponents {
    // AGP creates an implicit release build type. It is disabled as a
    // variant so debug/internal/production are the only delivery lanes; the two
    // release-like lanes still inherit its compile posture above.
    beforeVariants(selector().withBuildType(implicitReleaseBuildType)) { variant ->
        variant.enable = false
    }
    onVariants { variant ->
        check(variant.buildType in laneBuildTypes) {
            "Unsupported Android build lane: ${variant.buildType}"
        }
        check(variant.productFlavors.isEmpty()) {
            "Product flavors require a separate product-axis design; delivery lanes stay in build types"
        }
        // Emit the AD_ID removal guard only when the runtime dependency closure gives it
        // a real target; an unconditional no-op removal makes every manifest merge warn.
        val lane = variant.name.replaceFirstChar { it.uppercase() }
        val generateAdIdPrivacyManifest = tasks.register<GenerateAdIdPrivacyManifest>(
            "generate${lane}AdIdPrivacyManifest",
        ) {
            getDependencyAars().from(dependencyAarFiles("${variant.buildType}RuntimeClasspath"))
        }
        variant.sources.manifests.addGeneratedManifestFile(
            generateAdIdPrivacyManifest,
            GenerateAdIdPrivacyManifest::getOutputManifest,
        )
        variant.sources.assets?.addGeneratedSourceDirectory(copyBundledContentAssets) { task ->
            task.destinationDirectory
        }
        variant.sources.assets?.addGeneratedSourceDirectory(copyGoogleServicesAsset) { task ->
            task.destinationDirectory
        }
        variant.sources.assets?.addGeneratedSourceDirectory(copyApiSigningKeyAsset) { task ->
            task.destinationDirectory
        }
        variant.sources.assets?.addGeneratedSourceDirectory(copyTaamimMappingAsset) { task ->
            task.destinationDirectory
        }
        variant.sources.assets?.addGeneratedSourceDirectory(copyTorahScrollLayoutAsset) { task ->
            task.destinationDirectory
        }
        variant.sources.assets?.addGeneratedSourceDirectory(copyNiqqudAsset) { task ->
            task.destinationDirectory
        }
        variant.sources.assets?.addGeneratedSourceDirectory(copyAlHeperekFontAssets) { task ->
            task.destinationDirectory
        }
        variant.sources.res?.addGeneratedSourceDirectory(copyAlHeperekFontResources) { task ->
            task.destinationDirectory
        }
        variant.sources.res?.addGeneratedSourceDirectory(copyFluentIconFontResources) { task ->
            task.destinationDirectory
        }
        variant.sources.assets?.addGeneratedSourceDirectory(copyRecitationCatalogAsset) { task ->
            task.destinationDirectory
        }
        if (variant.buildType == debugBuildType || variant.buildType == internalBuildType) {
            variant.sources.assets?.addGeneratedSourceDirectory(copyPerushimPayloadAsset) { task ->
                task.destinationDirectory
            }
            variant.sources.assets?.addGeneratedSourceDirectory(copyRecitationPackAssets) { task ->
                task.destinationDirectory
            }
            variant.sources.assets?.addGeneratedSourceDirectory(copySearchIndexPayloadAsset) { task ->
                task.destinationDirectory
            }
        }
    }
}

val internalAndroidTestApplicationId = "com.tanah.daily929.dev.internal"
val clearInternalAndroidTestData = tasks.register("clearInternalAndroidTestData") {
    group = verificationTaskGroup
    description = "Clears prior internal-lane user data on every selected connected device " +
        "before the ordered UiAutomator suite."
    doLast {
        fun runAdb(arguments: List<String>): Pair<Int, String> {
            val process = ProcessBuilder(listOf("adb") + arguments)
                .redirectErrorStream(true)
                .start()
            val output = process.inputStream.bufferedReader().readText()
            return process.waitFor() to output
        }

        val (devicesExit, devicesOutput) = runAdb(listOf("devices"))
        check(devicesExit == 0) {
            "adb devices failed while preparing internal Android tests:\n$devicesOutput"
        }
        val onlineSerials = devicesOutput.lineSequence()
            .map { it.trim() }
            .filter { it.endsWith("\tdevice") || it.endsWith(" device") }
            .map { it.substringBefore('\t').substringBefore(' ') }
            .filter { it.isNotBlank() && it != "List" }
            .toList()
        val adbSelectedSerials = System.getenv("ANDROID_SERIAL").orEmpty()
            .split(',')
            .map { it.trim() }
            .filter { it.isNotBlank() }
        val serials = adbSelectedSerials.ifEmpty { onlineSerials }
        check(serials.isNotEmpty()) {
            "connectedInternalAndroidTest requires at least one online Android device"
        }
        for (serial in serials) {
            val probe = runAdb(listOf("-s", serial, "shell", "pm", "path", internalAndroidTestApplicationId))
            check(probe.first == 0 || probe.second.isBlank()) {
                "Could not probe the internal app on $serial:\n${probe.second}"
            }
            if (probe.second.startsWith("package:")) {
                val clear = runAdb(listOf("-s", serial, "shell", "pm", "clear", internalAndroidTestApplicationId))
                check(clear.first == 0) {
                    "Could not clear internal app data on $serial:\n${clear.second}"
                }
            }
        }
    }
}

tasks.matching { it.name == "connectedInternalAndroidTest" }.configureEach {
    dependsOn(clearInternalAndroidTestData)
}

val validateBuildLaneMatrix = tasks.register("validateBuildLaneMatrix") {
    group = verificationTaskGroup
    description = "Verifies the explicit build-lane variant and host-test task matrix."
    doLast {
        for (taskName in expectedBuildLaneTasks) {
            check(taskName in tasks.names) {
                "Missing Android build-lane task: $taskName"
            }
        }
        check(file("src/debug/java/com/tanah/daily929/dev/MainActivity.kt").isFile) {
            "Missing debug-lane contract shell launcher"
        }
        check(file("src/debug/java/$debugShellPackagePath").isDirectory) {
            "Missing debug-lane contract shell source package"
        }
        val misplacedShellSources = nonDebugLaneSourceRoots.flatMap { sourceRoot ->
            fileTree(sourceRoot) {
                include("**/*.kt", "**/*.java", "**/*.kts", "**/*.xml")
            }.files.filter { sourceFile ->
                sourceFile.invariantSeparatorsPath.contains(debugShellPackagePath) ||
                    sourceFile.readText().contains("debugshell")
            }
        }
        check(misplacedShellSources.isEmpty()) {
            "Debug shell sources leaked outside src/debug: " +
                misplacedShellSources.joinToString(", ") { sourceFile -> sourceFile.invariantSeparatorsPath }
        }
    }
}

// Application lock state covers variant/test dependency resolution, not
// build-tool implementation classpaths.
val applicationDependencyConfiguration =
    Regex("""^(debug|internal|production)(UnitTest|AndroidTest)?(Compile|Runtime)Classpath$""")

dependencyLocking {
    lockMode = LockMode.STRICT
}

configurations.matching { configuration ->
    applicationDependencyConfiguration.matches(configuration.name)
}.configureEach {
    resolutionStrategy.activateDependencyLocking()
}

val buildToolDependencyConstraintConfigurations = setOf("androidLintTool", "detekt")

configurations.matching { configuration ->
    configuration.name in buildToolDependencyConstraintConfigurations
}.configureEach {
    resolutionStrategy.dependencySubstitution {
        substitute(module("org.lz4:lz4-java"))
            .using(module("at.yawk.lz4:lz4-java:${libs.versions.lz4.get()}"))
            .because(
                "Use the maintained drop-in lz4 continuation; " +
                    "the org.lz4 line is unmaintained and vulnerable.",
            )
    }
}

kotlin {
    compilerOptions {
        allWarningsAsErrors = true
    }
}

tasks.withType<Test>().configureEach {
    // sqlite-jdbc must load its bundled native library in host tests. JDK 24+
    // requires an explicit native-access grant; earlier runtimes reject the flag.
    if (JavaVersion.current().isCompatibleWith(JavaVersion.VERSION_24)) {
        jvmArgs("--enable-native-access=ALL-UNNAMED")
    }
}

detekt {
    toolVersion = libs.versions.detekt.get()
    config.setFrom(rootProject.layout.projectDirectory.file("config/detekt/detekt.yml"))
    buildUponDefaultConfig = true
    source.setFrom(
        "src/main/java",
        "src/main/kotlin",
        "src/debug/java",
        "src/debug/kotlin",
        "src/internal/java",
        "src/internal/kotlin",
        "src/production/java",
        "src/production/kotlin",
        "src/test/java",
        "src/test/kotlin",
        "src/testDebug/java",
        "src/testDebug/kotlin",
        "src/androidTest/java",
        "src/androidTest/kotlin",
        "build.gradle.kts",
        rootProject.layout.projectDirectory.file("build.gradle.kts"),
        rootProject.layout.projectDirectory.file("settings.gradle.kts"),
    )
}

val kotlinStaticAnalysis = tasks.register("kotlinStaticAnalysis") {
    group = verificationTaskGroup
    description = "Runs detekt static analysis over production, host-test, and Gradle Kotlin sources."
    // Type-resolved detekt cannot yet run Kotlin compiler plugins such as
    // kotlinx.serialization during analysis (detekt issue 7531), so the plain
    // light-analysis task is the accurate enforceable boundary.
    dependsOn("detekt")
}

// The reusable native lane intentionally invokes the stable test/lint/assemble
// contract. Keep the Kotlin analysis gate inside that contract without
// coupling CI to detekt's task names.
tasks.matching { it.name == "lintDebug" }.configureEach {
    dependsOn(kotlinStaticAnalysis)
    dependsOn(validateBuildLaneMatrix)
}

dependencies {
    constraints {
        for (configurationName in buildToolDependencyConstraintConfigurations) {
            for (dependencyConstraint in libs.bundles.buildtool.security.get()) {
                add(configurationName, dependencyConstraint) {
                    because(
                        "Raise vulnerable upstream build-tool transitives to the reviewed secure floor " +
                            "without adding them as direct dependencies.",
                    )
                }
            }
        }
        // The Firebase closure's transport-support transitives (gRPC's guava/okio,
        // protobuf-lite) resolve to pre-CVE-patch versions at the pins gRPC and
        // Firebase declare — the same vulnerable resolution the production MAUI
        // closure carries today. The floors raise exactly those support libraries
        // in every delivery lane where Firebase exists; the continuity-relevant
        // firebase-* pins are untouched, and the wire/persistence formats these
        // libraries carry are stable across the raised patch lines.
        for (dependencyConstraint in listOf(libs.guava.android, libs.protobuf.javalite, libs.okio)) {
            add("implementation", dependencyConstraint) {
                because(
                    "Raise the Firebase continuity closure's vulnerable transport-support transitives " +
                        "to the reviewed secure floor without altering the firebase-* continuity pins.",
                )
            }
        }
    }
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.material3.window.size)
    implementation(libs.androidx.window)
    implementation(libs.androidx.core.ktx)
    implementation(libs.flip.book)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.sqlite.bundled)
    // The pins reproduce the production Firebase closure exactly in every
    // delivery lane: continuity/sync and analytics share one programmatic
    // default app and the same wire/persistence contract as the MAUI reference.
    implementation(libs.firebase.analytics)
    implementation(libs.firebase.auth)
    implementation(libs.firebase.common)
    implementation(libs.firebase.firestore)
    implementation(libs.firebase.installations)

    testImplementation(libs.junit)
    testImplementation(libs.sqlite.jdbc)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.uiautomator)
}
