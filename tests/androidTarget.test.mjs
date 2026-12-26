import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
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
  HostDesktopBackend,
  buildAdbArgs,
  detectDesktopBackends,
  detectSessionInfo,
  escapeAdbInputText,
  escapeAdbShellArg,
  isAndroidRuntime as isDesktopAndroid,
  resolveAndroidKeycode,
  scaleAndroidCoordinates,
  splitAdbInputSegments,
} from "../patches/host-desktop-mcp/backend.mjs";
import {
  buildDiagAdbArgs,
  collectAntigravityDiag,
  collectLogsDiag,
  collectNetworkDiag,
  collectServicesDiag,
  collectSystemHealth,
  isAndroidRuntime as isDiagAndroid,
  notifyControlRequest,
  promptControlConsent,
} from "../patches/host-diag-mcp/backend.mjs";
import { HOST_DESKTOP_TOOLS, handleRpcMessage } from "../patches/host-desktop-mcp/server.mjs";
import { installHostDiagBridgeService } from "../patches/host-diag-mcp/index.mjs";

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
  assert.equal(escapeAdbInputText("100% a:b,c? *~#!"), "100\\%s".slice(0, 5) + "%sa\\:b\\,c\\?%s\\*\\~\\#\\!");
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

  const remoteMcpSrc = fs.readFileSync(
    path.join(REPO_ROOT, "patches", "antigravity", "remoteMcpServer.js"),
    "utf8"
  );
  assert.match(remoteMcpSrc, /path\.join\(process\.env\.PREFIX,\s*"bin",\s*"bash"\)/);
});

function makeFakePng(width, height) {
  const buf = Buffer.alloc(24);
  buf[0] = 0x89;
  buf[1] = 0x50;
  buf[2] = 0x4e;
  buf[3] = 0x47;
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

test("android-adb coordinate scaling maps screencap pixels to runtime wm size dimensions", async () => {
  assert.deepEqual(
    scaleAndroidCoordinates(360, 800, { width: 720, height: 1600 }, { width: 1080, height: 2400 }),
    { x: 540, y: 1200, scaled: true }
  );
  assert.deepEqual(
    scaleAndroidCoordinates(540, 1200, { width: 1080, height: 2400 }, { width: 1080, height: 2400 }),
    { x: 540, y: 1200, scaled: false }
  );

  const calls = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-android-scale-"));
  const fakeExec = async (bin, args) => {
    calls.push([bin, ...args]);
    const joined = args.join(" ");
    if (joined.includes("exec-out screencap -p")) {
      return { stdout: makeFakePng(720, 1600), stderr: "" };
    }
    if (joined.includes("shell wm size")) {
      return { stdout: "Physical size: 1080x2400\n", stderr: "" };
    }
    if (joined.includes("shell wm density")) {
      return { stdout: "Physical density: 420\n", stderr: "" };
    }
    return { stdout: "", stderr: "" };
  };

  try {
    const backend = new HostDesktopBackend({
      env: { TERMUX_VERSION: "0.118.1", ADB_SERIAL: "emulator-5554" },
      screenshotDir: tmpDir,
      execFile: fakeExec,
    });
    const shot = await backend.screenshot({ includeImage: false });
    assert.equal(shot.meta.width, 720);
    assert.equal(shot.meta.height, 1600);

    const tapRes = await backend.click({ x: 360, y: 800 });
    assert.equal(tapRes.scaled, true);
    assert.equal(tapRes.x, 540);
    assert.equal(tapRes.y, 1200);
    assert.deepEqual(calls.at(-1).slice(1), ["-s", "emulator-5554", "shell", "input", "tap", "540", "1200"]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("android-adb touch gestures emit exact adb commands (tap, double-tap, long-press, drag, scroll Y-axis, multi-touch rejection)", async () => {
  const calls = [];
  const fakeExec = async (bin, args) => {
    calls.push(args.join(" "));
    if (args.includes("wm") && args.includes("size")) {
      return { stdout: "Physical size: 720x1600\n", stderr: "" };
    }
    if (args.includes("wm") && args.includes("density")) {
      return { stdout: "Physical density: 320\n", stderr: "" };
    }
    return { stdout: "", stderr: "" };
  };

  const backend = new HostDesktopBackend({
    env: { TERMUX_VERSION: "0.118.1", ADB_SERIAL: "emulator-5554" },
    execFile: fakeExec,
  });

  // Single tap
  await backend.click({ x: 120, y: 340 });
  assert.equal(calls.at(-1), "-s emulator-5554 shell input tap 120 340");

  // Long press via dedicated method & click({ longPress: true }) (enforces duration >= 500ms, identical start/end)
  const lp1 = await backend.longPress({ x: 200, y: 400, durationMs: 750 });
  assert.equal(lp1.gesture, "long_press");
  assert.equal(lp1.durationMs, 750);
  assert.equal(calls.at(-1), "-s emulator-5554 shell input swipe 200 400 200 400 750");

  const lpMin = await backend.click({ x: 210, y: 410, longPress: true, durationMs: 200 });
  assert.equal(lpMin.durationMs, 500);
  assert.equal(calls.at(-1), "-s emulator-5554 shell input swipe 210 410 210 410 500");

  // Double tap emits two taps in quick succession
  const beforeDouble = calls.length;
  const dt = await backend.doubleTap({ x: 150, y: 250, intervalMs: 0 });
  assert.equal(dt.gesture, "double_tap");
  assert.equal(dt.clicks, 2);
  assert.deepEqual(calls.slice(beforeDouble), [
    "-s emulator-5554 shell input tap 150 250",
    "-s emulator-5554 shell input tap 150 250",
  ]);

  // Drag / swipe
  await backend.drag({ x1: 100, y1: 1200, x2: 100, y2: 400, durationMs: 400 });
  assert.equal(calls.at(-1), "-s emulator-5554 shell input swipe 100 1200 100 400 400");

  // Scroll uses runtime wm size center (360, 800 for 720x1600 — not hardcoded 540x960)
  // Positive deltaY = scroll viewport DOWN -> finger swipes UP (y1 > y2)
  const scrollDown = await backend.scroll({ deltaY: 300 });
  assert.equal(scrollDown.x, 360);
  assert.equal(scrollDown.y, 800);
  assert.equal(scrollDown.endY, 500);
  assert.equal(calls.at(-1), "-s emulator-5554 shell input swipe 360 800 360 500 120");

  // Negative deltaY = scroll viewport UP -> finger swipes DOWN (y1 < y2)
  const scrollUp = await backend.scroll({ deltaY: -300 });
  assert.equal(scrollUp.x, 360);
  assert.equal(scrollUp.y, 800);
  assert.equal(scrollUp.endY, 1100);
  assert.equal(calls.at(-1), "-s emulator-5554 shell input swipe 360 800 360 1100 120");

  // Scroll with explicit (x, y) must NOT invoke move() on Android
  await backend.scroll({ x: 250, y: 700, deltaY: 200 });
  assert.equal(calls.at(-1), "-s emulator-5554 shell input swipe 250 700 250 500 120");

  // Generic gesture entry point: fling + explicit multi-touch rejection
  await backend.gesture({ type: "fling", x1: 360, y1: 1200, x2: 360, y2: 300 });
  assert.equal(calls.at(-1), "-s emulator-5554 shell input swipe 360 1200 360 300 120");

  await assert.rejects(
    () => backend.gesture({ type: "pinch", x: 360, y: 800 }),
    /single-touch only/i
  );
  await assert.rejects(
    () => backend.gesture({ type: "zoom", x: 360, y: 800 }),
    /single-touch only/i
  );
});

test("android-adb move() fails loudly because touch devices do not support pointer hover", async () => {
  const calls = [];
  const backend = new HostDesktopBackend({
    env: { TERMUX_VERSION: "0.118.1", ADB_SERIAL: "emulator-5554" },
    execFile: async (_bin, args) => {
      calls.push(args.join(" "));
      return { stdout: "", stderr: "" };
    },
  });
  await assert.rejects(
    () => backend.move({ x: 100, y: 200 }),
    /desktop_move.*not supported on Android touch devices/i
  );
  assert.equal(calls.length, 0);
});

test("android-adb type() preserves literal %s, escapes special chars, handles focusEnd/newline/submit, and rejects non-ASCII", async () => {
  assert.deepEqual(splitAdbInputSegments("a %s b"), [
    { kind: "text", value: "a%s" },
    { kind: "text", value: "\\%" },
    { kind: "text", value: "s" },
    { kind: "text", value: "%sb" },
  ]);
  assert.throws(() => splitAdbInputSegments("café"), /only supports ASCII/i);

  const calls = [];
  const backend = new HostDesktopBackend({
    env: { TERMUX_VERSION: "0.118.1", ADB_SERIAL: "emulator-5554" },
    execFile: async (_bin, args) => {
      calls.push(args.join(" "));
      return { stdout: "", stderr: "" };
    },
  });

  await backend.type({ text: "fmt %s:1,2\nok", focusEnd: true, submit: true });
  assert.deepEqual(calls, [
    "-s emulator-5554 shell input keyevent KEYCODE_MOVE_END",
    "-s emulator-5554 shell input text fmt%s",
    "-s emulator-5554 shell input text \\%",
    "-s emulator-5554 shell input text s",
    "-s emulator-5554 shell input text \\:1\\,2",
    "-s emulator-5554 shell input keyevent KEYCODE_ENTER",
    "-s emulator-5554 shell input text ok",
    "-s emulator-5554 shell input keyevent KEYCODE_ENTER",
  ]);

  await assert.rejects(() => backend.type({ text: "hello 日本語" }), /only supports ASCII/i);
});

test("android-adb key() emits canonical Android KEYCODE_* names for mobile navigation and hardware keys", async () => {
  const expected = [
    ["back", "KEYCODE_BACK"],
    ["home", "KEYCODE_HOME"],
    ["recents", "KEYCODE_APP_SWITCH"],
    ["app_switch", "KEYCODE_APP_SWITCH"],
    ["Return", "KEYCODE_ENTER"],
    ["BackSpace", "KEYCODE_DEL"],
    ["Tab", "KEYCODE_TAB"],
    ["search", "KEYCODE_SEARCH"],
    ["menu", "KEYCODE_MENU"],
    ["volume_up", "KEYCODE_VOLUME_UP"],
    ["volume_down", "KEYCODE_VOLUME_DOWN"],
    ["volume_mute", "KEYCODE_VOLUME_MUTE"],
    ["power", "KEYCODE_POWER"],
    ["wakeup", "KEYCODE_WAKEUP"],
    ["KEYCODE_MOVE_END", "KEYCODE_MOVE_END"],
  ];

  const calls = [];
  const backend = new HostDesktopBackend({
    env: { TERMUX_VERSION: "0.118.1", ADB_SERIAL: "emulator-5554" },
    execFile: async (_bin, args) => {
      calls.push(args.join(" "));
      return { stdout: "", stderr: "" };
    },
  });

  for (const [inputKey, expectedCode] of expected) {
    assert.equal(resolveAndroidKeycode(inputKey), expectedCode);
    await backend.key({ key: inputKey });
    assert.equal(calls.at(-1), `-s emulator-5554 shell input keyevent ${expectedCode}`);
  }

  // Modifier chords: ctrl+c / ctrl+v / ctrl+x map to Android clipboard keycodes; other chords fail loudly
  await backend.key({ key: "ctrl+c" });
  assert.equal(calls.at(-1), "-s emulator-5554 shell input keyevent KEYCODE_COPY");
  await backend.key({ key: "ctrl+v" });
  assert.equal(calls.at(-1), "-s emulator-5554 shell input keyevent KEYCODE_PASTE");
  await backend.key({ key: "ctrl+x" });
  assert.equal(calls.at(-1), "-s emulator-5554 shell input keyevent KEYCODE_CUT");

  await assert.rejects(() => backend.key({ key: "alt+F4" }), /Unsupported Android modifier key chord/i);
  await assert.rejects(() => backend.key({ key: "ctrl+l" }), /Unsupported Android modifier key chord/i);
});

test("desktop scroll regression: powershell-win32 executes both move() and mouse_event wheel when (x, y) are supplied", async () => {
  if (process.platform !== "win32") return;
  const calls = [];
  const backend = new HostDesktopBackend({
    env: { PATH: process.env.PATH || "" },
    execFile: async (bin, args) => {
      calls.push({ bin, cmd: args.join(" ") });
      return { stdout: "", stderr: "" };
    },
  });
  const res = await backend.scroll({ x: 100, y: 200, deltaY: 120 });
  assert.equal(res.ok, true);
  assert.equal(res.backend, "powershell-win32");
  assert.equal(calls.length, 2, "expected move() followed by wheel mouse_event()");
  assert.match(calls[0].cmd, /SetCursorPos\(100,\s*200\)/);
  assert.match(calls[1].cmd, /mouse_event\(0x0800,\s*0,\s*0,\s*-120/);
});

test("MCP server exposes desktop_long_press, desktop_double_tap, and desktop_gesture in tools/list and invokes them", async () => {
  const names = HOST_DESKTOP_TOOLS.map((t) => t.name);
  assert.ok(names.includes("desktop_long_press"));
  assert.ok(names.includes("desktop_double_tap"));
  assert.ok(names.includes("desktop_gesture"));

  const calls = [];
  const backend = new HostDesktopBackend({
    env: { TERMUX_VERSION: "0.118.1", ADB_SERIAL: "emulator-5554" },
    execFile: async (_bin, args) => {
      calls.push(args.join(" "));
      return { stdout: "", stderr: "" };
    },
  });
  const lpResp = await handleRpcMessage(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "desktop_long_press", arguments: { x: 100, y: 200, durationMs: 650 } },
    },
    { backend, env: { TERMUX_VERSION: "0.118.1" } }
  );
  assert.equal(lpResp.result.isError, false);
  assert.equal(calls.at(-1), "-s emulator-5554 shell input swipe 100 200 100 200 650");
});

test("android-adb clipboardGet/Set detect Android 13 stderr errors, fall back to Termux:API, and openUrl invokes am start", async () => {
  const adbCalls = [];
  const fakeExecNoCmdClipboard = async (_bin, args) => {
    adbCalls.push(args.join(" "));
    if (args.includes("clipboard")) {
      return { stdout: "", stderr: "No shell command implementation." };
    }
    return { stdout: "", stderr: "" };
  };

  // Without Termux:API -> actionable error
  const noTermuxBackend = new HostDesktopBackend({
    env: { TERMUX_VERSION: "0.118.1", ADB_SERIAL: "emulator-5554" },
    execFile: fakeExecNoCmdClipboard,
    findBinary: () => null,
  });
  await assert.rejects(() => noTermuxBackend.clipboardGet(), /Termux:API/i);
  await assert.rejects(() => noTermuxBackend.clipboardSet({ text: "hi" }), /Termux:API/i);

  // With Termux:API fallback -> succeeds
  let stdinWritten = null;
  const termuxBackend = new HostDesktopBackend({
    env: { TERMUX_VERSION: "0.118.1", ADB_SERIAL: "emulator-5554" },
    execFile: async (bin, args) => {
      if (bin === "/data/data/com.termux/files/usr/bin/termux-clipboard-get") {
        return { stdout: "from-termux-clip", stderr: "" };
      }
      return fakeExecNoCmdClipboard(bin, args);
    },
    runWithStdin: async (bin, _args, input) => {
      stdinWritten = { bin, input };
      return { stdout: "", stderr: "" };
    },
    findBinary: (name) =>
      name === "termux-clipboard-get" || name === "termux-clipboard-set"
        ? `/data/data/com.termux/files/usr/bin/${name}`
        : null,
  });

  const got = await termuxBackend.clipboardGet();
  assert.equal(got.text, "from-termux-clip");
  await termuxBackend.clipboardSet({ text: "hello & world" });
  assert.deepEqual(stdinWritten, {
    bin: "/data/data/com.termux/files/usr/bin/termux-clipboard-set",
    input: "hello & world",
  });

  // openUrl
  await termuxBackend.openUrl({ url: "https://example.com" });
  assert.equal(
    adbCalls.at(-1),
    "-s emulator-5554 shell am start -a android.intent.action.VIEW -d https://example.com"
  );
});

test("host-diag-mcp Android collectors execute mocked adb commands and parse Android 13 DnsAddresses", async () => {
  const env = { TERMUX_VERSION: "0.118.1", ADB_SERIAL: "emulator-5554" };
  const calls = [];
  const fakeExec = async (bin, args) => {
    calls.push(`${bin} ${args.join(" ")}`);
    const joined = args.join(" ");
    if (joined.includes("ro.product.model")) return { stdout: "Pixel 8\n", stderr: "" };
    if (joined.includes("ro.build.version.release")) return { stdout: "14\n", stderr: "" };
    if (joined.includes("ro.product.cpu.abi")) return { stdout: "arm64-v8a\n", stderr: "" };
    if (joined.includes("shell uptime")) return { stdout: "up 1:23\n", stderr: "" };
    if (joined.includes("/proc/loadavg")) return { stdout: "0.42 0.35 0.28\n", stderr: "" };
    if (joined.includes("/proc/meminfo")) return { stdout: "MemTotal: 8000000 kB\n", stderr: "" };
    if (joined.includes("df -h /data")) return { stdout: "/data 64G 12G 52G\n", stderr: "" };
    if (joined.includes("dumpsys battery")) return { stdout: "AC powered: true\nlevel: 95\n", stderr: "" };
    if (joined.includes("ip -4 addr")) return { stdout: "wlan0 10.0.2.16/24\n", stderr: "" };
    if (joined.includes("ip -4 route")) return { stdout: "default via 10.0.2.2\n", stderr: "" };
    if (joined.includes("ss -tln")) return { stdout: "LISTEN 127.0.0.1:17421\n", stderr: "" };
    if (joined.includes("getprop net.dns")) return { stdout: "", stderr: "" };
    if (joined.includes("dumpsys connectivity")) {
      return { stdout: "LinkProperties { DnsAddresses: [ /fec0::3,/10.0.2.3 ] }\n", stderr: "" };
    }
    if (joined.includes("pm list packages -3")) return { stdout: "package:com.termux\n", stderr: "" };
    if (joined.includes("dumpsys activity activities")) return { stdout: "topResumedActivity=com.termux/.HomeActivity\n", stderr: "" };
    if (joined.includes("logcat -d")) return { stdout: "12-26 10:00:00.000 I/Tag: ok\n", stderr: "" };
    if (joined.includes("service list")) return { stdout: "Found 200 services:\n0\tactivity\n", stderr: "" };
    if (joined.includes("dumpsys activity services")) return { stdout: "ACTIVITY MANAGER SERVICES\n", stderr: "" };
    if (joined.includes("cmd notification post")) return { stdout: "", stderr: "" };
    if (bin === "termux-dialog") return { stdout: JSON.stringify({ code: -1, text: "yes" }), stderr: "" };
    return { stdout: "", stderr: "" };
  };

  const health = await collectSystemHealth({ env, execFile: fakeExec });
  assert.equal(health.platform, "android");
  assert.equal(health.device.model, "Pixel 8");
  assert.equal(health.device.androidRelease, "14");

  const net = await collectNetworkDiag({ env, execFile: fakeExec });
  assert.equal(net.resolvConf, "fec0::3\n10.0.2.3");

  const agy = await collectAntigravityDiag({ env, execFile: fakeExec });
  assert.deepEqual(agy.thirdPartyPackages, ["package:com.termux"]);
  assert.equal(agy.foregroundActivities.length, 1);

  const logs = await collectLogsDiag({ source: "dmesg-err", lines: 10, env, execFile: fakeExec });
  assert.equal(logs.ok, true);
  assert.ok(calls.some((c) => c.includes("logcat -d -v time -t 10 *:W")));

  const svcs = await collectServicesDiag({ env, execFile: fakeExec });
  assert.match(svcs.systemFailed, /Found 200 services/);

  const notif = await notifyControlRequest({ reason: "Tap button", env, execFile: fakeExec });
  assert.equal(notif.notified, true);

  const consent = await promptControlConsent({ reason: "Tap button", env, execFile: fakeExec });
  assert.equal(consent.approved, true);
  assert.equal(consent.backend, "termux-dialog");

  const svcSkip = installHostDiagBridgeService({ platform: "linux", env });
  assert.equal(svcSkip.skipped, true);
  assert.equal(svcSkip.reason, "unsupported_platform");
});

test("bin/agentic-patches.mjs supports per-subcommand --help/-h without executing the command", () => {
  const cliPath = path.join(REPO_ROOT, "bin", "agentic-patches.mjs");
  const applyHelp = execFileSync(process.execPath, [cliPath, "apply", "--help"], { encoding: "utf8" });
  assert.match(applyHelp, /Usage: agentic-patches apply/);
  assert.doesNotMatch(applyHelp, /"antigravity"/);

  const statusHelp = execFileSync(process.execPath, [cliPath, "status", "-h"], { encoding: "utf8" });
  assert.match(statusHelp, /Usage: agentic-patches status/);
});
