import type { AppSettings } from '../../../shared/types'
import type {
  BridgeConnectionStatus,
  BridgeStatus,
  ChatMessage,
  ChatPlatform,
  MessageSyncCursor,
  MessageThread
} from '../../../shared/messaging'
import type { Store } from '../database'
import type { MessageWorkerPool } from '../../workers/pool'

export interface BridgeContext {
  store: Store
  getSettings: () => AppSettings
  getToken: (host: string) => string | undefined
  /** 读取完整凭据（账号 + 密码/授权码）；只允许 CredentialVault 提供。 */
  getCredential: (host: string) => { username: string; password: string } | null
  workers?: MessageWorkerPool
}

/**
 * 适配器待提交的独立游标（bridge_kv 命名空间）。
 * sync() 只负责产出，真正的写入由 MessageService 在消息落库成功后执行。
 */
export interface BridgeCursorCommit {
  key: string
  value: unknown
}

export interface BridgeSnapshot {
  connection: BridgeConnectionStatus
  message: string
  online: boolean
  threads: MessageThread[]
  messages: ChatMessage[]
  /** Number of newly inserted messages the manager should add to unread counts. */
  unreadByThread?: Record<string, number>
  /** Incremental cursors to commit with this snapshot. */
  cursors?: MessageSyncCursor[]
  /**
   * 两阶段游标：消息事务提交成功后才由 MessageService 写入 bridge_kv。
   * 没有该字段的桥接保持旧行为（不写独立游标）。
   */
  cursorCommit?: BridgeCursorCommit
  /** Non-fatal per-record issues surfaced in MessageSyncResult.errors. */
  errors?: string[]
}

export interface MessageBridge {
  readonly platform: ChatPlatform
  readonly bridgeId: string
  readonly read: boolean
  readonly write: boolean
  /** 该桥接偏好的自动同步节奏（秒）；未实现时用全局 messageSyncIntervalSec。 */
  syncIntervalSec?(): number
  sync(): Promise<BridgeSnapshot>
  status(): Promise<BridgeStatus>
  sendText?(thread: MessageThread, text: string, options?: { confirmed?: boolean }): Promise<ChatMessage>
  dispose?(): Promise<void> | void
}

export function emptyBridgeStatus(
  platform: ChatPlatform,
  name: string,
  adapter: string,
  planned = false
): BridgeStatus {
  return {
    platform,
    name,
    adapter,
    connection: planned ? 'planned' : 'not-configured',
    online: false,
    read: !planned,
    write: false,
    message: planned ? '预留适配器，尚未配置' : '尚未配置',
    threadCount: 0,
    messageCount: 0,
    planned,
    setupHint: ''
  }
}
