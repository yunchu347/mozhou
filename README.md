# 墨舟（Mozhou）

安徽医科大学校园事务桌面端。基于 Electron 45 + React 18 + TypeScript + Fluent UI v9，Windows 11 深色 / 浅色双主题界面。目标是把信息门户、办事大厅、LMS、知网和校园网收进一个窗口，不跳外部浏览器。

## 视觉预览

![墨舟首页](docs/screenshots/dashboard.png)

![我的课表](docs/screenshots/timetable.png)

![消息中心](docs/screenshots/messages.png)

![提醒中心](docs/screenshots/notifications.png)

![设置](docs/screenshots/settings.png)


## 1.13.0 版本概览

- 安全加固：LMS 提交端点只允许站内相对路径或 `https://lms.ahmu.edu.cn` 同源绝对地址，非 LMS 源不读取、不外带 Cookie；模型 API Key 从 settings 明文迁入 DPAPI 凭据库，设置对象只暴露 `llmApiKeySet` 是否已保存；审计详情统一脱敏、CSV 导出做公式注入防护；校园网密码改走 sidecar stdin，禁止 argv 传递；主窗口、WebView 与 iframe 子框架导航全部按白名单封锁；更新包下载后记录 SHA256，安装前重新计算并比对。
- LMS 同步完整性：`LmsSyncResult` 新增 `complete` 标志；任一课程请求失败或返回畸形时整轮不对账，已确认 / 提交中 / 到期任务不被误改；空活动列表（200）按正常空同步处理，不再记错误。
- 桥接两阶段游标：Telegram offset、Email UID、JSONL 文件游标由适配器通过 `cursorCommit` 产出，消息事务落库成功后才提交游标，崩溃最多重读、不丢消息（at-least-once）。
- DawnUI 性能优化：动效组件库改为可视区挂载 + 网格虚拟化，最多同时挂载 14 个实时组件；动画时钟无挂载自动停机，计时器按 owner 清理，180 组件页不再持续高 CPU / GPU。
- 打包瘦身：`build.files` 只收 `out/`、`resources/` 与 `package.json`，移除 `electron-updater` / `piscina` 及 `node_modules` 复制；app.asar 约 4.38MB，安装包约 123MB。
- 备份 / 审计 / 临时数据治理：启动与每 6 小时执行 housekeeping；普通审计保留 90 天、校园网心跳保留 7 天；标准备份保留 7 份且不碰非标准备份；`cleanup-temp.ps1` 默认 dry-run、走回收站；新增 `cleanup-audit.mjs` 与 `backup-db.mjs`。
- 数据健康页与 `app:cleanup`：侧栏新增「数据健康」，展示备份份数、审计行数 / 心跳、磁盘占用与桥接游标；支持清理 WebView 缓存与旧备份，均需二次确认。
- UI 一致性：课程名模板串统一清洗（LMS / 课表 / 总览），设置页「桥接设置」锚点直达，侧栏未读徽标按会话去重，设置保存按字段防抖且卸载即 flush，桥接状态文案统一。

## 1.12.0 版本概览

- LMS 同步只合并课程与作业元数据，绝不覆盖本地流程状态：已有任务保留 `status`、三审三校结果、草稿、提交回执与用户备注，只有库里没有的新任务才按 `detected` 建档。
- 审计日志去噪与索引：校园网 30 秒自动探测记为心跳、默认从「操作记录」排除，仅在线状态真实跳变或手动探测才落一条 `campus.status`；新增动作与时间索引，列表分页与导出不再全表扫描，导出跟随当前筛选。
- 人工提交窗口：侧栏 LMS 任务新增 `tasks:open-window`，把草稿填进 LMS 页面由你自己点提交，不写回执、不改任务状态；附件 / 视频类任务明确标注「仅人工提交」并给出提示，本版不做自动上传。
- 邮件桥接：新增 `EmailBridge`，`imapflow` 只读拉取 INBOX、`mailparser` 解析正文附件、`nodemailer` 经 SMTP 发信；凭据只进 DPAPI 加密库（host `email`），UID 游标持久化，发送前必须在消息中心二次确认。
- PDF 文本提取与全文检索：新增 `pdf:search`，主进程逐页提取文字写入 SQLite `pdf_pages_fts`（trigram 分词，1–2 字走 LIKE 兜底），扫描件无文本层时明确提示，不改动 1.11.0 的内置 PDF viewer。
- JSONL 收件箱加固：`<platform>-*.jsonl` 文件名严格校验、schema 校验、跨平台串号与重复 `message id` 去重、游标按文件 `{size, mtimeMs, lineCount, offset}` 增量与回退、单文件 / 单行 / 单条 / 条数上限，错误信息不泄露正文。
- 文档与检查：新增 `check-audit.mjs`、`check-email.mjs`、`check-inbox.mjs` 接入 `pnpm test`；`docs/IPC.md`、`docs/MESSAGE_BRIDGES.md` 同步补齐。

## 1.11.0 版本概览

- 消息桥接：新增 Telegram Bot API 真实适配器（long polling）：设置页可保存 Bot Token（DPAPI 加密，不进设置 JSON），消息中心可同步会话、查看历史并按能力发送；无 Token 或网络失败只影响 Telegram，不影响 QQ / 微信。
- 作业确认闸：作业自动检测、冷却、草稿、三审三校链路保持不变；进入待审时用 Windows 通知提醒，可一键/批量确认；可选「确认后自动提交」默认关闭，提交后必须复核回执，未复核成功一律记 unknown。
- PDF 应用内阅读：侧栏新增 PDF 阅读页，列出下载目录中的 PDF，点击用应用内只读窗口打开；只允许 `.pdf`、限定下载目录、单文件上限 100MB，拒绝路径穿越与任意导航。
- 文档与检查：`docs/IPC.md` 随实现补齐；新增 `check-telegram.mjs`、`check-autosubmit.mjs`、`check-pdf.mjs` 接入 `pnpm test`。
- 仍待完成：飞书 / 钉钉 / 邮件桥接、附件与视频作业自动提交、PDF 批注和全文检索。

## 1.10.2 版本概览

- 数据导出：课表导出 `.ics` / `.csv`，成绩、考试、费用、借阅分别导出 CSV；ICS 按学期开学日逐周展开，CSV 带 BOM 可直接用 Excel 打开。
- 学业档案：侧栏新增「学业档案」，成绩、考试、费用、借阅四个标签页，全部读真实数据；没登录、缺凭据或页面结构变化会明确提示，不显示假行。
- 门户适配器：教务成绩（全量历史成绩 + 按学期回退）、考试安排（按学期）、缴费平台待缴费用、图书馆当前借阅与历史借阅全部接通。
- 凭据：设置页新增缴费平台与图书馆两套可选凭据；缴费密码默认身份证后六位，图书馆优先复用统一身份认证会话。
- 作息时间：设置页可逐行覆盖节次时间，默认使用安医大现行作息；导出 ICS 时按它写日历。
- 仍待完成：消息桥接新增平台、作业全自动提交、PDF 原生阅读。

## 1.10.1 版本概览

- 修掉一个真实问题：GitHub 对 `/releases/latest` 有边缘缓存，新版本发布后几分钟内仍会跳到旧标签。备用版本查询现在带时间戳，取到的永远是当前最新的 release。
- 1.10.0 的其余内容不变（公开更新源、免 Token、SHA256SUMS 兜底、诊断包导出）。

## 1.10.0 版本概览

- 分发就绪：更新源改为公开的 releases-only 仓库 `yunchu347/mozhou-releases`，任何人无需 Token 即可检查与下载；源码仍在私有仓库。设置页的 GitHub Token 输入项已移除。
- 更新更稳：匿名 GitHub API 有每 IP 每小时 60 次上限（校园网出口 NAT 后面会一起撞上），撞上限时自动改走 `releases/latest` 重定向取版本号，并用同一 release 里的 `SHA256SUMS.txt` 作为哈希来源；拿不到哈希一律拒绝安装。
- 诊断包：设置页「导出诊断包」写出运行快照 + 脱敏日志尾部到 `userData/diagnostics`，不含数据库内容，可直接发给别人排查；主进程未捕获异常时也会自动落一份。
- 仍待完成：数据导出（.ics / .csv）、门户适配器（成绩、考试、费用、借阅）。

## 1.9.0 版本概览

- 自动更新：设置页可检查、下载并安装 GitHub Release 的安装包。下载只认 GitHub 域名，安装前校验 SHA256，不通过即删除。
- 操作记录：侧栏新增「操作记录」页，按动作类型筛选、分页查看、导出 CSV。数据只存本机。

## 1.8.0 版本概览

- 作业闭环补齐：草稿生成（本机模型）→ 三审三校（可复算判据）→ 你确认 → 提交。
- 提交两种通道：配置了 LMS 提交接口就走接口并复核提交标记；没配置就打开 LMS 作业页把草稿填进编辑器，你自己点提交。任何不确定一律记 unknown，不写假回执。
- 设置页新增「作业草稿与提交」：模型接口 / 模型名 / Key / 提交接口模板 / 自动生成草稿开关。

## 1.7.0 版本概览

- 动效组件库：接入 DawnUI 全部 180 个组件（5 个集合各 36 个），新增「动效组件库」页，可按类型 / 集合 / 行为 / 关键词筛选，点开任意卡片放大并亲手操作；集合 06 与 07 需要 `.z-inner` 容器才接受指针和键盘输入，放大层已提供。
- 真实界面点缀：总览、LMS、消息、提醒、课表、校园网的加载态与空状态改用 DawnUI 组件（Skeleton Load、Searching、Edge Chase、Segment Ring、Signal Scan、Newton Dots、Bars Fade、Dot Revolve）。
- 隔离与合规：DawnUI 原始文件放在 `src/renderer/vendor/dawnui/`，未改动；`scripts/build-dawnui.mjs` 把它们拼成单个 IIFE 并把全部 CSS 选择器限制在 `.dz-root` 之下、关键帧统一加 `dz-` 前缀，避免与墨舟自己的 `.chip`、`shimmer` 冲突；随包保留 PolyForm Noncommercial 1.0.0 许可与 Required Notice。
- 运行时：自建动画时钟（按已挂载集合驱动 rAF，页面隐藏时暂停）、计时器按 owner 登记并在卸载时统一清理、实例按槽位缓存避免重复构建、减动效与墨舟设置联动。
- 校验：新增 `scripts/check-dawnui.mjs` 接入 `pnpm test`，断言 vendor 文件齐全、每个集合 36 个组件、CSS 完全隔离、bundle 不含 `eval` / `new Function`。

## 1.6.0 版本概览

- 安全加固：渲染进程启用 `sandbox: true`，关闭 `nodeIntegration`；所有 IPC 拒绝非应用页面调用；日志脱敏扩展 Authorization / Cookie / URL token；CSP 与 WebView 权限收紧。
- 消息全文搜索：SQLite `LIKE` 索引查询，Ctrl+K 全局搜索消息、任务、课程、服务与页面。
- 备份与诊断：一键 `VACUUM INTO` 数据库快照、保留最近 7 份、可从设置页恢复并自动重启；设置页显示数据库、日志、内存与运行时长。
- 性能优化：LMS 同步改为 6 路课程 + 8 路活动详情限流并发并带 429/5xx 指数退避与 5 分钟缓存；验证码 sidecar 常驻复用；校园网探测先用 `net.isOnline()` 快速判断。
- 线程调优：消息解析按硬件自动取 12 线程（上限 16），62 个会话按任务动态抢活；实测 12 线程冷启 73ms / 热启 23ms。
- LLBot 单实例：启动前探测 3080，已有管理器直接复用；30 秒冷却与单飞锁，托盘启动，不生成额外前台窗口。

## 1.5.0 版本概览

- LLBot 随墨舟自动启动：自动定位 LuckyLillia、拉起 OneBot 11 插件、监听连通性，并支持启动 / 停止 / 打开 WebUI。
- 消息同步多线程：QQ 本地索引解析改由 `worker_threads` 固定线程池执行，默认 6 线程，增量游标只读新消息；主进程不再被 8 万条消息阻塞。
- 硬件加速：自动检测 CPU、NVIDIA / Intel GPU、Intel AI Boost NPU；验证码按 NPU → GPU → CPU 顺序选择可用后端，失败自动回退。
- 启动与发布：开机自启、托盘驻留、关闭到托盘、退出保留 LLBot 全部可配置。
- 消息增强：会话置顶 / 免打扰、QQ OneBot 直接回复、微信只读聚合、未读徽标。
- 发布纪律：`pnpm release` 一次完成构建、覆盖安装、快捷方式刷新、版本核验和窗口检查。
- 统一 IPC：新增 LLBot、硬件、性能统计接口，共 52 个通道，全部带输入校验和错误码。

## 1.4.0 版本概览

- 全新「知页」：首页重排为今日课程、截止作业、未读消息和快捷入口，四张操作卡直接跳到对应页面。
- 课表中心：从教务系统原生接口同步课表，按真实周次展开，本周高亮，支持学期开始日期配置。
- 通知中心：作业、消息摘要、校园网和系统提醒统一归档，未读计数在侧栏实时显示。
- 消息中心：QQ OneBot 会话支持直接回复；会话可置顶、免打扰；本地索引和微信保持只读。
- 明暗双主题：设置里可切换深色 / 浅色，配色只使用中国传统色。
- 系统原生入口：未接数据适配器的校园系统标明「界面就绪」或「接入中」，可一键在应用内打开原系统，不再伪装成已接入。
- 启动与托盘：支持开机启动、最小化到托盘、托盘菜单打开主界面和退出。
- 更新检查：本地构建版本明确说明未配置更新源，不再误报“已是最新”。
- 办事大厅：54 项服务全部保留，表单提交仍走三审三校 + 用户确认。
- 统一 IPC：45 个通道，全部有输入校验、超时、错误码和结构化返回，详见 [docs/IPC.md](docs/IPC.md)。

## 从源码开始（克隆后第一次）

仓库只放源码与构建描述，不含安装包、`node_modules`、Python `.venv` 和 sidecar exe。克隆后按序补齐：

```bash
git clone https://github.com/yunchu347/mozhou.git
cd mozhou
pnpm install                      # 依赖由 pnpm-lock.yaml 锁定，可复现
pwsh -File scripts/fetch-sidecars.ps1   # 取两个 sidecar exe（需 gh auth login）
```

`scripts/fetch-sidecars.ps1` 从 Release 附件下载 `captcha_server.exe`（约 166 MB）和 `campus_login.exe`（约 7.8 MB）。不下载也能构建运行，只是验证码识别和校园网自动重登会回退（前者人工输入、后者手动登录）。重建 exe 的方法见 [sidecars/README.md](sidecars/README.md)。

## 开发

```bash
pnpm install
pnpm dev
```

常用检查：

```bash
pnpm typecheck
pnpm test
pnpm build
```

`pnpm test` 会检查办事大厅 54 项服务与 54 份原生服务指南的完整性，以及 IPC 通道是否同时存在于 contracts、main 和 preload。

## 构建与安装

```bash
pnpm dist
```

输出：

- 安装包：`release/Mozhou-Setup-<version>.exe`
- 免安装目录：`release/win-unpacked/墨舟.exe`
- 应用图标：`resources/icon.ico`

安装目录默认是 `%LOCALAPPDATA%\Programs\mozhou`，桌面快捷方式由 NSIS 创建。构建完安装包后，必须执行 `pnpm release` 覆盖安装到本机，并用安装版验证启动页、首页、课表、通知和消息中心五个页面；详细步骤见 [docs/RELEASE.md](docs/RELEASE.md)。

## 项目结构

```text
src/
  shared/        contracts.ts（IPC 常量与类型）、types.ts、catalog、ehall_services.json、ehall_details.json
  main/          index.ts、ipc/（register.ts、validators.ts）、services/（LMS、校园网、任务、消息、日志、更新）
  preload/       window.mozhou 白名单桥
  renderer/      App.tsx、pages/、components/、styles.css
sidecars/
  captcha/       ddddocr 验证码 sidecar（Python + 打包 exe）
  campus/        Dr.COM 登录 sidecar（Python + 打包 exe）
docs/
  IPC.md         通道、错误码、安全边界
```

## sidecar

验证码：

```powershell
cd sidecars/captcha
uv venv .venv
uv pip install ddddocr pyinstaller
.\.venv\Scripts\python.exe captcha_server.py
```

打包：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build_sidecars.ps1
```

该脚本生成 `captcha_server.exe` 与 `campus_login.exe`，安装包会随 `build.files` 一并带入 `resources/sidecars`。

## 适配器与扩展

- `PortalAdapter`：新增校园系统入口
- `LmsAdapter`：课程/作业/测验适配
- `CnkiAdapter`：知网检索、PDF、引用
- `CampusAdapter`：Dr.COM 登录与守护
- `MessageBridge`：QQ/微信/Telegram/通用 JSONL 消息桥接

新增系统只注册适配器，不改主框架。

## 消息桥接

消息中心按平台注册 `MessageBridge`，统一输出 `MessageThread` / `ChatMessage`，本地 SQLite 只做缓存，不把消息写进日志。

| 平台 | 适配器 | 读取 | 写入 | 说明 |
| --- | --- | --- | --- | --- |
| QQ | LLBot OneBot 11 / QQ NT 本地索引 | 是 | LLBot 可发送 | `auto` 模式先试 LLBot，失败自动回退本地索引 |
| 微信 | WeChatWatcher JSONL | 是 | 否 | 不注入、不解密，只读用户指定输出目录 |
| 飞书 | Webhook / 事件订阅 | 预留 | 预留 | 统一消息结构，另加适配器即可 |
| 钉钉 | Stream 模式 | 预留 | 预留 | 同上 |
| Telegram | Bot API 长轮询 | 是 | 是 | Token 存 Windows DPAPI 加密库，按设置间隔拉取 |
| 邮件 | IMAP 只读 / SMTP 确认发送 | 是 | 是 | 凭据存 Windows DPAPI（host `email`），发送前必须人工确认 |
| 通用 | JSONL / HTTP | 预留 | 预留 | 任何系统按统一 JSON 推送 |

快速检查：

```bash
node scripts/check-bridges.mjs
```

QQ 本地索引默认自动查找 `%LOCALAPPDATA%\dsh-qqnt-chat-export\work\index.sqlite`，也可以在设置里显式填写。详细字段和接入步骤见 [docs/MESSAGE_BRIDGES.md](docs/MESSAGE_BRIDGES.md)。

## 安全边界

- 账号密码只写 Windows DPAPI 加密库（Electron `safeStorage`），不进 SQLite、日志或记忆库。
- 验证码图片只在本机回环进程间传递，不上传云端。
- 作业提交必须经过三审三校 + 用户确认；未确认不会自动提交，也不伪造审校结果。
- 隐藏表单窗口启用 `contextIsolation=yes`、`nodeIntegration=no`；主进程只接受白名单 IPC 与合法本地路径。
- `app:open-path` 只允许打开用户数据目录、日志目录和应用资源目录。

## License

本项目以 MIT 许可证开源，详见 [LICENSE](LICENSE)。
