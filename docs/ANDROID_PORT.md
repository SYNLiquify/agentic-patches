# Android / Termux Port Guide

`agentic-patches` has **zero third-party npm dependencies and zero native modules** across the CLI and all 8 MCP servers. Every MCP server runs directly on stock Termux Node.js (`>=18.0.0`) with no compilation or `node-gyp` toolchain required.

## Platform Detection

`core/platform.mjs` exports `isAndroid(env, platform)` and normalizes `getPlatform()` to `"android"` whenever any of the following hold (evaluated **before** `linux` and `win32` so proot/chroot containers on Android are also detected):

- `process.platform === "android"` or `os.platform() === "android"` (native Termux Node.js)
- `process.env.TERMUX_VERSION` is set
- `process.env.PREFIX` starts with `/data/data/com.termux`
- Both `process.env.ANDROID_ROOT` and `process.env.ANDROID_DATA` are set
- `process.platform === "linux"` and `/system/bin/getprop` exists

Path resolution on Android/Termux:

- `getConfigDir()`: `$XDG_CONFIG_HOME/agentic-patches` or `$HOME/.config/agentic-patches` (`$HOME = /data/data/com.termux/files/home`)
- `getDataDir()`: `$XDG_DATA_HOME/agentic-patches` or `$HOME/.local/share/agentic-patches`
- `getAntigravityPatchDir()`: `$AGY_PATCH_DIR` or `$HOME/.local/share/antigravity-patch`
- `getBinDir()`: `$PREFIX/bin` on Termux, else `$HOME/.local/bin`

## Installing on Termux

```bash
curl -fsSL https://raw.githubusercontent.com/Fracital/agentic-patches/main/scripts/install-android.sh -o install-android.sh
bash install-android.sh --mcp-config "$HOME/.gemini/config/mcp_config.json"
```

The script is idempotent: it installs `nodejs`, `git`, and `android-tools` (`adb`) via `pkg`, clones/updates `$HOME/agentic-patches`, runs `npm install`, creates `$HOME/.config/agentic-patches` and `$HOME/.local/share/antigravity-patch`, and registers `host-desktop-mcp`, `host-diag-mcp`, `kali-mcp`, and `vibeos-mcp` in the target MCP config file.

## ADB Setup (USB and TCP)

Both `host-desktop-mcp` and `host-diag-mcp` use `adb` on Android and honor `ADB_SERIAL` (or `ANDROID_SERIAL`):

- **USB:** Leave `ADB_SERIAL` unset when a single device is attached, or set `ADB_SERIAL=<usb-serial>`.
- **ADB over TCP (Wireless Debugging / local loopback):**
  ```bash
  adb connect 127.0.0.1:5555
  export ADB_SERIAL=127.0.0.1:5555
  ```

> **SECURITY WARNING (ADB over TCP):** `adb` over TCP (`5555`) is **unauthenticated** on many Android builds and grants shell-level control over the device to anything that can reach the port. Bind to loopback (`127.0.0.1`) or a trusted private network only, and shut it down as soon as you finish:
> ```bash
> adb disconnect 127.0.0.1:5555
> adb kill-server
> ```

## Running MCP Servers Standalone

All MCP servers speak **JSON-RPC 2.0 over stdio** (`node patches/<name>/server.mjs`):

```bash
ADB_SERIAL=127.0.0.1:5555 node patches/host-desktop-mcp/server.mjs
ADB_SERIAL=127.0.0.1:5555 node patches/host-diag-mcp/server.mjs
node patches/kali-mcp/server.mjs
node patches/vibeos-mcp/server.mjs
```

Optional loopback HTTP bridges (authenticated with Bearer token):

- `host-desktop-mcp` bridge: `node bin/agentic-patches.mjs host-desktop bridge --port 17420`
- `host-diag-mcp` bridge: `node bin/agentic-patches.mjs host-diag bridge --port 17421`

**Screenshot payload note:** `desktop_screenshot` runs `adb exec-out screencap -p` as raw binary stdout (`encoding: "buffer"`, no shell mangling) and base64-encodes the PNG in the JSON response (`Buffer.from(png).toString("base64")`). A full-resolution `1080x2400` mobile screenshot is typically 1-4 MB raw (~1.3-5.3 MB base64); the bridge allows up to 16 MB RPC bodies, and callers can pass `includeImage: false` to retrieve only metadata + file path.

## Feature Matrix

| Feature / Component | Android Status | Notes |
|---|---|---|
| `core/platform.mjs` (`isAndroid`, `getPlatform`, paths) | **Works** | Detects native Termux and Android proot/chroot before Linux |
| `host-desktop-mcp` (`desktop_screenshot`) | **Works (via `adb`)** | `adb exec-out screencap -p` raw PNG Buffer + IHDR dimension parse |
| `host-desktop-mcp` (`click`, `drag`, `scroll`, `move`) | **Works (via `adb`)** | `input tap`, `input swipe`, `input motionevent MOVE` |
| `host-desktop-mcp` (`type`, `key`) | **Works (via `adb`)** | `input text` (`%s` + metachar escaping) and `input keyevent` |
| `host-desktop-mcp` (`clipboard_get`, `clipboard_set`) | **Partial** | Uses `cmd clipboard get/set`, falls back to `termux-clipboard-get/set` |
| `host-desktop-mcp` (`screen_info`, `open_url`) | **Works (via `adb`)** | `wm size` / `wm density` / `dumpsys window displays`, `am start VIEW` |
| `host-desktop-mcp` (`firefox_*` BiDi tools) | **Unsupported** | Desktop Firefox WebDriver BiDi only |
| `host-diag-mcp` (`system_health`, `network`, `logs`, `services`) | **Works (via `adb`)** | `getprop`, `/proc/loadavg`, `/proc/meminfo`, `dumpsys battery/connectivity/services`, `logcat` |
| `host-diag-mcp` (`antigravity` diag) | **Adapted** | Lists 3rd-party packages (`pm list packages -3`), resumed activity, recent `logcat` |
| `host-diag-mcp` (`notify`, `consent_dialog`) | **Works / Partial** | `cmd notification post` + `termux-notification`; consent via `termux-dialog confirm` |
| `host-diag-mcp` systemd user service | **Skipped cleanly** | Linux systemd-only; guarded with `process.platform !== "linux"` |
| `personaMod.js` (personas, MiniMax auth, sticker manifest) | **Works** | Resolves Termux `~/.config/agentic-patches` & rewrites sticker manifest path |
| `accountProxy.js` (MiniMax/Kali `gemini` system-prompt overrides) | **Works** | Guarded for `win32 || android` (Linux/macOS unchanged) |
| `remoteMcpServer.js` (shell exec) | **Works** | Uses `$PREFIX/bin/bash` (fallback `sh`) instead of `/bin/bash` |
| `patches/antigravity/index.mjs` (`app.asar` & ELF LS patches) | **Skipped cleanly** | Desktop Electron / ELF64 x86_64 only; skipped without error on Android |
| `cosBridge.js` / `cosEmbedded.js` / `electron-chat-mcp` | **Unsupported** | Desktop Electron / X11 Chat-on-Steroids apps |
| `kali-mcp` / `agent-mail-mcp` / `stomp-mcp` | **Works** | Pure Node.js built-ins, zero native deps |
