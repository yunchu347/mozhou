# 墨舟 IPC 契约

这份文档说明渲染进程能调用什么、主进程如何校验、错误如何返回。所有接口都通过 `src/shared/contracts.ts` 的 `IPC` 常量定义，`src/preload/index.ts` 暴露为 `window.mozhou`。

## 统一返回格式

每个通道都返回 `AppResult<T>`：

```ts
type AppResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: AppErrorCode; message: string; details?: string } }
```

- 校验失败：`VALIDATION_FAILED`
- 未登录 / 会话过期：`AUTH_REQUIRED`
- 网络或 sidecar 超时：`NETWORK_TIMEOUT`
- sidecar 不存在：`SIDECAR_MISSING`
- 未配置：`NOT_CONFIGURED`
- 找不到任务 / 资源：`NOT_FOUND`
- 未预期错误：`INTERNAL_ERROR`

渲染层不会收到未捕获的 Electron 异常；`preload` 会把 `AppResult` 转成 `IpcError`，保证 UI 能统一提示。

## 通道清单

| 通道 | 输入 | 返回 | 默认超时 | 说明 |
| --- | --- | --- | --- | --- |
| `app:bootstrap` | 无 | `BootstrapPayload` | 20s | 首屏一次性数据：课程、任务、通知、凭据状态、校园网状态、设置 |
| `app:runtime` | 无 | `RuntimeInfo` | 20s | 版本、平台、用户数据目录、日志目录、sidecar 检测 |
| `app:minimize` | 无 | `void` | 20s | 最小化窗口 |
| `app:maximize` | 无 | `boolean` | 20s | 切换最大化并返回当前状态 |
| `app:close` | 无 | `void` | 20s | 关闭窗口 |
| `app:is-maximized` | 无 | `boolean` | 20s | 查询最大化状态 |
| `app:open-path` | `string` | `string` | 20s | 打开本地路径，限制在允许范围 |
| `app:open-logs` | 无 | `string` | 20s | 创建并打开日志目录 |
| `app:check-update` | 无 | `UpdateInfo` | 20s | 检查更新；本地构建未配置更新源时明确返回“未配置更新源” |
| `credentials:status` | `host` | `CredentialStatus` | 20s | 查询凭据是否保存，账号只返回掩码 |
| `credentials:autofill` | 无 | `{username,password} \| null` | 20s | 供内置登录页自动填充；不经过渲染层日志 |
| `credentials:set` | `CredentialInput` | `CredentialStatus` | 20s | 写入 DPAPI 加密库；空用户名会保留旧账号 |
| `credentials:clear` | `host` | `CredentialStatus` | 20s | 删除指定 host 的凭据 |
| `ehall:form-schema` | `serviceId, applyUrl` | `EhallFormSchema` | 20s | 在隐藏表单窗口中解析学校 InfoPlus 真实字段 |
| `ehall:submit` | `EhallSubmitPayload` | `EhallSubmitResult` | 25s | 原生填写真实表单并提交到学校办事大厅 |
| `ehall:submissions` | 无 | `PortalSubmission[]` | 20s | 本地提交记录与学校返回的流水号 |
| `lms:sync` | 无 | `LmsSyncResult` | 60s | 拉取课程、作业并更新状态 |
| `lms:courses` | 无 | `LmsCourse[]` | 20s | 返回缓存课程 |
| `lms:profile` | 无 | `UserProfile` | 20s | 姓名、学校、头像 |
| `lms:task-detail` | `id` | `TaskDetail` | 20s | 任务详情与 LMS 跳转地址 |
| `tasks:list` | 无 | `AssignmentTask[]` | 20s | 本地任务队列 |
| `tasks:approve` | `id` | `AssignmentTask \| null` | 20s | 仅 `awaiting-review` 可确认；不伪造审校结果 |
| `tasks:skip` | `id` | `AssignmentTask \| null` | 20s | 跳过任务并留审计 |
| `notifications:list` | 无 | `NotificationItem[]` | 20s | 通知中心 |
| `notifications:mark-read` | `id` | `NotificationItem[]` | 20s | 标记已读 |
| `notifications:mark-all-read` | 无 | `NotificationItem[]` | 20s | 全部标记已读 |
| `messages:list` | 无 | `MessageItem[]` | 20s | 桥接消息摘要列表；未接通时为空 |
| `messages:health` | 无 | `BridgeHealth` | 8s | 汇总 QQ 桥接状态（LLBot 或本地索引） |
| `messages:threads` | `{platform?, query?}` | `MessageThreadView[]` | 20s | 统一会话列表，按平台筛选和关键词过滤 |
| `messages:history` | `{threadId, limit?, before?}` | `MessageHistory \| null` | 20s | 单个会话的消息历史，limit 20–300 |
| `messages:mark-read` | `{threadId}` | `MessageThreadView \| null` | 20s | 标记单个会话已读 |
| `messages:mark-all-read` | `{platform?}` | `MessageThreadView[]` | 20s | 标记当前平台全部已读 |
| `messages:set-thread-flags` | `{threadId, flags}` | `MessageThreadView \| null` | 20s | 置顶 / 免打扰 |
| `messages:send` | `{threadId, text, confirmed?}` | `ChatMessage` | 20s | QQ OneBot / Telegram / 邮件可发送；邮件必须 `confirmed=true`（发送前人工确认），本地索引和微信只读 |
| `messages:sync` | 无 | `MessageSyncResult` | 60s | 立即同步所有已配置桥接，返回错误清单 |
| `messages:bridge-statuses` | 无 | `BridgeStatus[]` | 10s | 各平台连接状态、会话数、消息数和预留状态 |
| `jwgl:timetable` | 无 | `TimetableSnapshot` | 20s | 读取缓存课表并按开学日期计算当前周 |
| `jwgl:sync` | 无 | `TimetableSnapshot` | 70s | 登录教务系统并抓取课表，按周次展开 |
| `grades:get` | 无 | `GradeSnapshot` | 20s | 读取成绩缓存；未同步时返回 `needs-login` |
| `grades:sync` | 无 | `GradeSnapshot` | 90s | 登录教务读取全量历史成绩，失败保留旧缓存 |
| `exams:get` | 无 | `ExamSnapshot` | 20s | 读取考试缓存 |
| `exams:sync` | 无 | `ExamSnapshot` | 90s | 按学期读取考试安排，近 14 天考试写入提醒 |
| `fees:get` | 无 | `FeeSnapshot` | 20s | 读取费用缓存；未配置凭据时返回 `needs-credential` |
| `fees:sync` | 无 | `FeeSnapshot` | 90s | 登录统一支付平台读取待缴费用，只读不支付 |
| `loans:get` | 无 | `LoanSnapshot` | 20s | 读取借阅缓存 |
| `loans:sync` | 无 | `LoanSnapshot` | 90s | 复用图书馆会话读取当前借阅与历史，只读不续借 |
| `campus:status` | 无 | `CampusStatus` | 20s | 最近一次校园网状态 |
| `campus:probe` | 无 | `CampusStatus` | 15s | 立即执行 Dr.COM 状态探测 |
| `campus:reconnect` | 无 | `CampusStatus` | 40s | 用加密凭据执行 Dr.COM 登录 |
| `settings:get` | 无 | `AppSettings` | 20s | 读取已验证的设置键 |
| `settings:update` | `Partial<AppSettings>` | `AppSettings` | 20s | 只允许白名单键；提交确认强制为 true |
| `captcha:status` | 无 | `{available,message}` | 20s | 检测 ddddocr sidecar |
| `captcha:solve` | `string` | `CaptchaResult` | 25s | 传入 base64 图片，返回识别文本 |
| `app:download-update` | 无 | `UpdateProgress` | 20s | 下载已发现的更新包 |
| `app:install-update` | 无 | `string` | 20s | 安装已下载的更新包并返回结果 |
| `app:update-progress` | 无 | `UpdateProgress` | 20s | 查询当前更新下载/安装进度 |
| `audit:list` | 查询条件 | `AuditLogPage` | 20s | 分页查询本机操作记录 |
| `app:diagnostics` | 无 | `DiagnosticsSnapshot` | 20s | 读取运行快照与脱敏日志摘要 |
| `app:export-diagnostics` | 无 | `{ path: string }` | 20s | 导出诊断包到用户数据目录 |
| `app:cleanup` | `webview-cache \| old-backups` | `CleanupResult` | 30s | 清理 WebView 缓存或仅保留最近 3 份标准备份 |
| `backup:list` | 无 | `BackupEntry[]` | 20s | 列出本地数据库备份 |
| `backup:create` | 无 | `BackupEntry` | 20s | 立即创建数据库备份 |
| `backup:restore` | `string` | `{ restored: boolean }` | 20s | 恢复指定备份并在完成后重启 |
| `tasks:approve-all` | 无 | `ApproveAllResult` | 20s | 批量确认所有待审且三审全过的作业 |
| `tasks:draft` | `string` | `AssignmentTask \| null` | 60s | 为指定任务生成草稿并执行三审三校 |
| `tasks:save-draft` | `{ id, text }` | `AssignmentTask \| null` | 20s | 保存用户修订后的作业草稿 |
| `tasks:submit` | `string` | `AssignmentTask \| null` | 60s | 提交已确认任务并复核回执 |
| `tasks:open-window` | `string` | `ManualWindowResult` | 60s | 打开人工提交窗口并填入草稿；不要求 approved、不写提交回执、不改任务状态 |
| `messages:search` | `{ query, platform?, threadId?, limit? }` | `MessageSearchHit[]` | 20s | 跨桥接消息全文检索 |
| `llbot:status` | 无 | `LlbotStatus` | 10s | 读取 LLBot 运行状态 |
| `llbot:start` | 无 | `LlbotStatus` | 30s | 启动 LLBot |
| `llbot:stop` | 无 | `LlbotStatus` | 30s | 停止 LLBot |
| `llbot:open-webui` | 无 | `string` | 20s | 打开 LLBot WebUI |
| `hardware:info` | 无 | `HardwareInfo` | 20s | 读取 CPU / GPU / NPU 与线程信息 |
| `performance:stats` | 无 | `PerformanceStats` | 20s | 读取性能统计 |
| `pdf:list` | 无 | `PdfListResult` | 20s | 列出下载目录中的可读 PDF |
| `pdf:open` | `string` | `PdfOpenResult` | 20s | 在应用内只读窗口打开 PDF |
| `pdf:pick` | 无 | `PdfOpenResult` | 20s | 通过文件对话框选择并打开 PDF |
| `pdf:search` | `{ query: string; limit?: number }` | `PdfSearchResult` | 120s | 提取 PDF 文本并做 FTS5 全文检索 |
| `pdf:openAt` | `{ path: string; page: number }` | `PdfOpenResult` | 20s | 在应用内只读窗口打开 PDF 并跳到指定页 |

## 安全边界

1. `nodeIntegration` 始终为 `false`，`contextIsolation` 始终为 `yes`；渲染层只能通过 `window.mozhou` 调用白名单通道。
2. 主进程用 `validators.ts` 校验每个原始参数，非法参数在进入服务前被拒绝。
3. 账号密码只存在于 Windows DPAPI 加密库与内存；`credentials:status` 只返回掩码。
4. 作业提交必须经过 `awaiting-review` 状态和用户确认；`confirmBeforeSubmit` 由主进程强制为 `true`，设置页不可关闭。
5. `app:open-path` 限制在应用用户数据目录、日志目录和项目资源目录，防止任意文件打开。
