// Standalone JVM build that compiles the loader's Kotlin sources and the Xposed API stubs
// against Robolectric's android-all jar (Maven Central only, no Android SDK or AGP needed)
// and runs the loader's unit tests. See android/README.md.
pluginManagement {
    repositories {
        gradlePluginPortal()
        mavenCentral()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        mavenCentral()
    }
    versionCatalogs {
        create("libs") {
            from(files("../gradle/libs.versions.toml"))
        }
    }
}

rootProject.name = "fushicho-compile-check"
