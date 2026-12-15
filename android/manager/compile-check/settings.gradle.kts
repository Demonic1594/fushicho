// Standalone JVM harness: compiles the manager's Kotlin sources against Robolectric's
// android-all jar and the pinned LSPatch jar, and runs the manager's unit tests, without the
// Android Gradle plugin (Google's Maven repository is not needed). Real APKs are built in CI.
//
//   cd android && ./gradlew -p manager/compile-check test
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
            from(files("../../gradle/libs.versions.toml"))
        }
    }
}

rootProject.name = "fushicho-manager-compile-check"
