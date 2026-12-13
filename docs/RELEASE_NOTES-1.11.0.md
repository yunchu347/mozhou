# 墨舟 1.11.0 发布说明

## 新功能

- **Telegram 消息桥接**：接入 Telegram Bot API 长轮询，支持会话同步、历史消息、未读计数和文本发送；Bot Token 保存于 DPAPI 加密库，不写入设置或日志。
- **作业确认闸**：作业进入待审时发出 Windows 通知，支持一键/批量确认；`autoSubmitAfterConfirm` 默认关闭，开启后也只处理已确认且三审全过的任务，并对提交回执复核。
- **PDF 应用内阅读**：新增 PDF 阅读页，使用 Electron 内置只读 PDF viewer 打开下载目录中的 PDF；限定 `.pdf`、下载目录与 100MB 上限。

## 质量与文档

- 新增 `scripts/check-telegram.mjs`、`scripts/check-autosubmit.mjs`、`scripts/check-pdf.mjs`，全部接入 `pnpm test`。
- 补齐 `docs/IPC.md`、`docs/MESSAGE_BRIDGES.md` 与 `docs/spike/PDF_SPIKE.md`。
- `pnpm typecheck`、`pnpm test`、`pnpm build` 通过；1.10.2 基线检查全部保持通过。

## 已知限制

- Telegram 未配置 Token 时显示未配置；真实网络收发需用户配置 Token 后验证。
- LMS 真实提交端点尚未逐个课程验证；未配置端点时仍走人工窗口。
- PDF 打包安装版需再做一次真机打开验证。
