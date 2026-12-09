# Starts the Expo dev server. Press "a" for the Android emulator or scan the QR code with Expo Go.
# Voice dictation needs a development build (npx expo run:android); Expo Go falls back to the keyboard microphone.
$ErrorActionPreference = 'Stop'
$mobile = Join-Path (Split-Path -Parent $PSScriptRoot) 'mobile'
Set-Location $mobile

if (-not (Test-Path 'node_modules')) {
    Write-Host '==> Installing mobile dependencies' -ForegroundColor Cyan
    npm install
    if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
}

npx expo start
