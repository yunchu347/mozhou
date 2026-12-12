import { Menu, Tray, app, nativeImage } from 'electron'
import { join } from 'node:path'
import type { AppSettings } from '../../shared/types'

export interface TrayCallbacks {
  showWindow: () => void
  syncMessages: () => Promise<void>
  reconnectCampus: () => Promise<void>
  startLlbot?: () => Promise<void>
  quit: () => void
}

export class TrayService {
  private tray: Tray | null = null
  private closeToTray = true

  constructor(private readonly callbacks: TrayCallbacks) {}

  create(settings: AppSettings): void {
    this.closeToTray = settings.closeToTray
    if (this.tray) return
    const iconPath = join(__dirname, '../../resources/icon.ico')
    const icon = nativeImage.createFromPath(iconPath)
    this.tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon)
    this.tray.setToolTip('墨舟 · 校园工作台')
    this.tray.on('double-click', () => this.callbacks.showWindow())
    this.rebuildMenu()
  }

  updateSettings(settings: AppSettings): void {
    this.closeToTray = settings.closeToTray
    this.rebuildMenu()
  }

  shouldCloseToTray(): boolean {
    return this.closeToTray
  }

  destroy(): void {
    this.tray?.destroy()
    this.tray = null
  }

  private rebuildMenu(): void {
    if (!this.tray) return
    const menu = Menu.buildFromTemplate([
      {
        label: '打开墨舟',
        click: () => this.callbacks.showWindow()
      },
      {
        label: '立即同步消息',
        click: () => void this.callbacks.syncMessages()
      },
      {
        label: '重连校园网',
        click: () => void this.callbacks.reconnectCampus()
      },
      ...(this.callbacks.startLlbot
        ? [{
            label: '启动 LLBot',
            click: () => void this.callbacks.startLlbot?.()
          }]
        : []),
      { type: 'separator' },
      {
        label: this.closeToTray ? '关闭窗口后驻留托盘' : '关闭窗口即退出',
        enabled: false
      },
      {
        label: '退出墨舟',
        click: () => {
          app.quit()
        }
      }
    ])
    this.tray.setContextMenu(menu)
  }
}
