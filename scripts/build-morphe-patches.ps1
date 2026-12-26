# Build the Agentic Antigravity Morphe patch bundle (.mpp) via the Gradle wrapper.
#
# Java requirements:
#   - Building the .mpp bundle with Gradle requires JDK 17 or newer (JAVA_HOME).
#   - Running the standalone Morphe CLI fat jar (morphe-desktop-2.8.0-all.jar)
#     requires JDK/JRE 21 (class file version 65). Set MORPHE_JAVA_HOME or
#     MORPHE_JAVA_BIN if your default JAVA_HOME is JDK 17.
#
# Usage:
#   pwsh -File scripts/build-morphe-patches.ps1
#   powershell -ExecutionPolicy Bypass -File scripts/build-morphe-patches.ps1

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$BundleDir = Join-Path $RepoRoot "patches\morphe\bundle"
$Gradlew = Join-Path $BundleDir "gradlew.bat"

if (-not (Test-Path $Gradlew)) {
  throw "Gradle wrapper not found at $Gradlew"
}

if (-not $env:JAVA_HOME) {
  Write-Host "JAVA_HOME is not set; using java from PATH (Gradle requires JDK 17+)."
} else {
  Write-Host "Using JAVA_HOME=$env:JAVA_HOME"
}

if (-not $env:ANDROID_HOME -and -not $env:ANDROID_SDK_ROOT) {
  $DefaultSdk = Join-Path $env:LOCALAPPDATA "Android\Sdk"
  if (Test-Path $DefaultSdk) {
    $env:ANDROID_HOME = $DefaultSdk
    Write-Host "Auto-detected ANDROID_HOME=$env:ANDROID_HOME"
  }
}

Push-Location $BundleDir
try {
  & $Gradlew ":patches:build"
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }
  $Mpp = Get-ChildItem -Path (Join-Path $BundleDir "patches\build\libs") -Filter "patches-*.mpp" |
    Where-Object { $_.Name -notmatch "-(sources|javadoc)\.mpp$" } |
    Sort-Object Name -Descending |
    Select-Object -First 1
  if ($Mpp) {
    Write-Host "Built Morphe patch bundle: $($Mpp.FullName) ($($Mpp.Length) bytes)"
  }
} finally {
  Pop-Location
}
