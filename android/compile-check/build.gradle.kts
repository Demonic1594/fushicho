import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kotlin.jvm)
}

// Compile the real sources in place; nothing is copied.
sourceSets {
    main {
        java.srcDir("../xposed-api/src/main/java")
        java.srcDir("stubs") // what the Android build generates
        kotlin.srcDir("../loader/src/main/kotlin")
    }
    test {
        kotlin.srcDir("../loader/src/test/kotlin")
    }
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
        // Same strictness as a release build: warnings are errors.
        allWarningsAsErrors.set(true)
    }
}

dependencies {
    // The Android framework (API 35) for compiling. Robolectric's jar contains the real
    // implementation, so tests also run against Android's own org.json.
    compileOnly(libs.robolectric.android.all)
    testImplementation(libs.robolectric.android.all)
    testImplementation(libs.junit)
}

tasks.withType<JavaCompile>().configureEach {
    options.encoding = "UTF-8"
}

// The AGP build (`:loader:testDebugUnitTest`) runs the same tests with the org.json jar instead
// of Android's copy. Run them that way too, so both implementations are covered.
val jsonOrgRuntime: Configuration by configurations.creating
dependencies {
    jsonOrgRuntime(libs.junit)
    jsonOrgRuntime(libs.org.json)
}

val testWithJsonOrg = tasks.register<Test>("testWithJsonOrg") {
    description = "Runs the loader unit tests against the org.json jar (as the AGP build does)."
    group = "verification"
    testClassesDirs = sourceSets.test.get().output.classesDirs
    // Like the AGP unit-test runtime: no Android framework and no Xposed classes (the stubs are
    // the only Java sources, so the Java output folder is left out).
    val mainKotlinOnly = sourceSets.main.get().output.classesDirs.filter { !it.path.contains("${File.separator}java${File.separator}") }
    classpath = sourceSets.test.get().output + mainKotlinOnly + jsonOrgRuntime + configurations.runtimeClasspath.get()
}

tasks.named("check") { dependsOn(testWithJsonOrg) }

tasks.withType<Test>().configureEach {
    useJUnit()
    testLogging {
        events("failed", "skipped")
        showStandardStreams = false
        exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
    }
    // Print a one-line summary per run.
    afterSuite(KotlinClosure2<TestDescriptor, TestResult, Unit>({ desc, result ->
        if (desc.parent == null) {
            println("Tests: ${result.testCount}, passed: ${result.successfulTestCount}, failed: ${result.failedTestCount}, skipped: ${result.skippedTestCount} (${result.resultType})")
        }
    }))
}
