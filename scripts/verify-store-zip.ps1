param(
  [Parameter(Mandatory = $true, Position = 0)]
  [string]$ZipPath
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem

$repoRoot = Split-Path -Parent $PSScriptRoot
$resolvedZip = (Resolve-Path $ZipPath).Path
$pkg = Get-Content (Join-Path $repoRoot "package.json") -Raw | ConvertFrom-Json
$tempDir = Join-Path $env:TEMP ("capsule-store-verify-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $tempDir | Out-Null

$errors = New-Object System.Collections.Generic.List[string]
try {
  [System.IO.Compression.ZipFile]::ExtractToDirectory($resolvedZip, $tempDir)

  $manifestPath = Join-Path $tempDir "manifest.json"
  if (-not (Test-Path $manifestPath)) {
    $errors.Add("Missing manifest.json at zip root")
  } else {
    $manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
    if ($manifest.version -ne $pkg.version) {
      $errors.Add("Version mismatch: manifest=$($manifest.version) package.json=$($pkg.version)")
    }
    foreach ($cs in ($manifest.content_scripts | Where-Object { $_ })) {
      foreach ($js in ($cs.js | Where-Object { $_ })) {
        if (-not (Test-Path (Join-Path $tempDir $js))) { $errors.Add("Missing content_scripts js: $js") }
      }
      foreach ($css in ($cs.css | Where-Object { $_ })) {
        if (-not (Test-Path (Join-Path $tempDir $css))) { $errors.Add("Missing content_scripts css: $css") }
      }
    }
  }

  $requiredFiles = @(
    "offscreen/pdf-parse.html",
    "offscreen/pdf-parse.js",
    "lib/vendor/pdfjs/pdf.min.mjs",
    "lib/vendor/pdfjs/pdf.worker.min.mjs"
  )
  foreach ($rf in $requiredFiles) {
    if (-not (Test-Path (Join-Path $tempDir $rf))) { $errors.Add("Missing required file: $rf") }
  }

  $pdfExceptions = @("lib/vendor/pdfjs/pdf.min.mjs", "lib/vendor/pdfjs/pdf.worker.min.mjs")
  $allFiles = Get-ChildItem -Path $tempDir -Recurse -File
  foreach ($f in $allFiles) {
    $rel = $f.FullName.Substring($tempDir.Length + 1).Replace('\', '/')
    if ($rel -match '^(dev|tests|docs|scripts|\.git)/' -or $rel -match '^supabase/\.temp/') {
      $errors.Add("Forbidden path in zip: $rel")
    }
    if ($f.Length -gt (2 * 1024 * 1024) -and ($pdfExceptions -notcontains $rel)) {
      $errors.Add("File exceeds 2 MB limit: $rel ($($f.Length) bytes)")
    }
  }

  $zipSize = (Get-Item $resolvedZip).Length
  Write-Host ("Zip: {0}" -f $resolvedZip)
  Write-Host ("Total size: {0} bytes ({1:N2} MB), Files: {2}" -f $zipSize, ($zipSize / 1MB), $allFiles.Count)
  if ($manifest) {
    Write-Host ("Version: {0} (matches package.json)" -f $manifest.version)
    Write-Host ("Permissions: {0}" -f (($manifest.permissions) -join ", "))
    Write-Host ("Web Accessible Resources: {0}" -f ($manifest.web_accessible_resources | ConvertTo-Json -Compress))
  }

  if ($errors.Count -gt 0) {
    Write-Host "VERIFY FAILED:"
    foreach ($e in $errors) { Write-Host ("  - {0}" -f $e) }
    exit 1
  }
  Write-Host "VERIFY PASSED"
} finally {
  if (Test-Path $tempDir) { Remove-Item -Recurse -Force $tempDir }
}
