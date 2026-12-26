# Morphe Android Patches (`--morphe-only`)

## What Morphe Is

**Morphe** is a static Android APK/XAPK repackager forked from ReVanced. It compiles a Kotlin patch DSL (`software.morphe.patches:2.3.1`, `morphe-patcher:2.9.0`) into a `.mpp` patch bundle and applies transformations offline:

- **Smali bytecode mutation via Fingerprints**: Locates target methods using `Fingerprint` matchers (`superclass`, `definingClass`, `name`, `accessFlags`, `isStatic`, `returnType`, `parameters`, `filters`, `strings`, `custom`) and injects Smali instructions.
- **Extension DEX merge (`.mpe`)**: Compiles Java/Kotlin helper classes into an `.mpe` archive and merges them into the target APK's DEX set (`classesN.dex`).
- **Resource & manifest patching (ARSCLib)**: Edits `AndroidManifest.xml` and XML resources such as `res/xml/network_security_config.xml`.
- **Re-signing (`ApkSigner`)**: Auto-generates a PKCS12 keystore and signs the repacked APK as `CN=Morphe`.

## Why Morphe vs. Desktop `accountProxy.js`

The Google Antigravity Android app (`com.google.android.apps.antigravity`) is a **WebRTC remote-control client** that talks to the desktop Antigravity host. Persona, system-prompt injection, model routing, and account pooling already work on the **desktop side** via `patches/antigravity/accountProxy.js`.

The Morphe target exists for **Android app-level capabilities** that the desktop host cannot reach: bypassing certificate pinning for local proxy inspection, injecting Android lifecycle hooks, and experimenting with on-device behavior.

## Signature Breakage Warning

> **WARNING:** Static repackaging invalidates Google's original APK signature.
>
> - **Standard (non-root) mode:** Morphe re-signs the APK as `CN=Morphe`. A re-signed `com.google.android.apps.antigravity` loses **Play Integrity** and cannot use standard Google Play Services sign-in without **MicroG** (and requires uninstalling any Play Store copy first due to signature mismatch).
> - **Root Mount mode:** Bind-mounts the patched APK over the installed base APK, preserving the original Google signature and Play Services compatibility on rooted devices.

## Patches in the Bundle

Sources live in `patches/morphe/bundle/`:

1. **Override certificate pinning** (`antigravityOverrideCertPinningPatch`, enabled by default)
   - Needs no bytecode fingerprint.
   - Ensures `AndroidManifest.xml` references `android:networkSecurityConfig="@xml/network_security_config"` (reusing any existing config filename).
   - Adds `<certificates src="user" overridePins="true" />` to both `<base-config>` and `<debug-overrides>` trust anchors in `res/xml/network_security_config.xml`.
   - **Intentional cleartext override:** Forces `cleartextTrafficPermitted="true"` on both newly created and pre-existing `<base-config>` elements so loopback cleartext traffic works when routing through a local intercepting proxy.

2. **Antigravity lifecycle probe hook** (`antigravityLifecycleHookPatch`, enabled by default)
   - Uses the obfuscation-resilient `AnyApplicationOnCreateFingerprint` (`superclass = "Landroid/app/Application;"`, `name = "onCreate"`, `isStatic = false`, `returnType = "V"`, `parameters = listOf()`), which matches any direct `Application` subclass regardless of R8/ProGuard renaming.
   - Merges `extensions/extension.mpe` (`AntigravityHook.java`) and injects at instruction 0:
     ```smali
     invoke-static { p0 }, Lapp/agentic/extension/antigravity/AntigravityHook;->onApplicationCreate(Landroid/app/Application;)V
     ```
   - Logs a verifiable `AgenticAntigravity` marker to `logcat`.

3. **Antigravity lifecycle probe hook (strict package)** (`antigravityLifecycleHookStrictPatch`, disabled by default)
   - Experimental variant using `AntigravityApplicationOnCreateFingerprint` (`definingClass = "Lcom/google/android/apps/antigravity/"`) and `COMPATIBILITY_ANTIGRAVITY_EXPERIMENTAL`.

## Runtime Requirements

- **Building the `.mpp` bundle (Gradle 9.9.4):** Requires **JDK 17+** (`JAVA_HOME`).
- **Running the Morphe CLI fat jar (`morphe-desktop-2.8.0-all.jar`, 51,848,403 bytes):** Compiled for **Java 21** (class file version 65), Picocli entrypoint `app.morphe.MorpheLauncherKt`. On hosts where `JAVA_HOME` is JDK 17, point `MORPHE_JAVA_HOME` or `MORPHE_JAVA_BIN` at a Java 21 runtime (for example, a portable Temurin 21 JRE such as `jre21/jdk-21.0.13.1+2-jre/bin/java.exe`).
- Download the CLI jar from:
  `https://github.com/MorpheApp/morphe-desktop/releases/download/v2.8.0/morphe-desktop-2.8.0-all.jar`
  and place it in your Morphe data dir (`%LOCALAPPDATA%\agentic-patches\morphe` on Windows, `~/.local/share/agentic-patches/morphe` on Linux/Android) or set `MORPHE_CLI_JAR`.

## Building the Bundle

Windows (PowerShell):
```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-morphe-patches.ps1
```

Linux / macOS:
```bash
bash scripts/build-morphe-patches.sh
```

Output: `patches/morphe/bundle/patches/build/libs/patches-1.0.0.mpp`.

## Running the Target

Place target `.apk` or `.xapk` files in `<morpheDataDir>/apks` (or set `MORPHE_APK_DIR`), then run:

```bash
node bin/agentic-patches.mjs status --morphe-only
node bin/agentic-patches.mjs apply --morphe-only
node bin/agentic-patches.mjs restore --morphe-only
```

`apply --morphe-only` automatically rebuilds the `.mpp` bundle if missing or stale, runs:
```bash
java -jar morphe-desktop-2.8.0-all.jar patch -p patches-1.0.0.mpp --validate -o <out.apk> -r <patch-result.json> <in.apk>
```
parses `patch-result.json` (`appliedPatches`, `failedPatches`, `stepResults` for `PATCHING`, `REBUILDING`, `SIGNING`), and records backups so `restore --morphe-only` deletes the patched outputs and restores the original APK.

## Verified End-to-End Result

Verified locally against a probe APK (`12,770` bytes, package `com.google.android.apps.antigravity`, `versionName 2026.11.03.1014295909`) with `morphe-desktop-2.8.0-all.jar` on Temurin 21:
- Exited `0` in `1.9s` with `--validate` passing and `PATCHING`, `REBUILDING`, and `SIGNING` all succeeding.
- Decompiled output confirmed `AntigravityHook.onApplicationCreate(this)` injected at the top of `Application.onCreate` in `classes2.dex`, the merged extension in `classes3.dex`, `cleartextTrafficPermitted="true"` verified via `aapt2 dump xmltree`, and APK signed as `CN=Morphe`.

## Getting the Real Antigravity APK

1. **Android Emulator with Play Store (`google_apis_playstore;x86_64`)**:
   - The Play Store system images are available directly via `sdkmanager` (SDK licenses already accepted; no Google account is required to download the system image).
   - Boot the emulator, sign in to the Play Store app inside the booted device with a Google account, and install Google Antigravity.
   - Pull the installed APK(s):
     ```bash
     adb shell pm path com.google.android.apps.antigravity
     adb pull <path-from-pm-path> ./antigravity.apk
     ```
2. **Physical Android Device**:
   - On a device that already has Google Antigravity installed, run the same `adb shell pm path com.google.android.apps.antigravity` and `adb pull` commands.
