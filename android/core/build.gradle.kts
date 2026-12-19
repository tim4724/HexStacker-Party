// :core is the part of the Android TV shell that needs no Android: the relay socket
// and the chrome document the engine hands out, tested on the desktop JVM.
plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.android.kotlin.multiplatform.library)
    alias(libs.plugins.kotlin.serialization)
}

kotlin {
    jvm()
    android {
        namespace = "com.hexstacker.core"
        compileSdk = 37
        minSdk = 25
    }
    jvmToolchain(17)

    sourceSets {
        // Shared by jvm + android, for code that needs OkHttp (which has no common
        // KMP metadata).
        val jvmAndroidMain = create("jvmAndroidMain") { dependsOn(commonMain.get()) }
        jvmMain { dependsOn(jvmAndroidMain) }
        androidMain { dependsOn(jvmAndroidMain) }

        commonMain.dependencies {
            implementation(libs.kotlinx.serialization.json)
        }
        jvmAndroidMain.dependencies {
            implementation(libs.okhttp)
        }
        jvmTest.dependencies {
            implementation(kotlin("test"))
            implementation(libs.okhttp.mockwebserver)
        }
    }
}

tasks.withType<Test>().configureEach {
    val fixtures = rootProject.layout.projectDirectory.file("../tests/fixtures/fixtures-corpus.jsonl")
    systemProperty("hexcore.fixtures", fixtures.asFile.absolutePath)
    // A systemProperty is not a file input: without this a re-recorded corpus leaves
    // the tests up to date.
    inputs.file(fixtures).withPropertyName("hexcoreFixtures").withPathSensitivity(PathSensitivity.NONE)
}
