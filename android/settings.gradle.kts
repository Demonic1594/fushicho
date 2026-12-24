// CI caches what is downloaded from these repositories under a key made from the Gradle files.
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
    }
}

rootProject.name = "fushicho"

// Compile-only stand-in for the Xposed API (the real classes come from the
// Xposed framework / LSPatch at runtime).
include(":xposed-api")
// The Xposed module that is injected into Discord.
include(":loader")
// Installer app for phones without root.
include(":manager")
