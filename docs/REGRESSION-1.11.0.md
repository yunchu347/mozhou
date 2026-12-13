# 墨舟 1.11.0 回归测试记录

测试设备：YUNCHU/win，日期 2026-12-14（Asia/Shanghai）。

## 基线（1.10.2）

| 检查 | 结果 |
| --- | --- |
| `git status --porcelain` | 干净 |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | exit 0，10 个检查脚本 |
| `pnpm build` | exit 0，main / preload / renderer 全部产出 |
| 基线版本 | 1.10.2，72 IPC 通道，54 办事大厅服务，DawnUI 41 源 / 180 组件 / 5 集合 |
| 桥接基线 | QQ 索引 62 会话 / 82053 条消息；微信 1 文件 / 1452 行有效；LLBot 未连接（skip） |

## 1.11.0 自动化检查

`pnpm typecheck`、`pnpm test`、`pnpm build`、`pnpm release` 均 exit 0。

新增检查全部通过：

- `check-telegram.mjs`：无 Token 时 skip，exit 0；有假 Token 时 21 项静态断言通过。
- `check-autosubmit.mjs`：`confirmBeforeSubmit` 强制 true、三审全过才能确认、无回执不标 submitted、`autoSubmitAfterConfirm` 默认 false。
- `check-pdf.mjs`：3 个 PDF IPC 通道、`.pdf` 限定、下载目录限定、100MB 上限、路径穿越拒绝等边界样例通过。
- `check-ipc-docs.mjs`：IPC 文档覆盖 76/76 通道。

## 安装版验收

- `package.json` / `README.md` / `release/notes-1.11.0.md` 已更新到 1.11.0。
- `release/installed.json`: `version = 1.11.0`，安装包 SHA256：`379AD85A7BB0ED54F44A3CEE106528F3C27AF7E493B625E324EC6A6F57CEBBE6`。
- 安装版 `C:\Users\chuyu\AppData\Local\Programs\mozhou\墨舟.exe` 的 FileVersion / ProductVersion 均为 1.11.0。
- `pnpm release` 已覆盖本机安装版并成功拉起主窗口「墨舟」。

## 页面 smoke（安装版，CDP）

逐项点击侧栏并读取页面，全部 14 个页面可进入，无页面级错误浮层：

| 页面 | 结果 |
| --- | --- |
| 总览 | 正常，今日课程/待处理作业/消息摘要/状态卡均渲染 |
| 校园入口 | 正常，22 个入口与分类展示 |
| 办事大厅 | 正常，54 项服务列表与分类展示 |
| LMS 学习 | 正常，任务与课程列表渲染；Task 冷却状态可见 |
| 我的课表 | 正常，第 16 周课表、导出 ICS/CSV、同步按钮可见 |
| 学业档案 | 正常，成绩/考试/费用/借阅四标签；未登录状态明确显示「需要登录 / 未同步」 |
| 知网与图书馆 | 正常渲染 |
| PDF 阅读 | 正常，列出 `qa-test-1.11.pdf` 并提供「应用内打开」 |
| 校园网 | 正常，状态卡渲染 |
| 消息中心 | 正常，QQ/微信在线、Telegram 离线未配置、4 个预留平台；20 个未读会话 / 796 条未读消息 |
| 提醒中心 | 正常，全部/未读/作业/消息/系统/校园网筛选与 59 条未读 |
| 动效组件库 | 正常，180 组件筛选页渲染 |
| 操作记录 | 正常渲染 |
| 设置 | 正常，Telegram Token 卡片、作业确认与自动提交开关均存在 |

## 新功能实测

### Telegram

- `getBridgeStatuses()` 返回 `telegram`：`adapter = Telegram Bot API long polling`、`planned = false`、`write = true`。
- 未保存 Token 时：`connection = not-configured`，提示「Telegram 桥接已关闭，可在设置中开启」；QQ/微信不受影响。
- 设置页存在 Telegram Token 保存/清除与轮询间隔字段。

### 作业确认闸

- `getSettings()` 返回 `autoSubmitAfterConfirm = false`、`confirmBeforeSubmit = true`。
- `approveAllTasks()` 空队列返回 `{ approved: [], skipped: 0 }`。
- SettingsPage 显示「提交前必须由我确认」；LmsPage 仅在三审全过的待确认任务存在时显示条件式「一键确认（N）」入口，确认弹窗已接入。

### PDF

- `listPdfs()` 返回下载目录中的 `qa-test-1.11.pdf`。
- `openPdf()` 返回 `{ opened: true, path: ... }`。
- CDP targets 出现 PDF 页面 `file:///...qa-test-1.11.pdf`，并挂载内置 `chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai` PDF viewer iframe，说明打包安装版内置 viewer 可用。

## 未完成的真机外部验证

- Telegram：本机未配置真实 Bot Token，真实 getUpdates/sendMessage 尚未验证。
- LMS 自动提交：真实 `lmsSubmitEndpoint` 的各课程/题型端点与 `isSubmitted` 回执字段尚未逐门验证；未配置时仍按人工窗口处理并记 unknown。
- 学业档案：当前学校会话显示「需要登录」，只验证了明确的状态提示与空态，未在本轮重新登录拉取真实成绩/费用/借阅数据。
- 自动更新：静态检查通过，未在 1.11.0 上重复执行真实下载/安装；沿用 1.10.2 的 E2E 记录。
