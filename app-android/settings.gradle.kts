pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        // The requery SQLite distribution publishes exclusively through
        // jitpack — framework SQLite omits FTS5 even on current Google
        // images, so the search index binds the bundled library instead.
        maven(url = "https://jitpack.io")
    }
}

rootProject.name = "tanah-android-scaffold"
include(":app")
