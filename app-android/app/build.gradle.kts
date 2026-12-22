plugins {
    alias(libs.plugins.android.application)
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

dependencies {
    implementation(libs.kotlinx.serialization.json)
    testImplementation(libs.junit)
    testImplementation(libs.sqlite.jdbc)
}
