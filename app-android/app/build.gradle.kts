import org.gradle.api.tasks.testing.Test

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.detekt)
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
val debugShellPackagePath = "com/tanah/daily929/dev/debugshell/"
val nonDebugLaneSourceRoots = listOf("src/main", "src/internal", "src/production")

val sharedRawResources = rootProject.layout.projectDirectory.dir("../app/BibleOnSite/Resources/Raw")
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

android {
    namespace = "com.tanah.daily929.dev"
    compileSdk = 37

    defaultConfig {
        // Deliberately distinct from the production com.tanah.daily929 identity.
        // There is intentionally no signing configuration or store deployment wiring here.
        applicationId = "com.tanah.daily929.dev"
        minSdk = 24
        targetSdk = 37
        versionCode = versionMajor * 10_000_000 + versionMinor * 100_000 + versionPatch
        versionName = "$versionMajor.$versionMinor.$versionPatch"
    }

    buildTypes {
        getByName(debugBuildType) {
            // The existing debug identity remains exactly com.tanah.daily929.dev.
            isDebuggable = true
        }
        create(internalBuildType) {
            initWith(getByName(implicitReleaseBuildType))
            applicationIdSuffix = ".internal"
            isDebuggable = false
            isMinifyEnabled = false
            isShrinkResources = false
            // Internal validation stays installable next to the debug lane without
            // granting it production signing or store capability.
            signingConfig = signingConfigs.getByName(debugBuildType)
        }
        create(productionBuildType) {
            initWith(getByName(implicitReleaseBuildType))
            // This is a non-publishable scaffold identity, not approval to use
            // the owner-gated production com.tanah.daily929 application id.
            applicationIdSuffix = ".production"
            isDebuggable = false
            isMinifyEnabled = false
            isShrinkResources = false
            signingConfig = null
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        // The compile-time build lane is part of the layered configuration contract.
        buildConfig = true
    }
}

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
        variant.sources.assets?.addGeneratedSourceDirectory(copyBundledContentAssets) { task ->
            task.destinationDirectory
        }
    }
}

val validateBuildLaneMatrix = tasks.register("validateBuildLaneMatrix") {
    group = "verification"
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
        "build.gradle.kts",
        rootProject.layout.projectDirectory.file("build.gradle.kts"),
        rootProject.layout.projectDirectory.file("settings.gradle.kts"),
    )
}

val kotlinStaticAnalysis = tasks.register("kotlinStaticAnalysis") {
    group = "verification"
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
    }
    implementation(libs.kotlinx.serialization.json)
    testImplementation(libs.junit)
    testImplementation(libs.sqlite.jdbc)
}
