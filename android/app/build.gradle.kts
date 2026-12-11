plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "org.outreach.tracker"
    compileSdk = 34
    defaultConfig {
        applicationId = "org.outreach.tracker"
        minSdk = 29  // Android 10: saves CSVs to Downloads without asking for storage permission
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}
