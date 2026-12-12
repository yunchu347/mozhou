# 墨舟发布纪律

## 一句话

以后每次构建完墨舟，必须运行 `pnpm release`，让本机的安装版、绿色版、桌面快捷方式一起更新，不能只留一个安装包。

## 发布命令

```powershell
pnpm release
```

脚本 `scripts/release.ps1` 会依次：

1. 停止当前用户正在运行的墨舟进程；
2. 备份 `%APPDATA%\墨舟\data\mozhou.db`；
3. 执行 `pnpm typecheck`、`pnpm test`、`pnpm dist`；
4. 静默安装 `release\Mozhou-Setup-<版本>.exe`；
5. 校验安装版和绿色版 exe 的 `FileVersion`；
6. 重建桌面 `墨舟.lnk`，刷新图标缓存；
7. 写入 `release\installed.json`；
8. 启动安装版并确认主窗口出现。

脚本在启动前会清除 `ELECTRON_RUN_AS_NODE`，否则 DSH 子进程中的 Electron 会按 Node 模式秒退；脚本本身是 UTF-8 BOM，Windows PowerShell 5 才能正确读取中文路径和提示。

只打包、不安装时使用 `pnpm dist`。只用于中间检查，不能作为交付。

## 版本规则

- `package.json` 的 `version` 是唯一版本来源。
- 安装包文件名 `Mozhou-Setup-<version>.exe` 必须与它一致。
- 发布前手动提升版本号；同一版本可以重打包覆盖，但交付记录仍以 `installed.json` 为准。

## 回滚

- `release` 目录保留旧安装包；需要回滚时运行旧版 `Mozhou-Setup-<旧版本>.exe`。
- 用户数据库在 `%APPDATA%\墨舟\data\backups`，发布前自动备份。
- 安装失败时脚本不启动新版本，旧安装保持不变。

## 验收

- `release\installed.json.version` 与 `package.json.version` 一致。
- `%LOCALAPPDATA%\Programs\mozhou\墨舟.exe` 的 `FileVersion` 与目标版本一致。
- 桌面快捷方式指向该 exe。
- 应用启动后窗口标题为「墨舟」。
- 发布后至少检查首页、课表、提醒中心、消息中心、设置页五个界面。
