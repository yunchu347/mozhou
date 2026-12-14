param(
  [switch]$Apply,
  [switch]$Json
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

function Get-ItemSize([string]$Path) {
  try {
    if (Test-Path -LiteralPath $Path -PathType Leaf) {
      return [int64](Get-Item -LiteralPath $Path -Force).Length
    }
    $sum = (Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue |
      Measure-Object -Property Length -Sum).Sum
    if ($null -eq $sum) { return [int64]0 }
    return [int64]$sum
  } catch {
    return [int64]0
  }
}

# Never touch the real user data / credential locations, even if a temp path
# was redirected there by a bad environment variable.
function Test-ProtectedPath([string]$Path) {
  $full = [System.IO.Path]::GetFullPath($Path)
  $protected = @()
  if ($env:APPDATA) { $protected += [System.IO.Path]::GetFullPath($env:APPDATA) }
  if ($env:LOCALAPPDATA) { $protected += [System.IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA "Programs\mozhou")) }
  foreach ($item in $protected) {
    if ($full.Equals($item, [System.StringComparison]::OrdinalIgnoreCase) -or
        $full.StartsWith($item + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
      return $true
    }
  }
  if ($full -match '(?i)[\\/]credentials([\\/]|$)') { return $true }
  return $false
}

$seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$items = New-Object 'System.Collections.Generic.List[object]'

function Add-Candidate([string]$Path, [string]$Category) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $full = [System.IO.Path]::GetFullPath($Path)
  if (-not $seen.Add($full)) { return }
  if (Test-ProtectedPath $full) {
    Write-Warning "skip protected path: $full"
    return
  }
  $items.Add([pscustomobject]@{
    Path = $full
    Category = $Category
    Bytes = (Get-ItemSize $full)
    IsDirectory = (Test-Path -LiteralPath $full -PathType Container)
  })
}

# 1) Project-local tmp/ directory.
$tmpDir = Join-Path $root "tmp"
if (Test-Path -LiteralPath $tmpDir -PathType Container) {
  Get-ChildItem -LiteralPath $tmpDir -Force -ErrorAction SilentlyContinue |
    ForEach-Object { Add-Candidate $_.FullName "project-tmp" }
}

# 2) %TEMP%\mozhou* (test fixtures, stray snapshots, temporary exports).
if ($env:TEMP -and (Test-Path -LiteralPath $env:TEMP -PathType Container)) {
  $tempRoot = [System.IO.Path]::GetFullPath($env:TEMP)
  Get-ChildItem -LiteralPath $tempRoot -Force -Filter "mozhou*" -ErrorAction SilentlyContinue |
    ForEach-Object {
      $full = [System.IO.Path]::GetFullPath($_.FullName)
      if ($full.StartsWith($tempRoot + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
        Add-Candidate $full "temp"
      }
    }
}

# 3) Old release installers, keep the newest 3.
$releaseDir = Join-Path $root "release"
if (Test-Path -LiteralPath $releaseDir -PathType Container) {
  @(Get-ChildItem -LiteralPath $releaseDir -File -Filter "Mozhou-Setup-*.exe" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -Skip 3) |
    ForEach-Object { Add-Candidate $_.FullName "release-installer" }
}

$totalBytes = [int64]0
foreach ($item in $items) { $totalBytes += $item.Bytes }

if ($Json) {
  $payload = [pscustomobject]@{
    apply = [bool]$Apply
    dryRun = (-not $Apply)
    count = $items.Count
    totalBytes = $totalBytes
    items = @($items | ForEach-Object {
      [pscustomobject]@{
        path = $_.Path
        category = $_.Category
        bytes = $_.Bytes
        kind = $(if ($_.IsDirectory) { "directory" } else { "file" })
      }
    })
  }
  $payload | ConvertTo-Json -Depth 4
} else {
  foreach ($item in $items) {
    $sizeMb = [math]::Round($item.Bytes / 1MB, 2)
    $kind = if ($item.IsDirectory) { "dir " } else { "file" }
    Write-Host ("{0,10:N2} MB  {1}  {2,-16} {3}" -f $sizeMb, $kind, $item.Category, $item.Path)
  }
  $totalMb = [math]::Round($totalBytes / 1MB, 2)
  if ($items.Count -eq 0) {
    Write-Host "cleanup-temp: nothing to clean"
  } else {
    Write-Host ("cleanup-temp: {0} item(s), {1:N2} MB total" -f $items.Count, $totalMb)
  }
}

if (-not $Apply) {
  if (-not $Json) { Write-Host "DRY-RUN: nothing changed. Re-run with -Apply to move the listed items to the Recycle Bin." }
  exit 0
}

$failed = 0
$recycleAvailable = $true
try {
  Add-Type -AssemblyName Microsoft.VisualBasic -ErrorAction Stop
} catch {
  $recycleAvailable = $false
  Write-Warning "Recycle Bin API unavailable; -Apply will permanently delete the listed temp items"
}
foreach ($item in $items) {
  try {
    if ($recycleAvailable) {
      if ($item.IsDirectory) {
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory(
          $item.Path,
          [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
          [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin
        )
      } else {
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile(
          $item.Path,
          [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
          [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin
        )
      }
    } elseif ($item.IsDirectory) {
      Remove-Item -LiteralPath $item.Path -Recurse -Force
    } else {
      Remove-Item -LiteralPath $item.Path -Force
    }
    if (-not $Json) { Write-Host "recycled: $($item.Path)" }
  } catch {
    $failed += 1
    Write-Warning "failed to recycle $($item.Path): $($_.Exception.Message)"
  }
}
if ($failed -gt 0) { exit 1 }
exit 0
