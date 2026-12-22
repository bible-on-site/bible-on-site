import org.gradle.api.tasks.testing.Test

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.detekt)
    alias(libs.plugins.kotlin.serialization)
}

val versionMajor = 0
val versionMinor = 1
val versionPatch = 0

val sharedRawResources = rootProject.layout.projectDirectory.dir("../app/BibleOnSite/Resources/Raw")
val generatedAssetsDirectory = layout.buildDirectory.dir("generated/bundled-content-assets")
val bundledContentFileNames = listOf(
    "sefaria-dump-5784-sivan-4.tanah_view.sqlite",
    "sefaria-dump-5784-sivan-4.perushim_catalog.sqlite",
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
    onVariants(selector().withBuildType("debug")) { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(copyBundledContentAssets) { task ->
            task.destinationDirectory
        }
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
        "src/test/java",
        "src/test/kotlin",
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
}

dependencies {
    implementation(libs.kotlinx.serialization.json)
    testImplementation(libs.junit)
    testImplementation(libs.sqlite.jdbc)
}
