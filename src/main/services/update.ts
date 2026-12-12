import { app } from 'electron'
import type { UpdateInfo } from '../../shared/contracts'
import { logWarn } from './logger'

/**
 * Update checks are deliberately explicit: this app has no production update
 * feed yet, so it must say "up to date" rather than invent a download.
 * Set MOZHOU_UPDATE_URL to a JSON endpoint such as /latest.json to enable it.
 */
export class UpdateService {
  async check(): Promise<UpdateInfo> {
    const checkedAt = new Date().toISOString()
    const feed = process.env.MOZHOU_UPDATE_URL?.trim()
    if (!app.isPackaged) {
      return { status: 'not-available', message: '开发版本不检查更新', version: app.getVersion(), checkedAt }
    }
    if (!feed) {
      return { status: 'not-available', message: '当前为本地构建版本，未配置更新源', version: app.getVersion(), checkedAt }
    }
    try {
      const response = await fetch(feed, { signal: AbortSignal.timeout(5_000) })
      if (!response.ok) throw new Error(`更新服务返回 ${response.status}`)
      const payload = await response.json() as { version?: string; url?: string }
      if (payload.version && payload.version !== app.getVersion()) {
        return { status: 'available', message: `发现新版本 ${payload.version}`, version: payload.version, checkedAt }
      }
      return { status: 'not-available', message: '当前版本已是最新', version: app.getVersion(), checkedAt }
    } catch (error) {
      logWarn('update', '检查更新失败', error)
      return {
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
        version: app.getVersion(),
        checkedAt
      }
    }
  }
}
