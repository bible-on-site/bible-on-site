plugins {
    alias(libs.plugins.android.application)
}

val versionMajor = 0
val versionMinor = 1
val versionPatch = 0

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

kotlin {
    compilerOptions {
        allWarningsAsErrors = true
    }
}

dependencies {
    implementation(libs.kotlinx.serialization.json)
    testImplementation(libs.junit)
}
