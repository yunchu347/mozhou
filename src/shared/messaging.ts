export type ChatPlatform = 'qq' | 'wechat' | 'feishu' | 'dingtalk' | 'telegram' | 'email' | 'webhook'

export type ThreadKind = 'private' | 'group' | 'channel' | 'system'

export type MessageKind =
  | 'text'
  | 'image'
  | 'file'
  | 'audio'
  | 'video'
  | 'link'
  | 'system'
  | 'other'

export type MessageDirection = 'in' | 'out' | 'system'

export type BridgeConnectionStatus =
  | 'connected'
  | 'degraded'
  | 'configured'
  | 'not-configured'
  | 'planned'
  | 'error'

export interface MessageThread {
  id: string
  platform: ChatPlatform
  kind: ThreadKind
  externalId: string
  name: string
  avatarText: string
  lastMessage: string
  lastMessageAt: string
  unreadCount: number
  urgent: boolean
  bridgeId: string
  muted: boolean
  pinned: boolean
}

export interface ChatMessage {
  id: string
  threadId: string
  platform: ChatPlatform
  senderId?: string
  senderName: string
  direction: MessageDirection
  kind: MessageKind
  text: string
  createdAt: string
  urgent: boolean
  rawType?: string
}

export interface MessageSearchHit extends ChatMessage {
  threadName: string
}

export interface BridgeStatus {
  platform: ChatPlatform
  name: string
  adapter: string
  connection: BridgeConnectionStatus
  online: boolean
  read: boolean
  write: boolean
  message: string
  lastSyncAt?: string
  threadCount: number
  messageCount: number
  planned: boolean
  setupHint: string
}

export interface MessageThreadView extends MessageThread {
  messageCount: number
}

export interface MessageHistory {
  thread: MessageThread
  messages: ChatMessage[]
  hasMore: boolean
}

export interface MessageSyncCursor {
  threadId: string
  lastTs: number
  lastId: number
  lastExternalId: string
}

export interface MessageSyncResult {
  ok: boolean
  syncedAt: string
  threads: number
  messages: number
  errors: string[]
}

export interface BridgePlatformDescriptor {
  id: ChatPlatform
  name: string
  adapter: string
  description: string
  read: boolean
  write: boolean
  planned: boolean
  setupHint: string
}

/**
 * Catalogue used by both the UI and the bridge registry. Keeping this in
 * shared code means a future platform only needs one descriptor here plus one
 * adapter implementation in the main process.
 */
export const BRIDGE_PLATFORMS: BridgePlatformDescriptor[] = [
  {
    id: 'qq',
    name: 'QQ',
    adapter: 'OneBot 11 / 本地索引',
    description: '优先通过 LuckyLilliaBot 读取实时消息；未启用时自动回退到 QQ NT 本地聊天索引。',
    read: true,
    write: true,
    planned: false,
    setupHint: '在设置中开启 QQ 桥接，或直接使用本机 QQ 索引。'
  },
  {
    id: 'wechat',
    name: '微信',
    adapter: 'WeChatWatcher JSONL',
    description: '只读读取微信 4.x 本地消息镜像。微信不解密、不注入，桥接目录由用户指定。',
    read: true,
    write: false,
    planned: false,
    setupHint: '运行 WeChatWatcher 或兼容导出器，把 JSONL 输出目录填进设置。'
  },
  {
    id: 'feishu',
    name: '飞书',
    adapter: 'Webhook / 事件订阅',
    description: '通过飞书开放平台事件订阅接收群聊与私聊消息，适合班级和社团通知。',
    read: true,
    write: true,
    planned: true,
    setupHint: '预留：先把 inbox/feishu-*.jsonl 放进通用桥接目录即可验收，再接飞书应用事件订阅。'
  },
  {
    id: 'dingtalk',
    name: '钉钉',
    adapter: 'Stream 模式',
    description: '通过钉钉开放平台 Stream 模式接收组织消息，无需公网回调地址。',
    read: true,
    write: true,
    planned: true,
    setupHint: '预留：先把 inbox/dingtalk-*.jsonl 放进通用桥接目录即可验收，再接钉钉 Stream。'
  },
  {
    id: 'telegram',
    name: 'Telegram',
    adapter: 'Bot API long polling',
    description: '通过 Telegram Bot API 长轮询读取私聊、群组与频道消息，可直接回复；token 只存本地加密凭据库。',
    read: true,
    write: true,
    planned: false,
    setupHint: '在设置中保存 Telegram Bot Token（@BotFather 获取）并开启桥接。'
  },
  {
    id: 'email',
    name: '邮件',
    adapter: 'IMAP 只读 / SMTP 确认发送',
    description: '通过 IMAP 只读拉取最近邮件，SMTP 发送前必须人工确认；账号与授权码只存本地加密凭据库。',
    read: true,
    write: true,
    planned: false,
    setupHint: '在设置中填写 IMAP/SMTP 服务器并保存邮箱账号与授权码，开启邮件桥接。'
  },
  {
    id: 'webhook',
    name: '通用 Webhook',
    adapter: 'JSONL / HTTP',
    description: '任何系统都可以把消息按统一 JSON 结构推进来，作为最后一块扩展板。',
    read: true,
    write: true,
    planned: true,
    setupHint: '预留：把 JSONL 文件放进通用桥接目录，或在设置中填入 HTTP 接收地址。'
  }
]

export function platformMeta(platform: ChatPlatform): BridgePlatformDescriptor {
  return BRIDGE_PLATFORMS.find((item) => item.id === platform) ?? BRIDGE_PLATFORMS[BRIDGE_PLATFORMS.length - 1]
}

export function platformLabel(platform: ChatPlatform): string {
  return platformMeta(platform).name
}

export function isPlannedPlatform(platform: ChatPlatform): boolean {
  return platformMeta(platform).planned
}
