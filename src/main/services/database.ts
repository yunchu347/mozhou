import { app } from 'electron'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import type {
  AppSettings,
  AssignmentTask,
  MessageItem,
  NotificationItem,
  PdfTextState
} from '../../shared/types'
import type { PortalSubmission, PortalSubmissionStatus } from '../../shared/formTypes'
import type { WindowState } from '../../shared/contracts'
import type {
  BridgeStatus,
  ChatMessage,
  ChatPlatform,
  MessageSearchHit,
  MessageSyncCursor,
  MessageThread,
  MessageThreadView
} from '../../shared/messaging'
import type { TimetableSnapshot } from '../../shared/timetable'
import type { AuditLogEntry, AuditLogQuery } from '../../shared/contracts'
import { redactAuditDetail } from '../../shared/auditRedaction'
import { cleanCourseName } from '../../shared/courseName'
import { logWarn } from './logger'

type DatabaseInstance = {
  exec(sql: string): void
  prepare(sql: string): {
    all(...args: unknown[]): unknown[]
    get(...args: unknown[]): unknown
    run(...args: unknown[]): unknown
  }
  close(): void
}

const nodeRequire = createRequire(__filename)
const { DatabaseSync } = nodeRequire('node:sqlite') as {
  DatabaseSync: new (path: string) => DatabaseInstance
}

function cleanDisplayText(text: string, kind = ''): string {
  const title = text.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/i)?.[1]?.trim()
  if (title) return title
  if (kind === 'link' && (text.length > 240 || /^[?&]?(?:_biz|__biz)=/i.test(text.trim()))) return '[链接]'
  if (text.trim().startsWith('<') && /(?:aeskey|cdnthumb|encryver|tpthumburl|md5)=/i.test(text)) {
    if (kind === 'image') return '[图片]'
    if (kind === 'file') return '[文件]'
    if (kind === 'audio') return '[语音]'
    if (kind === 'video') return '[视频]'
    if (kind === 'link') return '[链接]'
    return '[非文本消息]'
  }
  const plain = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  if (plain) return plain
  if (text.trim().startsWith('<')) {
    if (kind === 'image') return '[图片]'
    if (kind === 'file') return '[文件]'
    if (kind === 'audio') return '[语音]'
    if (kind === 'video') return '[视频]'
    if (kind === 'link') return '[链接]'
    return '[非文本消息]'
  }
  if (kind === 'image') return '[图片]'
  if (kind === 'file') return '[文件]'
  if (kind === 'audio') return '[语音]'
  if (kind === 'video') return '[视频]'
  if (kind === 'link') return '[链接]'
  return text.trim() ? '[非文本消息]' : '[空消息]'
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  accent: 'jade',
  autoLogin: true,
  autoDetect: true,
  detectIntervalSec: 120,
  processingDelaySec: 300,
  notifyToast: true,
  confirmBeforeSubmit: true,
  qqBridgeMode: 'auto',
  qqBridgeUrl: 'http://127.0.0.1:3000',
  qqLocalIndexPath: '',
  wechatBridgeEnabled: true,
  wechatOutputDir: '',
  futureBridgeDir: '',
  telegramBridgeEnabled: false,
  telegramPollIntervalSec: 20,
  telegramPollTimeoutSec: 25,
  emailBridgeEnabled: false,
  emailImapHost: '',
  emailImapPort: 993,
  emailImapSecure: true,
  emailSmtpHost: '',
  emailSmtpPort: 465,
  emailSmtpSecure: true,
  emailFrom: '',
  emailConfirmBeforeSend: true,
  messageSyncIntervalSec: 20,
  messageRetentionDays: 180,
  cnkiEntry: 'https://www.cnki.net/',
  campusCarrier: 'telecom',
  reduction: false,
  onboardingDone: false,
  launchAtLogin: false,
  startMinimized: false,
  closeToTray: true,
  semesterStartDate: '',
  sectionTimes: '',
  llbotAutoStart: true,
  llbotExecutablePath: '',
  llbotWebUiUrl: 'http://127.0.0.1:3080',
  llbotKeepRunningOnExit: true,
  messageWorkerThreads: 0,
  messageIncrementalSync: true,
  captchaBackend: 'auto',
  llmBaseUrl: 'http://127.0.0.1:3425/v1',
  llmModel: 'auto/deepseek-v4.1-flash',
  llmApiKeySet: false,
  lmsSubmitEndpoint: '',
  autoDraft: true,
  autoSubmitAfterConfirm: false
}

/**
 * 高频心跳类审计动作：默认从操作记录列表中排除，只有显式过滤或打开
 * 「显示心跳」时才返回。前缀匹配同时覆盖 `campus.status` 及其子动作。
 */
const AUDIT_HEARTBEAT_PREFIXES = ['campus.status'] as const

/**
 * 1.13 起的 schema 版本基线。迁移只允许做可重复执行的非破坏性变更；
 * 旧库的 user_version=0 也走同一条基线迁移，完成后写入 schema_migrations。
 */
const SCHEMA_MIGRATIONS: ReadonlyArray<{ version: number; name: string }> = [
  { version: 1, name: '1.13.0' }
]
const SCHEMA_VERSION = SCHEMA_MIGRATIONS[SCHEMA_MIGRATIONS.length - 1]?.version ?? 0

/** 单行任务 JSON 损坏时只丢该字段，不能让整页任务列表失败。 */
function safeJsonParse<T>(raw: string, fallback: T, field: string): T {
  try {
    return JSON.parse(raw) as T
  } catch (error) {
    logWarn('database', `任务字段 JSON 损坏，已按空值处理：${field}`, error)
    return fallback
  }
}

/** PDF 索引中一份文档的持久化状态。 */
export interface PdfDocumentRecord {
  path: string
  name: string
  size: number
  mtime: number
  state: PdfTextState
  pageCount: number
  charCount: number
  message: string
  indexedAt: string
}

/** PDF 页级 FTS 命中行（snippet 由服务层生成）。 */
export interface PdfPageSearchRow {
  path: string
  name: string
  page: number
  text: string
}

export class Store {
  private db: DatabaseInstance
  private readonly dbPath: string
  private ftsReady = false
  private pdfFtsReady = false
  private closed = false
  private housekeepingTimer: ReturnType<typeof setInterval> | null = null
  private readonly hasLlmApiKey: () => boolean

  constructor(hasLlmApiKey: () => boolean = () => false) {
    this.hasLlmApiKey = hasLlmApiKey
    const dir = join(app.getPath('userData'), 'data')
    mkdirSync(dir, { recursive: true })
    this.dbPath = join(dir, 'mozhou.db')
    this.db = new DatabaseSync(this.dbPath)
    this.applyPragmas()
    this.createBaseSchema()
    this.migrate()
    this.seed()
  }

  /**
   * 基础表结构。启动和 restore 后的 reopen 共用同一份定义：
   * 旧备份可能只有 settings 表，reopen 时必须能补出 tasks 等基础表再跑迁移。
   */
  private createBaseSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY, course_id INTEGER, course_name TEXT, activity_id INTEGER,
        title TEXT, type TEXT, status TEXT, published_at TEXT, detected_at TEXT,
        due_at TEXT, review_passes TEXT, artifacts TEXT, needs_user INTEGER,
        note TEXT, url TEXT, updated_at TEXT
      );
      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY, title TEXT, body TEXT, kind TEXT, created_at TEXT, read INTEGER
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY, source TEXT, chat TEXT, sender TEXT, preview TEXT,
        created_at TEXT, unread INTEGER, urgent INTEGER
      );
      CREATE TABLE IF NOT EXISTS message_threads (
        id TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        kind TEXT NOT NULL,
        external_id TEXT NOT NULL,
        name TEXT NOT NULL,
        avatar_text TEXT NOT NULL,
        last_message TEXT NOT NULL,
        last_message_at TEXT NOT NULL,
        unread_count INTEGER NOT NULL DEFAULT 0,
        urgent INTEGER NOT NULL DEFAULT 0,
        bridge_id TEXT NOT NULL,
        muted INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0,
        message_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        sender_id TEXT,
        sender_name TEXT NOT NULL,
        direction TEXT NOT NULL,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        urgent INTEGER NOT NULL DEFAULT 0,
        raw_type TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chat_messages_thread ON chat_messages(thread_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_chat_messages_created ON chat_messages(created_at);
      CREATE INDEX IF NOT EXISTS idx_chat_messages_platform_created ON chat_messages(platform, created_at);
      CREATE INDEX IF NOT EXISTS idx_message_threads_platform_last ON message_threads(platform, last_message_at DESC);
      CREATE TABLE IF NOT EXISTS message_sync_state (
        platform TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        last_ts INTEGER NOT NULL DEFAULT 0,
        last_id INTEGER NOT NULL DEFAULT 0,
        last_external_id TEXT,
        source_signature TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (platform, thread_id)
      );
      CREATE TABLE IF NOT EXISTS bridge_state (
        platform TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        adapter TEXT NOT NULL,
        connection TEXT NOT NULL,
        online INTEGER NOT NULL DEFAULT 0,
        read_enabled INTEGER NOT NULL DEFAULT 1,
        write_enabled INTEGER NOT NULL DEFAULT 0,
        message TEXT NOT NULL,
        last_sync_at TEXT,
        thread_count INTEGER NOT NULL DEFAULT 0,
        message_count INTEGER NOT NULL DEFAULT 0,
        planned INTEGER NOT NULL DEFAULT 0,
        setup_hint TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY, action TEXT, target TEXT, detail TEXT, created_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created_at ON audit_logs(action, created_at DESC);
      CREATE TABLE IF NOT EXISTS portal_submissions (
        id TEXT PRIMARY KEY, service_id TEXT NOT NULL, service_title TEXT NOT NULL,
        status TEXT NOT NULL, receipt_id TEXT, message TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS timetable_entries (
        id TEXT PRIMARY KEY,
        semester_id TEXT,
        course_name TEXT NOT NULL,
        teacher TEXT,
        room TEXT,
        day_of_week INTEGER NOT NULL,
        start_section INTEGER NOT NULL,
        end_section INTEGER NOT NULL,
        week_mask TEXT NOT NULL,
        weeks TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS timetable_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS portal_snapshots (
        kind TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        fetched_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `)
  }

  private applyPragmas(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA cache_size = -64000;
      PRAGMA temp_store = MEMORY;
      PRAGMA mmap_size = 268435456;
      PRAGMA busy_timeout = 5000;
    `)
  }

  /** 恢复备份失败时会先 close() 再走这里，保证同一个 Store 实例可继续服务。 */
  reopen(): void {
    if (!this.closed) return
    this.db = new DatabaseSync(this.dbPath)
    this.applyPragmas()
    // 恢复的旧备份可能来自 1.13 之前，甚至只剩 settings 表：先补全部基础表，
    // 再走完整 migrate，避免 IPC 查询撞上缺表。
    this.createBaseSchema()
    // 恢复的旧备份可能缺少 1.13 的列/索引；先在进程内补齐，避免重启前
    // 的 IPC 查询撞上旧 schema。
    this.migrate()
    this.closed = false
  }

  isOpen(): boolean {
    return !this.closed
  }

  /**
   * 启动即跑一次清理，并定期执行；不再只依赖消息同步后的 pruneAll()。
   * 默认 6 小时一次，定时器不阻止进程退出。
   */
  startHousekeeping(intervalMs = 6 * 60 * 60 * 1000): void {
    this.stopHousekeeping()
    this.pruneAll()
    this.housekeepingTimer = setInterval(() => this.pruneAll(), Math.max(60_000, intervalMs))
    this.housekeepingTimer.unref?.()
  }

  stopHousekeeping(): void {
    if (!this.housekeepingTimer) return
    clearInterval(this.housekeepingTimer)
    this.housekeepingTimer = null
  }

  private migrate(): void {
    const columns = this.db.prepare('PRAGMA table_info(notifications)').all() as Array<{ name: string }>
    if (!columns.some((column) => column.name === 'target_page')) {
      this.db.exec('ALTER TABLE notifications ADD COLUMN target_page TEXT')
    }
    // 作业闭环：题干、草稿、提交回执三列。老库就地补列，不重建表。
    const taskColumns = this.db.prepare('PRAGMA table_info(tasks)').all() as Array<{ name: string }>
    for (const [name, type] of [
      ['brief', 'TEXT'],
      ['draft', 'TEXT'],
      ['submission', 'TEXT'],
      ['url', 'TEXT']
    ] as const) {
      if (!taskColumns.some((column) => column.name === name)) {
        this.db.exec(`ALTER TABLE tasks ADD COLUMN ${name} ${type}`)
      }
    }
    this.migrateSearchIndex()
    this.migratePdfSearchIndex()
    this.migrateSchemaVersion()
  }

  private migrateSchemaVersion(): void {
    const row = this.db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
    let current = Number(row?.user_version ?? 0)
    if (!Number.isFinite(current) || current < 0) current = 0
    for (const migration of SCHEMA_MIGRATIONS) {
      if (migration.version <= current) {
        // 旧库可能已把 user_version 写高但丢了记录行；补一条幂等记录。
        this.db
          .prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, new Date().toISOString())
        continue
      }
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db
          .prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, new Date().toISOString())
        this.db.exec(`PRAGMA user_version = ${migration.version}`)
        this.db.exec('COMMIT')
        current = migration.version
      } catch (error) {
        try {
          this.db.exec('ROLLBACK')
        } catch {
          // already rolled back
        }
        throw error
      }
    }
    if (current < SCHEMA_VERSION) {
      throw new Error(`schema 迁移未完成：${current}/${SCHEMA_VERSION}`)
    }
  }

  getSchemaVersion(): number {
    const row = this.db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
    const version = Number(row?.user_version ?? 0)
    return Number.isFinite(version) ? version : 0
  }

  listSchemaMigrations(): Array<{ version: number; name: string; appliedAt: string }> {
    const rows = this.db
      .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
      .all() as Array<Record<string, unknown>>
    return rows.map((row) => ({
      version: Number(row.version),
      name: String(row.name),
      appliedAt: String(row.applied_at)
    }))
  }

  /**
   * A LIKE '%word%' scan over every chat row is a full table read on the main
   * thread. An FTS5 table with sync triggers turns the same search into an index
   * lookup. Older SQLite builds that lack FTS5 fall back to the LIKE scan.
   */
  private migrateSearchIndex(): void {
    try {
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS chat_messages_fts USING fts5(
          text, sender_name, thread_id UNINDEXED, msg_id UNINDEXED, tokenize='trigram'
        );
      `)
      const count = this.db.prepare('SELECT COUNT(*) AS n FROM chat_messages_fts').get() as { n: number }
      if (!count?.n) {
        this.db.exec(`
          INSERT INTO chat_messages_fts (text, sender_name, thread_id, msg_id)
          SELECT text, sender_name, thread_id, id FROM chat_messages;
        `)
      }
      this.db.exec(`
        CREATE TRIGGER IF NOT EXISTS chat_messages_fts_ai AFTER INSERT ON chat_messages BEGIN
          INSERT INTO chat_messages_fts (text, sender_name, thread_id, msg_id)
          VALUES (new.text, new.sender_name, new.thread_id, new.id);
        END;
        CREATE TRIGGER IF NOT EXISTS chat_messages_fts_ad AFTER DELETE ON chat_messages BEGIN
          DELETE FROM chat_messages_fts WHERE msg_id = old.id;
        END;
        CREATE TRIGGER IF NOT EXISTS chat_messages_fts_au AFTER UPDATE OF text, sender_name ON chat_messages BEGIN
          DELETE FROM chat_messages_fts WHERE msg_id = old.id;
          INSERT INTO chat_messages_fts (text, sender_name, thread_id, msg_id)
          VALUES (new.text, new.sender_name, new.thread_id, new.id);
        END;
      `)
      this.ftsReady = true
    } catch (error) {
      this.ftsReady = false
      logWarn('database', 'FTS5 不可用，消息搜索回退到 LIKE 扫描', error)
    }
  }

  /**
   * PDF 全文检索索引：pdf_documents 保存每份 PDF 的提取状态，
   * pdf_pages_fts 按页存文本（trigram 分词，和 chat_messages_fts 同一模式）。
   * 页级行由 pdfText 服务在提取后事务性重建，因为一条文档记录无法拆出页码。
   */
  private migratePdfSearchIndex(): void {
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS pdf_documents (
          path TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          size INTEGER NOT NULL,
          mtime INTEGER NOT NULL,
          state TEXT NOT NULL,
          page_count INTEGER NOT NULL DEFAULT 0,
          char_count INTEGER NOT NULL DEFAULT 0,
          message TEXT NOT NULL DEFAULT '',
          indexed_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS pdf_pages (
          path TEXT NOT NULL,
          page INTEGER NOT NULL,
          text TEXT NOT NULL,
          PRIMARY KEY (path, page)
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS pdf_pages_fts USING fts5(
          text, path UNINDEXED, page UNINDEXED, tokenize='trigram'
        );
        CREATE INDEX IF NOT EXISTS idx_pdf_documents_mtime ON pdf_documents(mtime);
      `)
      this.pdfFtsReady = true
    } catch (error) {
      this.pdfFtsReady = false
      logWarn('database', 'PDF FTS5 不可用，PDF 搜索回退到 LIKE 扫描', error)
    }
  }

  private seed(): void {
    const existing = this.db.prepare('SELECT COUNT(*) AS n FROM settings').get() as { n: number }
    if (!existing?.n) {
      for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
        this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value))
      }
    }
    // Older builds inserted demo messages. Remove only those fixed seed IDs;
    // real bridged messages are never touched.
    this.db.prepare("DELETE FROM messages WHERE id IN ('seed-qq-1', 'seed-wechat-1')").run()
  }

  getCachedCourses<T>(): T[] {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get('courses_cache') as { value?: string } | undefined
    if (!row?.value) return []
    try {
      const parsed = JSON.parse(row.value)
      return Array.isArray(parsed) ? parsed as T[] : []
    } catch {
      return []
    }
  }

  saveCourses(courses: unknown[]): void {
    this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('courses_cache', JSON.stringify(courses))
  }

  getCachedProfile<T>(): T | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get('profile_cache') as { value?: string } | undefined
    if (!row?.value) return null
    try {
      return JSON.parse(row.value) as T
    } catch {
      return null
    }
  }

  saveProfile(profile: unknown): void {
    this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('profile_cache', JSON.stringify(profile))
  }

  /**
   * Namespaced key/value persistence for bridge adapters (e.g. the Telegram
   * long-polling offset). Values are stored in the settings table under a
   * `bridge_kv:` prefixed key that `getSettings` filters out, so they never leak
   * into AppSettings or the UI. Never store secrets here.
   */
  getBridgeKv<T>(key: string): T | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(`bridge_kv:${key}`) as { value?: string } | undefined
    if (!row?.value) return null
    try {
      return JSON.parse(row.value) as T
    } catch {
      return null
    }
  }

  setBridgeKv(key: string, value: unknown): void {
    this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(`bridge_kv:${key}`, JSON.stringify(value))
  }

  getSettings(): AppSettings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>
    const result = { ...DEFAULT_SETTINGS }
    const allowed = new Set(Object.keys(DEFAULT_SETTINGS))
    for (const row of rows) {
      if (!allowed.has(row.key)) continue
      try {
        ;(result as Record<string, unknown>)[row.key] = JSON.parse(row.value)
      } catch {
        ;(result as Record<string, unknown>)[row.key] = row.value
      }
    }
    // Submission confirmation is a hard safety boundary, not a user preference.
    result.confirmBeforeSubmit = true
    // 模型 Key 只存在 DPAPI 凭据库；设置对象仅暴露「是否已保存」。
    result.llmApiKeySet = Boolean(this.hasLlmApiKey())
    // Previous builds used this port for the QQ export web UI, not for OneBot.
    // Migrate the untouched default so LLBot auto-discovery works after upgrade.
    if (result.qqBridgeUrl === 'http://127.0.0.1:46728') {
      result.qqBridgeUrl = DEFAULT_SETTINGS.qqBridgeUrl
    }
    return result
  }

  getWindowState(): WindowState {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get('window_state') as { value?: string } | undefined
    if (row?.value) {
      try {
        const parsed = JSON.parse(row.value) as WindowState
        if (typeof parsed.width === 'number' && typeof parsed.height === 'number') return parsed
      } catch {
        // fall through
      }
    }
    return { width: 1380, height: 900, maximized: false }
  }

  saveWindowState(state: WindowState): void {
    this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('window_state', JSON.stringify(state))
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    for (const [key, value] of Object.entries(patch)) {
      this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value))
    }
    return this.getSettings()
  }

  /** 读取未经 getSettings 过滤的原始设置值，仅供一次性迁移使用。 */
  getRawSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value?: string }
      | undefined
    if (!row?.value) return null
    try {
      const parsed = JSON.parse(row.value) as unknown
      return typeof parsed === 'string' ? parsed : String(parsed ?? '')
    } catch {
      return row.value
    }
  }

  /** 删除一行设置（迁移成功后的旧密钥清理）。 */
  deleteSetting(key: string): void {
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(key)
  }

  addNotification(record: NotificationItem): NotificationItem {
    if (!record?.id || !record.title) return record
    this.db.prepare(
      'INSERT OR REPLACE INTO notifications (id, title, body, kind, created_at, read, target_page) VALUES (?, ?, ?, ?, ?, 0, ?)'
    ).run(record.id, record.title, record.body, record.kind, record.createdAt, record.targetPage ?? null)
    return record
  }

  /** 同步产生的提醒只补新条目，已读状态不被重复同步冲掉。 */
  addNotificationIfNew(record: NotificationItem): void {
    if (!record?.id || !record.title) return
    this.db.prepare(
      'INSERT OR IGNORE INTO notifications (id, title, body, kind, created_at, read, target_page) VALUES (?, ?, ?, ?, ?, 0, ?)'
    ).run(record.id, record.title, record.body, record.kind, record.createdAt, record.targetPage ?? null)
  }

  listNotifications(): NotificationItem[] {
    const rows = this.db.prepare(
      'SELECT id, title, body, kind, created_at AS createdAt, read, target_page AS targetPage FROM notifications ORDER BY created_at DESC LIMIT 200'
    ).all() as Array<Omit<NotificationItem, 'read'> & { read: number; targetPage?: string | null }>
    return rows.map((row) => ({
      ...row,
      read: Boolean(row.read),
      targetPage: (row.targetPage ?? undefined) as NotificationItem['targetPage']
    }))
  }

  markNotificationRead(id: string): void {
    this.db.prepare('UPDATE notifications SET read = 1 WHERE id = ?').run(id)
  }

  markAllNotificationsRead(): void {
    this.db.prepare('UPDATE notifications SET read = 1').run()
  }

  listMessages(): MessageItem[] {
    const rows = this.db.prepare(
      'SELECT id, source, chat, sender, preview, created_at AS createdAt, unread, urgent FROM messages ORDER BY created_at DESC'
    ).all() as Array<Omit<MessageItem, 'unread' | 'urgent'> & { unread: number; urgent: number }>
    return rows.map((row) => ({
      ...row,
      unread: Boolean(row.unread),
      urgent: Boolean(row.urgent)
    }))
  }

  insertMessage(item: MessageItem): void {
    this.db.prepare(
      'INSERT OR REPLACE INTO messages (id, source, chat, sender, preview, created_at, unread, urgent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      item.id,
      item.source,
      item.chat,
      item.sender,
      item.preview,
      item.createdAt,
      item.unread ? 1 : 0,
      item.urgent ? 1 : 0
    )
  }

  upsertMessageThread(thread: MessageThread, refreshStats = true): void {
    const now = new Date().toISOString()
    this.db.prepare(
      `INSERT INTO message_threads
       (id, platform, kind, external_id, name, avatar_text, last_message, last_message_at,
        unread_count, urgent, bridge_id, muted, pinned, message_count, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
       ON CONFLICT(id) DO UPDATE SET
         platform = excluded.platform,
         kind = excluded.kind,
         external_id = excluded.external_id,
         name = excluded.name,
         avatar_text = excluded.avatar_text,
         last_message = excluded.last_message,
         last_message_at = excluded.last_message_at,
         urgent = excluded.urgent,
         bridge_id = excluded.bridge_id,
         updated_at = excluded.updated_at`
    ).run(
      thread.id,
      thread.platform,
      thread.kind,
      thread.externalId,
      thread.name,
      thread.avatarText,
      thread.lastMessage,
      thread.lastMessageAt,
      thread.unreadCount,
      thread.urgent ? 1 : 0,
      thread.bridgeId,
      thread.muted ? 1 : 0,
      thread.pinned ? 1 : 0,
      now
    )
    if (refreshStats) this.refreshThreadStats(thread.id)
  }

  refreshThreadStats(threadId: string): void {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE thread_id = ?').get(threadId) as { n: number } | undefined
    this.db.prepare('UPDATE message_threads SET message_count = ? WHERE id = ?').run(Number(row?.n ?? 0), threadId)
  }

  /** One grouped count for the whole sync, instead of one COUNT per thread. */
  refreshThreadStatsBatch(threadIds: string[]): void {
    const ids = Array.from(new Set(threadIds.filter(Boolean)))
    if (!ids.length) return
    const placeholders = ids.map(() => '?').join(',')
    const rows = this.db.prepare(
      `SELECT thread_id, COUNT(*) AS n
       FROM chat_messages
       WHERE thread_id IN (${placeholders})
       GROUP BY thread_id`
    ).all(...ids) as Array<{ thread_id: string; n: number }>
    const counts = new Map(rows.map((row) => [String(row.thread_id), Number(row.n)]))
    const update = this.db.prepare('UPDATE message_threads SET message_count = ? WHERE id = ?')
    for (const id of ids) update.run(counts.get(id) ?? 0, id)
  }

  bumpThreadUnread(threadId: string, delta: number): void {
    if (delta <= 0) return
    this.db.prepare('UPDATE message_threads SET unread_count = unread_count + ? WHERE id = ?').run(delta, threadId)
  }

  listMessageThreads(platform?: ChatPlatform, query = ''): MessageThreadView[] {
    const clauses: string[] = []
    const args: unknown[] = []
    if (platform) {
      clauses.push('platform = ?')
      args.push(platform)
    }
    const keyword = query.trim()
    if (keyword) {
      clauses.push('(name LIKE ? OR last_message LIKE ?)')
      args.push(`%${keyword}%`, `%${keyword}%`)
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = this.db.prepare(
      `SELECT id, platform, kind, external_id AS externalId, name, avatar_text AS avatarText,
              last_message AS lastMessage, last_message_at AS lastMessageAt,
              unread_count AS unreadCount, urgent, bridge_id AS bridgeId, muted, pinned,
              message_count AS messageCount
       FROM message_threads ${where}
       ORDER BY pinned DESC, last_message_at DESC`
    ).all(...args) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      id: String(row.id),
      platform: String(row.platform) as ChatPlatform,
      kind: String(row.kind) as MessageThread['kind'],
      externalId: String(row.externalId),
      name: String(row.name),
      avatarText: String(row.avatarText),
      lastMessage: cleanDisplayText(String(row.lastMessage), String(row.kind)),
      lastMessageAt: String(row.lastMessageAt),
      unreadCount: Number(row.unreadCount),
      urgent: Boolean(row.urgent),
      bridgeId: String(row.bridgeId),
      muted: Boolean(row.muted),
      pinned: Boolean(row.pinned),
      messageCount: Number(row.messageCount)
    }))
  }

  getMessageThread(id: string): MessageThreadView | null {
    return this.listMessageThreads().find((thread) => thread.id === id) ?? null
  }

  getMessageSyncStates(platform: ChatPlatform): MessageSyncCursor[] {
    const rows = this.db.prepare(
      `SELECT thread_id AS threadId, last_ts AS lastTs, last_id AS lastId, last_external_id AS lastExternalId
       FROM message_sync_state WHERE platform = ?`
    ).all(platform) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      threadId: String(row.threadId),
      lastTs: Number(row.lastTs ?? 0),
      lastId: Number(row.lastId ?? 0),
      lastExternalId: String(row.lastExternalId ?? '')
    }))
  }

  /** 健康页只读汇总：每个平台有多少条会话游标、最后一次同步时间。 */
  getMessageSyncSummary(): Array<{ platform: ChatPlatform; threads: number; lastSyncAt?: string }> {
    const rows = this.db.prepare(
      `SELECT platform, COUNT(*) AS threads, MAX(updated_at) AS lastSyncAt
       FROM message_sync_state GROUP BY platform ORDER BY platform`
    ).all() as Array<Record<string, unknown>>
    return rows.map((row) => ({
      platform: String(row.platform) as ChatPlatform,
      threads: Number(row.threads ?? 0),
      lastSyncAt: row.lastSyncAt ? String(row.lastSyncAt) : undefined
    }))
  }

  saveMessageSyncStates(platform: ChatPlatform, cursors: MessageSyncCursor[]): void {
    if (!cursors.length) return
    const statement = this.db.prepare(
      `INSERT INTO message_sync_state
       (platform, thread_id, last_ts, last_id, last_external_id, source_signature, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)
       ON CONFLICT(platform, thread_id) DO UPDATE SET
         last_ts = excluded.last_ts,
         last_id = excluded.last_id,
         last_external_id = excluded.last_external_id,
         updated_at = excluded.updated_at`
    )
    const now = new Date().toISOString()
    for (const cursor of cursors) {
      statement.run(platform, cursor.threadId, cursor.lastTs, cursor.lastId, cursor.lastExternalId, now)
    }
  }

  /**
   * Apply one bridge snapshot in a single transaction. This removes the old
   * per-message existence check and turns a sync into one write transaction.
   */
  applyBridgeSnapshot(
    snapshot: { threads: MessageThread[]; messages: ChatMessage[]; cursors?: MessageSyncCursor[] },
    renderText: (message: ChatMessage) => string
  ): {
    inserted: number
    incoming: Array<{ threadId: string; threadName: string; text: string }>
  } {
    const existingThreads = new Set(
      (this.db.prepare('SELECT id FROM message_threads').all() as Array<{ id: string }>).map((row) => String(row.id))
    )
    const threadNames = new Map(snapshot.threads.map((thread) => [thread.id, thread.name]))
    const incoming: Array<{ threadId: string; threadName: string; text: string }> = []
    const unreadByThread = new Map<string, number>()
    let inserted = 0

    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const thread of snapshot.threads) {
        this.upsertMessageThread(thread, false)
      }

      const insert = this.db.prepare(
        `INSERT OR IGNORE INTO chat_messages
         (id, thread_id, platform, sender_id, sender_name, direction, kind, text, created_at, urgent, raw_type, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      const now = new Date().toISOString()
      for (const message of snapshot.messages) {
        const text = renderText(message)
        const result = insert.run(
          message.id,
          message.threadId,
          message.platform,
          message.senderId ?? null,
          message.senderName,
          message.direction,
          message.kind,
          text,
          message.createdAt,
          message.urgent ? 1 : 0,
          message.rawType ?? null,
          now
        ) as { changes?: number }
        if (Number(result?.changes ?? 0) === 0) continue
        inserted += 1
        if (existingThreads.has(message.threadId) && message.direction === 'in' && message.kind !== 'system') {
          unreadByThread.set(message.threadId, (unreadByThread.get(message.threadId) ?? 0) + 1)
          incoming.push({
            threadId: message.threadId,
            threadName: threadNames.get(message.threadId) ?? message.senderName,
            text
          })
        }
      }

      for (const [threadId, delta] of unreadByThread) {
        this.db.prepare('UPDATE message_threads SET unread_count = unread_count + ? WHERE id = ?').run(delta, threadId)
      }
      this.refreshThreadStatsBatch(snapshot.threads.map((thread) => thread.id))
      if (snapshot.cursors?.length) {
        const platform = snapshot.threads[0]?.platform
        if (platform) this.saveMessageSyncStates(platform, snapshot.cursors)
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    return { inserted, incoming }
  }

  setThreadFlags(id: string, flags: { pinned?: boolean; muted?: boolean }): void {
    if (typeof flags.pinned === 'boolean') {
      this.db.prepare('UPDATE message_threads SET pinned = ? WHERE id = ?').run(flags.pinned ? 1 : 0, id)
    }
    if (typeof flags.muted === 'boolean') {
      this.db.prepare('UPDATE message_threads SET muted = ? WHERE id = ?').run(flags.muted ? 1 : 0, id)
    }
  }

  saveTimetable(snapshot: TimetableSnapshot): void {
    // 课表是「删旧 + 插新」的整包替换；必须放进事务，任何一行失败都回滚，
    // 不能出现旧课表已删、新课表只写一半的空窗。
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.exec('DELETE FROM timetable_entries')
      const cleanSnapshot: TimetableSnapshot = {
        ...snapshot,
        entries: snapshot.entries.map((entry) => ({ ...entry, courseName: cleanCourseName(entry.courseName) }))
      }
      const statement = this.db.prepare(
        `INSERT INTO timetable_entries
         (id, semester_id, course_name, teacher, room, day_of_week, start_section, end_section, week_mask, weeks, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      const now = new Date().toISOString()
      for (const entry of cleanSnapshot.entries) {
        statement.run(
          entry.id,
          snapshot.semesterId ?? null,
          entry.courseName,
          entry.teacher ?? null,
          entry.room ?? null,
          entry.dayOfWeek,
          entry.startSection,
          entry.endSection,
          entry.weekMask,
          JSON.stringify(entry.weeks),
          now
        )
      }
      this.db.prepare(
        'INSERT OR REPLACE INTO timetable_meta (key, value) VALUES (?, ?)'
      ).run('snapshot', JSON.stringify(cleanSnapshot))
      this.db.exec('COMMIT')
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // already rolled back
      }
      throw error
    }
  }

  getTimetable(): TimetableSnapshot | null {
    const row = this.db.prepare('SELECT value FROM timetable_meta WHERE key = ?').get('snapshot') as { value?: string } | undefined
    if (!row?.value) return null
    try {
      const snapshot = JSON.parse(row.value) as TimetableSnapshot
      return {
        ...snapshot,
        entries: snapshot.entries.map((entry) => ({ ...entry, courseName: cleanCourseName(entry.courseName) }))
      }
    } catch {
      return null
    }
  }

  clearTimetable(): void {
    this.db.exec('DELETE FROM timetable_entries; DELETE FROM timetable_meta;')
  }

  /** 学业档案快照按类型整包存 JSON；数据形状随教务/财务/图书馆页面变化，不锁死表结构。 */
  savePortalSnapshot<T>(kind: string, snapshot: T): void {
    const now = new Date().toISOString()
    this.db.prepare(
      'INSERT OR REPLACE INTO portal_snapshots (kind, payload, fetched_at) VALUES (?, ?, ?)'
    ).run(kind, JSON.stringify(snapshot), now)
  }

  getPortalSnapshot<T>(kind: string): T | null {
    const row = this.db.prepare('SELECT payload FROM portal_snapshots WHERE kind = ?').get(kind) as { payload?: string } | undefined
    if (!row?.payload) return null
    try {
      return JSON.parse(row.payload) as T
    } catch {
      return null
    }
  }

  upsertChatMessage(message: ChatMessage, refreshStats = true): void {
    const result = this.db.prepare(
      `INSERT INTO chat_messages
       (id, thread_id, platform, sender_id, sender_name, direction, kind, text, created_at, urgent, raw_type, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         text = excluded.text,
         sender_name = excluded.sender_name,
         kind = excluded.kind,
         raw_type = excluded.raw_type,
         updated_at = excluded.updated_at`
    ).run(
      message.id,
      message.threadId,
      message.platform,
      message.senderId ?? null,
      message.senderName,
      message.direction,
      message.kind,
      message.text,
      message.createdAt,
      message.urgent ? 1 : 0,
      message.rawType ?? null,
      new Date().toISOString()
    ) as { changes?: number }
    if (refreshStats && Number(result?.changes ?? 0) > 0) this.refreshThreadStats(message.threadId)
  }

  hasChatMessage(id: string): boolean {
    const row = this.db.prepare('SELECT 1 AS n FROM chat_messages WHERE id = ? LIMIT 1').get(id) as { n: number } | undefined
    return Boolean(row?.n)
  }

  countChatMessages(platform?: ChatPlatform): number {
    const row = platform
      ? this.db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE platform = ?').get(platform) as { n: number } | undefined
      : this.db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get() as { n: number } | undefined
    return Number(row?.n ?? 0)
  }

  listChatMessages(threadId: string, limit = 120, before?: string): ChatMessage[] {
    const rows = this.db.prepare(
      `SELECT id, thread_id AS threadId, platform, sender_id AS senderId, sender_name AS senderName,
              direction, kind, text, created_at AS createdAt, urgent, raw_type AS rawType
       FROM chat_messages
       WHERE thread_id = ? ${before ? 'AND created_at < ?' : ''}
       ORDER BY created_at DESC
       LIMIT ?`
    ).all(...(before ? [threadId, before, limit] : [threadId, limit])) as Array<Record<string, unknown>>
    return rows.reverse().map((row) => ({
      id: String(row.id),
      threadId: String(row.threadId),
      platform: String(row.platform) as ChatPlatform,
      senderId: row.senderId ? String(row.senderId) : undefined,
      senderName: String(row.senderName),
      direction: String(row.direction) as ChatMessage['direction'],
      kind: String(row.kind) as ChatMessage['kind'],
      text: cleanDisplayText(String(row.text), String(row.kind)),
      createdAt: String(row.createdAt),
      urgent: Boolean(row.urgent),
      rawType: row.rawType ? String(row.rawType) : undefined
    }))
  }

  searchChatMessages(
    query: string,
    options: { platform?: ChatPlatform; threadId?: string; limit?: number } = {}
  ): MessageSearchHit[] {
    const keyword = query.trim()
    if (!keyword) return []
    const limit = Math.max(1, Math.min(100, options.limit ?? 30))
    const extraClauses: string[] = []
    const extraArgs: unknown[] = []
    if (options.platform) {
      extraClauses.push('m.platform = ?')
      extraArgs.push(options.platform)
    }
    if (options.threadId) {
      extraClauses.push('m.thread_id = ?')
      extraArgs.push(options.threadId)
    }

    let rows: Array<Record<string, unknown>> = []
    if (this.ftsReady) {
      // FTS5 MATCH on a trigram tokenizer matches any substring of length >= 3,
      // which is what a "search inside messages" bar needs; quoting the phrase
      // keeps FTS operators out of user input.
      try {
        const match = `"${keyword.replace(/"/g, '""')}"`
        rows = this.db.prepare(
          `SELECT m.id, m.thread_id AS threadId, t.name AS threadName, m.platform,
                  m.sender_name AS senderName, m.direction, m.kind, m.text, m.created_at AS createdAt, m.urgent
           FROM chat_messages_fts f
           JOIN chat_messages m ON m.id = f.msg_id
           LEFT JOIN message_threads t ON t.id = m.thread_id
           WHERE chat_messages_fts MATCH ?
             ${extraClauses.length ? 'AND ' + extraClauses.join(' AND ') : ''}
           ORDER BY m.created_at DESC
           LIMIT ?`
        ).all(match, ...extraArgs, limit) as Array<Record<string, unknown>>
      } catch {
        rows = []
      }
    }

    if (!this.ftsReady || (rows.length === 0 && keyword.length < 3)) {
      // LIKE fallback: no FTS5, a 1-2 char term FTS cannot index, or an empty
      // FTS hit that a substring scan might still satisfy.
      const pattern = `%${keyword.replace(/[\\%_]/g, '\\$&')}%`
      const clauses = ["m.text LIKE ? ESCAPE '\\'", ...extraClauses]
      rows = this.db.prepare(
        `SELECT m.id, m.thread_id AS threadId, t.name AS threadName, m.platform,
                m.sender_name AS senderName, m.direction, m.kind, m.text, m.created_at AS createdAt, m.urgent
         FROM chat_messages m
         LEFT JOIN message_threads t ON t.id = m.thread_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY m.created_at DESC
         LIMIT ?`
      ).all(pattern, ...extraArgs, limit) as Array<Record<string, unknown>>
    }

    return rows.map((row) => ({
      id: String(row.id),
      threadId: String(row.threadId),
      threadName: String(row.threadName ?? '未知会话'),
      platform: String(row.platform) as ChatPlatform,
      senderName: String(row.senderName ?? ''),
      direction: String(row.direction) as MessageSearchHit['direction'],
      kind: String(row.kind ?? 'text') as MessageSearchHit['kind'],
      text: cleanDisplayText(String(row.text ?? ''), String(row.kind ?? 'text')),
      createdAt: String(row.createdAt),
      urgent: Boolean(row.urgent)
    }))
  }

  // --- PDF 全文检索 ---------------------------------------------------

  getPdfDocument(path: string): PdfDocumentRecord | null {
    const row = this.db.prepare(
      `SELECT path, name, size, mtime, state, page_count AS pageCount,
              char_count AS charCount, message, indexed_at AS indexedAt
       FROM pdf_documents WHERE path = ?`
    ).get(path) as Record<string, unknown> | undefined
    if (!row) return null
    return {
      path: String(row.path),
      name: String(row.name),
      size: Number(row.size),
      mtime: Number(row.mtime),
      state: String(row.state) as PdfTextState,
      pageCount: Number(row.pageCount),
      charCount: Number(row.charCount),
      message: String(row.message ?? ''),
      indexedAt: String(row.indexedAt)
    }
  }

  listPdfDocuments(): PdfDocumentRecord[] {
    const rows = this.db.prepare(
      `SELECT path, name, size, mtime, state, page_count AS pageCount,
              char_count AS charCount, message, indexed_at AS indexedAt
       FROM pdf_documents ORDER BY mtime DESC`
    ).all() as Array<Record<string, unknown>>
    return rows.map((row) => ({
      path: String(row.path),
      name: String(row.name),
      size: Number(row.size),
      mtime: Number(row.mtime),
      state: String(row.state) as PdfTextState,
      pageCount: Number(row.pageCount),
      charCount: Number(row.charCount),
      message: String(row.message ?? ''),
      indexedAt: String(row.indexedAt)
    }))
  }

  deletePdfDocument(path: string): void {
    this.db.prepare('DELETE FROM pdf_documents WHERE path = ?').run(path)
    this.db.prepare('DELETE FROM pdf_pages WHERE path = ?').run(path)
    if (this.pdfFtsReady) this.db.prepare('DELETE FROM pdf_pages_fts WHERE path = ?').run(path)
  }

  /** 事务性写入一份 PDF 的状态与页级 FTS 行；旧页先删干净，避免残留。 */
  upsertPdfDocument(record: PdfDocumentRecord, pages: readonly string[]): void {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare(
        `INSERT INTO pdf_documents (path, name, size, mtime, state, page_count, char_count, message, indexed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET
           name = excluded.name, size = excluded.size, mtime = excluded.mtime,
           state = excluded.state, page_count = excluded.page_count,
           char_count = excluded.char_count, message = excluded.message,
           indexed_at = excluded.indexed_at`
      ).run(
        record.path,
        record.name,
        record.size,
        record.mtime,
        record.state,
        record.pageCount,
        record.charCount,
        record.message,
        record.indexedAt
      )
      if (this.pdfFtsReady) {
        this.db.prepare('DELETE FROM pdf_pages_fts WHERE path = ?').run(record.path)
      }
      this.db.prepare('DELETE FROM pdf_pages WHERE path = ?').run(record.path)
      if (record.state === 'ok') {
        const insertPage = this.db.prepare('INSERT INTO pdf_pages (path, page, text) VALUES (?, ?, ?)')
        const insertFts = this.pdfFtsReady
          ? this.db.prepare('INSERT INTO pdf_pages_fts (text, path, page) VALUES (?, ?, ?)')
          : null
        pages.forEach((page, index) => {
          insertPage.run(record.path, index + 1, page)
          insertFts?.run(page, record.path, String(index + 1))
        })
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** 一份 PDF 的页数、字符数汇总（用于搜索页顶部说明）。 */
  countPdfDocuments(): { total: number; indexed: number; scanned: number; failed: number } {
    const rows = this.db.prepare('SELECT state, COUNT(*) AS n FROM pdf_documents GROUP BY state').all() as Array<{
      state: string
      n: number
    }>
    const counts = { total: 0, indexed: 0, scanned: 0, failed: 0 }
    for (const row of rows) {
      const n = Number(row.n)
      counts.total += n
      if (row.state === 'ok') counts.indexed += n
      else if (row.state === 'no_text_layer') counts.scanned += n
      else counts.failed += n
    }
    return counts
  }

  /** 页级全文检索：trigram FTS 对 ≥3 字词生效，1-2 字走 LIKE 兜底。 */
  searchPdfPages(query: string, limit = 30): PdfPageSearchRow[] {
    const keyword = query.trim()
    if (!keyword) return []
    let rows: Array<Record<string, unknown>> = []
    let ftsFailed = false
    if (this.pdfFtsReady && keyword.length >= 3) {
      try {
        const match = `"${keyword.replace(/"/g, '""')}"`
        rows = this.db.prepare(
          `SELECT f.path, d.name, f.page, f.text
           FROM pdf_pages_fts f
           JOIN pdf_documents d ON d.path = f.path
           WHERE pdf_pages_fts MATCH ?
           ORDER BY rank
           LIMIT ?`
        ).all(match, limit) as Array<Record<string, unknown>>
      } catch {
        // FTS 语法/索引异常不能把查询变成空结果，必须强制走 LIKE 兜底。
        ftsFailed = true
        rows = []
      }
    }
    if (!this.pdfFtsReady || ftsFailed || (rows.length === 0 && keyword.length < 3)) {
      const pattern = `%${keyword.replace(/[\\%_]/g, '\\$&')}%`
      rows = this.db.prepare(
        `SELECT f.path, d.name, f.page, f.text
         FROM pdf_pages f
         JOIN pdf_documents d ON d.path = f.path
         WHERE f.text LIKE ? ESCAPE '\\'
         LIMIT ?`
      ).all(pattern, limit) as Array<Record<string, unknown>>
    }
    return rows.map((row) => ({
      path: String(row.path),
      name: String(row.name),
      page: Number(row.page),
      text: String(row.text ?? '')
    }))
  }

  markThreadRead(id: string): void {
    this.db.prepare('UPDATE message_threads SET unread_count = 0 WHERE id = ?').run(id)
    this.db.prepare('UPDATE messages SET unread = 0 WHERE id = ?').run(`bridge:${id}`)
  }

  markAllThreadsRead(platform?: ChatPlatform): void {
    if (platform) {
      this.db.prepare('UPDATE message_threads SET unread_count = 0 WHERE platform = ?').run(platform)
      this.db.prepare(
        'UPDATE messages SET unread = 0 WHERE id IN (SELECT ? || id FROM message_threads WHERE platform = ?)'
      ).run('bridge:', platform)
    } else {
      this.db.prepare('UPDATE message_threads SET unread_count = 0').run()
      this.db.prepare('UPDATE messages SET unread = 0 WHERE id LIKE ?').run('bridge:%')
    }
  }

  upsertBridgeStatus(status: BridgeStatus): void {
    this.db.prepare(
      `INSERT OR REPLACE INTO bridge_state
       (platform, name, adapter, connection, online, read_enabled, write_enabled, message,
        last_sync_at, thread_count, message_count, planned, setup_hint, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      status.platform,
      status.name,
      status.adapter,
      status.connection,
      status.online ? 1 : 0,
      status.read ? 1 : 0,
      status.write ? 1 : 0,
      status.message,
      status.lastSyncAt ?? null,
      status.threadCount,
      status.messageCount,
      status.planned ? 1 : 0,
      status.setupHint,
      new Date().toISOString()
    )
  }

  listBridgeStatuses(): BridgeStatus[] {
    const rows = this.db.prepare(
      `SELECT platform, name, adapter, connection, online, read_enabled AS readEnabled,
              write_enabled AS writeEnabled, message, last_sync_at AS lastSyncAt,
              thread_count AS threadCount, message_count AS messageCount, planned, setup_hint AS setupHint
       FROM bridge_state ORDER BY planned ASC, platform ASC`
    ).all() as Array<Record<string, unknown>>
    return rows.map((row) => ({
      platform: String(row.platform) as ChatPlatform,
      name: String(row.name),
      adapter: String(row.adapter),
      connection: String(row.connection) as BridgeStatus['connection'],
      online: Boolean(row.online),
      read: Boolean(row.readEnabled),
      write: Boolean(row.writeEnabled),
      message: String(row.message),
      lastSyncAt: row.lastSyncAt ? String(row.lastSyncAt) : undefined,
      threadCount: Number(row.threadCount),
      messageCount: Number(row.messageCount),
      planned: Boolean(row.planned),
      setupHint: String(row.setupHint)
    }))
  }

  pruneChatMessages(days: number): number {
    if (!Number.isFinite(days) || days <= 0) return 0
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString()
    const result = this.db.prepare('DELETE FROM chat_messages WHERE created_at < ?').run(cutoff) as { changes?: number }
    this.db.prepare(
      'UPDATE message_threads SET message_count = (SELECT COUNT(*) FROM chat_messages WHERE chat_messages.thread_id = message_threads.id)'
    ).run()
    return Number(result?.changes ?? 0)
  }

  listTasks(): AssignmentTask[] {
    const rows = this.db.prepare(
      `SELECT id, course_id AS courseId, course_name AS courseName, activity_id AS activityId,
              title, type, status, published_at AS publishedAt, detected_at AS detectedAt,
              due_at AS dueAt, review_passes AS reviewPasses, artifacts, needs_user AS needsUser,
              note, brief, draft, submission, url, updated_at AS updatedAt
       FROM tasks ORDER BY COALESCE(due_at, published_at, detected_at) ASC`
    ).all() as Array<Record<string, unknown>>
    return rows.map((row) => {
      const id = String(row.id)
      return {
        id,
        courseId: Number(row.courseId),
        courseName: cleanCourseName(String(row.courseName)),
        activityId: Number(row.activityId),
        title: String(row.title),
        type: String(row.type) as AssignmentTask['type'],
        status: String(row.status) as AssignmentTask['status'],
        publishedAt: row.publishedAt ? String(row.publishedAt) : undefined,
        detectedAt: String(row.detectedAt),
        dueAt: row.dueAt ? String(row.dueAt) : undefined,
        reviewPasses: row.reviewPasses
          ? safeJsonParse(String(row.reviewPasses), [] as AssignmentTask['reviewPasses'], `tasks.${id}.review_passes`)
          : [],
        artifacts: row.artifacts
          ? safeJsonParse(String(row.artifacts), [] as AssignmentTask['artifacts'], `tasks.${id}.artifacts`)
          : [],
        needsUser: Boolean(row.needsUser),
        note: row.note ? String(row.note) : undefined,
        brief: row.brief ? String(row.brief) : undefined,
        draft: row.draft
          ? safeJsonParse(String(row.draft), undefined as AssignmentTask['draft'], `tasks.${id}.draft`)
          : undefined,
        submission: row.submission
          ? safeJsonParse(String(row.submission), undefined as AssignmentTask['submission'], `tasks.${id}.submission`)
          : undefined,
        url: row.url ? String(row.url) : undefined
      }
    })
  }

  upsertTask(task: AssignmentTask): void {
    this.db.prepare(
      `INSERT OR REPLACE INTO tasks
       (id, course_id, course_name, activity_id, title, type, status, published_at, detected_at,
        due_at, review_passes, artifacts, needs_user, note, brief, draft, submission, url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      task.id,
      task.courseId,
      cleanCourseName(task.courseName),
      task.activityId,
      task.title,
      task.type,
      task.status,
      task.publishedAt ?? null,
      task.detectedAt,
      task.dueAt ?? null,
      JSON.stringify(task.reviewPasses ?? []),
      JSON.stringify(task.artifacts ?? []),
      task.needsUser ? 1 : 0,
      task.note ?? null,
      task.brief ?? null,
      task.draft ? JSON.stringify(task.draft) : null,
      task.submission ? JSON.stringify(task.submission) : null,
      task.url ?? null,
      new Date().toISOString()
    )
  }

  /**
   * 同步专用：只合并来自 LMS 的元数据，绝不覆盖本地流程状态与用户资产。
   * 已存在任务保留 status / reviewPasses / artifacts / needsUser / note /
   * detectedAt / draft / submission；只有库里没有的任务才按 detected 建档。
   */
  mergeSyncedTask(task: AssignmentTask): void {
    const existing = this.db.prepare('SELECT id FROM tasks WHERE id = ?').get(task.id) as
      | { id: string }
      | undefined
    if (!existing) {
      this.upsertTask({ ...task, status: 'detected' })
      return
    }
    this.db.prepare(
      `UPDATE tasks SET course_id = ?, course_name = ?, activity_id = ?, title = ?, type = ?,
              published_at = COALESCE(?, published_at), due_at = COALESCE(?, due_at),
              brief = COALESCE(?, brief), url = COALESCE(?, url), updated_at = ?
       WHERE id = ?`
    ).run(
      task.courseId,
      cleanCourseName(task.courseName),
      task.activityId,
      task.title,
      task.type,
      task.publishedAt ?? null,
      task.dueAt ?? null,
      task.brief ?? null,
      task.url ?? null,
      new Date().toISOString(),
      task.id
    )
  }

  /** 只更新草稿/提交/题干这类重字段，避免整行替换把别的列冲掉。 */
  updateTaskPayload(
    id: string,
    patch: { brief?: string; draft?: AssignmentTask['draft']; submission?: AssignmentTask['submission'] }
  ): void {
    const sets: string[] = []
    const args: unknown[] = []
    if (patch.brief !== undefined) {
      sets.push('brief = ?')
      args.push(patch.brief)
    }
    if (patch.draft !== undefined) {
      sets.push('draft = ?')
      args.push(patch.draft ? JSON.stringify(patch.draft) : null)
    }
    if (patch.submission !== undefined) {
      sets.push('submission = ?')
      args.push(patch.submission ? JSON.stringify(patch.submission) : null)
    }
    if (!sets.length) return
    sets.push('updated_at = ?')
    args.push(new Date().toISOString(), id)
    this.db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...args)
  }

  updateTaskStatus(id: string, status: AssignmentTask['status'], note?: string): void {
    this.db.prepare('UPDATE tasks SET status = ?, note = COALESCE(?, note), updated_at = ? WHERE id = ?').run(
      status,
      note ?? null,
      new Date().toISOString(),
      id
    )
  }

  createPortalSubmission(serviceId: string, serviceTitle: string): PortalSubmission {
    const now = new Date().toISOString()
    const record: PortalSubmission = {
      id: crypto.randomUUID(),
      serviceId,
      serviceTitle,
      status: 'submitting',
      message: '正在提交',
      createdAt: now,
      updatedAt: now
    }
    this.db.prepare(
      'INSERT INTO portal_submissions (id, service_id, service_title, status, receipt_id, message, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(record.id, record.serviceId, record.serviceTitle, record.status, null, record.message, record.createdAt, record.updatedAt)
    return record
  }

  updatePortalSubmission(
    id: string,
    status: PortalSubmissionStatus,
    message: string,
    receiptId?: string
  ): void {
    this.db.prepare(
      'UPDATE portal_submissions SET status = ?, message = ?, receipt_id = ?, updated_at = ? WHERE id = ?'
    ).run(status, message, receiptId ?? null, new Date().toISOString(), id)
  }

  listPortalSubmissions(limit = 60): PortalSubmission[] {
    const rows = this.db.prepare(
      `SELECT id, service_id AS serviceId, service_title AS serviceTitle, status,
              receipt_id AS receiptId, message, created_at AS createdAt, updated_at AS updatedAt
       FROM portal_submissions ORDER BY created_at DESC LIMIT ?`
    ).all(limit) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      id: String(row.id),
      serviceId: String(row.serviceId),
      serviceTitle: String(row.serviceTitle),
      status: String(row.status) as PortalSubmissionStatus,
      receiptId: row.receiptId ? String(row.receiptId) : undefined,
      message: String(row.message),
      createdAt: String(row.createdAt),
      updatedAt: String(row.updatedAt)
    }))
  }

  audit(action: string, target: string, detail: string): void {
    this.db.prepare('INSERT INTO audit_logs (id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)').run(
      crypto.randomUUID(),
      action,
      target,
      redactAuditDetail(detail),
      new Date().toISOString()
    )
  }

  /**
   * 审计查询条件：action 为精确过滤，actionPrefix 为前缀过滤（如 "task."）。
   * 心跳类动作（campus.status）默认排除；显式按心跳过滤或
   * excludeHeartbeats=false 时返回。
   */
  private auditWhere(options: AuditLogQuery): { clause: string; params: string[] } {
    const clauses: string[] = []
    const params: string[] = []
    const action = (options.action ?? '').trim()
    const prefix = (options.actionPrefix ?? '').trim()
    if (action) {
      clauses.push('action = ?')
      params.push(action)
    } else if (prefix) {
      clauses.push('action LIKE ?')
      params.push(`${prefix}%`)
    }
    const explicitHeartbeat = Boolean(
      (action &&
        AUDIT_HEARTBEAT_PREFIXES.some(
          (heartbeat) => action === heartbeat || action.startsWith(`${heartbeat}.`)
        )) ||
        (prefix &&
          AUDIT_HEARTBEAT_PREFIXES.some(
            (heartbeat) => heartbeat.startsWith(prefix) || prefix.startsWith(heartbeat)
          ))
    )
    if (options.excludeHeartbeats !== false && !explicitHeartbeat) {
      for (const heartbeat of AUDIT_HEARTBEAT_PREFIXES) {
        clauses.push('action NOT LIKE ?')
        params.push(`${heartbeat}%`)
      }
    }
    return { clause: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params }
  }

  /** 审计日志只读视图：按时间倒序分页，可按动作精确/前缀过滤并默认排除心跳。 */
  listAuditLogs(options: AuditLogQuery = {}): AuditLogEntry[] {
    const limit = Math.min(Math.max(1, options.limit ?? 100), 500)
    const offset = Math.max(0, options.offset ?? 0)
    const { clause, params } = this.auditWhere(options)
    const rows = this.db
      .prepare(
        `SELECT id, action, target, detail, created_at FROM audit_logs ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset)
    return (rows as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      action: String(row.action),
      target: String(row.target),
      detail: row.detail ? String(row.detail) : '',
      createdAt: String(row.created_at)
    }))
  }

  countAuditLogs(options: AuditLogQuery | string = {}): number {
    const query: AuditLogQuery = typeof options === 'string' ? { actionPrefix: options } : options
    const { clause, params } = this.auditWhere(query)
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM audit_logs ${clause}`).get(...params) as { n: number }
    return Number(row?.n ?? 0)
  }

  snapshotTo(path: string): void {
    // Callers must already have constrained `path` to the app's backup folder;
    // the SQL literal cannot take a bound parameter, so quote it defensively.
    const escaped = path.replace(/'/g, "''")
    this.db.exec(`VACUUM INTO '${escaped}'`)
  }

  /** Read-only integrity + schema probe, used to refuse a corrupt backup. */
  verifyDatabaseFile(path: string): { ok: boolean; reason: string } {
    let probe: DatabaseInstance | null = null
    try {
      probe = new DatabaseSync(path)
      const integrity = probe.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined
      if (String(integrity?.integrity_check ?? '').toLowerCase() !== 'ok') {
        return { ok: false, reason: '备份文件完整性校验未通过' }
      }
      const table = probe.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='settings'").get() as
        | { name?: string }
        | undefined
      if (!table?.name) return { ok: false, reason: '备份文件不是墨舟数据库（缺少 settings 表）' }
      return { ok: true, reason: '' }
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : '无法读取备份文件' }
    } finally {
      try {
        probe?.close()
      } catch {
        // ignore
      }
    }
  }

  /**
   * 审计保留策略：普通操作记录按 `days`（默认 90 天）清理；
   * campus.status 心跳单独保留 `heartbeatDays`（默认 7 天），避免心跳
   * 因自动探测长期堆积，同时不影响普通审计的追溯周期。
   */
  pruneAuditLogs(days: number, heartbeatDays = 7): number {
    const safeDays = Number.isFinite(days) && days > 0 ? days : 90
    const safeHeartbeatDays = Number.isFinite(heartbeatDays) && heartbeatDays > 0 ? heartbeatDays : 7
    const cutoff = new Date(Date.now() - safeDays * 86_400_000).toISOString()
    const heartbeatCutoff = new Date(Date.now() - safeHeartbeatDays * 86_400_000).toISOString()
    let changes = 0
    const regular = this.db
      .prepare("DELETE FROM audit_logs WHERE created_at < ? AND action NOT LIKE 'campus.status%'")
      .run(cutoff) as { changes?: number }
    changes += Number(regular?.changes ?? 0)
    const heartbeat = this.db
      .prepare("DELETE FROM audit_logs WHERE created_at < ? AND action LIKE 'campus.status%'")
      .run(heartbeatCutoff) as { changes?: number }
    changes += Number(heartbeat?.changes ?? 0)
    return changes
  }

  pruneNotifications(keep: number): number {
    const result = this.db.prepare(
      `DELETE FROM notifications WHERE id NOT IN (
         SELECT id FROM notifications ORDER BY created_at DESC LIMIT ?
       )`
    ).run(Math.max(1, keep)) as { changes?: number }
    return Number(result?.changes ?? 0)
  }

  pruneLegacyMessages(keep: number): number {
    const result = this.db.prepare(
      `DELETE FROM messages WHERE id NOT IN (
         SELECT id FROM messages ORDER BY created_at DESC LIMIT ?
       )`
    ).run(Math.max(1, keep)) as { changes?: number }
    return Number(result?.changes ?? 0)
  }

  /** Housekeeping run after every message sync: bounded tables stay bounded. */
  pruneAll(): void {
    try {
      this.pruneAuditLogs(90)
      this.pruneNotifications(200)
      this.pruneLegacyMessages(200)
    } catch {
      // A failed prune must never break a sync.
    }
  }

  close(): void {
    this.stopHousekeeping()
    if (this.closed) return
    try {
      this.db.close()
    } catch {
      // ignore
    }
    this.closed = true
  }
}
