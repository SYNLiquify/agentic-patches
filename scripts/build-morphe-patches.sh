#!/usr/bin/env bash
# Build the Agentic Antigravity Morphe patch bundle (.mpp) via the Gradle wrapper.
#
# Java requirements:
#   - Building the .mpp bundle with Gradle requires JDK 17 or newer (JAVA_HOME).
#   - Running the standalone Morphe CLI fat jar (morphe-desktop-2.8.0-all.jar)
#     requires JDK/JRE 21 (class file version 65). Set MORPHE_JAVA_HOME or
#     MORPHE_JAVA_BIN if your default JAVA_HOME is JDK 17.
#
# Usage:
#   bash scripts/build-morphe-patches.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BUNDLE_DIR="$REPO_ROOT/patches/morphe/bundle"
GRADLEW="$BUNDLE_DIR/gradlew"

if [ ! -f "$GRADLEW" ]; then
  echo "error: Gradle wrapper not found at $GRADLEW" >&2
  exit 1
fi

if [ -z "${JAVA_HOME:-}" ]; then
  echo "JAVA_HOME is not set; using java from PATH (Gradle requires JDK 17+)."
else
  echo "Using JAVA_HOME=$JAVA_HOME"
fi

if [ -z "${ANDROID_HOME:-}" ] && [ -z "${ANDROID_SDK_ROOT:-}" ]; then
  for candidate in "$HOME/Android/Sdk" "$HOME/Library/Android/sdk"; do
    if [ -d "$candidate" ]; then
      export ANDROID_HOME="$candidate"
      echo "Auto-detected ANDROID_HOME=$ANDROID_HOME"
      break
    fi
  done
fi

chmod +x "$GRADLEW"
cd "$BUNDLE_DIR"
./gradlew :patches:build

MPP_PATH="$(find "$BUNDLE_DIR/patches/build/libs" -maxdepth 1 -type f -name 'patches-*.mpp' ! -name '*-sources.mpp' ! -name '*-javadoc.mpp' | sort -r | head -n 1 || true)"
if [ -n "$MPP_PATH" ]; then
  echo "Built Morphe patch bundle: $MPP_PATH"
fi
