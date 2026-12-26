#!/usr/bin/env bash
# End-to-end live verification harness for the agentic-patches Android port.
# Usage:
#   ./scripts/test-android-port.sh [adb-serial]
set -euo pipefail

SERIAL="${1:-${ADB_SERIAL:-}}"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PASS=0
FAIL=0

adb_cmd() {
  if [[ -n "$SERIAL" ]]; then
    adb -s "$SERIAL" "$@"
  else
    adb "$@"
  fi
}

check() {
  local name="$1"
  shift
  if "$@" >/dev/null 2>&1; then
    echo "PASS: $name"
    PASS=$((PASS + 1))
  else
    echo "FAIL: $name"
    FAIL=$((FAIL + 1))
  fi
}

echo "=== agentic-patches Android Port Live Harness (serial=${SERIAL:-auto}) ==="
check "adb device online" bash -c "$(declare -f adb_cmd); SERIAL='$SERIAL'; [[ \"\$(adb_cmd get-state)\" == \"device\" ]]"
check "getprop ro.build.version.release" adb_cmd shell getprop ro.build.version.release
check "getprop ro.product.cpu.abi" adb_cmd shell getprop ro.product.cpu.abi
check "getprop ro.product.model" adb_cmd shell getprop ro.product.model
check "wm size" adb_cmd shell wm size
check "wm density" adb_cmd shell wm density
check "dumpsys battery" adb_cmd shell dumpsys battery
check "ip -4 addr" adb_cmd shell ip -4 addr
check "logcat -d -t 5" adb_cmd shell logcat -d -t 5

TMP_PNG="$(mktemp "${TMPDIR:-/tmp}/agp-android-shot.XXXXXX.png")"
trap 'rm -f "$TMP_PNG"' EXIT
if adb_cmd exec-out screencap -p > "$TMP_PNG" && [[ -s "$TMP_PNG" ]]; then
  DIMS="$(node -e 'const fs=require("fs");const b=fs.readFileSync(process.argv[1]);if(b.length<24||b[0]!==0x89||b[1]!==0x50||b[2]!==0x4e||b[3]!==0x47)process.exit(1);console.log(b.readUInt32BE(16)+"x"+b.readUInt32BE(20));' "$TMP_PNG" 2>/dev/null || true)"
  if [[ -n "$DIMS" ]]; then
    echo "PASS: screencap PNG valid ($DIMS, $(wc -c < "$TMP_PNG") bytes)"
    PASS=$((PASS + 1))
  else
    echo "FAIL: screencap PNG invalid header"
    FAIL=$((FAIL + 1))
  fi
else
  echo "FAIL: screencap failed"
  FAIL=$((FAIL + 1))
fi

echo "=== Running Node backend smoke test ==="
ADB_SERIAL="$SERIAL" TERMUX_VERSION="0.118" node -e '
import("./patches/host-desktop-mcp/backend.mjs").then(async (d) => {
  const b = new d.HostDesktopBackend({ env: { ...process.env, TERMUX_VERSION: "0.118", ADB_SERIAL: process.env.ADB_SERIAL || "" } });
  const info = await b.screenInfo();
  if (info.sessionType !== "android-adb" || info.backends.screenshot !== "android-adb") process.exit(1);
  console.log("PASS: host-desktop-mcp screenInfo (" + info.screen.width + "x" + info.screen.height + ")");
});
' && PASS=$((PASS + 1)) || FAIL=$((FAIL + 1))

echo "=== SUMMARY: PASS=$PASS FAIL=$FAIL ==="
[[ "$FAIL" -eq 0 ]]
