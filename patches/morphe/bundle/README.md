# Agentic Antigravity Morphe Patch Bundle

This Gradle project builds the `.mpp` Morphe patch bundle targeting Google Antigravity (`com.google.android.apps.antigravity`).

## Layout

- `settings.gradle.kts` / `build.gradle.kts` / `gradle.properties`: Root Morphe Gradle project using plugin `software.morphe.patches:2.3.1` and Gradle wrapper `9.9.4`.
- `patches/build.gradle.kts`: Patch bundle module configuration and Android API 26 AnimalSniffer verification.
- `patches/src/main/kotlin/app/agentic/patches/shared/Constants.kt`: Declares `COMPATIBILITY_ANTIGRAVITY` and `COMPATIBILITY_ANTIGRAVITY_EXPERIMENTAL` (`com.google.android.apps.antigravity`, `ApkFileType.XAPK`).
- `patches/src/main/kotlin/app/agentic/patches/antigravity/AntigravityPatch.kt`: Contains the three Morphe patches.
- `extensions/extension/build.gradle.kts`: Builds `extensions/extension.mpe` (merged DEX extension).
- `extensions/extension/src/main/java/app/agentic/extension/antigravity/AntigravityHook.java`: Java extension class invoked from patched bytecode.

## Patches

1. **Override certificate pinning** (`antigravityOverrideCertPinningPatch`, default `true`)
   - Resource and manifest patch requiring no bytecode fingerprint.
   - Ensures `AndroidManifest.xml` sets `android:networkSecurityConfig="@xml/network_security_config"` (or reuses an existing config file name).
   - Updates `res/xml/network_security_config.xml` to add `<certificates src="user" overridePins="true" />` under both `<base-config>` and `<debug-overrides>`.
   - Intentionally forces `cleartextTrafficPermitted="true"` on both newly created and pre-existing `<base-config>` elements so loopback cleartext traffic works when routing through a local intercepting proxy.

2. **Antigravity lifecycle probe hook** (`antigravityLifecycleHookPatch`, default `true`)
   - Obfuscation-resilient bytecode + `.mpe` extension patch.
   - Matches `AnyApplicationOnCreateFingerprint` (`superclass = "Landroid/app/Application;"`, `onCreate()V`, `isStatic = false`), firing on any `Application` subclass regardless of R8/ProGuard class or package renaming.
   - Injects at instruction 0:
     ```smali
     invoke-static { p0 }, Lapp/agentic/extension/antigravity/AntigravityHook;->onApplicationCreate(Landroid/app/Application;)V
     ```
   - `AntigravityHook.onApplicationCreate` logs a verifiable `AgenticAntigravity` marker via `android.util.Log.i`.

3. **Antigravity lifecycle probe hook (strict package)** (`antigravityLifecycleHookStrictPatch`, default `false`)
   - Experimental strict variant using `AntigravityApplicationOnCreateFingerprint` (`definingClass = "Lcom/google/android/apps/antigravity/"`, `onCreate()V`, `PUBLIC`) and `COMPATIBILITY_ANTIGRAVITY_EXPERIMENTAL`.

## Building the Bundle

Gradle requires **JDK 17+**. From this directory:

- **Windows (PowerShell)**:
  ```powershell
  .\gradlew.bat :patches:build
  ```
- **Linux / macOS**:
  ```bash
  ./gradlew :patches:build
  ```

The compiled bundle is written to `patches/build/libs/patches-1.0.0.mpp`.

## Running with Morphe CLI (JDK 21 Required)

The standalone Morphe CLI fat jar (`morphe-desktop-2.8.0-all.jar`, Picocli entrypoint `app.morphe.MorpheLauncherKt`) is compiled for **Java 21** (class file version 65) and requires a JDK/JRE 21 runtime:

```bash
java -jar morphe-desktop-2.8.0-all.jar patch \
  -p patches/build/libs/patches-1.0.0.mpp \
  --validate \
  -o out.apk \
  -r patch-result.json \
  in.apk
```
