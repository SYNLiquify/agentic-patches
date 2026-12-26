#!/usr/bin/env bash
# Idempotent Termux/Android installer for agentic-patches MCP servers & config.
# Usage:
#   ./scripts/install-android.sh [--mcp-config <path>] [--repo-dir <dir>] [--repo-url <url>]
set -euo pipefail

REPO_URL="${AGENTIC_PATCHES_REPO_URL:-https://github.com/Fracital/agentic-patches.git}"
REPO_DIR="${HOME}/agentic-patches"
MCP_CONFIG_PATH="${HOME}/.gemini/config/mcp_config.json"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mcp-config)
      MCP_CONFIG_PATH="${2:?--mcp-config requires a path}"
      shift 2
      ;;
    --repo-dir)
      REPO_DIR="${2:?--repo-dir requires a path}"
      shift 2
      ;;
    --repo-url)
      REPO_URL="${2:?--repo-url requires a URL}"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [--mcp-config <path>] [--repo-dir <dir>] [--repo-url <url>]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

echo "[agentic-patches] Android/Termux installer starting..."

# 1. Ensure required Termux packages are installed (nodejs, git, android-tools for adb).
if command -v pkg >/dev/null 2>&1; then
  NEED_PKGS=()
  command -v node >/dev/null 2>&1 || NEED_PKGS+=("nodejs")
  command -v npm >/dev/null 2>&1 || NEED_PKGS+=("nodejs")
  command -v git >/dev/null 2>&1 || NEED_PKGS+=("git")
  command -v adb >/dev/null 2>&1 || NEED_PKGS+=("android-tools")
  if [[ ${#NEED_PKGS[@]} -gt 0 ]]; then
    echo "[agentic-patches] Installing Termux packages: ${NEED_PKGS[*]}"
    pkg update -y
    pkg install -y "${NEED_PKGS[@]}"
  fi
else
  echo "[agentic-patches] Warning: 'pkg' not found (not running in standard Termux); checking node/npm/git..."
  for bin in node npm git; do
    if ! command -v "$bin" >/dev/null 2>&1; then
      echo "[agentic-patches] Error: required binary '$bin' is missing." >&2
      exit 1
    fi
  done
fi

# 2. Clone or update the repository idempotently.
if [[ -d "${REPO_DIR}/.git" ]]; then
  echo "[agentic-patches] Updating existing repo at ${REPO_DIR}..."
  git -C "${REPO_DIR}" pull --ff-only || true
elif [[ -e "${REPO_DIR}" ]]; then
  echo "[agentic-patches] Using existing directory at ${REPO_DIR} (not a git checkout)."
else
  echo "[agentic-patches] Cloning ${REPO_URL} into ${REPO_DIR}..."
  git clone --depth 1 "${REPO_URL}" "${REPO_DIR}"
fi

# 3. Run npm install (zero third-party/native dependencies; links/validates package).
echo "[agentic-patches] Running npm install in ${REPO_DIR}..."
(cd "${REPO_DIR}" && npm install --no-audit --no-fund)

# 4. Create config and runtime data directories.
CONFIG_DIR="${XDG_CONFIG_HOME:-${HOME}/.config}/agentic-patches"
PATCH_DIR="${XDG_DATA_HOME:-${HOME}/.local/share}/antigravity-patch"
mkdir -p "${CONFIG_DIR}/personas" "${PATCH_DIR}/stickers" "$(dirname "${MCP_CONFIG_PATH}")"

# 5. Register Android-compatible MCP servers idempotently into MCP_CONFIG_PATH.
echo "[agentic-patches] Registering MCP servers into ${MCP_CONFIG_PATH}..."
node - "${REPO_DIR}" "${MCP_CONFIG_PATH}" <<'EOF'
const fs = require("node:fs");
const path = require("node:path");

const [repoDir, configPath] = process.argv.slice(2);
let cfg = {};
if (fs.existsSync(configPath)) {
  try {
    const raw = fs.readFileSync(configPath, "utf8").trim();
    cfg = raw ? JSON.parse(raw) : {};
  } catch (err) {
    console.error(`[agentic-patches] Refusing to overwrite invalid JSON at ${configPath}: ${err.message}`);
    process.exit(1);
  }
}
if (!cfg.mcpServers || typeof cfg.mcpServers !== "object") cfg.mcpServers = {};

const nodeBin = process.execPath || "node";
const servers = {
  "host-desktop-mcp": [path.join(repoDir, "patches", "host-desktop-mcp", "server.mjs")],
  "host-diag-mcp": [path.join(repoDir, "patches", "host-diag-mcp", "server.mjs")],
  "kali-mcp": [path.join(repoDir, "patches", "kali-mcp", "server.mjs")],
  "vibeos-mcp": [path.join(repoDir, "patches", "vibeos-mcp", "server.mjs")],
};

for (const [name, args] of Object.entries(servers)) {
  const existingEnv = { ...(cfg.mcpServers[name]?.env || {}) };
  if (process.env.ADB_SERIAL && !existingEnv.ADB_SERIAL) {
    existingEnv.ADB_SERIAL = process.env.ADB_SERIAL;
  }
  const entry = { command: nodeBin, args };
  if (Object.keys(existingEnv).length > 0) {
    entry.env = existingEnv;
  }
  cfg.mcpServers[name] = entry;
}

const tmp = `${configPath}.tmp.${process.pid}`;
fs.writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`, { mode: 0o600 });
fs.renameSync(tmp, configPath);
console.log(`[agentic-patches] Registered ${Object.keys(servers).join(", ")} in ${configPath}`);
EOF

echo "[agentic-patches] Done! Config dir: ${CONFIG_DIR} | Patch dir: ${PATCH_DIR}"
echo "[agentic-patches] Next: enable Wireless Debugging or USB adb and set ADB_SERIAL if needed."
