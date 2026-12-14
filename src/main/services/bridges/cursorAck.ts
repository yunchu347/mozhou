import type { ChatMessage, MessageSyncCursor } from '../../../shared/messaging'
import type { BridgeSnapshot } from './types'

export interface BridgePersistResult {
  inserted: number
  incoming: Array<{ threadId: string; threadName: string; text: string }>
}

/** persist 步骤需要的最小 store 面；测试可用桩实现替换。 */
export interface BridgeSnapshotStore {
  applyBridgeSnapshot(
    snapshot: {
      threads: BridgeSnapshot['threads']
      messages: ChatMessage[]
      cursors?: MessageSyncCursor[]
    },
    renderText: (message: ChatMessage) => string
  ): BridgePersistResult
  setBridgeKv(key: string, value: unknown): void
}

/**
 * 桥接两阶段落库：先把消息快照写进数据库（单事务），成功后再提交适配器
 * 的独立游标。消息写入抛错时 setBridgeKv 不会执行，游标保持原值，下一轮
 * 从同一窗口重读；chat_messages 的 INSERT OR IGNORE 保证重复消息不会重复插入。
 */
export function persistBridgeSnapshot(
  store: BridgeSnapshotStore,
  snapshot: BridgeSnapshot,
  renderText: (message: ChatMessage) => string
): BridgePersistResult {
  const persisted = store.applyBridgeSnapshot(
    {
      threads: snapshot.threads,
      messages: snapshot.messages,
      cursors: snapshot.cursors
    },
    renderText
  )
  if (snapshot.cursorCommit) {
    store.setBridgeKv(snapshot.cursorCommit.key, snapshot.cursorCommit.value)
  }
  return persisted
}
