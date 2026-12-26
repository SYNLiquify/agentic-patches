import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getMorpheConfigDir, getMorpheDataDir } from "../../core/platform.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_BUNDLE_DIR = path.join(here, "bundle");
const STATE_FILE = "morphe.state.json";
const DEFAULT_MPP_REL = path.join("patches", "build", "libs", "patches-1.0.0.mpp");

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(6).toString("hex")}`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    fs.renameSync(tmp, filePath);
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {}
  }
}

function pathsFor(opts = {}) {
  const dataDir = opts.dataDir ? path.resolve(opts.dataDir) : getMorpheDataDir();
  const configDir = opts.configDir ? path.resolve(opts.configDir) : getMorpheConfigDir();
  const bundleDir = opts.bundleDir ? path.resolve(opts.bundleDir) : DEFAULT_BUNDLE_DIR;
  const apkDir = opts.apkDir
    ? path.resolve(opts.apkDir)
    : process.env.MORPHE_APK_DIR
      ? path.resolve(process.env.MORPHE_APK_DIR)
      : path.join(dataDir, "apks");
  const outputDir = opts.outputDir ? path.resolve(opts.outputDir) : path.join(dataDir, "patched");
  const backupDir = opts.backupDir ? path.resolve(opts.backupDir) : path.join(dataDir, "backups");
  const statePath = opts.statePath ? path.resolve(opts.statePath) : path.join(dataDir, STATE_FILE);
  return { dataDir, configDir, bundleDir, apkDir, outputDir, backupDir, statePath };
}

/** Find the built .mpp artifact inside the bundle directory (or return the default path). */
export function resolveMppPath(bundleDir = DEFAULT_BUNDLE_DIR, explicitMppPath = null) {
  if (explicitMppPath) return path.resolve(explicitMppPath);
  const libsDir = path.join(bundleDir, "patches", "build", "libs");
  try {
    const candidates = fs
      .readdirSync(libsDir)
      .filter((name) => /^patches-.*\.mpp$/i.test(name) && !/-sources\.mpp$/i.test(name) && !/-javadoc\.mpp$/i.test(name))
      .sort()
      .reverse();
    if (candidates.length > 0) {
      return path.join(libsDir, candidates[0]);
    }
  } catch {}
  return path.join(bundleDir, DEFAULT_MPP_REL);
}

/** Resolve the Morphe CLI fat jar, honouring opts.cliJar and MORPHE_CLI_JAR env override. */
export function resolveMorpheCliJar(opts = {}) {
  const explicit = opts.cliJar || process.env.MORPHE_CLI_JAR;
  if (explicit) {
    const resolved = path.resolve(explicit);
    return {
      path: resolved,
      exists: fs.existsSync(resolved),
      source: opts.cliJar ? "option" : "env",
    };
  }
  const p = pathsFor(opts);
  const searchDirs = [p.dataDir, here];
  for (const dir of searchDirs) {
    try {
      const jars = fs
        .readdirSync(dir)
        .filter((name) => /^morphe-desktop-.*\.jar$/i.test(name))
        .sort()
        .reverse();
      if (jars.length > 0) {
        const found = path.join(dir, jars[0]);
        return { path: found, exists: true, source: dir === p.dataDir ? "dataDir" : "targetDir" };
      }
    } catch {}
  }
  return {
    path: null,
    exists: false,
    source: "not-found",
    searchedDirs: searchDirs,
  };
}

/** Resolve the Java executable used to invoke the Morphe CLI fat jar (requires JDK/JRE 21). */
export function resolveJavaBin(opts = {}) {
  if (opts.javaBin) return opts.javaBin;
  if (process.env.MORPHE_JAVA_BIN) return process.env.MORPHE_JAVA_BIN;
  const binName = process.platform === "win32" ? "java.exe" : "java";
  if (process.env.MORPHE_JAVA_HOME) {
    return path.join(process.env.MORPHE_JAVA_HOME, "bin", binName);
  }
  if (process.env.JAVA_HOME) {
    return path.join(process.env.JAVA_HOME, "bin", binName);
  }
  return binName;
}

function collectNewestMtimeMs(targetPath) {
  let newest = 0;
  let stat;
  try {
    stat = fs.statSync(targetPath);
  } catch {
    return 0;
  }
  if (stat.isFile()) return stat.mtimeMs;
  if (!stat.isDirectory()) return 0;
  for (const ent of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (ent.name === "build" || ent.name === ".gradle" || ent.name === ".kotlin") continue;
    const childNewest = collectNewestMtimeMs(path.join(targetPath, ent.name));
    if (childNewest > newest) newest = childNewest;
  }
  return newest;
}

/** Return true when the .mpp bundle is missing or older than any bundle source/build file. */
export function isBundleStale(bundleDir = DEFAULT_BUNDLE_DIR, mppPath = null) {
  const resolvedMpp = resolveMppPath(bundleDir, mppPath);
  if (!fs.existsSync(resolvedMpp)) return true;
  const mppMtime = fs.statSync(resolvedMpp).mtimeMs;
  const watched = [
    path.join(bundleDir, "settings.gradle.kts"),
    path.join(bundleDir, "build.gradle.kts"),
    path.join(bundleDir, "gradle.properties"),
    path.join(bundleDir, "gradle", "libs.versions.toml"),
    path.join(bundleDir, "patches", "build.gradle.kts"),
    path.join(bundleDir, "patches", "src"),
    path.join(bundleDir, "extensions", "proguard-rules.pro"),
    path.join(bundleDir, "extensions", "extension", "build.gradle.kts"),
    path.join(bundleDir, "extensions", "extension", "src"),
  ];
  for (const entry of watched) {
    if (collectNewestMtimeMs(entry) > mppMtime) return true;
  }
  return false;
}

/** Build the Morphe .mpp patch bundle using the repository's Gradle wrapper. */
export function buildMorpheBundle(opts = {}) {
  const bundleDir = opts.bundleDir ? path.resolve(opts.bundleDir) : DEFAULT_BUNDLE_DIR;
  const isWin = process.platform === "win32";
  const wrapperPath = path.join(bundleDir, isWin ? "gradlew.bat" : "gradlew");
  if (!fs.existsSync(wrapperPath)) {
    return {
      ok: false,
      exitCode: -1,
      stdout: "",
      stderr: `Gradle wrapper not found at ${wrapperPath}`,
      command: wrapperPath,
      mppPath: resolveMppPath(bundleDir, opts.mppPath),
    };
  }
  const runner = opts.spawnSyncImpl || spawnSync;
  const args = [":patches:build"];
  const env = { ...(opts.env || process.env) };
  if (!env.ANDROID_HOME && !env.ANDROID_SDK_ROOT) {
    const home = env.HOME || env.USERPROFILE || "";
    const sdkCandidates = isWin
      ? [path.join(env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Android", "Sdk")]
      : [path.join(home, "Android", "Sdk"), path.join(home, "Library", "Android", "sdk")];
    const detectedSdk = sdkCandidates.find((dir) => dir && fs.existsSync(dir));
    if (detectedSdk) env.ANDROID_HOME = detectedSdk;
  }
  const res = isWin
    ? runner(process.env.ComSpec || "cmd.exe", ["/c", wrapperPath, ...args], {
        cwd: bundleDir,
        encoding: "utf8",
        env,
      })
    : runner(wrapperPath, args, {
        cwd: bundleDir,
        encoding: "utf8",
        env,
      });

  const mppPath = resolveMppPath(bundleDir, opts.mppPath);
  return {
    ok: res.status === 0 && fs.existsSync(mppPath),
    exitCode: typeof res.status === "number" ? res.status : -1,
    stdout: String(res.stdout || ""),
    stderr: String(res.stderr || (res.error ? res.error.message : "")),
    command: `${wrapperPath} ${args.join(" ")}`,
    mppPath,
  };
}

/** Locate target .apk / .xapk files in the configured APK directory. */
export function findTargetApks(apkDir) {
  if (!apkDir || !fs.existsSync(apkDir)) return [];
  try {
    return fs
      .readdirSync(apkDir, { withFileTypes: true })
      .filter((ent) => ent.isFile())
      .map((ent) => ent.name)
      .filter((name) => {
        if (!/\.(apk|xapk)$/i.test(name)) return false;
        if (/\.morphe-patched\.(apk|xapk)$/i.test(name)) return false;
        if (/\.agentic-orig\.(apk|xapk)$/i.test(name)) return false;
        return true;
      })
      .sort()
      .map((name) => path.join(apkDir, name));
  } catch {
    return [];
  }
}

/** Construct the exact Morphe CLI patcher argv for `java`. */
export function buildMorphePatcherArgs({ cliJar, mppPath, outPath, resultJsonPath, apkPath }) {
  return [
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
  ];
}

function parsePatchResultJson(resultJsonPath) {
  const raw = readJson(resultJsonPath);
  if (!raw || typeof raw !== "object") return null;
  return {
    success: Boolean(raw.success),
    packageName: raw.packageName ?? null,
    packageVersion: raw.packageVersion ?? null,
    appliedPatches: Array.isArray(raw.appliedPatches) ? raw.appliedPatches : [],
    failedPatches: Array.isArray(raw.failedPatches) ? raw.failedPatches : [],
    stepResults: Array.isArray(raw.stepResults) ? raw.stepResults : [],
  };
}

/** Read-only status of the Morphe CLI jar, patch bundle, target APKs, and patched state. */
export function getMorpheStatus(opts = {}) {
  const p = pathsFor(opts);
  const cliJar = resolveMorpheCliJar(opts);
  const mppPath = resolveMppPath(p.bundleDir, opts.mppPath);
  const mppExists = fs.existsSync(mppPath);
  const bundleStale = isBundleStale(p.bundleDir, mppPath);
  const discoveredApks = findTargetApks(p.apkDir);
  const state = readJson(p.statePath);
  const patchedFiles = Array.isArray(state?.files)
    ? state.files.map((entry) => ({
        apkPath: entry.apkPath,
        outPath: entry.outPath,
        backupPath: entry.backupPath,
        resultJsonPath: entry.resultJsonPath,
        outExists: fs.existsSync(entry.outPath),
        backupExists: fs.existsSync(entry.backupPath),
        appliedPatches: entry.parsedResult?.appliedPatches || [],
        failedPatches: entry.parsedResult?.failedPatches || [],
      }))
    : [];

  return {
    patchMethod: "morphe-cli",
    dataDir: p.dataDir,
    configDir: p.configDir,
    bundleDir: p.bundleDir,
    apkDir: p.apkDir,
    outputDir: p.outputDir,
    backupDir: p.backupDir,
    statePath: p.statePath,
    cliJar,
    javaBin: resolveJavaBin(opts),
    mppPath,
    mppExists,
    bundleStale,
    discoveredApks,
    patchedCount: patchedFiles.filter((f) => f.outExists).length,
    patchedFiles,
    ready: cliJar.exists && discoveredApks.length > 0,
  };
}

/** Build the .mpp bundle if missing/stale and run the Morphe CLI patcher on discovered APKs. */
export function applyMorphePatches(opts = {}) {
  const p = pathsFor(opts);
  const cliJar = resolveMorpheCliJar(opts);
  let mppPath = resolveMppPath(p.bundleDir, opts.mppPath);

  let buildResult = null;
  if (!opts.skipBuild && isBundleStale(p.bundleDir, mppPath)) {
    buildResult = buildMorpheBundle({
      bundleDir: p.bundleDir,
      mppPath: opts.mppPath,
      spawnSyncImpl: opts.spawnSyncImpl,
      env: opts.env,
    });
    if (!buildResult.ok) {
      throw new Error(
        `Morphe bundle build failed (exit ${buildResult.exitCode}): ${buildResult.stderr || buildResult.stdout || "unknown error"}`
      );
    }
    mppPath = buildResult.mppPath;
  }

  if (!fs.existsSync(mppPath)) {
    throw new Error(`Morphe patch bundle not found at ${mppPath}`);
  }
  if (!cliJar.exists || !cliJar.path) {
    throw new Error(
      `Morphe CLI jar (morphe-desktop-*.jar) not found. Set MORPHE_CLI_JAR or place it in ${p.dataDir}`
    );
  }

  const discoveredApks = Array.isArray(opts.apks)
    ? opts.apks.map((apk) => path.resolve(apk))
    : findTargetApks(p.apkDir);

  if (discoveredApks.length === 0) {
    return {
      applied: false,
      reason: `No target .apk or .xapk files found in ${p.apkDir}`,
      cliJar: cliJar.path,
      mppPath,
      apkDir: p.apkDir,
      discoveredApks: [],
      build: buildResult,
      files: [],
    };
  }

  fs.mkdirSync(p.outputDir, { recursive: true });
  fs.mkdirSync(p.backupDir, { recursive: true });

  const javaBin = resolveJavaBin(opts);
  const runner = opts.spawnSyncImpl || spawnSync;
  const fileResults = [];
  const stateEntries = [];

  for (const apkPath of discoveredApks) {
    const ext = path.extname(apkPath);
    const stem = path.basename(apkPath, ext);
    const backupPath = path.join(p.backupDir, path.basename(apkPath));
    const outPath = path.join(p.outputDir, `${stem}.morphe-patched${ext}`);
    const resultJsonPath = path.join(p.outputDir, `${stem}.patch-result.json`);

    if (!fs.existsSync(backupPath)) {
      fs.copyFileSync(apkPath, backupPath);
    }
    const originalSha256 = sha256File(backupPath);

    const args = buildMorphePatcherArgs({
      cliJar: cliJar.path,
      mppPath,
      outPath,
      resultJsonPath,
      apkPath,
    });

    const res = runner(javaBin, args, {
      cwd: p.dataDir,
      encoding: "utf8",
      env: opts.env || process.env,
    });

    const exitCode = typeof res.status === "number" ? res.status : -1;
    const stdout = String(res.stdout || "");
    const stderr = String(res.stderr || (res.error ? res.error.message : ""));
    const parsedResult = parsePatchResultJson(resultJsonPath);
    const ok = exitCode === 0 && (parsedResult ? parsedResult.success : fs.existsSync(outPath));

    const record = {
      apkPath,
      backupPath,
      outPath,
      resultJsonPath,
      originalSha256,
      exitCode,
      stdout,
      stderr,
      ok,
      parsedResult,
      appliedPatches: parsedResult?.appliedPatches || [],
      failedPatches: parsedResult?.failedPatches || [],
      stepResults: parsedResult?.stepResults || [],
      argv: [javaBin, ...args],
    };
    fileResults.push(record);

    if (ok) {
      stateEntries.push({
        apkPath,
        backupPath,
        outPath,
        resultJsonPath,
        originalSha256,
        patchedAt: new Date().toISOString(),
        parsedResult,
      });
    }
  }

  if (stateEntries.length > 0) {
    writeJsonAtomic(p.statePath, {
      version: 1,
      patchMethod: "morphe-cli",
      cliJar: cliJar.path,
      mppPath,
      files: stateEntries,
    });
  }

  return {
    applied: fileResults.every((f) => f.ok),
    cliJar: cliJar.path,
    javaBin,
    mppPath,
    apkDir: p.apkDir,
    outputDir: p.outputDir,
    statePath: p.statePath,
    discoveredApks,
    build: buildResult,
    files: fileResults,
  };
}

/** Delete patched APK outputs and restore original APKs from backup. */
export function restoreMorphePatches(opts = {}) {
  const p = pathsFor(opts);
  const state = readJson(p.statePath);
  if (!state || !Array.isArray(state.files) || state.files.length === 0) {
    return {
      restored: false,
      reason: "No managed Morphe patch state found",
      statePath: p.statePath,
      restoredFiles: [],
    };
  }

  const restoredFiles = [];
  for (const entry of state.files) {
    let deletedOutput = false;
    let deletedResultJson = false;
    let restoredOriginal = false;

    if (entry.outPath && fs.existsSync(entry.outPath)) {
      fs.unlinkSync(entry.outPath);
      deletedOutput = true;
    }
    if (entry.resultJsonPath && fs.existsSync(entry.resultJsonPath)) {
      fs.unlinkSync(entry.resultJsonPath);
      deletedResultJson = true;
    }
    if (entry.backupPath && fs.existsSync(entry.backupPath)) {
      fs.mkdirSync(path.dirname(entry.apkPath), { recursive: true });
      fs.copyFileSync(entry.backupPath, entry.apkPath);
      fs.unlinkSync(entry.backupPath);
      restoredOriginal = true;
    }

    restoredFiles.push({
      apkPath: entry.apkPath,
      outPath: entry.outPath,
      deletedOutput,
      deletedResultJson,
      restoredOriginal,
    });
  }

  try {
    fs.unlinkSync(p.statePath);
  } catch {}

  return {
    restored: true,
    statePath: p.statePath,
    restoredFiles,
  };
}
