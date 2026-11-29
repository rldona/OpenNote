plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

fun env(name: String): String? =
    project.providers.environmentVariable(name).orNull?.trim()?.takeIf { it.isNotEmpty() }

// Release versions come from the git tag (the workflow strips the leading "v"). Local and PR builds keep 0.0.1.
val versionOverride = env("OPENNOTE_VERSION_NAME")
val releaseVersionName = versionOverride?.removePrefix("v") ?: "0.0.1"
if (versionOverride != null) {
    require(Regex("""\d+\.\d+\.\d+""").matches(releaseVersionName)) {
        "OPENNOTE_VERSION_NAME must be MAJOR.MINOR.PATCH (an optional leading v is allowed): $releaseVersionName"
    }
}
val releaseVersionCode: Int = if (versionOverride == null) {
    1
} else {
    val parts = releaseVersionName.split('.').map { part ->
        part.toLongOrNull() ?: error("OPENNOTE_VERSION_NAME has a non-numeric part: $releaseVersionName")
    }
    val major = parts[0]
    val minor = parts[1]
    val patch = parts[2]
    require(minor in 0L..99L && patch in 0L..99L) {
        "OPENNOTE_VERSION_NAME minor and patch must be between 0 and 99: $releaseVersionName"
    }
    // versionCode = major * 10000 + minor * 100 + patch (0.7.0 -> 700), within Android's 1..2100000000 range.
    require(major in 0L..210_000L) {
        "OPENNOTE_VERSION_NAME major part is out of range: $releaseVersionName"
    }
    val code = major * 10_000L + minor * 100L + patch
    require(code in 1..2_100_000_000L) {
        "OPENNOTE_VERSION_NAME maps to a versionCode outside 1..2100000000: $releaseVersionName"
    }
    code.toInt()
}

val keystorePath = env("OPENNOTE_ANDROID_KEYSTORE")
val isCiTagBuild = env("GITHUB_ACTIONS") == "true" &&
    env("GITHUB_REF")?.startsWith("refs/tags/") == true

android {
    namespace = "app.opennote.android"
    compileSdk = libs.versions.android.compileSdk.get().toInt()

    // A tag build must never fall back to the debug key, so a broken release setup fails before packaging.
    val releaseSigningConfig = keystorePath?.let { path ->
        require(file(path).isFile) {
            "OPENNOTE_ANDROID_KEYSTORE does not point to a readable keystore file"
        }
        val storePass = env("OPENNOTE_ANDROID_KEYSTORE_PASSWORD")
            ?: error("OPENNOTE_ANDROID_KEYSTORE_PASSWORD is required when OPENNOTE_ANDROID_KEYSTORE is set")
        val keyAliasName = env("OPENNOTE_ANDROID_KEY_ALIAS")
            ?: error("OPENNOTE_ANDROID_KEY_ALIAS is required when OPENNOTE_ANDROID_KEYSTORE is set")
        val keyPass = env("OPENNOTE_ANDROID_KEY_PASSWORD")
            ?: error("OPENNOTE_ANDROID_KEY_PASSWORD is required when OPENNOTE_ANDROID_KEYSTORE is set")
        signingConfigs.create("release") {
            storeFile = file(path)
            storePassword = storePass
            keyAlias = keyAliasName
            keyPassword = keyPass
        }
    }
    require(!isCiTagBuild || releaseSigningConfig != null) {
        "Tag builds must be signed: OPENNOTE_ANDROID_KEYSTORE is missing"
    }

    defaultConfig {
        applicationId = "app.opennote"
        minSdk = libs.versions.android.minSdk.get().toInt()
        targetSdk = libs.versions.android.compileSdk.get().toInt()
        versionCode = releaseVersionCode
        versionName = releaseVersionName
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Tag builds use the user's release key; local and PR builds without secrets are debug-signed so
            // assembleRelease can validate R8 without exposing a keystore.
            signingConfig = releaseSigningConfig ?: signingConfigs.getByName("debug")
        }
    }
    sourceSets["main"].assets.directories.add(layout.buildDirectory.dir("generated/editorAssets").get().asFile.path)
}

kotlin { jvmToolchain(21) }

dependencies {
    implementation(project(":composeApp"))
    implementation(libs.androidx.activity.compose)
}

// The note editor is the web build of web/src/embed (npm run build:embed -w web), shipped as app assets under editor/.
val copyEditor by tasks.registering(Copy::class) {
    from(rootDir.resolve("../web/dist-embed"))
    into(layout.buildDirectory.dir("generated/editorAssets/editor"))
}
tasks.named("preBuild") { dependsOn(copyEditor) }
