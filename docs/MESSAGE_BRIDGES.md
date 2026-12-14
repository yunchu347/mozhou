# 消息桥接设计

## 目标

消息中心把 QQ、微信、Telegram、邮件和未来的飞书 / 钉钉 / 通用 Webhook 统一到一套会话与消息模型里。界面只认 `MessageThread` 和 `ChatMessage`，不关心底层是 OneBot、SQLite、IMAP 还是 JSONL。

```
MessagePage
  ↕ window.mozhou (preload)
IPC messages:threads / messages:history / messages:sync
  ↕
MessageService (main)
  ├── QqBridge
  │     ├── QqOneBotBridge  → LLBot OneBot 11 HTTP
  │     └── QqLocalBridge   → QQ NT index.sqlite
  ├── WechatFileBridge      → WeChatWatcher JSONL
  ├── TelegramBridge        → Telegram Bot API long polling
  ├── EmailBridge           → IMAP 只读收信 / SMTP 确认发送
  └── 预留适配器（飞书 / 钉钉 / Webhook，走 GenericJsonlBridge）
  ↕
Store (SQLite)
  message_threads / chat_messages / bridge_state
```

## 统一模型

```ts
type ChatPlatform = 'qq' | 'wechat' | 'feishu' | 'dingtalk' | 'telegram' | 'email' | 'webhook'
type ThreadKind = 'private' | 'group' | 'channel' | 'system'

interface MessageThread {
  id: string              // `${platform}:${kind}:${externalId}`
  platform: ChatPlatform
  kind: ThreadKind
  externalId: string
  name: string
  avatarText: string
  lastMessage: string
  lastMessageAt: string   // ISO8601
  unreadCount: number
  urgent: boolean
  bridgeId: string
  muted: boolean
  pinned: boolean
}

interface ChatMessage {
  id: string
  threadId: string
  platform: ChatPlatform
  senderId?: string
  senderName: string
  direction: 'in' | 'out' | 'system'
  kind: 'text' | 'image' | 'file' | 'audio' | 'video' | 'link' | 'system' | 'other'
  text: string
  createdAt: string
  urgent: boolean
  rawType?: string
}
```

统一模型放在 `src/shared/messaging.ts`，平台目录 `BRIDGE_PLATFORMS` 也放在这里，界面和主进程共用。

## 存储

`Store` 启动时自动建表：

- `message_threads`：会话摘要，`unread_count`、`message_count` 由服务维护。
- `chat_messages`：真实消息，按 `(thread_id, created_at)` 建索引。
- `bridge_state`：每个平台的连接状态、适配器名、最后同步时间、会话/消息数、预留标记。

`messages` 旧表仍然保留，只镜像每个会话最后一条消息，供工作台摘要使用；完整历史在 `chat_messages`。

## QQ 适配器

### 模式

`settings.qqBridgeMode`：

- `auto`：先试 LLBot；失败自动回退 QQ NT 本地索引。
- `onebot`：只用 LLBot，失败就在桥接状态里报错。
- `local-index`：只用本地索引。

### LLBot / OneBot 11

默认地址 `http://127.0.0.1:3000`，可设置 `qqBridgeUrl`。请求格式：

```json
{ "action": "get_group_msg_history", "params": { "group_id": "123456", "count": 120 } }
```

读取动作：

- `get_login_info`：拿自己的 `user_id`，用于判断 `direction`。
- `get_recent_contact`：优先取最近会话。
- `get_friend_list` / `get_group_list`：最近会话为空时兜底。
- `get_group_msg_history` / `get_friend_msg_history`：拉每个会话最近 120 条。

写入能力已保留在适配器 `write = true`，当前消息中心默认只读展示；真正发送前需要在 UI 增加确认步骤。

Token 可放在 Windows DPAPI 库的 `llbot` host，读取时用 `vault.get('llbot')?.password`，不写进设置或日志。

### QQ NT 本地索引

默认自动查找：

```
%LOCALAPPDATA%\dsh-qqnt-chat-export\work\index.sqlite
%APPDATA%\dsh-qqnt-chat-export\work\index.sqlite
~/Documents/QQExport/index.sqlite
```

也可以填 `settings.qqLocalIndexPath`。本适配器只读，绝不修改 QQ 数据目录。

使用的表：

```sql
chats(chat_kind, chat_id, name, qq)
messages(id, msg_id, chat_kind, chat_id, ts, sender_uid, sender_qq,
         sender_name, is_out, msg_type, subtype, seg_kinds, text)
```

关键点：

- `msg_id` 是 64 位整数，必须 `CAST(msg_id AS TEXT)` 后再进 JS，否则 `node:sqlite` 会抛 `Value is too large to be represented as a JavaScript number`。
- `ts` 是 Unix 秒。
- `seg_kinds` 用来判消息类型：`2` 图片、`3` 文件、`4` 语音、`5` 视频、`10` 卡片、`8` 系统。
- 每个会话取最近 160 条，初始同步不把历史消息计入未读；后续同步只把新出现的 `direction = in` 消息计入未读。

## 微信适配器

`WechatFileBridge` 只读用户指定的 JSONL 输出目录。默认目录：

```
%APPDATA%\墨舟\bridges\wechat\output
```

来源可以是 WeChatWatcher，也可以是已经在用的 `wechatauto-replica` / 微信自动化桥：让它在收到消息时把统一 JSON 追加到 `output` 目录即可，墨舟不直接读微信数据库、不注入进程。

### 本机当前接入（2026-12-11）

- 微信版本：4.2.1.11，数据目录 `C:\Users\chuyu\Documents\xwechat_files\wxid_avbh703tv9tx22_1b15\db_storage`。
- 解析器：`C:\Users\chuyu\Documents\deepseek-harness\default-workspace\03-Projects\WeChatWatcher`，Python 3.12 私有 venv。
- 密钥：`wechatback/tools/wcdb-key-tool/wcdb_key_tool_windows.py extract --decrypt` 从运行中的 `Weixin.exe` 读取 `Config.Cipher`，20/20 个库通过 HMAC 校验；转成 WeChatWatcher 的 `keys.json` 后 `main.py parse` 产出 1452 条消息 / 32 个会话。
- 墨舟设置：`wechatOutputDir` = `C:\Users\chuyu\Documents\deepseek-harness\default-workspace\03-Projects\WeChatWatcher\output`，`wechatBridgeEnabled = true`。
- 常驻监听：启动目录 `Mozhou 微信监听.lnk` 调用 `WeChatWatcher\start-watch.cmd`，`pythonw main.py watch` 监听 WAL 变化。
- 墨舟读取 `messages.jsonl` 聚合文件，不读逐会话 JSONL，避免重复；发送方向 `send` 映射为 `out`，并用 `table + local_id` 作为稳定消息 ID。

每条消息一行 JSON，最少字段：

```json
{
  "chat_id": "123@chatroom",
  "chat_name": "26级法学128班",
  "is_group": true,
  "sender_name": "张同学",
  "text": "明天早操暂停",
  "timestamp": "2026-12-11T08:30:00+08:00",
  "is_self": false,
  "kind": "text"
}
```

也接受 `content`、`msg`、`body`、`create_time`、`msg_type` 等常见别名；半写入的尾行会被跳过，不阻塞下一行。

## Telegram 适配器

`TelegramBridge` 走 Telegram Bot API 长轮询，是继 QQ / 微信之后的第三个真实双向适配器。

### 凭据

- Bot Token 只存 Windows DPAPI 加密库，host id 固定为 `telegram`，token 放在 password 字段（username 用固定占位 `bot`）。
- 桥接通过 `getToken('telegram')` 读取，绝不写进 `settings`、不进日志、不出现在任何报错原文里（错误信息里的 `bot<token>` 会被抹掉）。
- 没保存 token 时 `status()` 返回 `not-configured`，`sync()` 直接返回空快照且不抛错；不影响 QQ / 微信 / 其它平台。

### 设置键

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `telegramBridgeEnabled` | `false` | 关闭时桥接状态为「未配置」，不发起网络请求 |
| `telegramPollIntervalSec` | `20` | Telegram 自动同步节奏（5–300 秒），控制 getUpdates 调用间隔 |
| `telegramPollTimeoutSec` | `25` | `getUpdates` 长轮询超时（5–60 秒） |

### 收发逻辑

- **getMe**：取 bot `id`，据此判定发送方向——`from.id == bot id` 为 `out`，其余为 `in`。
- **getUpdates**：带 `offset` 长轮询，一次最多 100 条；处理完把 `offset` 推进到 `max(update_id)+1` 并**持久化**（`store.setBridgeKv('telegram_bridge_offset', …)`，存在 settings 表的 `bridge_kv:` 命名空间，不混入 AppSettings）。
- **offset 持久化**：不走 `message_sync_state`（那张表按 thread 建键，首轮零新消息会丢 offset），改用独立 KV，重启后从上次 offset 继续，避免重复消费/漏消息。
- **Token 轮换**：KV 中同时保存 token 的 SHA-256 前 16 位指纹；指纹变化时清空 `cachedBotId` 与 `lastOffset` 并重写 KV，避免沿用旧 bot 的方向判定或从旧 offset 空转。
- **会话 id**：`telegram:private:<chatId>` / `telegram:group:<chatId>`（supergroup、channel 归到 group/channel 的 kind）。`chat.id` 是分会话键。
- **kind 映射**：`photo→image`、`document→file`、`audio/voice→audio`、`video/animation→video`、`sticker→other`、`text/caption→text`。
- **未读**：由 store 的既有线程判定承担——首轮 backfill 时线程尚不存在，不计未读；后续增量只把新出现的 `in` 消息计入未读。
- **sendMessage**：向 `chat_id` 发送纯文本，返回的 `out` 消息直接落库。

### 网络失败

`getMe` / `getUpdates` 任一失败都返回 `connection: 'error'`，`message` 只给安全摘要（不回显 token）；Threads/Messages 置空，不阻断其它适配器。

## 邮件适配器

`EmailBridge` 使用 `imapflow` 只读拉取 INBOX，用 `mailparser` 解析邮件正文与附件，用 `nodemailer` 通过 SMTP 发信。邮件永远不会被标记已读、移动或删除。

### 凭据

- 邮箱账号与授权码只存 Windows DPAPI 加密库，host id 固定为 `email`：username 是邮箱地址，password 是 IMAP/SMTP 授权码。
- `settings` 只存服务器参数（host / port / TLS / 发件人 / 确认开关），不存密码或授权码。
- 未保存凭据时 `status()` 返回 `not-configured`，`sync()` 返回空快照且不影响其它平台。

### 设置键

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `emailBridgeEnabled` | `false` | 关闭时桥接状态为「未配置」，不发起网络请求 |
| `emailImapHost` | `''` | IMAP 服务器，例如 `imap.qq.com` |
| `emailImapPort` | `993` | IMAP 端口（1–65535） |
| `emailImapSecure` | `true` | true = 隐式 TLS（993）；false = STARTTLS（143） |
| `emailSmtpHost` | `''` | SMTP 服务器，例如 `smtp.qq.com` |
| `emailSmtpPort` | `465` | SMTP 端口（1–65535） |
| `emailSmtpSecure` | `true` | true = SMTPS（465）；false = STARTTLS（587） |
| `emailFrom` | `''` | 发件人地址；留空使用凭据库里的邮箱账号 |
| `emailConfirmBeforeSend` | `true` | 发送前弹人工确认；后端无论如何都要求 `confirmed=true` |

### 收信逻辑

- **只读**：`getMailboxLock('INBOX', { readOnly: true })`，不调用 `append` / `messageDelete` / `messageMove` / `messageFlagsAdd` 等写接口。
- **UID 游标**：`bridge_kv` 的 `email_bridge_cursor` 保存 `uidValidity`、`lastUid`、`accountFingerprint`；`UIDVALIDITY` 或账号指纹变化时从最近 80 封重新回填。
- **分页**：首次回填最多 80 封；增量按 UID 每页 50 封，单次最多 4 页，剩余邮件留给下一轮同步。
- **会话 id**：普通邮件为 `email:private:<对方地址>`；解析失败等系统提示为 `email:system`。
- **方向**：发件地址等于凭据账号则为 `out`，否则为 `in`；主题写在正文首行，正文截断到 6000 字符。
- **幂等**：优先使用 RFC `Message-ID` 作为消息 externalId；缺失时回退 `uid:<UID>`。
- **失败**：IMAP 认证/网络失败返回 `connection: 'error'`，message 只给安全摘要（认证失败/连接超时/无法连接），不打印密码或授权码。

### 发送与确认

- `EmailBridge.sendText()` 在 `options.confirmed !== true` 时直接抛 `CONFIRM_REQUIRED`，不存在静默发送路径。
- 消息中心对邮件会话弹出确认框，展示收件人与主题；用户点「确认发送」才带 `confirmed=true` 调用 IPC。
- SMTP 发信使用 `emailFrom`（或账号地址）作为 From，主题取正文第一行（最多 120 字符），正文原样发送。
- 发送成功后返回的 `out` 消息由 `MessageService` 落库，和收信使用同一套 `ChatMessage` 模型。

## 通用 JSONL 适配器

飞书、钉钉、Webhook 这三个预留平台继续共用一个 `GenericJsonlBridge`，不需要先写代码就能验数据。把文件放进 `futureBridgeDir`（默认 `%APPDATA%\墨舟\bridges\inbox`），文件名用 `<platform>-*.jsonl` 或 `<platform>.*.jsonl`：

```text
inbox/feishu-2026-12-11.jsonl
inbox/dingtalk-2026-12-11.jsonl
```

每行一条统一 JSON：

```json
{
  "platform": "feishu",
  "chat_id": "oc_xxx",
  "chat_name": "26级法学128班",
  "is_group": true,
  "sender_name": "李同学",
  "text": "课程调整到周五",
  "timestamp": "2026-12-11T09:00:00+08:00",
  "is_self": false,
  "kind": "text"
}
```

配置了文件的平台会自动从“预留”变成“已接”，消息中心可以直接筛选和查看；没有文件时仍显示“预留”。真正的双向平台再把 `GenericJsonlBridge` 换成专用适配器即可。

## 新增平台

1. 在 `src/shared/messaging.ts` 的 `BRIDGE_PLATFORMS` 增加描述。
2. 在 `src/main/services/bridges/` 新建适配器，实现：

```ts
interface MessageBridge {
  readonly platform: ChatPlatform
  readonly bridgeId: string
  readonly read: boolean
  readonly write: boolean
  sync(): Promise<BridgeSnapshot>
  status(): Promise<BridgeStatus>
  dispose?(): void
}
```

3. 在 `MessageService` 构造函数注册：

```ts
this.adapters.set('feishu', new FeishuBridge(context))
```

4. 在 `src/main/ipc/validators.ts` 的 `optionalPlatform` 列表加入平台 id。
5. 在消息中心的筛选栏加一个 chip。

不需要动 `MessagePage` 的数据结构，也不需要动数据库。

### 预留平台建议

| 平台 | 建议适配器 | 关键点 |
| --- | --- | --- |
| 飞书 | 开放平台事件订阅 + tenant_access_token | 回调校验 `encrypt_key`，事件去重靠 `event_id` |
| 钉钉 | Stream 模式 | 机器人 Client ID / Secret，回调消息按 `conversationId` 分会话 |
| Telegram | Bot API long polling（**已实现** `TelegramBridge`） | `getUpdates` offset 持久化，按 `chat.id` 分会话 |
| 邮件 | IMAP 只读 + SMTP（**已实现** `EmailBridge`） | `message-id` 幂等、UID 游标持久化、发送前人工确认 |
| Webhook | JSONL / HTTP | 统一 JSON 结构，直接把文件放进 `futureBridgeDir` |

## 安全边界

- 微信不注入、不解密；只读用户明确指定的输出目录。
- QQ 本地索引以 `readOnly: true` 打开；不写、不移动、不删除 QQ 数据。
- 消息正文只存本地 SQLite；日志只记录错误摘要，不打印消息正文。
- 账号、Token 只走 Windows DPAPI 加密库；不写设置 JSON、不进日志。
- 消息保留天数默认 180 天，启动同步时按 `messageRetentionDays` 清理旧消息。

## 自检

```bash
node scripts/check-bridges.mjs
node scripts/check-telegram.mjs
node scripts/check-email.mjs
```

输出：

- QQ 本地索引是否可读、会话数、消息数、最新 5 个会话。
- 微信 JSONL 目录是否存在、文件数、有效行数。
- LLBot 是否可达。
- Telegram：无 token 时 `[skip]` 并 exit 0；有 token 时只做静态断言（适配器文件、设置键、注册处、offset 持久化、token 不外泄），不外呼真实 Telegram。
- 邮件：静态断言 IMAP 只读锁、vault host=email、UID 游标、发送确认与参数校验；无 `MOZHOU_EMAIL_USER` / `MOZHOU_EMAIL_PASS` 时跳过真实 IMAP 连接并 exit 0。

完整应用自检：

```bash
pnpm typecheck
pnpm test
pnpm build
```
