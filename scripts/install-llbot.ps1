param(
  [string]$Version = "latest",
  [switch]$NoLaunch
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13

$root = Split-Path -Parent $PSScriptRoot
$installDir = Join-Path $env:LOCALAPPDATA "Programs\LuckyLillia"
$zipPath = Join-Path $env:TEMP "LuckyLillia-Desktop-win-x64.zip"
$extractDir = Join-Path $env:TEMP "LuckyLillia-extract"

function Write-Step([string]$Text) {
  Write-Host ""
  Write-Host "==> $Text" -ForegroundColor Cyan
}

Write-Step "查询 LLBot 最新版本"
$release = Invoke-RestMethod -Uri "https://api.github.com/repos/LuckyLilliaDev/LuckyLilliaBot/releases/latest" -Headers @{ "User-Agent" = "Mozhou-Installer" }
$asset = $release.assets | Where-Object { $_.name -eq "LuckyLillia-Desktop-win-x64.zip" } | Select-Object -First 1
if (-not $asset) { throw "未找到 LuckyLillia-Desktop-win-x64.zip" }
Write-Host "版本：$($release.tag_name)"

Write-Step "下载 $($asset.name)"
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zipPath -UseBasicParsing

Write-Step "解压到临时目录"
if (Test-Path $extractDir) { Remove-Item -Recurse -Force $extractDir }
Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force

$exe = Get-ChildItem -Path $extractDir -Recurse -Filter "LuckyLillia.exe" | Select-Object -First 1
if (-not $exe) { throw "压缩包内未找到 LuckyLillia.exe" }

Write-Step "安装到 $installDir"
if (Test-Path $installDir) { Remove-Item -Recurse -Force $installDir }
New-Item -ItemType Directory -Path $installDir -Force | Out-Null
Copy-Item -Path (Join-Path $exe.DirectoryName "*") -Destination $installDir -Recurse -Force

$installedExe = Join-Path $installDir "LuckyLillia.exe"
if (-not (Test-Path $installedExe)) { throw "安装后未找到 $installedExe" }

Write-Step "写入启动记录"
$state = [ordered]@{
  version = $release.tag_name
  installedAt = (Get-Date).ToUniversalTime().ToString("o")
  executable = $installedExe
  webUiUrl = "http://127.0.0.1:3080"
}
$state | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $installDir "install.json") -Encoding UTF8

Write-Step "创建开始菜单快捷方式"
$startMenu = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
$shortcutPath = Join-Path $startMenu "LuckyLillia.lnk"
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $installedExe
$shortcut.WorkingDirectory = $installDir
$shortcut.Description = "LuckyLilliaBot · OneBot 11"
$shortcut.Save()

Write-Host ""
Write-Host "LLBot 安装完成：$installedExe" -ForegroundColor Green
Write-Host "首次运行需要在 WebUI 扫码登录 QQ。"

if (-not $NoLaunch) {
  Start-Process -FilePath $installedExe -WorkingDirectory $installDir
}
