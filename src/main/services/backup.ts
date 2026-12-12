import { app } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import type { BackupInfo } from '../../shared/contracts'
import type { Store } from './database'
import { MozhouError } from './errors'

export type { BackupInfo }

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

  list(): BackupInfo[] {
    const dir = this.dir()
    if (!existsSync(dir)) return []
    return readdirSync(dir)
      .filter((name) => /^mozhou-\d{8}-\d{6}\.db$/.test(name))
      .map((name) => {
        const path = join(dir, name)
        const stat = statSync(path)
        return { path, name, size: stat.size, createdAt: stat.mtime.toISOString() }
      })
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  }

  create(): BackupInfo {
    const dir = this.dir()
    mkdirSync(dir, { recursive: true })
    const now = new Date()
    const stamp = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0')
    ].join('') + '-' + [
      String(now.getHours()).padStart(2, '0'),
      String(now.getMinutes()).padStart(2, '0'),
      String(now.getSeconds()).padStart(2, '0')
    ].join('')
    let path = join(dir, `mozhou-${stamp}.db`)
    // Two backups in the same second would collide; VACUUM INTO fails on an
    // existing file, so clear the target first.
    if (existsSync(path)) unlinkSync(path)
    this.store.snapshotTo(path)
    const stat = statSync(path)
    return { path, name: basename(path), size: stat.size, createdAt: stat.mtime.toISOString() }
  }

  /**
   * Replace the live database with a backup. Only files inside the app's own
   * backup folder may be restored; the live WAL/SHM are removed first so stale
   * transactions cannot be replayed onto the restored file.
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
    await this.hooks.quiesce()
    this.store.close()
    const dbPath = this.dbPath()
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${dbPath}${suffix}`
      if (existsSync(sidecar)) {
        try {
          unlinkSync(sidecar)
        } catch {
          // A locked sidecar would be replayed, so failing here must abort.
          throw new MozhouError('INTERNAL_ERROR', `无法清理数据库附属文件：${sidecar}`)
        }
      }
    }
    try {
      copyFileSync(target, dbPath)
    } catch (error) {
      throw new MozhouError('INTERNAL_ERROR', `复制备份失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  prune(keep = 7): void {
    const files = this.list()
    for (const file of files.slice(Math.max(0, keep))) {
      try {
        // Keep the newest `keep`; older snapshots are deleted.
        unlinkSync(file.path)
      } catch {
        // A locked old backup must not block the new one.
      }
    }
  }
}
