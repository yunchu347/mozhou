# 墨舟 1.12.0 全量审核报告

- 审核对象：`release/1.12.0`，HEAD `6ae4ea1`（`package.json` version 1.12.0），工作树干净。
- 审核时间：2026-12-14（Asia/Shanghai）。
- 审核设备：YUNCHU/win。
- 审核方式：代码审核、安装版运行时审核、依赖 / 数据 / 容量审核三条独立只读线并行执行；审核期间不修改仓库、不修改数据库、不 push。
- 审核结论：代码审核 **P0=0，P1=5**；运行时 **14/14 页面 PASS，P1=2**；依赖 / 数据 / 容量 **P0=0，P1=4**；另有 P2 若干，全部进入 1.13.0 工作包或列入残余风险。

## 一、审核范围与方法

| 审核线 | 范围 | 方法 | 判定口径 |
| --- | --- | --- | --- |
| 代码审核 | 全仓 `src/`、`preload/`、`scripts/`、`package.json`、`docs/IPC.md`；含 IPC 契约、凭据、LMS、桥接、备份、更新、PDF 与构建配置 | 全文静态审查 + 关键路径逐行核对 + `pnpm typecheck` / `pnpm test` / `pnpm build` + `pnpm audit --prod --registry=https://registry.npmjs.org` | P0 阻断交付；P1 阻断发布；P2 本版修复或记录；P3 建议 |
| 运行时审核 | 本机安装版 1.12.0（FileVersion / ProductVersion 1.12.0），14 个页面、主窗口、数据库与 CPU/GPU 采样 | `@deepseek-ai/dsh-cua-bundle` 只读点击 + 截图 + DB 查询（courses_cache / tasks / notifications / audit_logs / bridge_state）+ 10 秒 CPU/GPU 采样 | 页面 PASS/FAIL；P1 影响可用性 / 性能 / 数据一致性；P2 文案或体验 |
| 依赖 / 数据 / 容量 | 安装包与 app.asar、`node_modules`、下载缓存、`%TEMP%`、备份目录、SQLite 表与索引、release 历史产物 | 文件树统计 + 体积测量 + SQLite `PRAGMA` / 行数统计 + 依赖引用检索 + `pnpm audit` | P1 体积或数据风险；P2 可优化项 |

三条审核线的命令基线一致：`pnpm typecheck` exit 0、`pnpm test` exit 0（17 个检查脚本）、`pnpm build` exit 0（out/main/index.js 2,724KB，renderer JS 1,488.83KB）；生产依赖 `pnpm audit --prod` exit 0，0 漏洞。默认 npmmirror audit endpoint 不可用，改用官方 registry 完成。

## 二、结论总表

| 审核线 | P0 | P1 | P2 | 结论 |
| --- | ---: | ---: | ---: | --- |
| 代码审核 | 0 | 5 | 多项（见下） | 质量门禁 FAIL，5 项 P1 必须在 1.13.0 全部修复 |
| 运行时审核 | 0 | 2 | 6 项 | 14/14 页面 PASS；动效页高 CPU/GPU、CUA 验收残留必须处理 |
| 依赖 / 数据 / 容量 | 0 | 4 | 多项 | asar / 更新缓存 / 临时数据 / 备份超限四项 P1 |
| 合计 | 0 | 11 | 若干 | 无 P0；11 项 P1 全部纳入 1.13.0 工作包 |

## 三、代码审核（P0=0，P1=5）

### P1-1 LMS 提交端点可填任意外网 URL，Cookie 原样外带

- 位置：`src/main/services/lms.ts:299-315`（`submitText` 读取会话 Cookie 并发请求）；`src/main/ipc/validators.ts:295-297`（`lmsSubmitEndpoint` 仅校验长度）。
- 问题：设置项允许填写任意绝对 URL；提交时把 LMS 会话 Cookie 带到该 URL，存在凭据外带风险。
- 影响：P1，安全边界失效。
- 1.13 修复：`src/main/services/lmsEndpoint.ts` 新增白名单（空串 / 单 `/` 相对路径 / `https://lms.ahmu.edu.cn` 同源绝对地址，禁止协议相对 URL、非 443 端口、URL 内嵌账号）；`validators` 保存时校验，`lms.submitText` 使用前二次校验；非 LMS 源不读取 Cookie、不发起请求。对应 WP1。

### P1-2 模型 API Key 明文存 settings 表，审计 JSON 可导出完整密钥

- 位置：`src/main/index.ts:618`（`settings.update` 审计写入完整 patch）；`src/main/services/database.ts:170/480-485`（审计详情落库）；`SettingsPage.tsx:880`、`AuditPage.tsx:42-63`（设置回填 / 审计页与 CSV 导出）。
- 问题：`llmApiKey` 以明文存 `settings` 表；保存设置的审计 JSON 包含完整 Key，审计页与 CSV 可导出。
- 影响：P1，凭据泄露。
- 1.13 修复：`AppSettings` 不再暴露 `llmApiKey`，改为 `llmApiKeySet: boolean`；`validators` 显式拒绝 `llmApiKey` 明文写入；启动时 `migrateLegacyLlmApiKey()` 写入 DPAPI 凭据库（`vault.set('llm', 'api-key', ...)`）、回读一致后才删除旧行，失败保留旧值；`Store.audit` 统一 `redactAuditDetail`；`AuditPage` 二次脱敏 + `sanitizeCsvCell` 防公式注入；`settings.update` 审计只记录变更键名，不记录值。对应 WP1。

### P1-3 LMS 单课程非 200 或缺字段导致对账误伤任务状态

- 位置：`src/main/services/lms.ts:243-260`、`107-140`；`src/main/services/taskEngine.ts:107/114-140`。
- 问题：单课程接口非 200 时返回 `[]`，`seenTaskIds` 缺少该课程全部任务；对账把 `approved` / `submitting` 改成 `unknown`，到期任务标 `expired`；空或畸形 200 返回可造成整表误伤。
- 影响：P1，任务状态与三审三校结果可能被错误覆盖。
- 1.13 修复：`LmsSyncResult` 新增 `complete?: boolean` 与 `errors?: string[]`；按错误数计算 `complete: errors.length === 0`；不完整同步不做状态对账（`approved` / `submitting` 保持，不误标 `expired`）；空活动列表（200）视为正常空同步；同一错误指纹 10 分钟内只记一条审计，指纹变化恢复记录。对应 WP2。

### P1-4 校园网密码作为 argv 传给 sidecar，同机进程可读

- 位置：`src/main/services/campus.ts:142`；`sidecars/campus/campus_login.py:66`。
- 问题：校园网密码通过命令行参数传给 `campus_login.exe`，同机进程可读取命令行。
- 影响：P1，凭据泄露。
- 1.13 修复：`campus.ts` 改用 `stdio` pipe + 单行 JSON 传凭据，错误输出脱敏；`campus_login.py` 支持 stdin 协议并保留旧 CLI 兼容；`build_sidecars.ps1` 支持按 `-Target campus` 重建；`release.ps1` 构建后做协议冒烟。新增 `check-campus-credential.mjs` 接入 `pnpm test`。对应 WP4。

### P1-5 Telegram / Email / JSONL 游标先落库、消息后落库，崩溃永久漏消息

- 位置：`src/main/services/bridges/telegram.ts:384-389`；`email.ts:209-211/384-395`；`generic.ts:114-117`；`src/main/services/messages.ts:233-235`。
- 问题：适配器在 `sync()` 内先保存独立游标，`MessageService.persist(snapshot)` 随后才写消息；进程在两步之间崩溃，已读消息不入库且游标已前移，下一轮不重读。
- 影响：P1，消息永久丢失。
- 1.13 修复：`BridgeSnapshot.cursorCommit = { key, value }`；`persistBridgeSnapshot()` 先调用 `applyBridgeSnapshot()` 在单事务写 `message_threads` / `chat_messages` / `message_sync_state`，事务成功后才 `setBridgeKv` 提交游标；失败不推进，下一轮重读，`INSERT OR IGNORE` 保证重复消息不重复插入（at-least-once）。新增 `check-cursor-ack.mjs`。对应 WP3。

### P2 重点（1.12.0 记录，1.13 选择性修复）

- 主窗口缺 `will-navigate` / `will-redirect` 守卫；`will-attach-webview` 未强制 `persist:mozhou` 分区；`lms.openDraftWindow` 无窗口 / 导航封锁（1.13 WP1 修复）。
- `backup.restore` 失败后 store 已 close、服务已 stop 但不重启；`release.ps1` 仅复制 `mozhou.db`，不含 WAL/SHM（1.13 WP7/WP9 修复）。
- `saveTimetable` 删除+插入无事务；`listTasks` JSON.parse 无保护可致启动失败；`drafting` / `submitting` 崩溃后无启动恢复（1.13 WP9 修复）。
- `update.install` 计算 digest 后不比对 expected（1.13 WP6 修复）。
- `SettingsPage` 单一 debounce 会丢其他字段、卸载时丢最后输入（1.13 WP10 修复）。
- CSV 导出存在公式注入（1.13 WP1 修复）。
- `check-bridges` 默认读取并打印个人 QQ 消息；WeChat / 邮件 / PdfText 存在无界读取或主线程阻塞（1.13 记录为残余风险，未全部改动）。
- `backup.restore` 与 schema 迁移：PRAGMA `user_version=0` 且无 `schema_migrations`（1.13 WP9 修复）。

## 四、运行时审核（14/14 PASS，P1=2）

审核对象为本机安装版 1.12.0：`C:\Users\chuyu\AppData\Local\Programs\mozhou\墨舟.exe`，文件版本 / 产品版本 1.12.0 / 1.12.0.0，大小 250,665,984 bytes；4 个进程（主窗口 / GPU / network utility / renderer）全部 Responding=True；审核后主进程 WS≈101.7MB，四进程合计约 393MB；main.log 当前启动无 WARN/ERROR。

### 页面结果

| # | 页面 | 结果 | 关键观察 |
| --- | --- | --- | --- |
| 1 | 总览 | PASS | 17 在修课程 / 1 待你确认 / 62 未读提醒；与 DB courses_cache 17、tasks awaiting-review 1、notifications 62 一致 |
| 2 | 校园入口 | PASS | 22 个入口、分类完整 |
| 3 | 办事大厅 | PASS | 54 项服务（学生 22 / 教职工 22 / 单位 17） |
| 4 | LMS 学习 | PASS（P2 文本） | 1 项进行中、三审 3/3 passed；课程名残留 `{{TERM_sxdpofqft}}` 模板串 |
| 5 | 我的课表 | PASS | 第 16 周，导出 ICS/CSV、同步正常 |
| 6 | 学业档案 | PASS（外部登录未验证） | 成绩 / 考试 / 费用 / 借阅均为空态，不伪造数据 |
| 7 | 知网与图书馆 | PASS | 检索框、常用资源渲染，未发起真实检索 |
| 8 | PDF 阅读 | PASS | 全文检索 0 命中；扫描件提示「没有文本层」 |
| 9 | 校园网 | PASS（P2 文案） | 在线、内网 IP 10.211.16.158、自动重登已启用；提示与已保存凭据存在矛盾 |
| 10 | 消息中心 | PASS（P2 语义） | 2 在线 / 4 已接入 / 3 预留；796 未读与侧栏 20 未标注口径；QQ 在线但 LLBot `fetch failed` |
| 11 | 提醒中心 | PASS（P1 数据） | 62 未读；保留上一轮 CUA 验收「已确认 / 已进入提交队列」数据，与 LMS waiting-review 矛盾 |
| 12 | 动效组件库 | PASS（P1 性能） | 180 个实时组件全量挂载；300ms 内渲染完成 |
| 13 | 操作记录 | PASS | 默认 232 条（不含心跳），显示心跳 13,458 条 / 135 页 |
| 14 | 设置 | PASS（P2 跳转） | 邮件/Telegram 关闭、`confirmBeforeSubmit` 强制 ON；桥接设置入口只到页顶 |

### P1-1 动效组件库持续高 CPU / GPU

- 采样方法：页面完全渲染后稳定停留，10 秒采样。
- 量化：renderer CPU 13.39s / 10s ≈ **133.9% 单核**；GPU 进程 6.03s / 10s ≈ **60.3% 单核**。
- 基线：总览页 renderer 7.5%、GPU 1.7%；闲置约 7.5% renderer + 1.7% GPU。
- 原因：180 个实时组件全部挂载，CSS / 动画持续运行；页面显示「跟踪计时器 0」但动画仍消耗 CPU/GPU。
- 1.13 修复：可视区挂载（mount 240px / unmount 640px 滞回）+ 网格虚拟化（`LAB_ROW_HEIGHT=328`）+ 挂载池上限 `MAX_LAB_MOUNTS=14` + `content-visibility` / containment + 无 live 时 `stopClock` + 计时器 owner 清理。对应 WP5。

### P1-2 提醒中心 / 操作记录存在上一轮 CUA 验收遗留

- 现象：通知「墨舟·已确认…已进入提交队列」、操作记录 13:09:26 确认提交 / 13:09:49 转人工窗口，均早于本次启动，但 LMS 任务为 `awaiting-review`。
- 影响：用户同时看到「已提交」与「待确认」，数据语义矛盾。
- 1.13 处理：新增 `cleanup-audit.mjs`（默认 dry-run、`--apply` 才写、先 `VACUUM INTO` 备份）与 `cleanup-temp.ps1`（默认 dry-run、走回收站）；数据健康页展示审计心跳占比与备份体积；CUA 验收流程要求使用隔离 `userData`，不再污染真实数据库。对应 WP7。

### 运行时 P2

- LMS 课程名模板串 `{{TERM_sxdpofqft}}` 原样显示（1.13 WP10 清洗）。
- 设置「桥接设置」只打开页顶，需要滚约 8 屏（1.13 WP10 锚点滚动修复）。
- 校园网页面提示「已保存凭据」与自动重登状态文案矛盾（1.13 WP10 统一）。
- 消息中心 QQ 显示在线但 LLBot `fetch failed`（1.13 WP10 状态文案分层）。
- 消息 796 未读与侧栏 20 未标注口径（1.13 WP10 按会话去重并统一文案）。
- 闲置约 7.5% renderer + 1.7% GPU（1.13 WP5 优化）。

## 五、依赖 / 数据 / 容量审核（P0=0，P1=4）

### P1-1 app.asar 256.4MB，纯 JS 依赖被 Vite 打包后仍复制

- 量化：安装包内 `app.asar` **256.4MB**；`@fluentui` 185.7MB / 47,160 文件、`pdfjs-dist` 35.5MB、`@napi-rs/canvas` 36.9MB 等纯 JS 依赖已被 Vite 打包却仍复制进 asar。
- 影响：安装包与磁盘占用过大，首次加载与更新传输成本高。
- 1.13 修复：`build.files` 改为 `out/**/*`、`resources/**/*`、`package.json`、`!node_modules/**/*`；移除 `electron-updater` / `piscina` 依赖与对应 `asarUnpack`；`check-package.mjs` 限制 asar ≤ 20MB、断言根目录无 `node_modules`。实测 asar **4.38MB**，安装包约 **123MB**（122,955,734 bytes 的 WP6 构建）。对应 WP6。

### P1-2 更新缓存 332.5MB，electron-updater 源码 0 引用

- 量化：`%LOCALAPPDATA%\mozhou-updater\installer.exe` **332.5MB**；`electron-updater` 源码检索 **0 引用**。
- 影响：更新缓存长期占用；依赖冗余。
- 1.13 修复：移除 `electron-updater` / `piscina`；`UpdateService.cleanupOldInstallers()` 在启动与安装前把旧版本安装包移到 `downloads/old/<批次>/`（保留可恢复 + manifest），不删除当前下载包；`download()` 清空旧状态并记录 `downloadedDigest`；`install()` 重新计算 SHA256 必须与下载记录一致，不一致删除并拒绝安装。对应 WP6。

### P1-3 临时数据约 302MB，含真实聊天 / 凭据副本

- 量化：`%TEMP%\mozhou*` **231MB** + 项目 `tmp/` **71MB**（含真实聊天 / 凭据副本）。
- 影响：隐私数据残留与磁盘占用。
- 1.13 修复：新增 `cleanup-temp.ps1`，默认 `-DryRun`，`-Apply` 才清理且走回收站（`SendToRecycleBin`），只处理白名单目录；`cleanup-audit.mjs` 默认 dry-run、先 `VACUUM INTO` 备份；数据健康页展示磁盘占用并提供 `app:cleanup`。对应 WP7。

### P1-4 备份 15 份 / 109.3MB，超过 keep=7 且只在手动备份时 prune

- 量化：`%APPDATA%\墨舟\data\backups` 15 份 / **109.3MB**；标准 `prune(keep=7)` 只在手动备份时执行。
- 影响：磁盘增长；备份目录不可控。
- 1.13 修复：`BackupService.prune(keep=7)` 在启动、创建、恢复后执行；`release.ps1` 备份改用 `VACUUM INTO`（失败回退 db+wal+shm 副本并 `integrity_check`），并只保留 7 份标准备份；`listNonStandard()` 只列清单，不删除 `cua-rollback-*.db` 等非标准备份；`backup-db.mjs` 提供命令行备份 / 校验。对应 WP7。

### 数据 / 容量 P2

- `audit_logs` 13,458 行，其中 `campus.status` 13,226 行（**98.3%**）→ 1.13 心跳保留 7 天、普通审计 90 天。
- `chat_messages` 8,755 行；FTS 完整，但有 112 组 / 123 行非文本重复 → 数据健康页只检测报告，不删除。
- `PRAGMA user_version=0`、无 `schema_migrations` → 1.13 引入 schema 版本化（`user_version=1`，基线 `1.13.0`）。
- `Partitions\mozhou` 49MB 无升级清理 → `app:cleanup` 增加 `webview-cache` 清理（需二次确认，不影响登录态）。
- `release/` 目录 6.55GB，旧安装包 5.34GB → 1.13 更新清理移入 `downloads/old`；历史 release 体积仍保留为用户可手动清理项。
- dev 依赖 `pnpm audit` 25 漏洞（prod 0）→ 记录为残余风险；生产依赖 0 漏洞。
- 无代码签名证书 → SmartScreen / AV 风险，沿用既有记录。

## 六、修复对应 1.13 WP

| 审核项 | 1.13 工作包 | 主要改动 | 验证 |
| --- | --- | --- | --- |
| 代码 P1-1 LMS 端点 / Cookie | WP1 | `lmsEndpoint.ts` 白名单，validators + lms 双重校验，非 LMS 源不读 Cookie | `check-security.mjs` 运行时断言：外网端点拒绝、非 LMS 源收到 0 请求、cookiesRead=0 |
| 代码 P1-2 llmApiKey / 审计 | WP1 | `llmApiKeySet`、DPAPI 迁移、`redactAuditDetail`、`sanitizeCsvCell` | `check-security.mjs` 运行时断言：明文写入拒绝、脱敏、CSV 前缀转义 |
| 代码 P1-3 LMS 同步完整性 | WP2 | `LmsSyncResult.complete` / `errors`，不完整不对账，空活动列表正常 | `check-lms-sync.mjs`（approved/submitting/expired 保持、错误指纹限流） |
| 代码 P1-4 校园网密码改走 stdin | WP4 | stdio pipe + 单行 JSON，sidecar stdin 协议，release 冒烟 | `check-campus-credential.mjs`（静态 + 运行时） |
| 代码 P1-5 桥接游标 | WP3 | `cursorCommit` 两阶段提交，`persistBridgeSnapshot` | `check-cursor-ack.mjs`（persist 抛错游标不推进、重放不重复） |
| 运行时 P1-1 动效高 CPU | WP5 | 可视区挂载、虚拟网格、`MAX_LAB_MOUNTS=14`、无 live 停钟、timer owner | `check-dawnui.mjs` 断言 + CUA 动效页复测 |
| 运行时 P1-2 验收残留 | WP7 | `cleanup-audit.mjs`、`cleanup-temp.ps1`、隔离 userData 验收 | 脚本自检 + CUA 使用隔离 userData |
| 依赖 P1-1 asar 256.4MB | WP6 | `build.files` 白名单、移除 `node_modules` 复制、删除 `electron-updater` / `piscina` | `check-package.mjs`：asar ≤ 20MB、无根 `node_modules`；实测 4.38MB |
| 依赖 P1-2 更新缓存 | WP6 | `cleanupOldInstallers`、下载 digest 记录、安装前复核 | `check-update.mjs` + `check-package.mjs` |
| 依赖 P1-3 临时数据 | WP7 | `cleanup-temp.ps1` 默认 dry-run、回收站；数据健康页清理入口 | `check-data-113.mjs` 静态断言 |
| 依赖 P1-4 备份超限 | WP7 | `prune(7)` 启动/创建/恢复执行，`VACUUM INTO` 备份，非标准不删 | `check-data-113.mjs` 运行时断言 |
| 数据 P2 schema / JSON / 事务 | WP9 | `user_version` / `schema_migrations`、`safeJsonParse`、`saveTimetable` 事务、恢复 reopen | `check-data-113.mjs` 运行时断言 |
| 运行时 P2 / UI P2 | WP10 / WP11 | 课程名清洗、设置锚点、未读口径、桥接文案、按 key debounce、数据健康页 | `check-ui.mjs` + CUA 页面复测 |

## 七、残余风险（1.12.0 审核结论）

- 真实外部端点未联调：真实 IMAP / SMTP 收发、真实 LMS 同步与提交、Telegram / 飞书 / 钉钉、知网 / WebVPN 检索均需在用户环境用真实凭据或会话验证。
- `pnpm audit` 生产依赖 0 漏洞，但 dev 依赖 25 漏洞；本版未升级全部 dev 依赖，记录为后续维护项。
- 安装包无代码签名证书，Windows SmartScreen / 杀毒软件可能提示；非代码缺陷。
- PDF 扫描件无文本层，全文检索无命中（数据层面）。
- QQ 本地索引可用，但 LLBot OneBot API `fetch failed`，实时回复能力未验证；微信仅只读 JSONL。
- 非标准备份（如 `cua-rollback-*.db`）按设计只列清单不自动删除，需要用户手工确认。
- `chat_messages` 的非文本重复仅检测报告，不自动删除，避免误删真实消息。
- `release/` 历史目录仍保留旧安装包（约 6.55GB），属于本机磁盘治理项，不影响版本交付。
- 本机 `pnpm` strict-dep-builds 策略：`pnpm install` 可能因 `electron-winstaller` / `esbuild` 报 `ERR_PNPM_IGNORED_BUILDS`，需 `--config.strict-dep-builds=false`，lock 无变化。

## 八、审核证据与限制

- 运行时报告：`tmp/audit-runtime-1.12.0/report.md`；截图：`tmp/audit-runtime-1.12.0/*.png`；CUA 报告：`tmp/qa-cua-1.12.0/REPORT.md`。
- 代码审核与依赖 / 数据 / 容量审核为独立只读代理输出；报告内仅记录问题类型与文件位置，不记录任何 API Key / Token / 密码值。
- 本文是 1.12.0 历史审核快照，行号与文件状态对应审核时的 `6ae4ea1`；1.13.0 的实际修复以当前代码与回归文档为准。
- 审核结论只代表本机、本仓库、2026-12-14 的状态；外部端点与真实学校系统行为仍需独立验证。
