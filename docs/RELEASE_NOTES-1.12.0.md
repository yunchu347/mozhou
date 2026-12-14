# 墨舟 1.12.0 发布说明

## 新功能

- **LMS 同步不覆盖任务状态**：同步只合并课程与作业元数据（标题、类型、截止、链接等），已有任务保留本地 `status`、三审三校结果、草稿、提交回执与用户备注；只有库中不存在的新任务才按 `detected` 建档。
- **人工提交窗口**：LMS 任务新增 `tasks:open-window`，把草稿填进 LMS 页面由用户自己点提交，不写提交回执、不改任务状态；附件 / 视频类任务标注「仅人工提交」并给出提示，本版不做自动上传。
- **邮件桥接（IMAP / SMTP）**：新增 `EmailBridge`，`imapflow` 只读拉取 INBOX、`mailparser` 解析正文与附件、`nodemailer` 经 SMTP 发信；邮件不会被标记已读、移动或删除；凭据只存 Windows DPAPI 加密库（host `email`），UID 游标持久化，发送前必须在消息中心二次确认。
- **PDF 文本提取与全文检索**：新增 `pdf:search`，主进程逐页提取文字写入 SQLite `pdf_pages_fts`（trigram 分词，1–2 字走 LIKE 兜底）；扫描件无文本层时明确提示；1.11.0 的内置 Chromium PDF viewer（`pdf:open` / `plugins:true`）原样保留。

## 质量与加固

- **审计日志去噪与索引**：校园网 30 秒自动探测记为心跳、默认从「操作记录」排除，仅在线状态真实跳变或手动探测才落 `campus.status`；新增审计动作与时间索引，列表分页与导出不再全表扫描，导出跟随当前筛选。
- **JSONL 收件箱加固**：`<platform>-*.jsonl` 文件名严格校验、schema 校验、跨平台串号与重复 `message id` 去重、游标按 `{size, mtimeMs, lineCount, offset}` 增量与回退、单文件 / 单行 / 单条 / 条数上限，错误信息不泄露正文。
- 新增 `scripts/check-audit.mjs`、`scripts/check-email.mjs`、`scripts/check-inbox.mjs`，全部接入 `pnpm test`（共 17 个检查脚本）。
- `docs/IPC.md`、`docs/MESSAGE_BRIDGES.md` 同步补齐（79/79 IPC 通道）。

## 已知限制

- 邮件真实 IMAP / SMTP 收发需用户配置授权码后验证；无凭据时检查脚本跳过真实连接并 exit 0。
- 附件 / 视频类作业不自动提交，只走人工窗口；LMS 无 `lmsSubmitEndpoint` 时点提交只打开 LMS 首页，需人工导航到具体作业页粘贴草稿。
- 真实 LMS 同步与提交端点尚未逐门课程验证；未配置端点时按人工窗口处理并记 unknown。
- 消息中心邮件筛选空态文案只提示 QQ/微信桥接，未提示邮件（待改）。
- PDF 扫描件无文本层，全文检索无命中（数据层面）。

## 发布产物（1.12.0）

- 安装包：`release/Mozhou-Setup-1.12.0.exe`，348,620,999 字节（332.47 MB）。
- SHA256：`25FC4109758969863F9FA45608DB701E8F796A9730D9E929E29375955A399028`（与 `release/SHA256SUMS.txt`、`release/installed.json` 一致）。
- `release/installed.json`：`version = 1.12.0`，`installerSha256` 与实包一致。
- 安装版 FileVersion / ProductVersion：1.12.0 / 1.12.0.0；主窗口标题「墨舟」已拉起。
- 构建时间：2026/12/14 12:37:51。
- 14 页 CUA 真机验收 14/14 PASS（报告 `tmp/qa-cua-1.12.0/REPORT.md`）。
