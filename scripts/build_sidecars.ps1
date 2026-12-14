param(
  [ValidateSet("all", "campus", "captcha")]
  [string]$Target = "all",
  [string]$PythonPath = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$captchaDir = Join-Path $root "sidecars\captcha"
$campusDir = Join-Path $root "sidecars\campus"

if ($PythonPath) {
  if (-not (Test-Path $PythonPath)) { throw "PythonPath not found: $PythonPath" }
  $python = $PythonPath
  $pyinstaller = Join-Path (Split-Path -Parent $python) "pyinstaller.exe"
} else {
  $venv = Join-Path $captchaDir ".venv"
  $python = Join-Path $venv "Scripts\python.exe"
  $pyinstaller = Join-Path $venv "Scripts\pyinstaller.exe"

  if (-not (Test-Path $python)) {
    Push-Location $captchaDir
    uv venv .venv
    Pop-Location
  }

  uv pip install --python $python --upgrade ddddocr pyinstaller
}

if (-not (Test-Path $pyinstaller)) { throw "PyInstaller not found: $pyinstaller" }

if ($Target -in @("all", "captcha")) {
  Push-Location $captchaDir
  & $pyinstaller --noconfirm --clean --onefile --name captcha_server --collect-all ddddocr --distpath . --workpath .\build --specpath . captcha_server.py
  Pop-Location
  Write-Output "Built $captchaDir\captcha_server.exe"
}

if ($Target -in @("all", "campus")) {
  Push-Location $campusDir
  & $pyinstaller --noconfirm --clean --onefile --name campus_login --paths . --distpath . --workpath .\build --specpath . campus_login.py
  Pop-Location
  Write-Output "Built $campusDir\campus_login.exe"
}
