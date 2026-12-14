import { app } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import type { BackupInfo } from '../../shared/contracts'
import type { Store } from './database'
import { MozhouError } from './errors'
import { logWarn } from './logger'

export type { BackupInfo }

/** 标准备份文件名：mozhou-yyyyMMdd-HHmmss.db（同秒重名时追加 -01 序号）。 */
const STANDARD_BACKUP_NAME = /^mozhou-\d{8}-\d{6}(?:-\d{2})?\.db$/
const SIDECAR_SUFFIXES = ['-wal', '-shm'] as const

export interface RestoreHooks {
  /** Stop timers and services that write to the database before it is swapped. */
  quiesce: () => void | Promise<void>
}

export class BackupService {
  constructor(
    private readonly store: Store,
    private readonly hooks: RestoreHooks
  ) {}

  private dir(): string {
    return join(app.getPath('userData'), 'data', 'backups')
  }

  private dbPath(): string {
    return join(app.getPath('userData'), 'data', 'mozhou.db')
  }

  private stamp(): string {
    const now = new Date()
    return [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0')
    ].join('') + '-' + [
      String(now.getHours()).padStart(2, '0'),
      String(now.getMinutes()).padStart(2, '0'),
      String(now.getSeconds()).padStart(2, '0')
    ].join('')
  }

  private nextPath(): string {
    const dir = this.dir()
    const stamp = this.stamp()
    for (let index = 0; index < 100; index += 1) {
      const suffix = index === 0 ? '' : `-${String(index).padStart(2, '0')}`
      const candidate = join(dir, `mozhou-${stamp}${suffix}.db`)
      if (!existsSync(candidate)) return candidate
    }
    throw new MozhouError('INTERNAL_ERROR', '同一秒内创建的备份文件过多')
  }

  private info(path: string): BackupInfo {
    const stat = statSync(path)
    return { path, name: basename(path), size: stat.size, createdAt: stat.mtime.toISOString() }
  }

  list(): BackupInfo[] {
    const dir = this.dir()
    if (!existsSync(dir)) return []
    return readdirSync(dir)
      .filter((name) => STANDARD_BACKUP_NAME.test(name))
      .map((name) => this.info(join(dir, name)))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  }

  /**
   * 非标准备份（如 cua-rollback-*.db）只列清单，不参与自动清理。
   * 这些文件可能是用户或其他工具留下的真实数据，必须人工确认后才能处理。
   */
  listNonStandard(): BackupInfo[] {
    const dir = this.dir()
    if (!existsSync(dir)) return []
    return readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith('.db') && !STANDARD_BACKUP_NAME.test(name))
      .map((name) => this.info(join(dir, name)))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  }

  create(options: { prune?: boolean } = {}): BackupInfo {
    const dir = this.dir()
    mkdirSync(dir, { recursive: true })
    const path = this.nextPath()
    this.store.snapshotTo(path)
    const info = this.info(path)
    // Every normal backup keeps the backup folder bounded at 7 snapshots.
    // Restore uses prune:false so the just-created safety backup can never
    // delete the user-selected restore target before it is copied.
    if (options.prune !== false) {
      try {
        this.prune()
      } catch (error) {
        // 新备份已经写完，清理旧快照失败不能让本次备份算失败。
        logWarn('backup', '清理旧备份失败', error)
      }
    }
    return info
  }

  /**
   * 恢复前的原始文件安全副本：直接复制 db + wal + shm，不经过 store.snapshotTo()。
   * 数据库损坏（VACUUM INTO 失败）时，这是唯一还能回滚的副本，因此必须在
   * 恢复任何文件之前无条件生成。
   */
  private createEmergencySafety(): BackupInfo | null {
    const db = this.dbPath()
    if (!existsSync(db)) return null
    const dir = this.dir()
    mkdirSync(dir, { recursive: true })
    const path = this.nextPath()
    try {
      copyFileSync(db, path)
      for (const suffix of SIDECAR_SUFFIXES) {
        const sidecar = `${db}${suffix}`
        if (existsSync(sidecar)) copyFileSync(sidecar, `${path}${suffix}`)
      }
    } catch (error) {
      throw new MozhouError(
        'INTERNAL_ERROR',
        `恢复前紧急备份失败：${error instanceof Error ? error.message : String(error)}`
      )
    }
    return this.info(path)
  }

  /** Replace one database file (and any sidecars of the source set) atomically enough for a stopped app. */
  private replaceWith(source: string, destination: string): void {
    for (const suffix of SIDECAR_SUFFIXES) {
      const sidecar = `${destination}${suffix}`
      if (!existsSync(sidecar)) continue
      try {
        unlinkSync(sidecar)
      } catch {
        // A locked sidecar would be replayed, so failing here must abort.
        throw new MozhouError('INTERNAL_ERROR', `无法清理数据库附属文件：${sidecar}`)
      }
    }
    try {
      copyFileSync(source, destination)
    } catch (error) {
      throw new MozhouError('INTERNAL_ERROR', `复制备份失败：${error instanceof Error ? error.message : String(error)}`)
    }
    // db+wal+shm 成套备份：如果备份目录里带了同名附属文件，一并复制，
    // 保证恢复后的数据库包含备份时刻尚未 checkpoint 的事务。
    for (const suffix of SIDECAR_SUFFIXES) {
      const sourceSidecar = `${source}${suffix}`
      if (!existsSync(sourceSidecar)) continue
      try {
        copyFileSync(sourceSidecar, `${destination}${suffix}`)
      } catch (error) {
        throw new MozhouError('INTERNAL_ERROR', `复制数据库附属文件失败：${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /**
   * Replace the live database with a backup. Only files inside the app's own
   * backup folder may be restored. The current database is snapshotted first;
   * if anything fails after the live store is closed, the snapshot is copied
   * back and the store is reopened so the application never stays in a closed
   * state. A successful restore also reopens the store for the short window
   * before the renderer triggers app.relaunch().
   */
  async restore(path: string): Promise<void> {
    const dir = resolve(this.dir())
    const target = resolve(path)
    if (!target.startsWith(`${dir}${sep}`) || !existsSync(target)) {
      throw new MozhouError('VALIDATION_FAILED', '备份路径不在墨舟备份目录内', path)
    }
    const verify = this.store.verifyDatabaseFile(target)
    if (!verify.ok) {
      throw new MozhouError('VALIDATION_FAILED', `备份不可用：${verify.reason}`)
    }
    // 不依赖 SQLite 的原始副本先落地：数据库损坏时 store.snapshotTo() 可能直接失败。
    const emergency = this.createEmergencySafety()
    let safety: BackupInfo
    try {
      safety = this.create({ prune: false })
    } catch (error) {
      if (!emergency) {
        throw new MozhouError(
          'INTERNAL_ERROR',
          `恢复前自动备份失败：${error instanceof Error ? error.message : String(error)}`
        )
      }
      logWarn('backup', '常规安全备份失败，改用 db+wal+shm 原始副本回滚', error)
      safety = emergency
    }
    await this.hooks.quiesce()
    this.store.close()
    const dbPath = this.dbPath()
    try {
      this.replaceWith(target, dbPath)
      const restored = this.store.verifyDatabaseFile(dbPath)
      if (!restored.ok) {
        throw new MozhouError('VALIDATION_FAILED', `恢复后完整性校验失败：${restored.reason}`)
      }
      this.store.reopen()
      try {
        this.prune()
      } catch (error) {
        logWarn('backup', '恢复成功后清理旧备份失败', error)
      }
    } catch (error) {
      let rollbackFailure: unknown = null
      let rollbackOk = true
      try {
        this.replaceWith(safety.path, dbPath)
      } catch (inner) {
        rollbackFailure = inner
        rollbackOk = false
      }
      if (rollbackOk) {
        try {
          this.store.reopen()
        } catch (inner) {
          rollbackFailure ??= inner
        }
      }
      const detail = error instanceof Error ? error.message : String(error)
      if (rollbackFailure) {
        throw new MozhouError(
          'INTERNAL_ERROR',
          `恢复失败且回滚异常：${detail}；${rollbackFailure instanceof Error ? rollbackFailure.message : String(rollbackFailure)}`
        )
      }
      throw new MozhouError('INTERNAL_ERROR', `恢复失败，已回滚到恢复前备份（${safety.name}）：${detail}`)
    }
  }

  prune(keep = 7): number {
    let files: BackupInfo[] = []
    try {
      files = this.list()
    } catch (error) {
      logWarn('backup', '读取备份目录失败，跳过本次清理', error)
      return 0
    }
    let removed = 0
    for (const file of files.slice(Math.max(0, keep))) {
      try {
        // Keep the newest `keep`; older snapshots are deleted.
        unlinkSync(file.path)
        removed += 1
      } catch (error) {
        // A locked old backup must not block the new one.
        logWarn('backup', `旧备份删除失败：${file.name}`, error)
      }
    }
    let nonStandard: BackupInfo[] = []
    try {
      nonStandard = this.listNonStandard()
    } catch (error) {
      logWarn('backup', '读取非标准备份清单失败', error)
    }
    if (nonStandard.length) {
      logWarn(
        'backup',
        `发现 ${nonStandard.length} 个非标准备份文件，已保留未删除（请人工确认）：${nonStandard.map((file) => file.name).join(', ')}`
      )
    }
    return removed
  }
}
