import java.net.URI
import java.security.MessageDigest
import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kotlin.jvm)
}

val manager = layout.projectDirectory.dir("..")
val lspatch = Properties().apply { manager.file("lspatch.properties").asFile.reader().use(::load) }

/** Downloads the pinned LSPatch jar once and refuses it unless the SHA-256 matches. */
val lspatchJar: File = run {
    val target = layout.buildDirectory.file("lspatch/lspatch-${lspatch.getProperty("version")}.jar").get().asFile
    fun sha256(f: File) = MessageDigest.getInstance("SHA-256").digest(f.readBytes()).joinToString("") { "%02x".format(it) }
    val want = lspatch.getProperty("sha256").trim().lowercase()
    if (!target.isFile || sha256(target) != want) {
        target.parentFile.mkdirs()
        val tmp = File(target.path + ".part")
        URI(lspatch.getProperty("url")).toURL().openStream().use { input -> tmp.outputStream().use { input.copyTo(it) } }
        val got = sha256(tmp)
        if (got != want) {
            tmp.delete()
            throw GradleException("LSPatch jar checksum mismatch: expected $want, got $got")
        }
        tmp.renameTo(target)
    }
    target
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
        allWarningsAsErrors.set(true)
    }
}
java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

sourceSets {
    main { kotlin.srcDir(manager.dir("src/main/java")) }
    test { kotlin.srcDir(manager.dir("src/test/java")) }
}

dependencies {
    // API 35 framework classes (compileSdk 35). Compile only: tests never load Android classes.
    compileOnly(libs.robolectric.android.all)
    testCompileOnly(libs.robolectric.android.all)
    // Compile against the patcher. Tests read its compile-time constants and run its apksig
    // (signature checks of split APKs).
    compileOnly(files(lspatchJar))
    testImplementation(files(lspatchJar))
    testImplementation(libs.junit)
}

tasks.test {
    testLogging {
        events("passed", "failed", "skipped")
        exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
    }
}
