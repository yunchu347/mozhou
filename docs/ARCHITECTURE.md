# 墨舟架构说明

## 进程模型

- **主进程**：Electron `main`，负责窗口、Windows 凭据、SQLite 状态库、LMS 同步、任务流水线、Toast 通知。
- **预加载**：`contextBridge` 只暴露白名单 IPC，不向渲染进程暴露 Node。
- **渲染进程**：React + Fluent UI，深色 Mica 主题；校内系统使用 `<webview partition="persist:mozhou">` 在应用内打开。
- **Sidecar**：
  - `sidecars/captcha`：ddddocr 本地验证码识别。
  - `sidecars/campus`：Dr.COM EPortal 校园网登录与状态。

## 适配器边界

```ts
interface PortalAdapter {
  id: string
  title: string
  category: string
  entryUrl: string
  capabilities: string[]
  login(): Promise<void>
  getStatus(): Promise<'unknown' | 'authenticated' | 'expired'>
  open(): Promise<void>
}
```

新增入口只注册适配器；主框架不改。长尾系统先以内置网页容器承载，再逐步替换为原生页面。

## 学业档案

- 四类数据：成绩、考试（教务 EAMS）、费用（统一支付平台）、借阅（图书馆 `findahmu.libsp.cn`）。
- 全部通过 `browserSession` 的隐藏窗口复用 `persist:mozhou` 会话；凭据只从 DPAPI 库读，页面内同源请求用 cookie，不导出 cookie。
- 快照整包写入 `portal_snapshots(kind, payload, fetched_at)`；表结构变化不需要迁移。
- 导出在渲染层生成：课表/考试 `.ics`，其余 `.csv`；CSV 带 BOM，ICS 带 `Asia/Shanghai` 时区。
- 适配器只读：不支付、不续借、不改学校系统数据。

## 作业流水线

```
detected → cooling (发布后 5 分钟)
        → collecting
        → drafting
        → review1 → fix1
        → review2 → fix2
        → review3 → fix3
        → awaiting-review
        → approved (用户确认)
        → submitting
        → submitted
```

- 三条审校都通过才进入待审；任意一条失败进入 `needsUser`。
- 用户确认是唯一提交入口；`confirmBeforeSubmit` 默认开启。
- 任务、审校报告、附件和审计日志写入 SQLite；凭据不写数据库。

## 凭据与验证码

- `CredentialVault` 使用 Electron `safeStorage`（Windows DPAPI）加密整个 JSON 后写入 `%APPDATA%/Mozhou/vault.bin`。
- 验证码：主进程从登录页截取图片，发给本机回环 `ddddocr` sidecar；只传验证码图片，不上传账号密码；连续 3 次失败回退人工输入。
- 会话：`SessionKeeper` 只观察网络与登录状态；真正的登录在应用内 `<webview>` 里完成，避免伪造登录态。

## 数据库

`%APPDATA%/Mozhou/data/mozhou.db`：
`settings`, `tasks`, `notifications`, `messages`, `audit_logs`, `portal_snapshots`。

## 数据健康与本地治理

- 「数据健康」页（`HealthPage`）通过 `app:diagnostics` 只读展示：备份份数与体积、审计总行数 / 心跳行数、数据库 / WAL / 日志 / 备份 / WebView 缓存占用、桥接游标；重复 `chat_messages` 只报告，不删除。
- `app:cleanup` 支持两个目标：`webview-cache`（清理 WebView 缓存，不影响登录态）与 `old-backups`（只删除标准 `mozhou-YYYYMMDD-HHMMSS.db`，保留最近 3 份）。两个动作都需要界面二次确认。
- 启动时与每 6 小时执行 housekeeping：标准备份 `prune(7)`；普通审计保留 90 天、`campus.status` 心跳保留 7 天；备份创建使用 `VACUUM INTO` 并做 `integrity_check`，恢复前自动备份当前库。
- 运维脚本：`scripts/backup-db.mjs`（备份 / 校验）、`scripts/cleanup-audit.mjs`（默认 dry-run，`--apply` 才写，先 `VACUUM INTO`）、`scripts/cleanup-temp.ps1`（默认 dry-run，`-Apply` 走回收站）。

## 已知待接入

- LMS 真实交卷与附件上传端点：需要逐个课程/题型验证后接入。
- 知网页面结构：由 WebVPN 重写，实际 DOM 随学校配置变化；先以内置网页阅读兜底。
- QQ 消息桥接需要 `dsh-qqnt-chat-export` 在 46728 端口运行；微信 4.2.1.11 UI 自动化需要单独 sidecar。
- 视频作业的真人出镜部分不自动生成。
