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
> - **Root Mount mode:** Bind-mounts the patched APK over `/data/app/.../base.apk`, preserving the original Google signature and Play Services compatibility on rooted devices.
>   - **Reboot persistence requires a root management framework** (**Magisk**, **KernelSU**, or **APatch** module). A live-session bind-mount (`mount -o bind`) works with plain `adb root` (verified on this box: `mount -o bind` returned exit `0`), but it does **not** survive a reboot without Magisk / KernelSU / APatch.
>   - On a `google_apis_playstore` (user build) emulator image, `adb root` is refused, so **Standard mode** is forced there.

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
- **Running the Morphe CLI fat jar (`morphe-desktop-2.8.0-all.jar`, third-party release artifact, 51,848,403 bytes — not committed to this repository):** Compiled for **Java 21** (class file version 65), Picocli entrypoint `app.morphe.MorpheLauncherKt`. On hosts where `JAVA_HOME` is JDK 17, `patches/morphe/index.mjs` checks the resolved Java version and refuses to run with `< 21` (reporting a clear error instead of a raw `UnsupportedClassVersionError`). Point `MORPHE_JAVA_HOME` or `MORPHE_JAVA_BIN` at a Java 21 runtime (for example, a portable Temurin 21 JRE such as `jre21/jdk-21.0.13.1+2-jre/bin/java.exe`).
- Download the third-party CLI jar from:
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

### VERIFIED-ON-THIS-BOX (Probe APK End-to-End Evidence)

Verified locally on this host against a probe APK (`package com.google.android.apps.antigravity`, `versionName 2026.11.03.1014295909`) using the third-party `morphe-desktop-2.8.0-all.jar` (`51,848,403` bytes, external release artifact — not committed to this repository) on Temurin 21:
- **Patcher run:** Repo bundle patched in `0.9s` (and `1.9s` cold run) with `--validate` passing and `PATCHING`, `REBUILDING`, and `SIGNING` all succeeding; signed as `CN=Morphe`.
- **Installed patched APK size:** `12,689` bytes (repacked from `12,770` bytes input probe APK).
- **DEX layout (3 DEX files):** `classes.dex` (`1264 B`), `classes2.dex` (`884 B`, confirmed `AntigravityHook.onApplicationCreate(this)` injected at the top of `Application.onCreate`), and `classes3.dex` (`8692 B`, merged `extensions/extension.mpe` DEX).
- **Resource verification:** `aapt2 dump xmltree` confirmed `networkSecurityConfig=@0x7f020000` with `<base-config cleartextTrafficPermitted="true">` and `<certificates src="user" overridePins="true">` in both `<base-config>` and `<debug-overrides>`.
- **Runtime hook logcat line:** `AgenticAntigravity: Hook active in package=com.google.android.apps.antigravity`
- **CLI round-trip:** `status`, `apply`, and `restore` all exited `0`, and `restore` preserved the original APK byte-for-byte with identical SHA-256 before and after (`E71D07B6F23D3E490126C15CEB2E677086C208B38CC20846DF3B12C26DDE4312`).
- **Live bind-mount test:** `mount -o bind` over `/data/app/.../base.apk` under `adb root` returned exit `0` (session-only; requires Magisk/KernelSU/APatch for reboot persistence).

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
