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
`settings`, `tasks`, `notifications`, `messages`, `audit_logs`。

## 已知待接入

- LMS 真实交卷与附件上传端点：需要逐个课程/题型验证后接入。
- 知网页面结构：由 WebVPN 重写，实际 DOM 随学校配置变化；先以内置网页阅读兜底。
- QQ 消息桥接需要 `dsh-qqnt-chat-export` 在 46728 端口运行；微信 4.2.1.11 UI 自动化需要单独 sidecar。
- 视频作业的真人出镜部分不自动生成。
