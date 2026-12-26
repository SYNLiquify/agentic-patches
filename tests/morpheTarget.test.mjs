import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  applyMorphePatches,
  buildMorphePatcherArgs,
  DEFAULT_BUNDLE_DIR,
  findTargetApks,
  getMorpheStatus,
  resolveMorpheCliJar,
  restoreMorphePatches,
} from "../patches/morphe/index.mjs";

const CLI_PATH = path.resolve("bin/agentic-patches.mjs");
const PKG_PATH = path.resolve("package.json");
const BUNDLE_DIR = path.resolve("patches/morphe/bundle");

function extractFunctionSource(source, name) {
  const start = source.indexOf(`async function ${name}(`);
  assert.notEqual(start, -1, `Expected function ${name} in bin/agentic-patches.mjs`);
  const next = source.indexOf("\nasync function ", start + 1);
  return next === -1 ? source.slice(start) : source.slice(start, next);
}

test("CLI wires --morphe-only in cmdStatus, cmdApply, cmdRestore with mutual-exclusion guard", () => {
  const cli = fs.readFileSync(CLI_PATH, "utf8");

  const statusSrc = extractFunctionSource(cli, "cmdStatus");
  const applySrc = extractFunctionSource(cli, "cmdApply");
  const restoreSrc = extractFunctionSource(cli, "cmdRestore");

  assert.match(statusSrc, /--morphe-only/);
  assert.match(applySrc, /--morphe-only/);
  assert.match(restoreSrc, /--morphe-only/);

  // Mutual-exclusion guard includes morpheOnly alongside the other --*-only flags.
  assert.match(
    applySrc,
    /\[\s*agyOnly,\s*claudeOnly,\s*opencodeOnly,\s*morpheOnly\s*\]\.filter\(Boolean\)\.length\s*>\s*1/
  );
  assert.match(
    restoreSrc,
    /\[\s*agyOnly,\s*claudeOnly,\s*opencodeOnly,\s*morpheOnly\s*\]\.filter\(Boolean\)\.length\s*>\s*1/
  );
});

test("buildMorphePatcherArgs produces the exact Morphe CLI argv shape", () => {
  const args = buildMorphePatcherArgs({
    cliJar: "/opt/morphe/morphe-desktop-2.8.0-all.jar",
    mppPath: "/repo/patches-1.0.0.mpp",
    outPath: "/data/patched/app.morphe-patched.apk",
    resultJsonPath: "/data/patched/app.patch-result.json",
    apkPath: "/data/apks/app.apk",
  });

  assert.deepEqual(args, [
    "-jar",
    "/opt/morphe/morphe-desktop-2.8.0-all.jar",
    "patch",
    "-p",
    "/repo/patches-1.0.0.mpp",
    "--validate",
    "-o",
    "/data/patched/app.morphe-patched.apk",
    "-r",
    "/data/patched/app.patch-result.json",
    "/data/apks/app.apk",
  ]);
});

test("Morphe bundle source files exist with expected classes, patches, and compatibility package", () => {
  const antigravityPatchPath = path.join(
    BUNDLE_DIR,
    "patches/src/main/kotlin/app/agentic/patches/antigravity/AntigravityPatch.kt"
  );
  const constantsPath = path.join(
    BUNDLE_DIR,
    "patches/src/main/kotlin/app/agentic/patches/shared/Constants.kt"
  );
  const hookJavaPath = path.join(
    BUNDLE_DIR,
    "extensions/extension/src/main/java/app/agentic/extension/antigravity/AntigravityHook.java"
  );
  const wrapperJarPath = path.join(BUNDLE_DIR, "gradle/wrapper/gradle-wrapper.jar");

  assert.equal(fs.existsSync(antigravityPatchPath), true, "AntigravityPatch.kt must exist");
  assert.equal(fs.existsSync(constantsPath), true, "Constants.kt must exist");
  assert.equal(fs.existsSync(hookJavaPath), true, "AntigravityHook.java must exist");
  assert.equal(fs.existsSync(wrapperJarPath), true, "gradle-wrapper.jar must exist");
  assert.equal(fs.existsSync(path.join(BUNDLE_DIR, "gradlew")), true, "gradlew must exist");
  assert.equal(fs.existsSync(path.join(BUNDLE_DIR, "gradlew.bat")), true, "gradlew.bat must exist");

  const patchKt = fs.readFileSync(antigravityPatchPath, "utf8");
  const constantsKt = fs.readFileSync(constantsPath, "utf8");
  const hookJava = fs.readFileSync(hookJavaPath, "utf8");

  assert.match(constantsKt, /object Constants/);
  assert.match(constantsKt, /COMPATIBILITY_ANTIGRAVITY/);
  assert.match(constantsKt, /COMPATIBILITY_ANTIGRAVITY_EXPERIMENTAL/);
  assert.match(constantsKt, /packageName\s*=\s*"com\.google\.android\.apps\.antigravity"/);

  assert.match(patchKt, /object AnyApplicationOnCreateFingerprint\s*:\s*Fingerprint/);
  assert.match(patchKt, /superclass\s*=\s*"Landroid\/app\/Application;"/);
  assert.match(patchKt, /object AntigravityApplicationOnCreateFingerprint\s*:\s*Fingerprint/);
  assert.match(patchKt, /val antigravityOverrideCertPinningPatch/);
  assert.match(patchKt, /val antigravityLifecycleHookPatch/);
  assert.match(patchKt, /val antigravityLifecycleHookStrictPatch/);
  assert.match(patchKt, /block\.setAttribute\("cleartextTrafficPermitted",\s*"true"\)/);

  assert.match(hookJava, /public final class AntigravityHook/);
  assert.match(hookJava, /onApplicationCreate\(Application app\)/);
});

test("package.json has zero third-party npm dependencies", () => {
  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.optionalDependencies, undefined);
});

test("applyMorphePatches and restoreMorphePatches round-trip cleanly with mocked CLI runner", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "morphe-target-test-"));
  try {
    const dataDir = path.join(root, "data");
    const apkDir = path.join(dataDir, "apks");
    const cliJar = path.join(dataDir, "morphe-desktop-2.8.0-all.jar");
    const fakeMpp = path.join(root, "patches-1.0.0.mpp");
    const apkPath = path.join(apkDir, "antigravity.apk");

    fs.mkdirSync(apkDir, { recursive: true });
    fs.writeFileSync(cliJar, "FAKE_JAR");
    fs.writeFileSync(fakeMpp, "FAKE_MPP");
    fs.writeFileSync(apkPath, "ORIGINAL_APK_BYTES");

    assert.equal(resolveMorpheCliJar({ dataDir }).path, cliJar);
    assert.deepEqual(findTargetApks(apkDir), [apkPath]);

    const invocations = [];
    const mockSpawn = (cmd, args) => {
      invocations.push({ cmd, args });
      const outIdx = args.indexOf("-o");
      const resIdx = args.indexOf("-r");
      fs.writeFileSync(args[outIdx + 1], "PATCHED_APK_BYTES");
      fs.writeFileSync(
        args[resIdx + 1],
        JSON.stringify({
          success: true,
          packageName: "com.google.android.apps.antigravity",
          packageVersion: "2026.11.03.1014295909",
          appliedPatches: ["Override certificate pinning", "Antigravity lifecycle probe hook"],
          failedPatches: [],
          stepResults: [
            { step: "PATCHING", success: true },
            { step: "REBUILDING", success: true },
            { step: "SIGNING", success: true },
          ],
        })
      );
      return { status: 0, stdout: "Patched OK", stderr: "" };
    };

    const applied = applyMorphePatches({
      dataDir,
      apkDir,
      bundleDir: DEFAULT_BUNDLE_DIR,
      mppPath: fakeMpp,
      skipBuild: true,
      javaBin: process.platform === "win32" ? "java.exe" : "java",
      spawnSyncImpl: mockSpawn,
    });

    assert.equal(applied.applied, true);
    assert.equal(invocations.length, 1);
    assert.equal(invocations[0].args[2], "patch");
    assert.equal(invocations[0].args[3], "-p");
    assert.equal(invocations[0].args[4], fakeMpp);
    assert.equal(invocations[0].args[5], "--validate");
    assert.equal(applied.files.length, 1);
    assert.deepEqual(applied.files[0].appliedPatches, [
      "Override certificate pinning",
      "Antigravity lifecycle probe hook",
    ]);
    assert.equal(applied.files[0].stepResults.length, 3);

    const status = getMorpheStatus({ dataDir, apkDir, mppPath: fakeMpp });
    assert.equal(status.patchedCount, 1);

    // Simulate the original APK being overwritten or removed before restore.
    fs.writeFileSync(apkPath, "MODIFIED_BYTES");
    const restored = restoreMorphePatches({ dataDir, apkDir });
    assert.equal(restored.restored, true);
    assert.equal(fs.existsSync(applied.files[0].outPath), false);
    assert.equal(fs.existsSync(applied.files[0].resultJsonPath), false);
    assert.equal(fs.readFileSync(apkPath, "utf8"), "ORIGINAL_APK_BYTES");
    assert.equal(getMorpheStatus({ dataDir, apkDir, mppPath: fakeMpp }).patchedCount, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
