# 墨舟 1.13.0 回归测试记录

测试设备：YUNCHU/win，日期 2026-12-14（Asia/Shanghai）。

- 基线：`release/1.12.0` HEAD `6ae4ea1`（`package.json` version 1.12.0，79 个 IPC 通道，54 项办事大厅服务，DawnUI 180 组件 / 5 集合，17 个检查脚本）。
- 1.13.0 收口分支：`release/1.13.0` HEAD `d350fd2`（`package.json` version 1.13.0，80 个 IPC 通道）。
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

在 `release/1.13.0` HEAD `d350fd2` 上执行：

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
| 体积 | 打包瘦身 | `build.files` 去除 `node_modules`；移除 `electron-updater` / `piscina`；asar 4.38MB，安装包约 123MB | `check-package`，asar ≤ 20MB |
| 数据 | 备份 / 审计 / 临时数据治理 | 启动 `prune(7)` + `startHousekeeping()`；心跳 7 天 / 普通 90 天；`VACUUM INTO` 备份 + `integrity_check`；`cleanup-temp.ps1` 默认 dry-run 走回收站；`cleanup-audit.mjs` dry-run | `check-data-113` / `check-data-health` |
| 数据 | 数据健康页 + `app:cleanup` | 侧栏「数据健康」：备份份数、审计行数 / 心跳、磁盘占用、桥接游标、重复消息报告；`app:cleanup` 清理 WebView 缓存 / 旧备份（二次确认） | `check-ui` + CUA |
| UI | UI 一致性 | 课程名模板串清洗（LMS / 课表 / 总览 / 数据库落库读取）；设置「桥接设置」锚点滚动；侧栏未读按会话去重；按 key debounce + 卸载 flush；桥接状态文案统一 | `check-ui` + CUA |
| 数据 | schema 版本化 / 数据健壮性 | `PRAGMA user_version=1`、`schema_migrations` 基线 `1.13.0`；`listTasks` 四处 `safeJsonParse`；`saveTimetable` `BEGIN IMMEDIATE` / `ROLLBACK`；restore 成功 / 失败都 reopen | `check-data-113` 运行时断言 |

## 安装版验收模板（1.13.0）

发布后由 lead / final-build 填写以下表格；哈希、大小与时间必须以实际产物为准，不得提前填写：

| 项 | 值 |
| --- | --- |
| 安装包 | `release/Mozhou-Setup-1.13.0.exe` |
| 大小 | 待发布后填（字节 / MB） |
| SHA256 | 待发布后填 |
| `release/SHA256SUMS.txt` | 与实包一致（待发布后填） |
| `release/installed.json` | `version = 1.13.0`，`installerSha256` 与实包一致（待发布后填） |
| 安装版 FileVersion / ProductVersion | 1.13.0 / 1.13.0.0（待发布后核验） |
| 主窗口 | 标题「墨舟」拉起并正常响应（待发布后核验） |
| 构建时间 | 待发布后填 |
| 代码签名 | electron-builder 无证书，跳过签名（沿用既有，非阻塞） |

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

## 最终构建与安装（1.13.0，待发布后填）

本节由 lead / final-build 在 `release/1.13.0` 最终 HEAD 上执行 `pnpm release` 后填写。要求：

- `package.json` version = 1.13.0，README 含 1.13.0 与 `Mozhou-Setup-<version>.exe` 占位。
- `pnpm typecheck` / `pnpm test` / `pnpm build` 全部 exit 0；`check-release` 输出 `release metadata ok: 1.13.0`。
- 安装包、`release/SHA256SUMS.txt`、`release/installed.json` 的哈希与大小三处一致。
- 安装版 FileVersion / ProductVersion 为 1.13.0 / 1.13.0.0；主窗口标题「墨舟」正常拉起。
- 构建过程自动备份数据库（`VACUUM INTO` + `integrity_check`），旧备份保留不超过 7 份。

（待填：安装包路径、大小、SHA256、构建时间、安装版路径、签名跳过项）

## CUA 实测（1.13.0，待发布后填）

本节由 lead / 后续 CUA 子代理在安装版上填写，必须使用 `@deepseek-ai/dsh-cua-bundle` 逐页点击，不得只用静态脚本或 CDP。

- 窗口标题 / 尺寸 / windowId：待填
- 报告路径与截图目录：待填
- 15 页结果：待填（逐页 PASS / PASS（页面）+ BLOCKED（数据）/ FAIL）
- 崩溃、错误浮层、控制台异常：待填
- 动效页 CPU / GPU 复测：待填
- 数据健康页清理动作实测：待填
- 结论：待填（要求 15/15 页面 PASS；外部数据项可 BLOCKED）
