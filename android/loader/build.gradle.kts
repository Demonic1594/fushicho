import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

// Must match LoaderInfo.VERSION (checked by verifyLoaderVersion below).
val loaderVersion = "0.1.0"

android {
    namespace = "dev.fushicho.loader"
    compileSdk = libs.versions.compileSdk.get().toInt()

    defaultConfig {
        applicationId = "dev.fushicho.loader"
        minSdk = libs.versions.minSdk.get().toInt()
        targetSdk = libs.versions.targetSdk.get().toInt()
        versionCode = 1
        versionName = loaderVersion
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
            // Xposed loads dev.fushicho.loader.Entry by name and the module is small: no shrinking.
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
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
 */
abstract class CopyCoreBundleTask : DefaultTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val bundle: ConfigurableFileCollection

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
    }
}

val coreBundle = rootProject.layout.projectDirectory.file("../core/dist/fushicho.js")

androidComponents {
    onVariants { variant ->
        val copy = tasks.register<CopyCoreBundleTask>("copy${variant.name.replaceFirstChar(Char::uppercase)}CoreBundle") {
            bundle.from(coreBundle)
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
