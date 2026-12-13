import type { FeeSnapshot } from '../../shared/records'
import { emptyFees, feeDueTotal } from '../../shared/records'
import type { Store } from './database'
import type { CredentialVault } from './credentials'
import type { CaptchaService } from './captcha'
import { closeHiddenSession, openHiddenSession } from './browserSession'
import { clickTextScript, extractTablesScript, parseFeeTables, type ExtractedTable } from './tableParse'
import { logWarn } from './logger'

const PAY_BASE = 'https://wsjf.ahmu.edu.cn'
const PAY_LOGIN = `${PAY_BASE}/admin/login`
const PAY_HOME = `${PAY_BASE}/admin`
const CREDENTIAL_HOST = 'wsjf.ahmu.edu.cn'

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
export class FeeService {
  constructor(
    private readonly store: Store,
    private readonly vault: CredentialVault,
    private readonly captcha: CaptchaService
  ) {}

  getFees(): FeeSnapshot {
    return this.store.getPortalSnapshot<FeeSnapshot>('fees') ?? emptyFees('needs-credential', '还没有配置缴费平台密码。')
  }

  async sync(): Promise<FeeSnapshot> {
    if (!this.vault.get(CREDENTIAL_HOST)) {
      return emptyFees('needs-credential', '先在设置里保存缴费平台账号（学号）和密码，默认密码是身份证后六位。')
    }
    const session = await openHiddenSession({ url: PAY_LOGIN, credentialHost: CREDENTIAL_HOST }, this.vault, this.captcha)
    try {
      const win = session.win
      if (!session.loggedIn) {
        const cached = this.store.getPortalSnapshot<FeeSnapshot>('fees')
        const message = '缴费平台登录没有完成，请到设置检查学号和密码。'
        return cached ? { ...cached, state: 'needs-login', message } : emptyFees('needs-login', message)
      }
      await win.loadURL(PAY_HOME)
      await wait(1200)
      let tables = await win.webContents.executeJavaScript(extractTablesScript(), true) as ExtractedTable[]
      let items = parseFeeTables(tables)
      if (!items.length) {
        // 学生端常把缴费项目藏在“缴费 / 订单 / 记录”二级页，点一遍再收表。
        const clicked = await win.webContents.executeJavaScript(clickTextScript(['缴费', '订单', '记录', '查询']), true)
        if (clicked) {
          await wait(1500)
          tables = await win.webContents.executeJavaScript(extractTablesScript(), true) as ExtractedTable[]
          items = parseFeeTables(tables)
        }
      }
      if (!items.length) {
        return emptyFees('unavailable', '缴费平台登录成功，但页面里没有识别到费用表，可能页面结构变了。')
      }
      const snapshot: FeeSnapshot = {
        state: 'ok',
        message: `已同步 ${items.length} 条费用记录`,
        items,
        totalDue: feeDueTotal(items),
        fetchedAt: new Date().toISOString()
      }
      this.store.savePortalSnapshot('fees', snapshot)
      this.store.audit('fees.sync', CREDENTIAL_HOST, `同步费用 ${items.length} 条`)
      for (const item of items) {
        if (item.status !== 'unpaid' && item.status !== 'partial') continue
        this.store.addNotificationIfNew({
          id: `fee-${item.id}`,
          title: `待缴费用：${item.title}`,
          body: `待缴 ${Math.max(0, item.amount - item.paid).toFixed(2)} 元${item.dueDate ? ` · 截止 ${item.dueDate}` : ''}`,
          kind: 'system',
          createdAt: new Date().toISOString(),
          read: false,
          targetPage: 'records'
        })
      }
      return snapshot
    } catch (error) {
      logWarn('fees', '费用同步失败', error)
      const cached = this.store.getPortalSnapshot<FeeSnapshot>('fees')
      if (cached) return { ...cached, state: 'error', message: `费用同步失败：${error instanceof Error ? error.message : String(error)}` }
      return emptyFees('error', `费用同步失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      closeHiddenSession(session.win)
    }
  }
}
