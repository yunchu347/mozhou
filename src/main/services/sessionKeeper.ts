import { Store } from './database'
import { CampusService } from './campus'
import { logWarn } from './logger'

export interface SessionHealth {
  online: boolean
  lms: 'unknown' | 'authenticated' | 'expired'
  webvpn: 'unknown' | 'authenticated' | 'expired'
  lastCheck: string
}

/**
 * 5-second Dr.COM probe with a 15-second debounce before re-login. The debounce
 * avoids treating a transient packet loss as a campus logout.
 */
export class SessionKeeper {
  private timer: NodeJS.Timeout | null = null
  private offlineSince: number | null = null
  private busy = false
  private reconnecting = false
  private health: SessionHealth = {
    online: false,
    lms: 'unknown',
    webvpn: 'unknown',
    lastCheck: new Date().toISOString()
  }

  constructor(private readonly store: Store, private readonly campus: CampusService) {}

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.check(), 5_000)
    void this.check()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  getHealth(): SessionHealth {
    return this.health
  }

  private async check(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      const status = await this.campus.probe()
      this.health = {
        ...this.health,
        online: status.online,
        lastCheck: new Date().toISOString()
      }
      if (status.online) {
        this.offlineSince = null
        return
      }
      if (this.offlineSince === null) this.offlineSince = Date.now()
      // 自动重登必须尊重设置开关：关闭时只保留探测与手动重连，不能偷偷重连。
      const autoLogin = this.store.getSettings().autoLogin === true
      if (autoLogin && !this.reconnecting && Date.now() - this.offlineSince >= 15_000) {
        this.reconnecting = true
        this.store.audit('session.guard', 'campus', '连续掉线 15 秒，自动重连校园网')
        logWarn('sessionKeeper', '连续掉线 15 秒，开始重连校园网')
        try {
          const result = await this.campus.reconnect()
          this.health = { ...this.health, online: result.online, lastCheck: new Date().toISOString() }
        } finally {
          this.reconnecting = false
          this.offlineSince = null
        }
      }
    } catch (error) {
      logWarn('sessionKeeper', '校园网探测失败', error)
    } finally {
      this.busy = false
    }
  }
}
