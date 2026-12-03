plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.svaug.meschaines"
    compileSdk = 36   // Android 16

    defaultConfig {
        applicationId = "com.svaug.meschaines"
        minSdk = 26          // Android 8 minimum
        targetSdk = 36
        // ⚠️ À augmenter à CHAQUE mise à jour (versionCode +1, versionName au choix)
        versionCode = 1
        versionName = "1.0.0"
    }

    // Clé de signature fixe : indispensable pour installer une mise à jour
    // par-dessus l'ancienne version sans tout désinstaller (et sans perdre ses chaînes).
    signingConfigs {
        create("release") {
            storeFile = file("meschaines.jks")
            storePassword = "meschaines"
            keyAlias = "meschaines"
            keyPassword = "meschaines"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    buildFeatures {
        buildConfig = true   // pour afficher la version dans « À propos »
        viewBinding = true   // accès direct aux vues des layouts (b.list, b.tabs…)
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.recyclerview:recyclerview:1.3.2")
    implementation("androidx.swiperefreshlayout:swiperefreshlayout:1.1.0")  // « tirer pour actualiser »
    implementation("com.google.android.material:material:1.12.0")             // onglets, boîtes de dialogue
    // lifecycleScope + coroutines : télécharger les flux des chaînes en parallèle sans bloquer l'écran
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    // OkHttp : requêtes web vers YouTube (flux RSS, page de la chaîne)
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // Coil : affiche les miniatures des vidéos et les avatars (avec cache)
    implementation("io.coil-kt:coil:2.7.0")
}
