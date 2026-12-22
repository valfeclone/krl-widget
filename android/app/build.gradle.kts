plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "id.krl.widget"
    compileSdk = 35

    defaultConfig {
        applicationId = "id.krl.widget"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    signingConfigs {
        getByName("debug") {
            // A CI runner generates a brand-new debug keystore on every run, so
            // each build would be signed with a different key and installing an
            // update over the previous one would fail with a signature
            // mismatch. Committing one shared debug keystore keeps every build
            // -- local or CI -- signed identically, so updates install cleanly
            // and the widget keeps its settings.
            // These are the standard, publicly known debug credentials: fine
            // for sideloading, never for Play Store.
            val ks = rootProject.file("keystore/debug.keystore")
            if (ks.exists()) {
                storeFile = ks
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    // Deliberately tiny: the widget uses HttpURLConnection and org.json, both
    // of which are already in the Android runtime. Nothing here needs updating.
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    testImplementation("junit:junit:4.13.2")
    // Android ships org.json, but the unit-test JVM does not; adding the real
    // implementation lets the parsing logic be tested without an emulator.
    testImplementation("org.json:json:20231013")
}
