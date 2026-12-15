$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$repoRoot = Split-Path -Parent $PSScriptRoot
$sourceDir = Join-Path $repoRoot "source"
$manifest = Get-Content (Join-Path $sourceDir "manifest.json") -Raw | ConvertFrom-Json
$version = $manifest.version

$distDir = Join-Path $repoRoot "dist"
if (-not (Test-Path $distDir)) { New-Item -ItemType Directory -Path $distDir | Out-Null }
$zipPath = Join-Path $distDir "capsule-infinity-$version.zip"

$tempDir = Join-Path $env:TEMP ("capsule-store-build-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $tempDir | Out-Null

try {
  $excludeDirs = @("dev", "tests")
  Get-ChildItem -Path $sourceDir -Force | Where-Object {
    -not ($_.PSIsContainer -and ($excludeDirs -contains $_.Name))
  } | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination (Join-Path $tempDir $_.Name) -Recurse -Force
  }
  # offscreen/pdf-parse.* is used by background.js (PDF parsing); the unused skeleton is not shipped
  Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $tempDir "offscreen\offscreen.html"), (Join-Path $tempDir "offscreen\offscreen.js")

  if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
  Compress-Archive -Path (Join-Path $tempDir "*") -DestinationPath $zipPath -Force
  Write-Host "Created store zip: $zipPath"
} finally {
  if (Test-Path $tempDir) { Remove-Item -Recurse -Force $tempDir }
}
