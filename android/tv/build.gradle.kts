// :tv is the Android TV app (Leanback): the shell around libhexcore.so (native/),
// with its chrome in Jetpack Compose. AGP 9 compiles Kotlin built-in (no separate
// kotlin plugin needed).
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
    alias(libs.plugins.roborazzi)
    // Collects dependency + license metadata into res/raw/aboutlibraries.json at
    // build time (consumed by the Open Source Licenses screen). Auto-wired into the
    // Android resource pipeline as long as the export output path is left default.
    alias(libs.plugins.aboutlibraries)
    // Consumer side of :baselineprofile — merges the generated app profile (plus the
    // library profiles) into the release artifact. Regenerate with
    // `./gradlew :tv:generateReleaseBaselineProfile` after big UI/startup changes.
    alias(libs.plugins.baselineprofile)
}

// Open-source license report generation (res/raw/aboutlibraries.json, consumed by
// the licenses screen). offlineMode is left off so the plugin embeds the full SPDX
// license text (the Apache-2.0 body covering ~94 of the deps) into the report; it
// does NOT enable the GitHub remote-license API (fetchRemoteLicense stays off), so
// no per-repo network calls happen. Licenses the plugin can't resolve to embedded
// text (the WebRTC BSD-3-Clause) and non-dependency attributions (font, lobby
// music, what libhexcore.so is built from) are supplied by the
// screen itself (see Licenses.kt) — if the plugin ever can't fetch a body, the
// screen falls back to the license name + URL, so the build never hard-fails.
// includePlatform=false drops the Compose BOM (a platform artifact, no code).
aboutLibraries {
    offlineMode = false
    collect {
        includePlatform = false
    }
    export {
        prettyPrint = true
    }
}

val repoRoot = rootProject.layout.projectDirectory.dir("..")
val engineAbis = listOf("arm64-v8a", "armeabi-v7a")

// The engine is built by native/scripts/build-android.sh, not by Gradle: the Filament
// SDK and its pinned NDK stay out of an IDE's idea of when to build. Forgetting that
// step would package the previous engine, so it is checked here.
val checkEngine = tasks.register("checkEngine") {
    group = "verification"
    description = "Fails when libhexcore.so is missing or older than native/."
    val sources = fileTree(repoRoot.dir("native")) {
        include("**/*.cc", "**/*.h", "**/*.inc", "**/*.mat", "**/*.map", "**/CMakeLists.txt", "**/*.cmake", "filament.pin")
        exclude("build/**", "test/**")
    }
    val engines = engineAbis.map { file("src/main/jniLibs/$it/libhexcore.so") }
    doLast {
        val newest = sources.files.maxBy { it.lastModified() }
        val stale = engines.filter { it.lastModified() < newest.lastModified() } // 0 when it is missing
        if (stale.isNotEmpty()) {
            throw GradleException(
                "No engine from the current native/ for ${stale.joinToString { it.parentFile.name }}" +
                    " (newest source: ${newest.name}). Build it: bash native/scripts/build-android.sh both",
            )
        }
    }
}

val galleryScenes = tasks.register<Copy>("galleryScenes") {
    from(repoRoot.file("scripts/gallery/scenarios.json"))
    into(layout.buildDirectory.dir("galleryScenes"))
}

// Release signing is driven by a gitignored `android/keystore.properties` (see
// keystore.properties.example). It is absent on CI and other machines, so
// `hasReleaseKeystore` is false there and the release build falls back to debug
// signing — the project still builds and tests. A real Play Store upload needs
// the file present with the upload keystore it points at.
val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = Properties().apply {
    if (keystorePropsFile.exists()) keystorePropsFile.inputStream().use { load(it) }
}
// storeFile is an absolute path to the upload keystore, so the .jks can live anywhere
// on the machine, outside the repo. `file()` leaves an absolute path untouched —
// unlike a relative one, which it would re-root under this module (android/tv), not
// where the keystore actually is.
val releaseStoreFile = keystoreProps.getProperty("storeFile")?.let { file(it) }
val hasReleaseKeystore = releaseStoreFile != null

android {
    namespace = "com.hexstacker.tv"
    // Compose 1.13 (BOM 2026.11) refuses to build against plain 37; it needs 37.1+.
    compileSdk = 37
    compileSdkMinor = 2
    // Nothing here compiles native code. The pin is for stripping the prebuilt .so
    // files of a release build: when no installed NDK matches it, AGP only warns and
    // packages them as they are (release.yml fails the release if the strip was
    // skipped). It is the version build-android.sh compiles the engine with.
    ndkVersion = "30.0.16248370"
    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                storeFile = releaseStoreFile
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }
    defaultConfig {
        // Deliberately NOT the namespace above, and not tvOS's bundle id: an
        // AirConsole build must ship under the AirConsole game id, which is frozen
        // at creation, and Play package names are permanent from the first upload.
        // Claiming it now is what keeps a single binary able to serve both the
        // standalone and the AirConsole mode later. The Kotlin package stays
        // com.hexstacker.tv, so this only ever appears as the install identity.
        applicationId = "com.couchgames.stacker"
        minSdk = 25
        targetSdk = 36
        // Stamped by the release workflow, the Gradle analog of tvOS's
        // xcodebuild MARKETING_VERSION / CURRENT_PROJECT_VERSION overrides: a
        // unique versionCode (Play rejects a reused one, so the constant 1
        // below could only ever be uploaded once) and the bare-semver tag as
        // versionName. The placeholders are what every non-release build gets.
        // How the workflow derives the code, and which band is reserved for
        // hand-built phoneTest uploads, lives in .github/workflows/release.yml —
        // stating it here too is just a second copy to drift.
        versionCode = (findProperty("hexVersionCode") as String?)?.toInt() ?: 1
        versionName = (findProperty("hexVersionName") as String?) ?: "1.0"
        // On-device navigation tests (NavigationTest): run locally against an
        // Android TV emulator via `:tv:connectedDebugAndroidTest` (not wired
        // into CI, which has no emulator).
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // armeabi-v7a is NOT legacy here: the Google TV Streamer (and the older
        // Chromecast with Google TV) run a 32-bit-only userspace, so an
        // arm64-only APK cannot install on them at all.
        ndk {
            abiFilters += engineAbis
        }
    }
    // Controller/QR origin, chosen at BUILD time:
    //   ./gradlew :tv:installRelease -PhexControllerHost=main.hexstacker.com
    // Empty (the default) means production. This exists because the `--es hexHost` launch
    // extra is deliberately debuggable-only — any app on the device can send an extra, and
    // a shipped build must never let one repoint the QR — so it is unavailable in exactly
    // the build you want when testing a branch WITH release optimisations on. A build-time
    // value has no runtime attack surface at all.
    defaultConfig {
        resValue(
            "string",
            "controller_host_override",
            (findProperty("hexControllerHost") as String?).orEmpty(),
        )
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Signed with the real upload keystore when android/keystore.properties
            // is present; otherwise debug-signed so the release build stays
            // installable for testing on machines/CI without the keystore.
            signingConfig = signingConfigs.getByName(if (hasReleaseKeystore) "release" else "debug")
        }
        // A release build that also installs on phones and tablets
        // (src/phoneTest/AndroidManifest.xml). Play's closed-testing
        // requirement wants 12 testers for 14 continuous days, and testers who
        // own only a phone cannot install a leanback-required app at all.
        // Same applicationId, so it uploads to the same Play track; bump
        // -PhexVersionCode past the last release or Play rejects it.
        //
        // Deliberately a build type and not a flag on `release`: CI builds
        // `release`, so no tag can ever ship the phone-installable manifest to
        // the TV listing by accident.
        create("phoneTest") {
            initWith(getByName("release"))
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = false
        resValues = true // for controller_host_override above; off by default in AGP 9
    }
    // Robolectric-backed screenshot tests (Roborazzi) need the merged resources +
    // localized strings on the JVM unit-test classpath.
    testOptions {
        unitTests {
            isIncludeAndroidResources = true
        }
    }
    // The atlas pages the engine asks for, and the gallery's scenes for `hexShot`.
    sourceSets["main"].assets.directories.add(repoRoot.dir("native/art").asFile.path)
    sourceSets["main"].assets.directories.add(repoRoot.dir("native/notices").asFile.path) // Licenses.kt
    sourceSets["main"].assets.directories.add(galleryScenes.get().destinationDir.path)
}

kotlin {
    jvmToolchain(17)
}

tasks.named("preBuild") {
    dependsOn(checkEngine, galleryScenes)
}

// The screenshot tests show the recorded chrome documents.
tasks.withType<Test>().configureEach {
    val fixtures = repoRoot.file("tests/fixtures/fixtures-corpus.jsonl")
    systemProperty("hexcore.fixtures", fixtures.asFile.absolutePath)
    // A systemProperty is not a file input: without this a re-recorded corpus leaves
    // the tests up to date.
    inputs.file(fixtures).withPropertyName("hexcoreFixtures").withPathSensitivity(PathSensitivity.NONE)
}

dependencies {
    implementation(project(":core"))
    baselineProfile(project(":baselineprofile"))

    // Parses the generated res/raw/aboutlibraries.json for the licenses screen
    // (data only — the screen renders its own TV-focusable list, not the M3 UI).
    implementation(libs.aboutlibraries.core)

    val composeBom = platform(libs.androidx.compose.bom)
    implementation(composeBom)

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.profileinstaller)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.lifecycle.runtime.compose)
    debugImplementation(libs.androidx.compose.ui.tooling)

    // Audio (Media3/ExoPlayer) + QR (ZXing)
    implementation(libs.androidx.media3.exoplayer)
    implementation(libs.androidx.media3.common)
    implementation(libs.zxing.core)
    implementation(libs.kotlinx.coroutines.android)
    // The boot config, the drain and the WebRTC signals. The runtime API only: the one
    // @Serializable model lives in :core.
    implementation(libs.kotlinx.serialization.json)

    // WebRTC fast-lane: prebuilt libwebrtc (org.webrtc.*) for low-latency P2P
    // controller input over an unreliable DataChannel, with the relay as fallback.
    implementation(libs.webrtc.sdk)

    // ── Screenshot tests (JVM, no emulator): Roborazzi renders the Compose screens
    // under Robolectric's native-graphics mode and writes PNGs for CI artifacts + golden diffing. `./gradlew :tv:recordRoborazziDebug`.
    testImplementation(composeBom)
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    testImplementation(libs.androidx.compose.ui.test.junit4)
    // Supplies the empty ComponentActivity that createComposeRule() hosts content in.
    debugImplementation(libs.androidx.compose.ui.test.manifest)

    // ── On-device navigation tests (uiautomator drives the real remote keys against
    // the installed app, the Android analog of the tvOS UITests/NavigationTests).
    // Local-only: `./gradlew :tv:connectedDebugAndroidTest` with a TV emulator attached.
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.uiautomator)
    androidTestImplementation(libs.okhttp.mockwebserver)
}
