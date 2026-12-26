import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  discoverClaudeDesktopConfigDir,
  getAccountStateDir,
  getAntigravityPatchDir,
  getBinDir,
  getClaudeStateDir,
  getConfigDir,
  getDataDir,
  getPlatform,
  isAndroid,
} from "../core/platform.mjs";
import {
  buildAdbArgs,
  detectDesktopBackends,
  detectSessionInfo,
  escapeAdbInputText,
  escapeAdbShellArg,
  isAndroidRuntime as isDesktopAndroid,
} from "../patches/host-desktop-mcp/backend.mjs";
import {
  buildDiagAdbArgs,
  isAndroidRuntime as isDiagAndroid,
} from "../patches/host-diag-mcp/backend.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("core/platform.mjs detects Android via platform, TERMUX_VERSION, Termux PREFIX, and ANDROID_ROOT/DATA without altering desktop OSes", () => {
  assert.equal(isAndroid({}, "android"), true);
  assert.equal(getPlatform({}, "android"), "android");
  assert.equal(isAndroid({ TERMUX_VERSION: "0.118.1" }, "linux"), true);
  assert.equal(getPlatform({ TERMUX_VERSION: "0.118.1" }, "linux"), "android");
  assert.equal(isAndroid({ PREFIX: "/data/data/com.termux/files/usr" }, "linux"), true);
  assert.equal(isAndroid({ ANDROID_ROOT: "/system", ANDROID_DATA: "/data" }, "linux"), true);

  assert.equal(isAndroid({}, "win32"), false);
  assert.equal(getPlatform({}, "win32"), "win32");
  assert.equal(isAndroid({}, "darwin"), false);
  assert.equal(getPlatform({}, "darwin"), false ? "android" : "darwin");
  assert.equal(isAndroid({}, "linux"), false);
});

test("host-desktop-mcp selects android-adb backend on Termux/Android env and builds USB/TCP adb args", () => {
  const termuxEnv = { TERMUX_VERSION: "0.118.1", ADB_SERIAL: "127.0.0.1:5555" };
  assert.equal(isDesktopAndroid(termuxEnv, "linux"), true);

  const session = detectSessionInfo(termuxEnv);
  assert.equal(session.platform, "android");
  assert.equal(session.sessionType, "android-adb");
  assert.equal(session.hasLocalDisplay, true);

  const backends = detectDesktopBackends(termuxEnv);
  assert.equal(backends.screenshot.name, "android-adb");
  assert.equal(backends.pointer.name, "android-adb");
  assert.equal(backends.keyboard.name, "android-adb");
  assert.equal(backends.clipboard.name, "android-adb");
  assert.equal(backends.launcher.name, "android-adb");

  assert.deepEqual(buildAdbArgs(termuxEnv, ["exec-out", "screencap", "-p"]), [
    "-s",
    "127.0.0.1:5555",
    "exec-out",
    "screencap",
    "-p",
  ]);
  assert.deepEqual(buildAdbArgs({}, ["shell", "wm", "size"]), ["shell", "wm", "size"]);
});

test("core/platform.mjs returns distinct, correct Android/Termux directories for every path helper", () => {
  const keys = [
    "TERMUX_VERSION",
    "PREFIX",
    "HOME",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_STATE_HOME",
    "AGENTIC_PATCHES_CONFIG_DIR",
    "AGENTIC_PATCHES_DATA_DIR",
    "AGY_PATCH_DIR",
    "AGY_STATE_DIR",
    "CLAUDE_ACCOUNT_STATE_DIR",
    "CLAUDE_STATE_DIR",
    "CLAUDE_DESKTOP_CONFIG_DIR",
  ];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const k of keys) delete process.env[k];
    process.env.TERMUX_VERSION = "0.118.1";
    process.env.HOME = "/data/data/com.termux/files/home";
    process.env.PREFIX = "/data/data/com.termux/files/usr";

    const cfg = getConfigDir();
    const data = getDataDir();
    const agyPatch = getAntigravityPatchDir();
    const acctState = getAccountStateDir();
    const bin = getBinDir();
    const claudeState = getClaudeStateDir();
    const claudeCfg = discoverClaudeDesktopConfigDir();

    assert.equal(cfg, path.join("/data/data/com.termux/files/home", ".config", "agentic-patches"));
    assert.equal(data, path.join("/data/data/com.termux/files/home", ".local", "share", "agentic-patches"));
    assert.equal(agyPatch, path.join("/data/data/com.termux/files/home", ".local", "share", "antigravity-patch"));
    assert.equal(acctState, path.join("/data/data/com.termux/files/home", ".local", "state", "agy-account"));
    assert.equal(bin, path.join("/data/data/com.termux/files/usr", "bin"));
    assert.equal(claudeState, path.join("/data/data/com.termux/files/home", ".local", "state", "claude-account"));
    assert.equal(claudeCfg, path.join("/data/data/com.termux/files/home", ".config", "Claude"));

    // Distinctness check: prevents copy-paste collapse across config/data/state/bin helpers.
    assert.equal(new Set([cfg, data, acctState, bin]).size, 4);
    assert.equal(new Set([cfg, data, agyPatch, acctState, bin, claudeState, claudeCfg]).size, 7);
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test("escapeAdbInputText and escapeAdbShellArg neutralize spaces and shell metacharacters", () => {
  assert.equal(escapeAdbInputText("hello world"), "hello%sworld");
  assert.equal(escapeAdbInputText("a&b;c|d$e"), "a\\&b\\;c\\|d\\$e");
  assert.equal(escapeAdbInputText("foo (bar) 'baz' \"qux\""), "foo%s\\(bar\\)%s\\'baz\\'%s\\\"qux\\\"");
  assert.equal(escapeAdbInputText("echo `id` > /tmp/x"), "echo%s\\`id\\`%s\\>%s/tmp/x");
  assert.equal(escapeAdbShellArg("hello world & $(id); it's"), "'hello world & $(id); it'\\''s'");
});

test("host-desktop-mcp and host-diag-mcp android backends handle binary PNG screencap and Android diag collectors", () => {
  const desktopSrc = fs.readFileSync(
    path.join(REPO_ROOT, "patches", "host-desktop-mcp", "backend.mjs"),
    "utf8"
  );
  assert.match(desktopSrc, /exec-out",\s*"screencap",\s*"-p"/);
  assert.match(desktopSrc, /encoding:\s*"buffer"/);
  assert.match(desktopSrc, /No shell command implementation/);

  const diagSrc = fs.readFileSync(
    path.join(REPO_ROOT, "patches", "host-diag-mcp", "backend.mjs"),
    "utf8"
  );
  assert.equal(isDiagAndroid({ TERMUX_VERSION: "0.118" }, "linux"), true);
  assert.deepEqual(buildDiagAdbArgs({ ADB_SERIAL: "localhost:5555" }, ["shell", "uptime"]), [
    "-s",
    "localhost:5555",
    "shell",
    "uptime",
  ]);
  assert.match(diagSrc, /getprop",\s*"ro\.product\.model"/);
  assert.match(diagSrc, /dumpsys",\s*"battery"/);
  assert.match(diagSrc, /DnsAddresses:/);
  assert.match(diagSrc, /logcat",\s*"-d",\s*"-v",\s*"time"/);
  assert.match(diagSrc, /service",\s*"list"/);
  assert.match(diagSrc, /cmd",\s*"notification",\s*"post"/);
});

test("personaMod.js, accountProxy.js, and antigravity/index.mjs handle Android cleanly without breaking desktop platforms", () => {
  const personaSrc = fs.readFileSync(
    path.join(REPO_ROOT, "patches", "antigravity", "personaMod.js"),
    "utf8"
  );
  assert.match(personaSrc, /function getAndroidConfigRootDir\(\)/);
  assert.match(personaSrc, /function getAndroidStickerManifestPath\(\)/);
  assert.match(personaSrc, /if \(isAndroidRuntime\(\)\)/);

  const proxySrc = fs.readFileSync(
    path.join(REPO_ROOT, "patches", "antigravity", "accountProxy.js"),
    "utf8"
  );
  assert.match(proxySrc, /process\.platform === "win32" \|\|\s*process\.platform === "android"/);

  const idxSrc = fs.readFileSync(
    path.join(REPO_ROOT, "patches", "antigravity", "index.mjs"),
    "utf8"
  );
  assert.match(idxSrc, /Electron app\.asar patching does not apply on Android/);
});
