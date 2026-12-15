// Fushicho Manager: installs Fushicho into Discord on phones without root, by embedding the
// loader module with LSPatch (JingMatrix/LSPatch, GPL-3.0). Because it links LSPatch, this module
// is licensed GPL-3.0-or-later (see LICENSE next to this file). The loader and core are separate
// works that the manager only carries as files.
import java.net.URI
import java.security.MessageDigest
import java.util.Properties
import java.util.zip.ZipFile
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

android {
    namespace = "dev.fushicho.manager"
    compileSdk = libs.versions.compileSdk.get().toInt()

    defaultConfig {
        applicationId = "dev.fushicho.manager"
        minSdk = libs.versions.minSdk.get().toInt()
        targetSdk = libs.versions.targetSdk.get().toInt()
        versionCode = 1
        versionName = "0.1.0"
    }

    buildTypes {
        // The build that is published (CI: fushicho-loader.apk / fushicho-manager.apk). Not
        // debuggable: no debugger and no `adb shell run-as` into its private data (the manager
        // keeps the per-install signing key there).
        //
        // Signed with the DEBUG signing config until a real release key exists. CI's debug key is
        // generated fresh on every run, so each published build has a different signature and can't
        // be installed over the previous one: in-place updates of the manager (and of the loader as
        // an LSPosed module) aren't possible yet. Uninstalling the manager also deletes its signing
        // key, so the next patch has to replace Discord again. The first build signed with a real
        // release key will need one more uninstall.
        release {
            isDebuggable = false
            // LSPatch, Gson and JCommander use reflection; shrinking them is not worth the risk.
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        resources {
            excludes += setOf(
                // The LSPatch jar carries its loader dex, native libraries and keystore as Java
                // resources under assets/. They are packaged as real assets instead (task below);
                // packaging both would put two entries with the same path in the APK.
                "assets/**", "/assets/**",
                "LICENSE", "/LICENSE",
                "META-INF/LICENSE", "META-INF/maven/**", "META-INF/proguard/**", "META-INF/versions/**",
                "META-INF/*.version", "DebugProbesKt.bin", "kotlin-tooling-metadata.json",
            )
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

// ------------------------------------------------------------------------------------------------
// LSPatch: pinned release jar, verified by SHA-256 (values in lspatch.properties).
// ------------------------------------------------------------------------------------------------

abstract class DownloadVerifiedFile : DefaultTask() {
    @get:Input abstract val url: Property<String>
    @get:Input abstract val sha256: Property<String>
    @get:OutputFile abstract val output: RegularFileProperty

    @TaskAction
    fun download() {
        val target = output.get().asFile
        val want = sha256.get().trim().lowercase()
        require(Regex("^[0-9a-f]{64}$").matches(want)) { "lspatch.properties: sha256 must be 64 hex digits" }
        if (target.isFile && sha256Of(target) == want) return
        target.parentFile.mkdirs()
        val tmp = File(target.path + ".part")
        logger.lifecycle("Downloading ${url.get()}")
        val connection = URI(url.get()).toURL().openConnection().apply {
            connectTimeout = 30_000
            readTimeout = 120_000
        }
        connection.getInputStream().use { input -> tmp.outputStream().use { input.copyTo(it) } }
        val got = sha256Of(tmp)
        if (got != want) {
            tmp.delete()
            throw GradleException("Checksum mismatch for ${url.get()}: expected $want, got $got. Refusing to use it.")
        }
        if (target.exists()) target.delete()
        if (!tmp.renameTo(target)) throw GradleException("Could not move ${tmp.name} into place")
    }

    private fun sha256Of(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(1 shl 16)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }
}

val lspatch = Properties().apply { file("lspatch.properties").reader().use(::load) }

val downloadLspatch = tasks.register<DownloadVerifiedFile>("downloadLspatch") {
    url.set(lspatch.getProperty("url"))
    sha256.set(lspatch.getProperty("sha256"))
    output.set(layout.buildDirectory.file("lspatch/lspatch-${lspatch.getProperty("version")}.jar"))
}

/**
 * Generated assets for one variant:
 * - LSPatch's `assets/` (loader.dex, metaloader.dex, so/<abi>/liblspatch.so, keystore, ...): LSPatch
 *   reads them with ClassLoader.getResourceAsStream("assets/..."), which finds APK entries;
 * - the Fushicho loader APK from :loader, as `fushicho-loader.apk`;
 * - the GPL-3.0 text for the About screen.
 */
abstract class ManagerAssetsTask : DefaultTask() {
    @get:InputFile @get:PathSensitive(PathSensitivity.NONE) abstract val lspatchJar: RegularFileProperty
    @get:InputFiles @get:PathSensitive(PathSensitivity.NAME_ONLY) abstract val loaderApks: ConfigurableFileCollection
    @get:InputFile @get:PathSensitive(PathSensitivity.NONE) abstract val license: RegularFileProperty
    @get:OutputDirectory abstract val outputDir: DirectoryProperty

    @TaskAction
    fun generate() {
        val out = outputDir.get().asFile
        out.deleteRecursively()
        out.mkdirs()
        val root = out.canonicalFile

        ZipFile(lspatchJar.get().asFile).use { zip ->
            for (entry in zip.entries().asSequence()) {
                if (entry.isDirectory || !entry.name.startsWith("assets/")) continue
                val dest = File(out, entry.name.removePrefix("assets/"))
                if (!dest.canonicalPath.startsWith(root.path + File.separator)) {
                    throw GradleException("Unsafe path in LSPatch jar: ${entry.name}")
                }
                dest.parentFile.mkdirs()
                zip.getInputStream(entry).use { input -> dest.outputStream().use { input.copyTo(it) } }
            }
        }
        for (required in listOf("lspatch/loader.dex", "lspatch/metaloader.dex", "lspatch/so/arm64-v8a/liblspatch.so")) {
            if (!File(out, required).isFile) throw GradleException("LSPatch jar has no assets/$required; was the jar changed?")
        }

        val apks = loaderApks.files.filter { it.isFile && it.name.endsWith(".apk") }
        when {
            apks.isEmpty() -> throw GradleException("No loader APK was built (expected one in :loader's outputs/apk).")
            apks.size > 1 -> throw GradleException(
                "Expected one loader APK, found ${apks.size}: ${apks.joinToString { it.name }}. Run a clean build of :loader."
            )
        }
        apks.single().copyTo(File(out, "fushicho-loader.apk"), overwrite = true)
        license.get().asFile.copyTo(File(out, "licenses/GPL-3.0.txt"), overwrite = true)
    }
}

androidComponents {
    onVariants { variant ->
        val cap = variant.name.replaceFirstChar(Char::uppercase)
        val assetsTask = tasks.register<ManagerAssetsTask>("generate${cap}ManagerAssets") {
            lspatchJar.set(downloadLspatch.flatMap { it.output })
            // The loader build type matching this variant (debug -> debug, release -> release).
            dependsOn(":loader:assemble$cap")
            loaderApks.from(
                project(":loader").layout.buildDirectory.dir("outputs/apk/${variant.name}")
                    .map { dir -> dir.asFileTree.matching { include("*.apk") } }
            )
            license.set(layout.projectDirectory.file("LICENSE"))
        }
        variant.sources.assets?.addGeneratedSourceDirectory(assetsTask, ManagerAssetsTask::outputDir)
    }
}

dependencies {
    // Classes only; its assets are handled by ManagerAssetsTask. The file is produced by
    // downloadLspatch, which Gradle runs first because the collection carries that task.
    implementation(files(downloadLspatch.flatMap { it.output }))

    testImplementation(libs.junit)
}
