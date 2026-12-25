import java.security.KeyStore
import java.security.MessageDigest
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

// Must match LoaderInfo.VERSION (checked by verifyLoaderVersion below).
val loaderVersion = "0.1.0"
val buildSuffix = rootProject.extra["buildSuffix"] as String

// Fushicho's fixed release key, only when CI passes it in (never stored in the repository).
val fixedKey: File? = System.getenv("FUSHICHO_KEYSTORE")?.takeIf { it.isNotBlank() }?.let(::File)?.takeIf { it.isFile }

// Downloaded cores must be signed with the same key: the loader gets its certificate's SHA-256.
// "" without the fixed key, and that build then never updates its core.
val updateCertificate: String = fixedKey?.let { file ->
    val store = KeyStore.getInstance("PKCS12")
    file.inputStream().use { store.load(it, System.getenv("FUSHICHO_KEYSTORE_PASSWORD").orEmpty().toCharArray()) }
    val certificate = store.getCertificate("fushicho") ?: throw GradleException("The fixed key has no certificate named fushicho")
    MessageDigest.getInstance("SHA-256").digest(certificate.encoded).joinToString("") { "%02x".format(it) }
}.orEmpty()

android {
    namespace = "dev.fushicho.loader"
    compileSdk = libs.versions.compileSdk.get().toInt()

    defaultConfig {
        applicationId = "dev.fushicho.loader"
        minSdk = libs.versions.minSdk.get().toInt()
        targetSdk = libs.versions.targetSdk.get().toInt()
        versionCode = 1
        versionName = loaderVersion + buildSuffix
        buildConfigField("String", "BUILD_SUFFIX", "\"$buildSuffix\"")
        buildConfigField("long", "BUILD_NUMBER", "${rootProject.extra["buildNumber"]}L")
        buildConfigField("String", "UPDATE_CERTIFICATE", "\"$updateCertificate\"")
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        if (fixedKey != null) {
            create("fixed") {
                storeFile = fixedKey
                storeType = "PKCS12"
                storePassword = System.getenv("FUSHICHO_KEYSTORE_PASSWORD")
                keyAlias = "fushicho"
                keyPassword = System.getenv("FUSHICHO_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        // The build that is published (CI: fushicho-loader.apk / fushicho-manager.apk). Not
        // debuggable: no debugger and no `adb shell run-as` into its private data (the manager
        // keeps the per-install signing key there).
        //
        // Signed with Fushicho's fixed release key when CI provides it (FUSHICHO_KEYSTORE and
        // FUSHICHO_KEYSTORE_PASSWORD, see .github/workflows/build.yml), so a new manager installs
        // over the old one and keeps its patch key. Local builds and pull requests use the debug
        // key, which can't be installed over a published build.
        release {
            isDebuggable = false
            // Xposed loads dev.fushicho.loader.Entry by name and the module is small: no shrinking.
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName(if (fixedKey != null) "fixed" else "debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        resources.excludes += setOf("META-INF/*.kotlin_module", "META-INF/*.version", "kotlin/**", "DebugProbesKt.bin")
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    // Provided by LSPosed / LSPatch at runtime. Never package it.
    compileOnly(project(":xposed-api"))

    testImplementation(libs.junit)
    testImplementation(libs.org.json)
}

/**
 * Copies core/dist/fushicho.js (built by `npm run build` in core/) into a generated assets folder,
 * so the APK contains assets/fushicho.js. Fails with a clear message when the core isn't built.
 * The same core as Hermes bytecode (core/dist/fushicho.<version>.hbc, made by the same build) goes
 * along when it is there; without it the loader runs the plain core.
 */
abstract class CopyCoreBundleTask : DefaultTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val bundle: ConfigurableFileCollection

    @get:InputFiles
    @get:PathSensitive(PathSensitivity.NAME_ONLY)
    abstract val bytecode: ConfigurableFileCollection

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun copy() {
        val source = bundle.files.single()
        if (!source.isFile || source.length() == 0L) {
            throw GradleException(
                "The Fushicho core is not built: ${source.path} is missing or empty.\n" +
                    "Build it first:  cd core && npm ci && npm run build"
            )
        }
        val out = outputDir.get().asFile
        out.deleteRecursively()
        out.mkdirs()
        source.copyTo(out.resolve("fushicho.js"), overwrite = true)
        val compiled = bytecode.files.filter { it.isFile && it.lastModified() >= source.lastModified() }
        compiled.forEach { it.copyTo(out.resolve(it.name), overwrite = true) }
        if (compiled.isEmpty()) {
            logger.warn("No precompiled core next to ${source.path} (or it is older): Discord will compile the core at every start. Run npm ci && npm run build in core/.")
        }
    }
}

val coreBundle = rootProject.layout.projectDirectory.file("../core/dist/fushicho.js")
val coreBytecode = rootProject.fileTree("../core/dist") { include("fushicho.*.hbc") }

androidComponents {
    onVariants { variant ->
        val copy = tasks.register<CopyCoreBundleTask>("copy${variant.name.replaceFirstChar(Char::uppercase)}CoreBundle") {
            bundle.from(coreBundle)
            bytecode.from(coreBytecode)
        }
        variant.sources.assets?.addGeneratedSourceDirectory(copy, CopyCoreBundleTask::outputDir)
    }
}

val verifyLoaderVersion = tasks.register("verifyLoaderVersion") {
    val source = file("src/main/kotlin/dev/fushicho/loader/LoaderInfo.kt")
    val expected = loaderVersion
    inputs.file(source)
    doLast {
        val found = Regex("""const val VERSION = "([^"]+)"""").find(source.readText())?.groupValues?.get(1)
        if (found != expected) {
            throw GradleException("LoaderInfo.VERSION is '$found' but versionName is '$expected'; keep them equal.")
        }
    }
}

tasks.named("preBuild") { dependsOn(verifyLoaderVersion) }
