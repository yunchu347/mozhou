# 墨舟 1.13.0 发布说明

## 本版重点

- **安全加固**：LMS 提交端点只允许站内相对路径或 `https://lms.ahmu.edu.cn` 同源绝对地址，非 LMS 源不读取、不外带 Cookie；模型 API Key 从 settings 明文迁移到 DPAPI 凭据库；审计详情统一脱敏、CSV 导出防公式注入；校园网密码改走 sidecar stdin，禁止 argv 传递；主窗口、WebView 与 iframe 子框架导航按白名单封锁；更新包下载后记录 SHA256，安装前重新计算并比对。
- **LMS 同步完整性**：`LmsSyncResult` 新增 `complete` 标志；任一课程请求失败或返回畸形时整轮不对账，已确认 / 提交中 / 到期任务不被误改；空活动列表（200）按正常空同步处理。
- **桥接两阶段游标**：Telegram offset、Email UID、JSONL 文件游标由适配器通过 `cursorCommit` 产出，消息事务落库成功后才提交游标，崩溃最多重读、不丢消息（at-least-once）。
- **DawnUI 性能优化**：动效组件库改为可视区挂载 + 网格虚拟化，最多同时挂载 14 个实时组件；动画时钟无挂载自动停机，计时器按 owner 清理，180 组件页不再持续高 CPU / GPU。
- **打包瘦身**：`build.files` 只收 `out/`、`resources/` 与 `package.json`，移除 `electron-updater` / `piscina` 及 `node_modules` 复制；app.asar 约 4.38MB，安装包约 282MB。
- **备份 / 审计 / 临时数据治理**：启动与每 6 小时执行 housekeeping；普通审计保留 90 天、校园网心跳保留 7 天；标准备份保留 7 份且不碰非标准备份；`cleanup-temp.ps1` 默认 dry-run、走回收站；新增 `cleanup-audit.mjs` 与 `backup-db.mjs`。
- **数据健康页与 `app:cleanup`**：侧栏新增「数据健康」，展示备份份数、审计行数 / 心跳、磁盘占用与桥接游标；支持清理 WebView 缓存与旧备份，均需二次确认。
- **UI 一致性**：课程名模板串统一清洗（LMS / 课表 / 总览），设置页「桥接设置」锚点直达，侧栏未读徽标按会话去重，设置保存按字段防抖且卸载即 flush，桥接状态文案统一。

## 升级说明

- 支持从 1.12.0 覆盖升级；`package.json` version 为 1.13.0，安装包文件名 `Mozhou-Setup-1.13.0.exe`。
- 首次启动会把旧 `settings.llmApiKey` 迁移到 DPAPI 凭据库：写入后回读一致才删除旧行；迁移失败会保留旧设置值并在日志提示。设置页只显示「已保存 / 未保存」，不显示明文。
- 首次启动会执行数据库备份与校验（`VACUUM INTO` + `integrity_check`），备份目录只保留最近 7 份标准备份；`PRAGMA user_version` 升至 1，并写入 `schema_migrations` 基线 `1.13.0`。
- 校园网密码不再通过 argv 传递；1.13 安装包内的 `campus_login.exe` 与主程序配套构建，`release.ps1` 会做 stdin 协议冒烟。
- 更新下载不再保留旧的 `%LOCALAPPDATA%\mozhou-updater\installer.exe` 常驻缓存；旧版本安装包会在启动或安装后移入 `downloads/old/<批次>/`，可手工恢复。
- app.asar 从约 256.4MB 降至约 4.38MB，安装包从约 332MB 降至约 282MB。

## 回滚提示

- **回滚到 1.12.0 需要重新填写模型 API Key**：1.13 已把 Key 迁入 DPAPI 凭据库并删除 settings 明文；旧版只认 settings 明文，回滚后在设置页重新输入 Key 并保存。
- **campus sidecar 必须与新 exe 配套**：1.13 的 `campus_login.exe` 使用 stdin 协议，旧版主程序按 argv 调用会报「参数不足」；回滚时请安装对应旧版完整安装包，不要只替换主 exe。
- **asar 瘦身后首次启动可能稍慢**：首次加载 / 解包与索引建立需要额外时间，属正常现象；后续启动恢复正常。
- 回滚前建议保留 `%APPDATA%\墨舟\data\backups` 中 1.13 启动时自动生成的备份；数据库 schema 已升到 `user_version=1`，旧版不识别新版本号时以备份恢复为准。
- `release/` 目录保留旧安装包；回滚直接运行 `release/Mozhou-Setup-1.12.0.exe`。

## 已知问题

- 真实 IMAP / SMTP、LMS 同步与提交、Telegram / 飞书 / 钉钉、知网 / WebVPN 等外部端点仍需在用户环境用真实凭据验证。
- 安装包无代码签名证书，Windows SmartScreen / 杀毒软件可能提示；非代码缺陷。
- 生产依赖 0 漏洞，但 dev 依赖仍有 25 项 audit 漏洞，记录为后续维护项。
- PDF 扫描件无文本层时全文检索无命中（数据层面）。
- QQ 本地索引可用，但 LLBot OneBot API 可能 `fetch failed`，实时回复能力受外部进程影响。
- 数据健康页对 `chat_messages` 重复只检测报告，不自动删除；非标准备份只列清单，不自动删除。
- `release/` 历史目录仍保留旧安装包，属于本机磁盘治理项。

## 发布产物（1.13.0）

- 安装包：`release/Mozhou-Setup-1.13.0.exe`，295,796,939 字节（282.09 MB）。
- SHA256：`F14BF0995A2B989275B9A8A83DEA5614E2F868E05D62353E1D49CCAA5A1F1BC0`；`release/SHA256SUMS.txt` 与 `release/installed.json` 同值一致，`release/latest.yml` 为 `version: 1.13.0`。
- 安装版 FileVersion / ProductVersion：1.13.0 / 1.13.0.0；主窗口「墨舟」正常拉起。
- 构建时间：2026/12/14 17:08:32；构建报告 `release/build-logs-1.13.0/REPORT.md`。
- 15 页 CUA 真机验收：15/15 PASS（详见 `docs/REGRESSION-1.13.0.md` 的 CUA 实测节）。
