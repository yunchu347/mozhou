param(
  [string]$Tag = "v1.7.0",
  [switch]$Force
)

# 从 GitHub Release 附件下载两个 sidecar exe 到 sidecars/ 对应目录。
# 仓库是私有仓库，所以优先用已登录的 gh CLI；没有 gh 时回退到 gh api 的匿名路径（会失败，需先 gh auth login）。

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$targets = @(
  @{ Asset = "captcha_server.exe"; Dir = "sidecars/captcha" },
  @{ Asset = "campus_login.exe"; Dir = "sidecars/campus" }
)

$repoSlug = (& git -C $root remote get-url origin) -replace '^https://github\.com/', '' -replace '\.git$', ''
if (-not $repoSlug -or $repoSlug -notmatch '/') { throw "无法从 git remote origin 解析仓库名" }
Write-Host "仓库：$repoSlug  标签：$Tag"

$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("mozhou-sidecars-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp -Force | Out-Null

try {
  foreach ($t in $targets) {
    $dest = Join-Path $root (Join-Path $t.Dir $t.Asset)
    if ((Test-Path $dest) -and -not $Force) {
      Write-Host "已存在，跳过：$($t.Dir)/$($t.Asset)（加 -Force 覆盖）"
      continue
    }
    Write-Host "下载 $($t.Asset) …"
    & gh release download $Tag --repo $repoSlug --pattern $t.Asset --dir $tmp --clobber
    $src = Join-Path $tmp $t.Asset
    if (-not (Test-Path $src)) { throw "下载失败：$($t.Asset)" }
    Copy-Item $src $dest -Force
    $mb = [math]::Round((Get-Item $dest).Length / 1MB, 1)
    Write-Host "  完成 → $($t.Dir)/$($t.Asset)  ($mb MB)"
  }
  Write-Host ""
  Write-Host "sidecar 就绪，现在可以 pnpm run build / pnpm run release" -ForegroundColor Green
} finally {
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
