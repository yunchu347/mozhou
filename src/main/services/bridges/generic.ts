import { join, resolve } from 'node:path'
import { app } from 'electron'
import type {
  BridgeConnectionStatus,
  BridgeStatus,
  ChatMessage,
  ChatPlatform,
  MessageThread
} from '../../../shared/messaging'
import { BRIDGE_PLATFORMS, platformMeta } from '../../../shared/messaging'
import type { BridgeContext, BridgeSnapshot, MessageBridge } from './types'
import { buildMessage, buildThread, isUrgentText } from './helpers'
import {
  dedupeInboxRecords,
  formatInboxIssue,
  listInboxFiles,
  normalizeInboxCursorState,
  readInboxFile,
  INBOX_CURSOR_VERSION
} from './inbox'
import type { InboxCursorState, InboxFileCursor, InboxIssue, InboxRecord } from './inbox'

function defaultInboxDir(): string {
  return join(app.getPath('userData'), 'bridges', 'inbox')
}

function resolveInboxDir(context: BridgeContext): string {
  const configured = context.getSettings().futureBridgeDir.trim()
  return configured ? resolve(configured) : defaultInboxDir()
}

interface InboxSyncSummary {
  connection: BridgeConnectionStatus
  fileCount: number
  emptyFiles: number
  recordCount: number
  threadCount: number
  messageCount: number
  duplicateCount: number
  issueCount: number
  message: string
}

const MAX_REPORTED_ISSUES = 40

export class GenericJsonlBridge implements MessageBridge {
  readonly platform: ChatPlatform
  readonly bridgeId: string
  readonly read = true
  readonly write = false
  private lastSyncAt?: string
  private lastSummary?: InboxSyncSummary

  constructor(private readonly context: BridgeContext, platform: ChatPlatform) {
    this.platform = platform
    this.bridgeId = `${platform}-jsonl`
  }

  private cursorKey(): string {
    return `generic_inbox_cursor_${this.platform}`
  }

  private loadCursors(): InboxCursorState {
    return normalizeInboxCursorState(this.context.store.getBridgeKv<unknown>(this.cursorKey()))
  }

  private saveCursors(state: InboxCursorState): void {
    try {
      this.context.store.setBridgeKv(this.cursorKey(), state)
    } catch {
      // Cursor persistence must never abort a sync; worst case the next run re-reads.
    }
  }

  private emptySnapshot(connection: BridgeConnectionStatus, message: string): BridgeSnapshot {
    return {
      connection,
      online: connection === 'connected' || connection === 'degraded',
      message,
      threads: [],
      messages: [],
      errors: []
    }
  }

  async sync(): Promise<BridgeSnapshot> {
    const dir = resolveInboxDir(this.context)
    const listing = listInboxFiles(dir, this.platform)
    if (!listing.exists) {
      return this.emptySnapshot('planned', `通用桥接目录不存在：${dir}；请创建目录后放入 ${this.platform}-*.jsonl`)
    }
    if (!listing.files.length) {
      const message = listing.ignored.length
        ? `目录内有 ${listing.ignored.length} 个 .jsonl 文件，但文件名不符合 ${this.platform}-*.jsonl：${dir}`
        : `目录已就绪，但没有 ${this.platform}-*.jsonl 文件：${dir}`
      return this.emptySnapshot('planned', message)
    }

    const cursors = this.loadCursors()
    const records: InboxRecord[] = []
    const issues: InboxIssue[] = []
    const nextFiles: Record<string, InboxFileCursor> = {}
    let emptyFiles = 0
    let unchangedFiles = 0

    for (const name of listing.files) {
      const result = readInboxFile(join(dir, name), this.platform, cursors.files[name])
      records.push(...result.records)
      issues.push(...result.issues)
      if (result.empty) emptyFiles += 1
      if (result.unchanged) unchangedFiles += 1
      nextFiles[name] = result.cursor
    }
    // 残余风险（1.12.0 不强行改协议）：游标在 MessageService 把消息写入数据库
    // 之前就落库；若进程恰好在 saveCursors 与 persist 之间崩溃，本轮已读记录会
    // 丢到下一次文件变更。彻底修复需要 ack 式两阶段游标，留待 1.13。
    this.saveCursors({ version: INBOX_CURSOR_VERSION, files: nextFiles })

    const deduped = dedupeInboxRecords(records)
    const byThread = new Map<string, InboxRecord[]>()
    for (const record of deduped.records) {
      const list = byThread.get(record.chatId) ?? []
      list.push(record)
      byThread.set(record.chatId, list)
    }
    const threads: MessageThread[] = []
    const messages: ChatMessage[] = []
    for (const [chatId, list] of byThread) {
      list.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      const latest = list[list.length - 1]
      const thread = buildThread({
        platform: this.platform,
        kind: latest.group ? 'group' : 'private',
        externalId: chatId,
        name: latest.chatName,
        lastMessage: latest.text,
        lastMessageAt: latest.createdAt,
        bridgeId: this.bridgeId,
        urgent: isUrgentText(latest.text)
      })
      threads.push(thread)
      for (const record of list) {
        messages.push(buildMessage({
          platform: this.platform,
          threadId: thread.id,
          externalId: record.messageId,
          senderId: record.senderId,
          senderName: record.senderName,
          direction: record.direction,
          kind: record.kind,
          text: record.text,
          createdAt: record.createdAt
        }))
      }
    }

    let connection: BridgeConnectionStatus
    if (!deduped.records.length) {
      connection = issues.length
        ? 'error'
        : unchangedFiles === listing.files.length
          ? 'connected'
          : 'degraded'
    } else {
      connection = issues.length ? 'degraded' : 'connected'
    }

    let message: string
    if (!deduped.records.length && issues.length) {
      message = `通用 JSONL 读取失败：${formatInboxIssue(issues[0])}${issues.length > 1 ? `（共 ${issues.length} 条问题）` : ''}`
    } else if (!deduped.records.length) {
      if (unchangedFiles === listing.files.length) {
        message = `通用 JSONL 已接入 ${listing.files.length} 个文件（本轮无新增消息）`
      } else {
        const names = listing.files.slice(0, 3).join('、')
        message = `已发现 ${listing.files.length} 个文件，但内容为空（0 条记录）：${names}${listing.files.length > 3 ? ' 等' : ''}`
      }
    } else {
      message = `通用 JSONL 已载入 ${listing.files.length} 个文件 / ${threads.length} 个会话 / ${deduped.records.length} 条消息`
      if (deduped.duplicates) message += `（去重 ${deduped.duplicates} 条重复消息）`
      if (issues.length) message += `；${issues.length} 条问题：${formatInboxIssue(issues[0])}`
      if (emptyFiles) message += `；${emptyFiles} 个空文件`
    }

    this.lastSyncAt = new Date().toISOString()
    this.lastSummary = {
      connection,
      fileCount: listing.files.length,
      emptyFiles,
      recordCount: deduped.records.length,
      threadCount: threads.length,
      messageCount: messages.length,
      duplicateCount: deduped.duplicates,
      issueCount: issues.length,
      message
    }

    const errors = issues.slice(0, MAX_REPORTED_ISSUES).map(formatInboxIssue)
    if (issues.length > MAX_REPORTED_ISSUES) {
      errors.push(`另有 ${issues.length - MAX_REPORTED_ISSUES} 条问题未展开`)
    }

    return {
      connection,
      online: connection === 'connected' || connection === 'degraded',
      message,
      threads,
      messages,
      errors
    }
  }

  async status(): Promise<BridgeStatus> {
    const dir = resolveInboxDir(this.context)
    const listing = listInboxFiles(dir, this.platform)
    const descriptor = BRIDGE_PLATFORMS.find((item) => item.id === this.platform)
    let connection: BridgeConnectionStatus
    let message: string
    if (!listing.exists) {
      connection = 'planned'
      message = `通用桥接目录不存在：${dir}；请创建目录后放入 ${this.platform}-*.jsonl`
    } else if (!listing.files.length) {
      connection = 'planned'
      message = listing.ignored.length
        ? `目录内有 ${listing.ignored.length} 个 .jsonl 文件，但文件名不符合 ${this.platform}-*.jsonl：${dir}`
        : `目录已就绪，但没有 ${this.platform}-*.jsonl 文件：${dir}`
    } else if (this.lastSummary) {
      connection = this.lastSummary.connection
      message = this.lastSummary.message
    } else {
      connection = 'connected'
      message = `已发现 ${listing.files.length} 个 ${this.platform}-*.jsonl 文件，等待同步`
    }
    return {
      platform: this.platform,
      name: platformMeta(this.platform).name,
      adapter: '通用 JSONL 适配器',
      connection,
      online: listing.files.length > 0 && connection !== 'planned' && connection !== 'error',
      read: true,
      write: false,
      message,
      lastSyncAt: this.lastSyncAt,
      threadCount: this.lastSummary?.threadCount ?? 0,
      messageCount: this.lastSummary?.messageCount ?? 0,
      planned: connection === 'planned',
      setupHint: descriptor?.setupHint ?? '按统一 JSON 结构写入 JSONL 文件即可接入。'
    }
  }
}
