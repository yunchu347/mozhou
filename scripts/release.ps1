param(
  [switch]$NoLaunch
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
if (-not $env:ELECTRON_BUILDER_BINARIES_MIRROR) {
  $env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"
}
if (-not $env:ELECTRON_MIRROR) {
  $env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
}

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Write-Step([string]$Text) {
  Write-Host ""
  Write-Host "==> $Text" -ForegroundColor Cyan
}

function Fail([string]$Message) {
  throw "RELEASE FAILED: $Message"
}

# 不能依赖 Get-FileHash：它可能被 PowerShell Profile 改写为脚本函数而返回错误值。
# 这里直接用 .NET 的 SHA256 + FileStream 计算，返回小写 hex，供 SHA256SUMS.txt / installed.json 使用。
function Get-Sha256Hex([string]$Path) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $stream = [System.IO.File]::OpenRead($Path)
  try {
    $bytes = $sha.ComputeHash($stream)
  } finally {
    $stream.Dispose()
    $sha.Dispose()
  }
  return ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}

$packagePath = Join-Path $root "package.json"
if (-not (Test-Path $packagePath)) { Fail "package.json missing" }
$package = Get-Content $packagePath -Raw -Encoding UTF8 | ConvertFrom-Json
$version = [string]$package.version
if (-not $version) { Fail "package.json has no version" }

$appName = [string]$package.productName
if (-not $appName) { $appName = "Mozhou" }
$exeName = "$appName.exe"

$releaseDir = Join-Path $root "release"
$unpackedExe = Join-Path $releaseDir "win-unpacked\$exeName"
$installer = Join-Path $releaseDir "Mozhou-Setup-$version.exe"
$installDir = Join-Path $env:LOCALAPPDATA "Programs\mozhou"
$installedExe = Join-Path $installDir $exeName
$userDataDir = Join-Path $env:APPDATA $appName
$userDb = Join-Path $userDataDir "data\mozhou.db"

Write-Step "Target version $version"

# Stop only this application's processes; keep unrelated apps untouched.
Write-Step "Stop running app"
$stopped = @()
foreach ($process in @(Get-Process -Name $appName -ErrorAction SilentlyContinue)) {
  $path = ""
  try { $path = [string]$process.Path } catch { }
  $isMozhou = $path -and (
    $path.StartsWith($installDir, [System.StringComparison]::OrdinalIgnoreCase) -or
    $path.StartsWith((Join-Path $releaseDir "win-unpacked"), [System.StringComparison]::OrdinalIgnoreCase)
  )
  if ($isMozhou) {
    try {
      Stop-Process -Id $process.Id -Force -ErrorAction Stop
      $stopped += $process.Id
    } catch {
      Fail "cannot stop process $($process.Id): $($_.Exception.Message)"
    }
  }
}
if ($stopped.Count) { Write-Host "stopped: $($stopped -join ', ')" }
Start-Sleep -Seconds 2

# Back up user data before any schema migration. VACUUM INTO produces one
# consistent snapshot (including committed WAL content) and is verified with
# PRAGMA integrity_check; fall back to a db+wal+shm copy only if that fails.
if (Test-Path $userDb) {
  Write-Step "Backup user database (consistent snapshot)"
  $backupDir = Join-Path $userDataDir "data\backups"
  New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $backup = Join-Path $backupDir "mozhou-$stamp.db"
  $backupTool = Join-Path $root "scripts\backup-db.mjs"
  & node $backupTool $userDb $backup
  if ($LASTEXITCODE -ne 0) {
    Write-Warning "VACUUM INTO failed; falling back to db+wal+shm copy"
    Copy-Item -LiteralPath $userDb -Destination $backup -Force
    foreach ($suffix in @("-wal", "-shm")) {
      $sidecar = "$userDb$suffix"
      if (Test-Path -LiteralPath $sidecar) {
        Copy-Item -LiteralPath $sidecar -Destination "$backup$suffix" -Force
      }
    }
    & node $backupTool --verify $backup
    if ($LASTEXITCODE -ne 0) { Fail "backup integrity_check failed: $backup" }
  }
  Write-Host "backup: $backup"
  # Keep backup folder bounded at 7 standard snapshots; never touch files such
  # as cua-rollback-*.db that were not created by the standard backup flow.
  $standardBackups = @(Get-ChildItem -LiteralPath $backupDir -File -Filter "mozhou-*.db" -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^mozhou-\d{8}-\d{6}(-\d{2})?\.db$' } |
    Sort-Object LastWriteTime -Descending)
  $standardBackups | Select-Object -Skip 7 | ForEach-Object {
    Remove-Item -LiteralPath $_.FullName -Force
    Write-Host "pruned old backup: $($_.Name)"
  }
}

Write-Step "Typecheck"
& pnpm typecheck
if ($LASTEXITCODE -ne 0) { Fail "pnpm typecheck failed" }

Write-Step "Automated tests"
& pnpm test
if ($LASTEXITCODE -ne 0) { Fail "pnpm test failed" }

Write-Step "Build sidecars"
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "build_sidecars.ps1") -Target campus
if ($LASTEXITCODE -ne 0) { Fail "sidecar build failed" }
$campusSourceExe = Join-Path $root "sidecars\campus\campus_login.exe"
if (-not (Test-Path -LiteralPath $campusSourceExe)) { Fail "sidecar build missing: $campusSourceExe" }
Write-Host "sidecar: $campusSourceExe"

Write-Step "Build installer"
$env:MOZHOU_BUILD_DATE = (Get-Date).ToUniversalTime().ToString("o")
& pnpm dist
if ($LASTEXITCODE -ne 0) { Fail "pnpm dist failed" }

if (-not (Test-Path $installer)) { Fail "installer missing: $installer" }
if (-not (Test-Path $unpackedExe)) { Fail "unpacked build missing: $unpackedExe" }

Write-Step "Verify campus sidecar protocol"
$campusExe = Join-Path $releaseDir "win-unpacked\resources\sidecars\campus\campus_login.exe"
if (-not (Test-Path -LiteralPath $campusExe)) { Fail "release sidecar missing: $campusExe" }
$sidecarOutput = ('{"mode":"status"}' | & $campusExe 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0) { Fail "campus sidecar exited $($LASTEXITCODE): $sidecarOutput" }
if ($sidecarOutput -match '参数不足') { Fail "campus sidecar protocol too old（参数不足）：$campusExe" }
try {
  $sidecarJson = $sidecarOutput.Trim() | ConvertFrom-Json
} catch {
  Fail "campus sidecar did not return JSON: $sidecarOutput"
}
if ($null -eq $sidecarJson) { Fail "campus sidecar returned empty JSON" }
if (-not ($sidecarJson.PSObject.Properties.Name -contains 'ok')) { Fail "campus sidecar JSON missing ok: $sidecarOutput" }
Write-Host "sidecar protocol ok: $($sidecarOutput.Trim())"

$unpackedVersion = [string](Get-Item $unpackedExe).VersionInfo.FileVersion
if ($unpackedVersion -ne $version) {
  Fail "unpacked version mismatch: expected $version, got $unpackedVersion"
}

Write-Step "Generate SHA256SUMS.txt from final installer"
$installerSha256 = Get-Sha256Hex -Path $installer
$sumsPath = Join-Path $releaseDir "SHA256SUMS.txt"
$sumLine = "$installerSha256  $([System.IO.Path]::GetFileName($installer))"
Set-Content -LiteralPath $sumsPath -Value $sumLine -Encoding ascii
Write-Host "sha256: $installerSha256"
Write-Host "sums: $sumsPath"

Write-Step "Silent install to $installDir"
$install = Start-Process -FilePath $installer -ArgumentList "/S" -Wait -PassThru
if ($install.ExitCode -ne 0) { Fail "installer exit code $($install.ExitCode)" }
if (-not (Test-Path $installedExe)) { Fail "installed exe missing: $installedExe" }

$installedVersion = [string](Get-Item $installedExe).VersionInfo.FileVersion
if ($installedVersion -ne $version) {
  Fail "installed version mismatch: expected $version, got $installedVersion"
}
Write-Host "installed version: $installedVersion"

Write-Step "Refresh desktop shortcut"
$desktop = [Environment]::GetFolderPath("Desktop")
$shortcutPath = Join-Path $desktop "$appName.lnk"
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $installedExe
$shortcut.WorkingDirectory = $installDir
$shortcut.IconLocation = "$installedExe,0"
$shortcut.Description = "$appName - AHMU campus desk"
$shortcut.Save()
Write-Host "shortcut: $shortcutPath"

try {
  Start-Process -FilePath "ie4uinit.exe" -ArgumentList "-show" -Wait -WindowStyle Hidden -ErrorAction SilentlyContinue
} catch { }

$installerHash = $installerSha256
$state = [ordered]@{
  version = $version
  installer = $installer
  installerSha256 = $installerHash
  exePath = $installedExe
  installedAt = (Get-Date).ToUniversalTime().ToString("o")
  buildDate = $env:MOZHOU_BUILD_DATE
}
$statePath = Join-Path $releaseDir "installed.json"
$state | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $statePath -Encoding UTF8
Write-Host "install record: $statePath"

if (-not $NoLaunch) {
  Write-Step "Launch app and verify window"
  Start-Process -FilePath $installedExe -WorkingDirectory $installDir | Out-Null
  $deadline = (Get-Date).AddSeconds(30)
  $windowReady = $false
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
    $running = @(Get-Process -Name $appName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq $appName })
    if ($running.Count -gt 0) { $windowReady = $true; break }
  }
  if (-not $windowReady) {
    $logPath = Join-Path $userDataDir "logs\main.log"
    Fail "no main window within 30s. log: $logPath"
  }
  Write-Host "window up: $installedExe"
}

Write-Host ""
Write-Host "release done: $version" -ForegroundColor Green
Write-Host "installed: $installedExe"
Write-Host "unpacked: $unpackedExe"
Write-Host "installer: $installer"
Write-Host "rollback: rerun an older Mozhou-Setup old version exe, or keep the old installer in release."
