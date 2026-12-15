import java.util.Properties

// Compile-only stand-in for the Xposed API 82 (de.robv.android.xposed.*).
// The real classes are provided at runtime by LSPosed / LSPatch, so this module
// must only ever be used as `compileOnly`: packaging it would shadow the framework.
plugins {
    `java-library`
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

// LoadPackageParam.appInfo is an android.content.pm.ApplicationInfo, so the stubs compile
// against the SDK's android.jar (the same SDK the Android modules use). The SDK is looked up
// like AGP does it; a missing SDK only fails when this module is actually compiled.
val sdkDir: String? = run {
    val props = Properties()
    val localProps = rootProject.file("local.properties")
    if (localProps.isFile) localProps.inputStream().use(props::load)
    props.getProperty("sdk.dir") ?: System.getenv("ANDROID_HOME") ?: System.getenv("ANDROID_SDK_ROOT")
}
val compileSdk: String = libs.versions.compileSdk.get()

val androidJar = providers.provider {
    val dir = sdkDir ?: throw GradleException(
        "Android SDK not found: set sdk.dir in android/local.properties or the ANDROID_HOME environment variable."
    )
    val jar = File(dir, "platforms/android-$compileSdk/android.jar")
    if (!jar.isFile) {
        throw GradleException("$jar is missing. Install it with: sdkmanager \"platforms;android-$compileSdk\"")
    }
    jar
}

dependencies {
    compileOnly(files(androidJar))
}

tasks.withType<JavaCompile>().configureEach {
    options.encoding = "UTF-8"
    // android.jar is on the classpath, not the boot classpath; silence the related warning.
    options.compilerArgs.add("-Xlint:-options")
}
