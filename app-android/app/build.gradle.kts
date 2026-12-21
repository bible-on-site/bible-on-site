plugins {
    alias(libs.plugins.android.application)
}

val versionMajor = 0
val versionMinor = 1
val versionPatch = 0

val sharedRawResources = rootProject.layout.projectDirectory.dir("../app/BibleOnSite/Resources/Raw")
val generatedAssetsDirectory = layout.buildDirectory.dir("generated/bundled-content-assets")
val copyBundledContentAssets = tasks.register<Copy>("copyBundledContentAssets") {
    val contentFileNames = listOf(
        "sefaria-dump-5784-sivan-4.tanah_view.sqlite",
        "sefaria-dump-5784-sivan-4.perushim_catalog.sqlite",
    )
    from(sharedRawResources) {
        include(contentFileNames)
    }
    into(generatedAssetsDirectory)
    doLast {
        val outputDirectory = generatedAssetsDirectory.get().asFile
        for (fileName in contentFileNames) {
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
