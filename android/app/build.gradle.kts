plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// 有这组环境变量就用正式签名，没有就用本机/CI 自动生成的 debug key 签——装得上，只是不能上架。
val keystorePath = System.getenv("MYDAYS_KEYSTORE_PATH")

android {
    namespace = "com.example.mydays"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.example.mydays"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    signingConfigs {
        if (keystorePath != null) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("MYDAYS_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("MYDAYS_KEY_ALIAS")
                keyPassword = System.getenv("MYDAYS_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName(if (keystorePath != null) "release" else "debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
}
