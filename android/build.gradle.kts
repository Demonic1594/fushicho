plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.android.library) apply false
    alias(libs.plugins.kotlin.android) apply false
}

// "+e14ee25": the commit GitHub builds, added to both apps' version; "" on a computer. Every
// development build is version 0.1.0, so without it nobody can tell which one a phone has. The
// core does the same (core/scripts/build-options.mjs).
extra["buildSuffix"] = System.getenv("GITHUB_SHA").orEmpty()
    .let { if (Regex("[0-9a-f]{40}").matches(it)) "+" + it.take(7) else "" }
