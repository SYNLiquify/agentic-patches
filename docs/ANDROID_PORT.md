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

From a local checkout (or from the `feature/android-port` branch until merged to `main`):

```bash
# Option A: from a local checkout
bash ./scripts/install-android.sh --mcp-config "$HOME/.gemini/config/mcp_config.json"

# Option B: fetch directly from the feature/android-port branch
curl -fsSL https://raw.githubusercontent.com/Fracital/agentic-patches/feature/android-port/scripts/install-android.sh -o install-android.sh
bash install-android.sh --mcp-config "$HOME/.gemini/config/mcp_config.json"
```

The script is idempotent: it installs `nodejs`, `git`, and `android-tools` (`adb`) via `pkg`, clones/updates `$HOME/agentic-patches`, runs `npm install`, creates `$HOME/.config/agentic-patches` and `$HOME/.local/share/antigravity-patch`, and registers `host-desktop-mcp`, `host-diag-mcp`, `kali-mcp`, and `vibeos-mcp` in the target MCP config file. `ADB_SERIAL` is omitted by default so single-device USB setups work out of the box; set `ADB_SERIAL=127.0.0.1:5555` before running the script if you want TCP adb persisted in `mcp_config.json`.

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

## ADB Backend vs. APK-Level Patching (Morphe)

- **ADB Backend (this port):** Drives an existing, unmodified installed Android app from outside via `adb` (`screencap`, `input`, `dumpsys`, `logcat`, `pm`, `am`). It requires **no root** and **no APK repackaging**, so the app's original cryptographic signature and Play/OEM trust chain stay intact.
- **APK-Level Patching (Morphe):** Modifies the APK/app binary itself so patched behavior is intrinsic inside the app process without needing an external `adb` bridge. However, modifying an APK requires repackaging and re-signing it, which breaks the original app signature (preventing in-place updates from the original signer and potentially triggering signature/integrity checks).

## Emulator / TCG Verification & Timeout Notes

- **Verified live against QEMU TCG Android Emulator (`emulator-5554`):** Android 13 (API 33, `aosp_atd`, `x86_64`, `1080x2400` @ `420` dpi, `adb root` `uid=0`, SELinux Enforcing, `wlan0` `10.0.2.16/24`, DNS `10.0.2.3` / `fec0::3`). Note: this was verified on a **software-emulated QEMU TCG guest**, not a physical phone or hardware-accelerated VM.
- **Networking caveat on QEMU SLIRP:** TCP/HTTP and DNS egress work, but ICMP `ping` is dropped by QEMU SLIRP; do not use `ping` as a connectivity check.
- **Android 13 clipboard & DNS caveats discovered live:** `aosp_atd` Android 13 prints `"No shell command implementation."` on stderr with exit code 0 for `cmd clipboard` (now explicitly detected so it falls back to `termux-clipboard-*` or returns a clear error instead of a silent false-positive), and DNS servers are parsed from `dumpsys connectivity` (`DnsAddresses: [...]`) when `getprop net.dns1`/`net.dns2` are empty.
- **TCG timeouts:** On software-emulated Android VMs (QEMU TCG without WHPX/AEHD), `adb` shell and `screencap` calls are slower than on real hardware. The Android backend uses Android-specific timeouts (`60s` for `screencap`, `30s` for shell/`dumpsys`/`logcat` commands) and runs diagnostic collectors sequentially so a single-core/dual-core TCG guest does not thrash. Desktop Linux/macOS/Windows timeouts are unchanged.

