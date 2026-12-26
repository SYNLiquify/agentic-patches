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
  isBundleStale,
  MIN_MORPHE_CLI_JAVA_MAJOR,
  parseJavaMajorVersion,
  resolveJavaBin,
  resolveMorpheCliJar,
  restoreMorphePatches,
} from "../patches/morphe/index.mjs";

const CLI_PATH = path.resolve("bin/agentic-patches.mjs");
const PKG_PATH = path.resolve("package.json");
const MORPHE_INDEX_PATH = path.resolve("patches/morphe/index.mjs");
const BUNDLE_DIR = path.resolve("patches/morphe/bundle");

function extractFunctionSource(source, name) {
  const start = source.indexOf(`async function ${name}(`);
  assert.notEqual(start, -1, `Expected function ${name} in bin/agentic-patches.mjs`);
  const next = source.indexOf("\nasync function ", start + 1);
  return next === -1 ? source.slice(start) : source.slice(start, next);
}

test("patches/morphe/index.mjs exists, exports required target functions, and uses only node: or relative imports", () => {
  assert.equal(fs.existsSync(MORPHE_INDEX_PATH), true, "patches/morphe/index.mjs must exist");
  const src = fs.readFileSync(MORPHE_INDEX_PATH, "utf8");

  assert.equal(typeof applyMorphePatches, "function");
  assert.equal(typeof getMorpheStatus, "function");
  assert.equal(typeof restoreMorphePatches, "function");
  assert.match(src, /export\s+function\s+applyMorphePatches\b/);
  assert.match(src, /export\s+function\s+getMorpheStatus\b/);
  assert.match(src, /export\s+function\s+restoreMorphePatches\b/);

  const importMatches = [...src.matchAll(/\bfrom\s+["']([^"']+)["']/g)];
  assert.ok(importMatches.length > 0, "Expected module imports in patches/morphe/index.mjs");
  for (const [, specifier] of importMatches) {
    assert.ok(
      specifier.startsWith("node:") || specifier.startsWith("./") || specifier.startsWith("../"),
      `Disallowed bare third-party import in patches/morphe/index.mjs: ${specifier}`
    );
  }

  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.optionalDependencies, undefined);
});

test("CLI wires --morphe-only in cmdStatus, cmdApply, cmdRestore with mutual-exclusion guard and target calls", () => {
  const cli = fs.readFileSync(CLI_PATH, "utf8");
  assert.match(cli, /from\s+["']\.\.\/patches\/morphe\/index\.mjs["']/);

  const statusSrc = extractFunctionSource(cli, "cmdStatus");
  const applySrc = extractFunctionSource(cli, "cmdApply");
  const restoreSrc = extractFunctionSource(cli, "cmdRestore");

  assert.match(statusSrc, /--morphe-only/);
  assert.match(statusSrc, /getMorpheStatus\(/);

  assert.match(applySrc, /--morphe-only/);
  assert.match(applySrc, /applyMorphePatches\(/);
  assert.match(applySrc, /entry\.applied\s*===\s*false\s*&&\s*!entry\.skipped/);
  assert.match(applySrc, /return\s+hasFailure\s*\?\s*1\s*:\s*0/);

  assert.match(restoreSrc, /--morphe-only/);
  assert.match(restoreSrc, /restoreMorphePatches\(/);

  // Mutual-exclusion guard must include all four --*-only flags.
  assert.match(
    applySrc,
    /\[\s*agyOnly,\s*claudeOnly,\s*opencodeOnly,\s*morpheOnly\s*\]\.filter\(Boolean\)\.length\s*>\s*1/
  );
  assert.match(
    restoreSrc,
    /\[\s*agyOnly,\s*claudeOnly,\s*opencodeOnly,\s*morpheOnly\s*\]\.filter\(Boolean\)\.length\s*>\s*1/
  );
});

test("buildMorphePatcherArgs produces the exact full argv including leading -jar and CLI jar", () => {
  const cliJar = "/opt/morphe/morphe-desktop-2.8.0-all.jar";
  const mppPath = "/repo/patches-1.0.0.mpp";
  const outPath = "/data/patched/app.morphe-patched.apk";
  const resultJsonPath = "/data/patched/app.patch-result.json";
  const apkPath = "/data/apks/app.apk";

  const args = buildMorphePatcherArgs({
    cliJar,
    mppPath,
    outPath,
    resultJsonPath,
    apkPath,
  });

  assert.deepEqual(args, [
    "-jar",
    cliJar,
    "patch",
    "-p",
    mppPath,
    "--validate",
    "-o",
    outPath,
    "-r",
    resultJsonPath,
    apkPath,
  ]);
});

test("resolveJavaBin enforces Java 21+ and reports actionable error on JDK 17", () => {
  const src = fs.readFileSync(MORPHE_INDEX_PATH, "utf8");
  assert.equal(MIN_MORPHE_CLI_JAVA_MAJOR, 21);
  assert.match(src, /MIN_MORPHE_CLI_JAVA_MAJOR\s*=\s*21/);
  assert.match(src, /entry\.majorVersion\s*>=\s*MIN_MORPHE_CLI_JAVA_MAJOR/);
  assert.match(src, /class file version 65/);

  assert.equal(parseJavaMajorVersion('openjdk version "21.0.13" 2026-04-21'), 21);
  assert.equal(parseJavaMajorVersion('openjdk version "17.0.21" 2026-01-20'), 17);
  assert.equal(parseJavaMajorVersion('java version "1.8.0_513"'), 8);
  assert.equal(parseJavaMajorVersion('JAVA_VERSION="21.0.13"'), 21);

  const mockJdk17 = () => ({
    status: 0,
    stdout: "",
    stderr: 'openjdk version "17.0.21" 2026-01-20\nOpenJDK Runtime Environment Temurin-17.0.21',
  });
  const jdk17Res = resolveJavaBin({
    javaBin: "/opt/jdk-17/bin/java",
    skipCommonScan: true,
    spawnSyncImpl: mockJdk17,
  });
  assert.equal(jdk17Res.ok, false);
  assert.equal(jdk17Res.majorVersion, 17);
  assert.match(jdk17Res.error, /Java 21\+/);
  assert.match(jdk17Res.error, /class file version 65/);
  assert.match(jdk17Res.error, /MORPHE_JAVA_HOME/);
  assert.match(jdk17Res.error, /MORPHE_JAVA_BIN/);

  assert.throws(
    () =>
      resolveJavaBin({
        javaBin: "/opt/jdk-17/bin/java",
        skipCommonScan: true,
        requireJava21: true,
        spawnSyncImpl: mockJdk17,
      }),
    /Java 21\+/
  );

  // When both JDK 17 (JAVA_HOME) and JDK 21 (MORPHE_JAVA_BIN) are present, prefer Java 21+.
  const mockMixed = (cmd) => {
    if (String(cmd).includes("21")) {
      return { status: 0, stdout: "", stderr: 'openjdk version "21.0.13" 2026-04-21' };
    }
    return { status: 0, stdout: "", stderr: 'openjdk version "17.0.21" 2026-01-20' };
  };
  const mixedRes = resolveJavaBin({
    env: {
      JAVA_HOME: "/opt/jdk-17",
      MORPHE_JAVA_BIN: "/opt/jdk-21/bin/java",
    },
    skipCommonScan: true,
    spawnSyncImpl: mockMixed,
  });
  assert.equal(mixedRes.ok, true);
  assert.equal(mixedRes.majorVersion, 21);
  assert.equal(mixedRes.path, "/opt/jdk-21/bin/java");
});

test("isBundleStale compares .mpp mtime against real bundle source paths", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "morphe-stale-test-"));
  try {
    const mppPath = path.join(root, "patches-1.0.0.mpp");
    // Missing .mpp is always stale.
    assert.equal(isBundleStale(DEFAULT_BUNDLE_DIR, mppPath), true);

    // .mpp timestamped in the future relative to real bundle sources is fresh.
    fs.writeFileSync(mppPath, "MPP");
    const future = new Date(Date.now() + 60_000);
    fs.utimesSync(mppPath, future, future);
    assert.equal(isBundleStale(DEFAULT_BUNDLE_DIR, mppPath), false);

    // .mpp timestamped older than the real bundle sources is stale.
    const past = new Date(1_000_000);
    fs.utimesSync(mppPath, past, past);
    assert.equal(isBundleStale(DEFAULT_BUNDLE_DIR, mppPath), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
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

test("applyMorphePatches and restoreMorphePatches enforce Java 21, pass full argv, unlink output, and restore backup", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "morphe-target-test-"));
  try {
    const dataDir = path.join(root, "data");
    const apkDir = path.join(dataDir, "apks");
    const cliJar = path.join(dataDir, "morphe-desktop-2.8.0-all.jar");
    const fakeMpp = path.join(root, "patches-1.0.0.mpp");
    const apkPath = path.join(apkDir, "antigravity.apk");
    const fakeJava = process.platform === "win32" ? "C:\\jdk-21\\bin\\java.exe" : "/opt/jdk-21/bin/java";

    fs.mkdirSync(apkDir, { recursive: true });
    fs.writeFileSync(cliJar, "FAKE_JAR");
    fs.writeFileSync(fakeMpp, "FAKE_MPP");
    fs.writeFileSync(apkPath, "ORIGINAL_APK_BYTES");

    assert.equal(resolveMorpheCliJar({ dataDir }).path, cliJar);
    assert.deepEqual(findTargetApks(apkDir), [apkPath]);

    // First verify applyMorphePatches returns a structured Java 21+ error (without throwing unhandled or running the patcher).
    const jdk17Apply = applyMorphePatches({
      dataDir,
      apkDir,
      bundleDir: DEFAULT_BUNDLE_DIR,
      mppPath: fakeMpp,
      skipBuild: true,
      javaBin: fakeJava,
      spawnSyncImpl: () => ({ status: 0, stdout: "", stderr: 'openjdk version "17.0.21"' }),
    });
    assert.equal(jdk17Apply.applied, false);
    assert.match(jdk17Apply.error, /Java 21\+/);
    assert.match(jdk17Apply.error, /class file version 65/);

    // Verify missing .mpp returns structured error naming build scripts & JDK 17+.
    const missingMpp = applyMorphePatches({
      dataDir,
      apkDir,
      bundleDir: DEFAULT_BUNDLE_DIR,
      mppPath: path.join(root, "missing.mpp"),
      skipBuild: true,
    });
    assert.equal(missingMpp.applied, false);
    assert.match(missingMpp.error, /build-morphe-patches\.ps1/);
    assert.match(missingMpp.error, /JDK 17\+/);

    // Verify empty APK directory reports searchedDirs clearly.
    const emptyApkDir = path.join(root, "empty-apks");
    fs.mkdirSync(emptyApkDir, { recursive: true });
    const noApks = applyMorphePatches({
      dataDir,
      apkDir: emptyApkDir,
      bundleDir: DEFAULT_BUNDLE_DIR,
      mppPath: fakeMpp,
      skipBuild: true,
    });
    assert.equal(noApks.applied, false);
    assert.deepEqual(noApks.searchedDirs, [emptyApkDir]);
    assert.match(noApks.reason, /searched directories/);

    const patchInvocations = [];
    const mockSpawn = (cmd, args) => {
      if (args.length === 1 && args[0] === "-version") {
        return { status: 0, stdout: "", stderr: 'openjdk version "21.0.13" 2026-04-21' };
      }
      patchInvocations.push({ cmd, args });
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
      javaBin: fakeJava,
      spawnSyncImpl: mockSpawn,
    });

    assert.equal(applied.applied, true);
    assert.equal(patchInvocations.length, 1);
    const expectedOut = path.join(dataDir, "patched", "antigravity.morphe-patched.apk");
    const expectedJson = path.join(dataDir, "patched", "antigravity.patch-result.json");
    assert.deepEqual(patchInvocations[0].args, [
      "-jar",
      cliJar,
      "patch",
      "-p",
      fakeMpp,
      "--validate",
      "-o",
      expectedOut,
      "-r",
      expectedJson,
      apkPath,
    ]);
    assert.equal(applied.files.length, 1);
    assert.deepEqual(applied.files[0].appliedPatches, [
      "Override certificate pinning",
      "Antigravity lifecycle probe hook",
    ]);
    assert.equal(applied.files[0].stepResults.length, 3);

    const status = getMorpheStatus({
      dataDir,
      apkDir,
      mppPath: fakeMpp,
      javaBin: fakeJava,
      spawnSyncImpl: mockSpawn,
    });
    assert.equal(status.patchedCount, 1);
    assert.equal(status.javaMajorVersion, 21);
    assert.equal(status.java.ok, true);

    // Overwrite original APK to verify restore unlinks patched output AND restores backup bytes.
    fs.writeFileSync(apkPath, "CORRUPTED_OR_OVERWRITTEN");
    const restored = restoreMorphePatches({ dataDir, apkDir });
    assert.equal(restored.restored, true);
    assert.equal(restored.restoredFiles[0].deletedOutput, true);
    assert.equal(restored.restoredFiles[0].deletedResultJson, true);
    assert.equal(restored.restoredFiles[0].restoredOriginal, true);
    assert.equal(fs.existsSync(expectedOut), false);
    assert.equal(fs.existsSync(expectedJson), false);
    assert.equal(fs.readFileSync(apkPath, "utf8"), "ORIGINAL_APK_BYTES");
    assert.equal(
      getMorpheStatus({ dataDir, apkDir, mppPath: fakeMpp, javaBin: fakeJava, spawnSyncImpl: mockSpawn }).patchedCount,
      0
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
