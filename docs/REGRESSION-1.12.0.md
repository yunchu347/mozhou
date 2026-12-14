# 墨舟 1.12.0 回归测试记录

测试设备：YUNCHU/win，日期 2026-12-14（Asia/Shanghai）。

集成 commit：`cc01002d3846ab152e948da0f0fab08f766edde6`；发布 HEAD：`6141258`（分支 `release/1.12.0`），`package.json` version 1.12.0。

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

最终构建（HEAD `6141258`）上 `pnpm typecheck` / `pnpm test` / `pnpm build` 亦均 exit 0。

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

## 最终构建与安装（1.12.0）

由 final-build 在 `release/1.12.0` HEAD `6141258`（`package.json` 1.12.0）上执行 `pnpm release`（`release.ps1`）完成，`pnpm typecheck` / `pnpm test` / `pnpm build` 均 exit 0：

| 项 | 值 |
| --- | --- |
| 安装包 | `release/Mozhou-Setup-1.12.0.exe` |
| 大小 | 348,620,999 字节（332.47 MB） |
| SHA256 | `25FC4109758969863F9FA45608DB701E8F796A9730D9E929E29375955A399028` |
| `release/SHA256SUMS.txt` | 与实包一致（同一 SHA256 单行） |
| `release/installed.json` | `version = 1.12.0`，`installerSha256` 与实包一致 |
| 安装版 FileVersion / ProductVersion | 1.12.0 / 1.12.0.0 |
| 主窗口 | 标题「墨舟」已拉起并正常响应 |
| 构建时间 | 2026/12/14 12:37:51 |

安装版路径 `C:\Users\chuyu\AppData\Local\Programs\mozhou\墨舟.exe`；桌面与开始菜单快捷方式均指向该 exe。构建过程停止 4 个旧进程、备份数据库到 `%AppData%\墨舟\data\backups\mozhou-20261214-123742.db`，静默覆盖安装成功。electron-builder 无代码签名证书，6 处跳过签名（沿用既有，非阻塞）。

## 14 页 CUA 真机验收

由 `@deepseek-ai/dsh-cua-bundle`（qa-cua-112）在安装版上逐页点击验收，2026-12-14 12:44–13:20，主窗口标题「墨舟」（windowId 1117002，1757×1163）。报告 `tmp/qa-cua-1.12.0/REPORT.md`，截图 `tmp/qa-cua-1.12.0/final/`。结果 **14/14 PASS**，无崩溃、无错误浮层；6 项页面数据依赖外部登录 / 凭据，标 BLOCKED（页面本身 PASS）。

| # | 页面 | 结果 | 关键观察 |
| --- | --- | --- | --- |
| 1 | 总览 | PASS | 待确认 1、未读提醒 60、待处理作业、同步状态正常 |
| 2 | 校园入口 | PASS | 22 个入口 |
| 3 | 办事大厅 | PASS | 54 项服务 |
| 4 | LMS 学习 | PASS | 任务 / 课程列表渲染；课程名残留占位符 `习近平`（见 UI 观察） |
| 5 | 我的课表 | PASS | 第 16 周、导出 ICS/CSV、同步正常；同见占位符 |
| 6 | 学业档案 | PASS（页面）/ BLOCKED（数据） | 成绩「需要登录」、其余未同步 |
| 7 | 知网与图书馆 | PASS | 检索框、常用资源渲染 |
| 8 | PDF 阅读 | PASS | 全文检索、下载目录 1 个 PDF |
| 9 | 校园网 | PASS | 在线状态卡、内网 IP、自动重登 |
| 10 | 消息中心 | PASS | 邮件离线、QQ/微信在线、筛选项齐全；邮件空态文案见 UI 观察 |
| 11 | 提醒中心 | PASS | 60 条未读、筛选正常 |
| 12 | 动效组件库 | PASS | 180 组件挂载 |
| 13 | 操作记录 | PASS | 默认 232 条（不含心跳），显示心跳后 13457 条 |
| 14 | 设置 | PASS | 邮件 IMAP/SMTP 卡片、作业确认开关、版本 1.12.0 |

### 新功能验收（CUA 实测）

- 设置邮件卡（IMAP/SMTP）：PASS；字段与「发送前人工确认」开关齐全，未保存凭据时「清除凭据」隐藏，符合预期。
- 消息中心邮件桥：离线、0 会话；筛选「邮件」可用，但空态文案仅提示「接 QQ 或微信桥接」未提邮件（P2）。
- PDF 全文检索：输入「Mozhou」→「0 条命中」；「已索引 0 份 PDF；扫描件 1 份；1 份无法检索」；扫描件明确提示「没有文本层」（P2 / 数据原因）。
- PDF 应用内打开：通过内置 Chromium viewer 独立窗口打开「qa-test-1.11」，渲染与工具栏正常。
- 操作记录：默认列表不含 `campus.status`；勾选「显示心跳」后可见连续校园网状态记录；导出跟随当前筛选（单次上限 500 条）。
- LMS：当前无附件 / 视频任务，相关提示无法点验；人工提交入口点「提交」后 toast 称「已打开 LMS 作业页」，实际打开的是 LMS 首页「首页 - 安徽医科大学」而非具体作业页（P2）。
- 版本与构建时间：设置「关于与维护」显示 1.12.0 / 2026/12/14 12:37:51。

### UI 观察

- 未替换模板占位符：LMS 课程卡、我的课表、LMS 学校页课程列表出现 `习近平法治思想概论`（原样显示，疑似上游数据占位符，用户可见）。
- 消息中心邮件筛选空态文案不准确：只提示接 QQ/微信，未提示邮件桥接。
- LMS 未配置提交接口时文案与行为不一致：toast 说「已打开 LMS 作业页」，实际打开首页且未定位具体作业。
- PDF 扫描件 viewer 的 UIA 树报「无法访问此 PDF 文件。无法下载文本提取文件」，画面渲染正常（扫描件无文本层的预期提示）。

## 外部验证项

以下依赖真实外部端点，本轮未联调，需在用户环境补齐：

- 真实 IMAP 收信 / SMTP 发信：需配置真实邮箱授权码，验证只读锁不标记已读、分页回填与 UID 增量、发送前确认链路。
- 真实 LMS 同步与人工提交：需登录真实学校会话，验证同步不覆盖本地 `status` / 三审三校 / 草稿 / 回执；附件 / 视频任务确认走人工窗口；提交端头未配置时按人工导航处理。
- PDF 全文检索：需用含文本层与扫描件两种真实 PDF 验证提取、索引与命中。
- Telegram / 飞书 / 钉钉：沿用 1.11.0 记录，本轮未重复验证。

## 已知风险

- **桥接游标先于消息落库（WP5 EmailBridge / WP7 GenericJsonlBridge 共用，P2）**：两个桥接都在 `sync()` 返回前保存 IMAP UID / JSONL 文件游标，`MessageService.persist(snapshot)` 随后才写 SQLite。进程若在两步之间崩溃，本轮已读消息不会入库且游标已前移，下一轮不会重读。彻底修复需要把 `MessageBridge.sync` 改成「读快照 + ack 提交游标」两阶段接口并同步改 `messages.ts`，属跨适配器协议改动，1.12.0 不强行改；已在上游代码注释与本文件记录残余风险，建议 1.13 统一处理。
- **SMTP 未配置时发送按钮仍可点（P2）**：未配置 SMTP 时消息中心邮件发送按钮仍可点击，需在无凭据时禁用或前置拦截；当前依赖后端 `CONFIRM_REQUIRED` 与连接失败返回 `connection: 'error'` 兜底。
- **LMS 人工提交打开首页而非具体作业页（P2）**：无 `lmsSubmitEndpoint` 时点「提交」只打开 LMS 首页，未定位具体作业 / 编辑器，只能人工继续导航并粘贴草稿。
- **消息中心邮件空态文案（P2）**：筛选「邮件」时空态只提 QQ/微信桥接，未提邮件。
- **未替换模板占位符**：LMS / 课表课程名出现 `习近平` 原样显示（疑似上游数据占位符）。
- **PDF 扫描件无文本层**：扫描件无法提取文字、全文检索无命中（数据层面，非代码缺陷）。
- **真实外部端点未联调**：真实 IMAP / SMTP 收发、真实 LMS 同步与提交、Telegram / 飞书 / 钉钉均待真实凭据 / 会话验证（见「外部验证项」）。
- 本机 `pnpm12` 的 strict-dep-builds 策略：`pnpm install` 会因 `electron-winstaller` / `esbuild` 报 `ERR_PNPM_IGNORED_BUILDS`，需加 `--config.strict-dep-builds=false`，lock 无变化。
- `release/` 目录被 `.gitignore` 忽略：`release/notes-1.12.0.md`、`release/SHA256SUMS.txt`、`release/installed.json` 均为落盘副本，不随本次文档提交入库。
