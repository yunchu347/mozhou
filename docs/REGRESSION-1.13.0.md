# 墨舟 1.13.0 回归测试记录

测试设备：YUNCHU/win，日期 2026-12-14（Asia/Shanghai）。

- 基线：`release/1.12.0` HEAD `6ae4ea1`（`package.json` version 1.12.0，79 个 IPC 通道，54 项办事大厅服务，DawnUI 180 组件 / 5 集合，17 个检查脚本）。
- 1.13.0 收口分支：`release/1.13.0` HEAD `5b1ef5a`（`package.json` version 1.13.0，80 个 IPC 通道）。
- 工作树：提交前为干净状态；本文件与同批文档提交后由 lead 复核。

## 基线（1.12.0）

| 检查 | 结果 |
| --- | --- |
| 基线版本 | 1.12.0（`6ae4ea1`），79 IPC 通道，54 办事大厅服务，DawnUI 180 组件 / 5 集合 |
| `git status --porcelain` | 干净 |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | exit 0，17 个检查脚本 |
| `pnpm build` | exit 0，main / preload / renderer 全部产出 |

## 1.13.0 自动化检查

在 `release/1.13.0` HEAD `5b1ef5a` 上执行：

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | exit 0（2026-12-14 收口执行） |
| `pnpm test` | exit 0，24 个检查脚本全部通过（日志 `tmp/docs-113-final-test.log`） |
| `pnpm build` | exit 0，main / preload / renderer 全部产出（out/main/index.js 2,755.62 kB；renderer JS 1,516.96 kB） |
| `node scripts/check-release.mjs` | 输出 `release metadata ok: 1.13.0`，exit 0 |
| `node scripts/check-ipc-docs.mjs` | 输出 `ipc docs ok: 80 channels`，exit 0 |

`pnpm test` 覆盖 24 个脚本：

`check-catalog`、`check-contracts`、`check-ipc-docs`、`check-bridges`、`check-telegram`、`check-release`、`check-capabilities`、`check-timetable`、`check-security`、`check-dawnui`、`check-update`、`check-records`、`check-autosubmit`、`check-pdf`、`check-audit`、`check-email`、`check-inbox`、`check-lms-sync`、`check-cursor-ack`、`check-campus-credential`、`check-data-health --self-test`、`check-data-113`、`check-package`、`check-ui`。

关键断言：

- `check-ipc-docs.mjs`：IPC 文档覆盖 **80/80** 通道（1.12.0 为 79，新增 `app:cleanup`）；`package.json` 版本经 `check-release.mjs` 断言为 `1.13.0`，README 含 `1.13.0` 并保留 `Mozhou-Setup-<version>.exe` 安装包占位。
- `check-release.mjs`：输出 `release metadata ok: 1.13.0`。
- `check-security.mjs`：覆盖 LMS 端点白名单、非 LMS 源不读 Cookie、`llmApiKey` 明文写入拒绝、审计脱敏、CSV 公式前缀转义、主窗口 / WebView / iframe 导航守卫。
- `check-lms-sync.mjs`：覆盖不完整同步不改 `approved` / `submitting`、到期任务不误标 `expired`、空活动列表正常、错误指纹 10 分钟限流。
- `check-cursor-ack.mjs`：persist 抛错时游标不推进；真实 SQLite 验证消息成功后才提交游标；重复重放不重复插入；无 `cursorCommit` 的旧桥接保持原行为。
- `check-campus-credential.mjs`：断言 campus 密码走 stdin、argv 不再携带凭据、sidecar 协议冒烟。
- `check-data-113.mjs`：`user_version=1`、`schema_migrations` 幂等、`safeJsonParse`、`saveTimetable` 事务、审计心跳 7 天 / 普通 90 天、备份 `prune(7)` 不删非标准备份、restore 失败回滚并 reopen。
- `check-data-health.mjs --self-test`：`integrity_check`、`user_version`、`schema_migrations`、重复行只检测不删除、孤儿消息统计。
- `check-package.mjs`：`build.files` 只允许 `out` / `resources` / `package.json`，asar ≤ 20MB，asar 根目录无 `node_modules`。
- `check-ui.mjs`：课程名清洗、设置锚点、侧栏徽标去重、按 key debounce / 卸载 flush、数据健康页与 `app:cleanup` 四处同步。
- `check-dawnui.mjs`：180 组件 / 5 集合、CSS 隔离、无 `eval` / `new Function`、`MAX_LAB_MOUNTS=14`、虚拟网格、无挂载停钟、timer owner 清理。

## 修复项与新增功能（相对 1.12.0）

| 类别 | 项目 | 实现 | 验收 |
| --- | --- | --- | --- |
| 安全 | LMS 端点白名单 / Cookie 不外带 | `lmsEndpoint.ts` 只允许空串、单 `/` 相对路径、`https://lms.ahmu.edu.cn` 同源绝对地址；validators 保存时校验，`lms.submitText` 使用前二次校验；非 LMS 源不读 Cookie、不发请求 | `check-security` 运行时断言：外网端点拒绝、非 LMS 源 0 请求 / cookiesRead=0 |
| 安全 | 模型 API Key 迁 DPAPI | 移除 `AppSettings.llmApiKey`，新增 `llmApiKeySet`；启动迁移到 vault `llm/api-key`，回读一致才删旧值；设置页只显示已保存 / 未保存 | `check-security` 断言明文写入拒绝、迁移回读一致、设置页显示状态 |
| 安全 | 审计脱敏 / CSV 防注入 | `redactAuditDetail` 统一脱敏；`AuditPage` 二次脱敏；`sanitizeCsvCell` 对 `=`、`+`、`-`、`@`、制表符、回车前缀补单引号 | `check-security` 运行时断言 |
| 安全 | 校园网密码改走 stdin | `campus.ts` stdio pipe + 单行 JSON；`campus_login.py` 支持 stdin 并保留旧 CLI；`build_sidecars.ps1 -Target campus`；release 构建后协议冒烟 | `check-campus-credential` 静态 + 运行时 |
| 安全 | 主窗口 / WebView / iframe 导航封锁 | 主窗口 `will-navigate` / `will-redirect` 只允许 renderer file:// 或开发 URL；WebView 强制 `persist:mozhou`；`will-frame-navigate` 拦截子框架越权；LMS 提交窗口拒绝弹窗并限制 LMS / authserver 导航 | `check-security` 断言 |
| 安全 | 更新哈希复核 | 下载记录 `downloadedDigest`；`install()` 重算 SHA256 与记录比对，不一致删除并拒绝安装；旧安装包移入 `downloads/old` | `check-update` + `check-package` |
| 稳定性 | LMS 同步完整性 | `LmsSyncResult.complete` / `errors`；不完整同步不对账；空活动列表正常；错误指纹限流 | `check-lms-sync` |
| 稳定性 | 桥接两阶段游标 | `BridgeSnapshot.cursorCommit`；`persistBridgeSnapshot` 消息事务成功后才写 `bridge_kv`；at-least-once | `check-cursor-ack` |
| 性能 | DawnUI 性能优化 | 可视区挂载 / 网格虚拟化 / 最多 14 个实时组件；无 live 停钟；计时器 owner 清理；containment | `check-dawnui` 断言 + CUA 动效页复测 |
| 体积 | 打包瘦身 | `build.files` 去除 `node_modules`；移除 `electron-updater` / `piscina`；asar 4.38MB，安装包约 282MB | `check-package`，asar ≤ 20MB |
| 数据 | 备份 / 审计 / 临时数据治理 | 启动 `prune(7)` + `startHousekeeping()`；心跳 7 天 / 普通 90 天；`VACUUM INTO` 备份 + `integrity_check`；`cleanup-temp.ps1` 默认 dry-run 走回收站；`cleanup-audit.mjs` dry-run | `check-data-113` / `check-data-health` |
| 数据 | 数据健康页 + `app:cleanup` | 侧栏「数据健康」：备份份数、审计行数 / 心跳、磁盘占用、桥接游标、重复消息报告；`app:cleanup` 清理 WebView 缓存 / 旧备份（二次确认） | `check-ui` + CUA |
| UI | UI 一致性 | 课程名模板串清洗（LMS / 课表 / 总览 / 数据库落库读取）；设置「桥接设置」锚点滚动；侧栏未读按会话去重；按 key debounce + 卸载 flush；桥接状态文案统一 | `check-ui` + CUA |
| 数据 | schema 版本化 / 数据健壮性 | `PRAGMA user_version=1`、`schema_migrations` 基线 `1.13.0`；`listTasks` 四处 `safeJsonParse`；`saveTimetable` `BEGIN IMMEDIATE` / `ROLLBACK`；restore 成功 / 失败都 reopen | `check-data-113` 运行时断言 |

## 安装版验收模板（1.13.0）

以下为最终实测值，以实际产物为准：

| 项 | 值 |
| --- | --- |
| 安装包 | `release/Mozhou-Setup-1.13.0.exe` |
| 大小 | 295,796,939 字节 / 282.09 MB |
| SHA256 | `F14BF0995A2B989275B9A8A83DEA5614E2F868E05D62353E1D49CCAA5A1F1BC0` |
| `release/SHA256SUMS.txt` | 与实包同值 `F14BF0995A2B989275B9A8A83DEA5614E2F868E05D62353E1D49CCAA5A1F1BC0  Mozhou-Setup-1.13.0.exe` |
| `release/installed.json` | `version = 1.13.0`，`installerSha256` 与实包一致（同值）；`installedAt=2026-12-14T09:09:45Z`（本地 17:09:45） |
| `release/latest.yml` | `version: 1.13.0`，`size: 295796939` |
| 安装版 FileVersion / ProductVersion | 1.13.0 / 1.13.0.0 |
| 主窗口 | 标题「墨舟」拉起并正常响应（PID 37136，`Responding=True`） |
| 构建时间 | 2026/12/14 17:08:32 |
| 代码签名 | electron-builder 无证书，跳过签名（安装包 NotSigned，SmartScreen 可能提示；沿用既有，非阻塞） |

## 15 页 CUA 真机验收矩阵（1.13.0）

由 `@deepseek-ai/dsh-cua-bundle` 在 1.13.0 安装版上逐页点击验收；页面数据依赖外部登录 / 凭据的，页面本身 PASS、数据项记 BLOCKED。CUA 必须使用隔离 `userData`，不得污染真实任务与审计数据。

| # | 页面 | 检查点 | 数据依赖 |
| --- | --- | --- | --- |
| 1 | 总览 | 页面渲染、待确认 / 未读 / 同步状态、课程名无模板串 | 本地 DB |
| 2 | 校园入口 | 22 个入口、分类与搜索 | 本地 catalog |
| 3 | 办事大厅 | 54 项服务、分类筛选 | 本地 catalog |
| 4 | LMS 学习 | 任务列表、三审结果、`complete` 同步状态、课程名清洗 | LMS 登录 / 本地快照 |
| 5 | 我的课表 | 周次、ICS / CSV 导出、课程名清洗 | 教务会话 / 缓存 |
| 6 | 学业档案 | 成绩 / 考试 / 费用 / 借阅标签与空态 | 学校账号（BLOCKED 可接受） |
| 7 | 知网与图书馆 | 检索框、常用资源、应用内阅读入口 | WebVPN / 外部站点 |
| 8 | PDF 阅读 | 全文检索、扫描件提示、应用内打开 | 下载目录 PDF |
| 9 | 校园网 | 在线状态、运营商、内网 IP、自动重登、凭据状态 | 校园网会话 / sidecar |
| 10 | 消息中心 | 桥接状态、QQ / 微信 / 邮件 / Telegram 文案、未读口径 | 本地索引 / 外部桥接 |
| 11 | 提醒中心 | 未读筛选、无 CUA 遗留测试数据 | 本地 DB |
| 12 | 动效组件库 | 180 组件、可视区挂载 ≤14、无持续高 CPU、滚动流畅 | 本地 vendor |
| 13 | 操作记录 | 默认排除心跳、显示心跳、导出跟随筛选、脱敏 | 本地 DB |
| 14 | 设置 | 版本 1.13.0、模型 Key 状态、邮件 / Telegram、作业确认开关、桥接锚点 | 本地设置 / DPAPI |
| 15 | 数据健康 | 备份份数 / 审计行数 / 心跳 / 磁盘 / 桥接游标；清理二次确认 | 本地 DB / 文件系统 |

## 外部验证项

以下依赖真实外部端点，本轮自动化与 CUA 不能替代：

- 真实 IMAP 收信 / SMTP 发信：需真实邮箱授权码，验证只读锁不标记已读、UID 增量、发送前确认。
- 真实 LMS 同步与人工提交：需真实学校会话，验证不覆盖本地 `status` / 三审三校 / 草稿 / 回执；空活动列表与部分课程失败不误伤。
- Telegram / 飞书 / 钉钉：需真实 Bot Token / Webhook 验证。
- 知网 / 万方 / PubMed / WebVPN：需校园网与学校账号验证真实检索。
- 自动更新：需真实 GitHub Release 发布后验证版本发现、哈希复核、旧安装包清理与安装链路。

## 已知残余风险

- 真实外部端点未联调：真实 IMAP / SMTP、LMS、Telegram / 飞书 / 钉钉、知网 / WebVPN 均待用户环境验证。
- 安装包无代码签名证书，SmartScreen / 杀毒软件可能提示；非代码缺陷。
- 生产依赖 0 漏洞，但 dev 依赖仍有 25 项 audit 漏洞，记录为后续维护项。
- PDF 扫描件无文本层，全文检索无命中（数据层面）。
- QQ 本地索引可用，但 LLBot OneBot API 可能 `fetch failed`，实时回复能力受外部进程影响。
- 数据健康页对 `chat_messages` 重复只检测报告，不自动删除；非标准备份只列清单，不自动删除。
- `release/` 历史目录仍保留旧安装包，属于本机磁盘治理项；本版未自动清理历史 release 文件。
- 本机 `pnpm` strict-dep-builds 策略可能导致 `pnpm install` 报 `ERR_PNPM_IGNORED_BUILDS`，需 `--config.strict-dep-builds=false`。
- `release/` 目录被 `.gitignore` 忽略：`release/notes-1.13.0.md`、`release/SHA256SUMS.txt`、`release/installed.json` 均为落盘副本，不随文档提交入库。

## 最终构建与安装（1.13.0）

在 `release/1.13.0` HEAD `5b1ef5a`（`package.json` version 1.13.0，`git status --porcelain` 为空）上执行 `pnpm release`；`pnpm typecheck` / `pnpm test` / `pnpm build` / `pnpm release` 均 exit 0，`check-release` 输出 `release metadata ok: 1.13.0`。

| 项 | 值 |
| --- | --- |
| 安装包 | `release/Mozhou-Setup-1.13.0.exe` |
| 大小 | 295,796,939 字节（282.09 MB） |
| SHA256 | `F14BF0995A2B989275B9A8A83DEA5614E2F868E05D62353E1D49CCAA5A1F1BC0` |
| `release/SHA256SUMS.txt` | 同值：`F14BF0995A2B989275B9A8A83DEA5614E2F868E05D62353E1D49CCAA5A1F1BC0  Mozhou-Setup-1.13.0.exe` |
| `release/installed.json` | `version=1.13.0`，`installerSha256` 与实包一致；`installedAt=2026-12-14T09:09:45Z`（本地 17:09:45），`buildDate=2026-12-14T09:08:32Z` |
| `release/latest.yml` | `version: 1.13.0`，`size: 295796939` |
| 安装版 | `%LOCALAPPDATA%\Programs\mozhou\墨舟.exe`，FileVersion=1.13.0 / ProductVersion=1.13.0.0 |
| 主窗口 | 标题「墨舟」，HWND 5113944，PID 37136，`Responding=True` |
| 启动日志 | `%APPDATA%\墨舟\logs\main.log` 记录 `[app] 墨舟启动 {"version":"1.13.0"}` |
| 构建时间 | 2026/12/14 17:08:32 |
| 构建报告 | `release/build-logs-1.13.0/REPORT.md`（`01-typecheck` / `02-test` / `03-build` / `04-release` 日志） |
| 代码签名 | electron-builder 无证书，跳过签名；安装包 NotSigned，SmartScreen 可能提示（非阻塞） |

包内容核验：

- `release/win-unpacked/resources/app.asar`：4,593,591 字节（4.38 MB，远低于 20 MB 上限）。
- `release/win-unpacked/resources/app.asar.unpacked/out/main/chunks`：存在（`helpers-CB049gLf.js` 1,646 字节、`messageWorker.js` 1,770 字节）。
- campus sidecar `campus_login.exe`：5,865,303 字节，SHA256 `099A89C23CADF7887F5B6A05F08C556E57B46B561EA83FE2C844266936024658`；stdin `{"mode":"status"}` 返回 `ok:true`、`online:true`；与主仓重建 exe 的 SHA256 一致。

安装流程：`pnpm release` 停止旧进程 4 个 → `VACUUM INTO` 备份数据库（`mozhou-20261214-170808.db`，9,138,176 字节，`integrity=ok`，按保留策略清理 9 个旧备份）→ 重建 campus sidecar → `pnpm dist` 生成 NSIS 安装包 → 静默安装 `/S` exit 0 → 校验版本、刷新桌面 / 开始菜单快捷方式、写 `installed.json`、拉起主窗口。

## CUA 实测（1.13.0）

使用 `@deepseek-ai/dsh-cua-bundle` 的 `cua_run_code`（CUA 窗口操作 + UIA + 截图）在 1.13.0 安装版上逐页点击验收，测试时间 2026-12-14 17:12–17:36（Asia/Shanghai）。

- 被测程序：`%LOCALAPPDATA%\Programs\mozhou\墨舟.exe`，FileVersion 1.13.0 / ProductVersion 1.13.0.0。
- 隔离环境：打包版不读 `MOZHOU_USER_DATA`（`!app.isPackaged` 保护），改用 `--user-data-dir=tmp/qa-cua-1.13.0/userdata`；启动前从真实库只读快照（`real-snapshot-before.db`，含 WAL 一致视图）复制为隔离库，未复制 `vault.bin` 与用户凭据。
- 报告：`tmp/qa-cua-1.13.0/REPORT.md`；截图目录：`tmp/qa-cua-1.13.0/pages/`（15 页 + 专项截图 + `_contact.png` 汇总）。

结果：**15/15 页面 PASS**，无崩溃、无错误浮层、无白屏、无 P1 阻断。对 15 页 UIA Document 全文扫描 `加载失败` / `出错了` / `发生错误` / `未响应` / `崩溃` / `Error:` / `undefined` / `NaN` 全部 0 命中。

| # | 页面 | 结果 |
| --- | --- | --- |
| 1 | 总览 | PASS（17 在修课程、1 待确认、62 未读提醒、校园网在线） |
| 2 | 校园入口 | PASS（22 入口，应用内打开） |
| 3 | 办事大厅 | PASS（54 项服务，学生 22 / 教职工 22 / 单位 17） |
| 4 | LMS 学习 | PASS（1 项进行中，待确认任务保持 awaiting-review，草稿 850 字，课程名无模板串） |
| 5 | 我的课表 | PASS（第 16 周，ICS / CSV 导出） |
| 6 | 学业档案 | PASS（数据 BLOCKED：需学校账号，空态正常） |
| 7 | 知网与图书馆 | PASS（外网检索未实际执行） |
| 8 | PDF 阅读 | PASS（`qa-test-1.11.pdf`，扫描件提示正常，viewer 有非阻断 AX 提示） |
| 9 | 校园网 | PASS（在线、Dr.COM EPortal、自动重登已启用） |
| 10 | 消息中心 | PASS（796 条未读 · 20 会话，桥接状态分层正确） |
| 11 | 提醒中心 | PASS（62 条未读、筛选正常；遗留历史通知见 P2） |
| 12 | 动效组件库 | PASS（180 组件，挂载 8 / 排队 0，性能见 P2） |
| 13 | 操作记录 | PASS（默认 232 条，显示心跳 13461 条） |
| 14 | 数据健康 | PASS（备份 0、审计 13461 行 / 心跳 98.3%、磁盘 12.9 MB、QQ 游标 62 会话） |
| 15 | 设置 | PASS（版本 1.13.0，构建时间 2026/12/14 17:08:32；模型 Key / 邮件 / Telegram 未保存） |

1.13 专项验收：

- 设置模型 Key：隔离库 `settings` 表无任何 `llm*` key（尤其无 `llmApiKey`），界面显示「未保存」，提示只存 DPAPI、不明文入库。
- Telegram / 邮件未配置：Telegram 卡片「未保存 Token」、启用关；邮件卡片「未保存凭据」，IMAP 993/TLS、SMTP 465/TLS，发送前人工确认默认开。
- 作业确认与自动提交：「作业确认与自动提交」默认未勾选，`autoSubmitAfterConfirm=false`，`confirmBeforeSubmit` 强制 true。
- 数据健康：备份 0 份（未复制真实备份目录）、审计 13461 行（心跳 13229、98.3%）、磁盘 12.9 MB（DB 8.9 / WAL 3.9 / 日志 144 B / 备份 0 / WebView 缓存 0）、QQ 桥接游标 62 会话；「清理缓存」二次确认弹窗可打开、可取消。
- 消息中心：顶部「796 条未读消息 · 20 个未读会话」；QQ NT 本地索引 62 会话 / 7303 条，LLBot 实时写入不可用（fetch failed）。
- LMS：唯一待确认任务全程 `awaiting-review` / `needs_user=1`，仅只读查看 850 字草稿后收起，未确认、未提交、未改动。
- 操作记录：默认「最近 232 条」无校园网心跳，「显示心跳」切换后「最近 13461 条」，导出 CSV 按钮存在。
- 动效组件库：180 组件，滚动虚拟化只挂载 8 个 / 排队 0 / 跟踪计时器 3；10s 采样 renderer 6.391 CPU 秒 = 63.5% 单核（3.5% 全核，本机 18 线程），GPU 3D 平均 5.3% / 峰值 5.6%；切到总览闲置 10s = 0.47% 单核。
- PDF：1 个 `qa-test-1.11.pdf`（扫描件无文本层，提示「扫描件没有文本层，无法提取文字」）；应用内打开独立窗口 1284×1018，显示 1/1 页、90%。
- 版本：设置「关于与维护」显示 1.13.0，构建时间 2026/12/14 17:08:32。

真实 profile 前后指纹（真实实例 PID 37136 全程运行、未重启、未操作）：

| 指标 | 测试前 | 测试后 | 判定 |
| --- | --- | --- | --- |
| tasks 行数 | 3 | 3 | 不变 |
| tasks 业务字段指纹（排除 updated_at） | 4607c87e2fff5d47 | 4607c87e2fff5d47 | 不变 |
| notifications 行数 | 62 | 62 | 不变（指纹一致） |
| audit_logs 总行数 | 13459 | 13459 | 不变 |
| campus.status 行数 | 13227 | 13227 | 不变 |
| 非心跳 audit 行数 / 指纹 | 232 / 78f6de878a006dff | 232 / 78f6de878a006dff | 不变 |

结论：没有测试导致的真实库写入；唯一差异是真实运行实例对「唯一待确认任务」的 `updated_at` 做了自身 120s 定时更新（status 仍 awaiting-review / needs_user=1），业务字段与状态不变。

P2 记录（不阻断）：

1. 动效组件库 renderer 单核 CPU 63.5%（全核 3.5%，未达「≤20% 单核」理想值）；较 1.12.0 的 133.9% 已下降约 52.6%，建议继续收敛离屏组件的计时器 / 动画帧循环。
2. PDF 内置 viewer 可访问性层提示「无法访问此 PDF 文件。无法下载文本提取文件，请稍后再试。」；视觉渲染正常，同 1.11.0 已知非阻断问题。
3. 提醒中心保留上一轮 CUA 验收遗留的「已确认 / 进入提交队列」通知，与当前任务 awaiting-review 不一致；属所复制真实库中的历史测试数据，非本轮产生、非本轮代码回归。
