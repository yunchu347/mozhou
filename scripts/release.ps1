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

# Back up user data before any schema migration.
if (Test-Path $userDb) {
  Write-Step "Backup user database (VACUUM INTO)"
  $backupDir = Join-Path $userDataDir "data\backups"
  New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $backup = Join-Path $backupDir "mozhou-$stamp.db"
  # PowerShell 往 node -e 传带引号的脚本会被原生参数解析剥掉引号，
  # 因此落一个临时 .cjs 文件执行，避免 VACUUM INTO 语句被截断。
  $vacuumScriptPath = Join-Path $env:TEMP "mozhou-vacuum-$PID.cjs"
  $vacuumScript = @'
const { DatabaseSync } = require('node:sqlite')
const source = process.argv[2]
const target = process.argv[3]
const db = new DatabaseSync(source)
db.exec("VACUUM INTO '" + target.replace(/'/g, "''") + "'")
db.close()
'@
  Set-Content -LiteralPath $vacuumScriptPath -Value $vacuumScript -Encoding UTF8
  & node $vacuumScriptPath $userDb $backup
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $backup)) { Fail "VACUUM INTO backup failed" }
  $integrityScriptPath = Join-Path $env:TEMP "mozhou-integrity-$PID.cjs"
  $integrityScript = @'
const { DatabaseSync } = require('node:sqlite')
const db = new DatabaseSync(process.argv[2], { readOnly: true })
const row = db.prepare('PRAGMA integrity_check').get()
console.log(String(row.integrity_check ?? ''))
db.close()
'@
  Set-Content -LiteralPath $integrityScriptPath -Value $integrityScript -Encoding UTF8
  $integrity = (& node $integrityScriptPath $backup) -join "`n"
  Remove-Item -LiteralPath $vacuumScriptPath, $integrityScriptPath -Force -ErrorAction SilentlyContinue
  if ($integrity.Trim() -ne "ok") { Fail "backup integrity_check failed: $integrity" }
  Write-Host "backup: $backup (integrity ok)"
}

Write-Step "Typecheck"
& pnpm typecheck
if ($LASTEXITCODE -ne 0) { Fail "pnpm typecheck failed" }

Write-Step "Automated tests"
& pnpm test
if ($LASTEXITCODE -ne 0) { Fail "pnpm test failed" }

Write-Step "Build installer"
$env:MOZHOU_BUILD_DATE = (Get-Date).ToUniversalTime().ToString("o")
& pnpm dist
if ($LASTEXITCODE -ne 0) { Fail "pnpm dist failed" }

if (-not (Test-Path $installer)) { Fail "installer missing: $installer" }
if (-not (Test-Path $unpackedExe)) { Fail "unpacked build missing: $unpackedExe" }

$unpackedVersion = [string](Get-Item $unpackedExe).VersionInfo.FileVersion
if ($unpackedVersion -ne $version) {
  Fail "unpacked version mismatch: expected $version, got $unpackedVersion"
}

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

$installerHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $installer).Hash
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
