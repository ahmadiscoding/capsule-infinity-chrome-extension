$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$repoRoot = Split-Path -Parent $PSScriptRoot
$sourceDir = (Resolve-Path (Join-Path $repoRoot "source")).Path
$manifest = Get-Content (Join-Path $sourceDir "manifest.json") -Raw | ConvertFrom-Json
$version = $manifest.version

$distDir = Join-Path $repoRoot "dist"
if (-not (Test-Path $distDir)) { New-Item -ItemType Directory -Path $distDir | Out-Null }
$zipPath = Join-Path $distDir "capsule-infinity-$version.zip"
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }

$excludeTopDirs = @("dev", "tests", "docs", "scripts")
$excludeAssetDirs = @("banners", "social", "screenshots", "diagrams", "infographics")
$excludeExactFiles = @("offscreen/offscreen.html", "offscreen/offscreen.js")

$fs = [System.IO.File]::Open($zipPath, [System.IO.FileMode]::Create)
$archive = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  Get-ChildItem -Path $sourceDir -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($sourceDir.Length + 1).Replace('\', '/')
    $parts = $rel.Split('/')
    if ($excludeTopDirs -contains $parts[0]) { return }
    if ($parts.Length -ge 2 -and $parts[0] -eq "assets" -and ($excludeAssetDirs -contains $parts[1])) { return }
    if ($excludeExactFiles -contains $rel) { return }

    $entry = $archive.CreateEntry($rel, [System.IO.Compression.CompressionLevel]::Optimal)
    $entryStream = $entry.Open()
    $inStream = [System.IO.File]::OpenRead($_.FullName)
    try {
      $inStream.CopyTo($entryStream)
    } finally {
      $inStream.Dispose()
      $entryStream.Dispose()
    }
  }
} finally {
  $archive.Dispose()
  $fs.Dispose()
}

$sizeBytes = (Get-Item $zipPath).Length
Write-Host "Created store zip: $zipPath ($sizeBytes bytes)"
