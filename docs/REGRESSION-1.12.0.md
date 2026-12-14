# 墨舟 1.12.0 回归测试记录

测试设备：YUNCHU/win，日期 2026-12-14（Asia/Shanghai）。

集成 commit：`cc01002d3846ab152e948da0f0fab08f766edde6`（分支 `release/1.12.0`）。

## 基线（1.11.0）

| 检查 | 结果 |
| --- | --- |
| 基线版本 | 1.11.0（`23c9c1e`），76 IPC 通道，54 办事大厅服务，DawnUI 180 组件 / 5 集合 |
| `git status --porcelain` | 干净 |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | exit 0，14 个检查脚本 |
| `pnpm build` | exit 0，main / preload / renderer 全部产出 |

## 1.12.0 自动化检查

在集成 commit `cc01002` 上执行：

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | exit 0，17 个检查脚本全过 |
| `pnpm build` | exit 0，main / preload / renderer 全部产出 |

`pnpm test` 覆盖 17 个脚本：`check-catalog`、`check-contracts`、`check-ipc-docs`、`check-bridges`、`check-telegram`、`check-release`、`check-capabilities`、`check-timetable`、`check-security`、`check-dawnui`、`check-update`、`check-records`、`check-autosubmit`、`check-pdf`、`check-audit`、`check-email`、`check-inbox`。

关键断言：

- `check-ipc-docs.mjs`：IPC 文档覆盖 **79/79** 通道（1.11.0 为 76）。`package.json` 版本经 `check-release.mjs` 断言为 `1.12.0`，README 已含该版本号并保留 `Mozhou-Setup-<version>.exe` 安装包占位。
- `check-catalog.mjs`：54 项办事大厅服务与 54 份原生服务指南完整。
- `check-capabilities.mjs`：capability 层 70 actions。
- `check-dawnui.mjs`：vendor 180 组件 / 5 集合，CSS 完全隔离，bundle 不含 `eval` / `new Function`。

## 新增检查项（1.12.0）

- `check-audit.mjs`
  - 静态：`AuditPage` 默认排除心跳（`campus.status`）、导出沿用当前筛选、`database.ts` 存在审计动作 / 时间索引 DDL。
  - 运行时：TypeScript 转译真实 `campus.ts` / `database.ts`，在临时 `node:sqlite` 老库上验证索引自动补齐；30 次稳定 `probe` 不产生心跳暴涨；状态跳变 / 手动探测 / `reconnect` 各写一条；默认列表排除 `campus.status` 且显式过滤可显示。
- `check-email.mjs`
  - 静态：`EmailBridge` 存在，`platform = email`、`bridgeId = email-smtp`；使用 `imapflow` / `nodemailer` / `mailparser.simpleParser`；`getMailboxLock('INBOX', { readOnly: true })` 且不调用 `append` / `messageDelete` / `messageMove` / `messageFlagsAdd` 等写接口；凭据从 vault `host=email` 读取，不读 settings 明文密码；SMTP 发送 `confirmed !== true` 时抛 `CONFIRM_REQUIRED`；UID 游标持久化、`uidValidity` 变化重置游标；线程 id `email:private:<地址>` / `email:system`；连接失败返回 `connection: 'error'`，不写密码到日志。
  - 运行时：仅当提供 `MOZHOU_EMAIL_USER` + `MOZHOU_EMAIL_PASS`（可带 `MOZHOU_EMAIL_IMAP_HOST` / `MOZHOU_EMAIL_IMAP_PORT`）时做真实 IMAP 只读连接；无凭据跳过并 exit 0，凭据不出现在任何输出里。
- `check-inbox.mjs`
  - 直接加载 `src/main/services/bridges/inbox.ts`，用临时目录覆盖：`<platform>-*.jsonl` 文件名规范、schema 校验、跨平台串号、重复 `message id`、游标增量与回退、超限文件、空文件 / 空目录、错误信息不泄露消息正文。

## 14 页 CUA 验收矩阵

集成阶段已用 Electron 45 实机启动隔离 `userData` 做冒烟（设置页邮件卡片、消息中心邮件桥与筛选、PDF 全文检索真实 IPC、操作记录「显示心跳」筛选）。下列 14 页为最终 CUA 逐页验收清单，需 `@deepseek-ai/dsh-cua-bundle` 在安装版上逐页点击确认：

| # | 页面 | 验收要点 | 状态 |
| --- | --- | --- | --- |
| 1 | 总览 | 今日课程 / 待处理作业 / 消息摘要 / 状态卡渲染，无错误浮层 | 待验收 |
| 2 | 校园入口 | 22 个入口与分类正常 | 待验收 |
| 3 | 办事大厅 | 54 项服务列表与分类正常 | 待验收 |
| 4 | LMS 学习 | 任务列表渲染；附件 / 视频任务标「仅人工提交」；`tasks:open-window` 打开人工提交窗口并填入草稿 | 冒烟已覆盖提交窗口 |
| 5 | 我的课表 | 周次 / 导出 ICS·CSV / 同步按钮正常 | 待验收 |
| 6 | 学业档案 | 成绩 / 考试 / 费用 / 借阅四标签；未登录明确提示 | 待验收 |
| 7 | 知网与图书馆 | 正常渲染 | 待验收 |
| 8 | PDF 阅读 | 列出下载目录 PDF；`pdf:search` 全文检索返回命中页；扫描件提示「没有文本层」 | 冒烟已覆盖检索 |
| 9 | 校园网 | 状态卡渲染；心跳默认不进操作记录 | 待验收 |
| 10 | 消息中心 | QQ / 微信 / 邮件在线状态；邮件会话可筛选、可查看；发送弹确认框 | 冒烟已覆盖邮件桥 |
| 11 | 提醒中心 | 全部 / 未读 / 作业 / 消息 / 系统 / 校园网筛选正常 | 待验收 |
| 12 | 动效组件库 | 180 组件筛选页渲染 | 待验收 |
| 13 | 操作记录 | 默认不显示心跳；勾「显示心跳」后可见 `campus.status`；导出跟随当前筛选 | 冒烟已覆盖心跳筛选 |
| 14 | 设置 | 邮件 IMAP / SMTP 卡片与凭据保存、发送前确认开关；作业确认与自动提交开关 | 冒烟已覆盖邮件卡片 |

## 外部验证项

以下依赖真实外部端点，本轮集成未联调，需在最终验收或用户环境补齐：

- 真实 IMAP 收信 / SMTP 发信：需配置真实邮箱授权码，验证只读锁不标记已读、分页回填与 UID 增量、发送前确认链路。
- 真实 LMS 同步与人工提交：需登录真实学校会话，验证同步不覆盖本地 `status` / 三审三校 / 草稿 / 回执；附件 / 视频任务确认走人工窗口。
- PDF 全文检索：需用含文本层与扫描件两种真实 PDF 验证提取、索引与命中。
- Telegram / 飞书 / 钉钉：沿用 1.11.0 记录，本轮未重复验证。

## 已知风险

- 本机 `pnpm12` 的 strict-dep-builds 策略：`pnpm install` 会因 `electron-winstaller` / `esbuild` 报 `ERR_PNPM_IGNORED_BUILDS`，需加 `--config.strict-dep-builds=false`，lock 无变化。
- 未做 14 页全量 CUA 验收：集成阶段仅四项新 UI 冒烟，最终以 lead 的 CUA 逐页结果为准。
- 未运行 `release.ps1`、未 bump 安装包：本版只落版本号与文档，安装包哈希与 `installed.json` 待 `pnpm release` 阶段生成。
- `release/` 目录被 `.gitignore` 忽略：`release/notes-1.12.0.md` 只落盘副本，不随提交入库。
- **桥接游标先于消息落库（WP5 EmailBridge / WP7 GenericJsonlBridge 共用）**：两个桥接都在 `sync()` 返回前保存 IMAP UID / JSONL 文件游标，`MessageService.persist(snapshot)` 随后才写 SQLite。进程若在两步之间崩溃，本轮已读消息不会入库，且游标已经前移，下一轮不会重读。彻底修复需要把 `MessageBridge.sync` 改成「读快照 + ack 提交游标」两阶段接口并同步改 `messages.ts`，属于跨适配器协议改动，1.12.0 复审版不强行改；已在上游代码注释与本文件记录残余风险，建议 1.13 统一处理。
