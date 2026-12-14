import { useEffect, useRef, useState } from 'react'
import type { AppSettings, BootstrapPayload, CredentialStatus } from '../../shared/types'
import type { BridgeHealth, RuntimeInfo, UpdateInfo, UpdateProgress, BackupInfo, DiagnosticsSnapshot } from '../../shared/contracts'
import type { BridgeStatus } from '../../shared/messaging'
import type { LlbotStatus } from '../../shared/llbot'
import type { HardwareInfo, WorkerStats } from '../../shared/hardware'
import { AppIcon } from '../icons'

export function SettingsPage({
  bootstrap,
  onSaveCredential,
  onUpdateSettings,
  focusSection
}: {
  bootstrap: BootstrapPayload
  onSaveCredential: (host: string, username: string, password: string) => Promise<CredentialStatus>
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
  focusSection?: string
}) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [campusUser, setCampusUser] = useState(bootstrap.campus.account?.replace(/@.*$/, '') || '')
  const [campusPassword, setCampusPassword] = useState('')
  const [showCampusPassword, setShowCampusPassword] = useState(false)
  const [feeUser, setFeeUser] = useState('')
  const [feePassword, setFeePassword] = useState('')
  const [libraryUser, setLibraryUser] = useState('')
  const [libraryPassword, setLibraryPassword] = useState('')
  const [feeStatus, setFeeStatus] = useState<CredentialStatus | null>(null)
  const [libraryStatus, setLibraryStatus] = useState<CredentialStatus | null>(null)
  const [telegramToken, setTelegramToken] = useState('')
  const [telegramStatus, setTelegramStatus] = useState<CredentialStatus | null>(null)
  const [emailUser, setEmailUser] = useState('')
  const [emailPassword, setEmailPassword] = useState('')
  const [emailStatus, setEmailStatus] = useState<CredentialStatus | null>(null)
  const [llmKey, setLlmKey] = useState('')
  const [llmKeyStatus, setLlmKeyStatus] = useState<CredentialStatus | null>(null)
  const [saved, setSaved] = useState('')
  const [captcha, setCaptcha] = useState<{ available: boolean; message: string; backends: string[] } | null>(null)
  const [settings, setSettings] = useState<AppSettings>(bootstrap.settings)
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null)
  const [bridge, setBridge] = useState<BridgeHealth | null>(null)
  const [bridgeStatuses, setBridgeStatuses] = useState<BridgeStatus[]>([])
  const [llbot, setLlbot] = useState<LlbotStatus | null>(null)
  const [hardware, setHardware] = useState<HardwareInfo | null>(null)
  const [perf, setPerf] = useState<WorkerStats | null>(null)
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [diagnostics, setDiagnostics] = useState<DiagnosticsSnapshot | null>(null)
  const [backupBusy, setBackupBusy] = useState(false)
  const [confirmingRestore, setConfirmingRestore] = useState<string | null>(null)
  const [diagBusy, setDiagBusy] = useState(false)
  const [diagPath, setDiagPath] = useState('')

  useEffect(() => {
    void window.mozhou.captchaStatus().then(setCaptcha)
    void window.mozhou.getRuntimeInfo().then(setRuntime).catch(() => undefined)
    void window.mozhou.getBridgeStatuses().then(setBridgeStatuses).catch(() => undefined)
    void window.mozhou.getLlbotStatus().then(setLlbot).catch(() => undefined)
    void window.mozhou.getHardwareInfo().then(setHardware).catch(() => undefined)
    void window.mozhou.listBackups().then(setBackups).catch(() => undefined)
    void window.mozhou.getDiagnostics().then(setDiagnostics).catch(() => undefined)
    void window.mozhou.getCredentialStatus('wsjf.ahmu.edu.cn').then(setFeeStatus).catch(() => undefined)
    void window.mozhou.getCredentialStatus('findahmu.libsp.cn').then(setLibraryStatus).catch(() => undefined)
    void window.mozhou.getCredentialStatus('telegram').then(setTelegramStatus).catch(() => undefined)
    void window.mozhou.getCredentialStatus('email').then(setEmailStatus).catch(() => undefined)
    void window.mozhou.getCredentialStatus('llm').then(setLlmKeyStatus).catch(() => undefined)
    void window.mozhou.getPerformanceStats().then(setPerf).catch(() => undefined)
    const timer = window.setInterval(() => {
      void window.mozhou.getLlbotStatus().then(setLlbot).catch(() => undefined)
      void window.mozhou.getPerformanceStats().then(setPerf).catch(() => undefined)
    }, 10_000)
    return () => window.clearInterval(timer)
  }, [])

  const refreshLlbot = async (action: 'start' | 'stop') => {
    try {
      setLlbot(action === 'start' ? await window.mozhou.startLlbot() : await window.mozhou.stopLlbot())
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    }
  }

  const createBackup = async () => {
    setBackupBusy(true)
    try {
      const info = await window.mozhou.createBackup()
      setBackups(await window.mozhou.listBackups())
      setSaved(`已备份：${info.name}`)
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    } finally {
      setBackupBusy(false)
    }
  }

  const restoreBackup = async (path: string) => {
    setConfirmingRestore(null)
    setBackupBusy(true)
    try {
      await window.mozhou.restoreBackup(path)
      setSaved('正在恢复备份并重启…')
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
      setBackupBusy(false)
    }
  }

  const refreshDiagnostics = async () => {
    try {
      setDiagnostics(await window.mozhou.getDiagnostics())
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    }
  }

  const saveSchool = async () => {
    if ((!username.trim() && !bootstrap.credential.saved) || !password) {
      setSaved('请填写学校账号和密码')
      return
    }
    try {
      await onSaveCredential('ahmu', username.trim(), password)
      setPassword('')
      setSaved('学校账号已加密保存')
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    }
  }

  const saveCampus = async () => {
    if (!campusUser.trim() || !campusPassword) {
      setSaved('请填写校园网账号和密码')
      return
    }
    try {
      await onSaveCredential('campus', campusUser.trim(), campusPassword)
      setCampusPassword('')
      setSaved('校园网凭据已加密保存')
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    }
  }

  const saveFeeCredential = async () => {
    if ((!feeUser.trim() && !feeStatus?.saved) || !feePassword) {
      setSaved('请填写缴费平台的学号和密码')
      return
    }
    try {
      setFeeStatus(await onSaveCredential('wsjf.ahmu.edu.cn', feeUser.trim(), feePassword))
      setFeePassword('')
      setSaved('缴费平台凭据已加密保存')
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    }
  }

  const saveLibraryCredential = async () => {
    if ((!libraryUser.trim() && !libraryStatus?.saved) || !libraryPassword) {
      setSaved('请填写图书馆读者账号和密码')
      return
    }
    try {
      setLibraryStatus(await onSaveCredential('findahmu.libsp.cn', libraryUser.trim(), libraryPassword))
      setLibraryPassword('')
      setSaved('图书馆凭据已加密保存')
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    }
  }

  const saveTelegramToken = async () => {
    const token = telegramToken.trim()
    if (!token) {
      setSaved('请粘贴 Telegram Bot Token（@BotFather 获取）')
      return
    }
    // Bot token format: <digits>:<secret>. Refuse obviously wrong input early.
    if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
      setSaved('Bot Token 格式应为 123456789:ABC...（BotFather 提供）')
      return
    }
    try {
      // Username is a fixed placeholder; only the password field (the token)
      // is ever read back by the bridge via getToken('telegram').
      setTelegramStatus(await onSaveCredential('telegram', 'bot', token))
      setTelegramToken('')
      setSaved('Telegram Bot Token 已加密保存')
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    }
  }

  const clearTelegramToken = async () => {
    try {
      setTelegramStatus(await window.mozhou.clearCredential('telegram'))
      setSaved('Telegram Bot Token 已清除')
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    }
  }

  const saveEmailCredential = async () => {
    const user = emailUser.trim()
    if ((!user && !emailStatus?.saved) || !emailPassword) {
      setSaved('请填写邮箱账号和 IMAP/SMTP 授权码')
      return
    }
    if (user && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user)) {
      setSaved('邮箱账号格式不正确')
      return
    }
    try {
      setEmailStatus(await onSaveCredential('email', user, emailPassword))
      setEmailPassword('')
      setSaved('邮箱账号与授权码已加密保存（host=email）')
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    }
  }

  const clearEmailCredential = async () => {
    try {
      setEmailStatus(await window.mozhou.clearCredential('email'))
      setSaved('邮箱凭据已清除')
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    }
  }

  const saveLlmKey = async () => {
    const key = llmKey.trim()
    if (!key) {
      setSaved('请粘贴模型 API Key；本机网关不需要 Key 可留空')
      return
    }
    try {
      const status = await window.mozhou.saveCredential({ host: 'llm', username: 'api-key', password: key })
      setLlmKeyStatus(status)
      setLlmKey('')
      setSettings((current) => ({ ...current, llmApiKeySet: status.saved }))
      setSaved('模型 API Key 已加密保存（host=llm）')
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    }
  }

  const clearLlmKey = async () => {
    try {
      const status = await window.mozhou.clearCredential('llm')
      setLlmKeyStatus(status)
      setLlmKey('')
      setSettings((current) => ({ ...current, llmApiKeySet: status.saved }))
      setSaved('模型 API Key 已清除')
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    }
  }

  const patch = async (key: keyof AppSettings, value: AppSettings[keyof AppSettings]) => {
    const previous = settings
    const next = { ...settings, [key]: value }
    setSettings(next)
    try {
      await onUpdateSettings({ [key]: value })
    } catch (error) {
      // Roll the control back so it never shows a value the store rejected.
      setSettings(previous)
      setSaved(error instanceof Error ? error.message : String(error))
    }
  }

  // Free-text / numeric fields commit on blur with a short debounce, not on
  // every keystroke: typing a path used to write the DB and an audit row per
  // character. Timers are per key so editing two fields in a row cannot
  // cancel the first write, and leaving the page flushes whatever is pending.
  const debouncedPatchTimers = useRef(new Map<keyof AppSettings, number>())
  const pendingPatches = useRef(new Map<keyof AppSettings, AppSettings[keyof AppSettings]>())
  const updateSettingsRef = useRef(onUpdateSettings)
  updateSettingsRef.current = onUpdateSettings

  const flushPatch = (key: keyof AppSettings) => {
    const timer = debouncedPatchTimers.current.get(key)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      debouncedPatchTimers.current.delete(key)
    }
    if (!pendingPatches.current.has(key)) return
    const value = pendingPatches.current.get(key)
    pendingPatches.current.delete(key)
    void updateSettingsRef.current({ [key]: value } as Partial<AppSettings>).catch((error) => {
      setSaved(error instanceof Error ? error.message : String(error))
    })
  }

  const flushPendingPatches = () => {
    for (const key of Array.from(pendingPatches.current.keys())) flushPatch(key)
  }

  const schedulePatch = (key: keyof AppSettings, value: AppSettings[keyof AppSettings]) => {
    setSettings((current) => ({ ...current, [key]: value }))
    pendingPatches.current.set(key, value)
    const existing = debouncedPatchTimers.current.get(key)
    if (existing !== undefined) window.clearTimeout(existing)
    const timer = window.setTimeout(() => flushPatch(key), 400)
    debouncedPatchTimers.current.set(key, timer)
  }

  useEffect(() => () => {
    flushPendingPatches()
  }, [])

  useEffect(() => {
    if (!focusSection) return
    const timer = window.setTimeout(() => {
      document.getElementById(focusSection)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 80)
    return () => window.clearTimeout(timer)
  }, [focusSection])

  const testBridge = async () => {
    setBridge({ ok: false, url: settings.qqBridgeUrl, message: '检测中…', checkedAt: new Date().toISOString() })
    try {
      setBridge(await window.mozhou.getBridgeHealth())
      setBridgeStatuses(await window.mozhou.getBridgeStatuses())
    } catch (error) {
      setBridge({
        ok: false,
        url: settings.qqBridgeUrl,
        message: error instanceof Error ? error.message : String(error),
        checkedAt: new Date().toISOString()
      })
    }
  }

  const checkUpdate = async () => {
    try {
      setUpdate(await window.mozhou.checkForUpdates())
    } catch (error) {
      setUpdate({
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
        checkedAt: new Date().toISOString()
      })
    }
  }

  const exportDiagnostics = async () => {
    setDiagBusy(true)
    try {
      const result = await window.mozhou.exportDiagnostics()
      setDiagPath(result.path)
    } catch (error) {
      setSaved(error instanceof Error ? error.message : String(error))
    } finally {
      setDiagBusy(false)
    }
  }

  const [dl, setDl] = useState<UpdateProgress | null>(null)
  const [dlError, setDlError] = useState('')
  const [installing, setInstalling] = useState(false)

  // 下载期间每 500ms 读一次进度；下载是主进程在跑，渲染端只轮询。
  useEffect(() => {
    if (dl?.phase === 'downloading') {
      const timer = window.setInterval(() => {
        void window.mozhou.getUpdateProgress().then((next) => { if (next) setDl(next) })
      }, 500)
      return () => window.clearInterval(timer)
    }
    return undefined
  }, [dl?.phase])

  const downloadUpdate = async () => {
    setDlError('')
    setDl({ phase: 'downloading', received: 0, total: 0 })
    try {
      const result = await window.mozhou.downloadUpdate()
      setDl(result)
    } catch (error) {
      setDl(null)
      setDlError(error instanceof Error ? error.message : String(error))
    }
  }

  const installUpdate = async () => {
    setInstalling(true)
    setDlError('')
    try {
      await window.mozhou.installUpdate()
    } catch (error) {
      setInstalling(false)
      setDlError(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <>
      <div className="page-header">
        <div>
          <div className="eyebrow">SETTINGS · SECURITY</div>
          <h1 className="page-title">设置</h1>
          <div className="page-subtitle">
            账号、通知、检测节奏和桥接服务都在这里。学校密码只写入 Windows DPAPI 加密库，不会进入应用数据库或日志。
          </div>
        </div>
        <div className="header-actions">
          <span className="pill jade"><AppIcon name="lock" /> DPAPI 加密</span>
        </div>
      </div>

      {saved ? <div className="notice" style={{ marginBottom: 16 }}>{saved}</div> : null}

      <div className="settings-grid">
        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">学校统一身份认证</div>
              <div className="card-note">用于 WebVPN、信息门户、LMS、教务与知网</div>
            </div>
            <span className={`pill ${bootstrap.credential.saved ? 'jade' : 'crimson'}`}>{bootstrap.credential.saved ? '已保存' : '未保存'}</span>
          </div>
          <div className="form-stack">
            <label className="form-row">
              <span className="form-label">学号 / 账号</span>
              <input className="input" value={username} onChange={(event) => setUsername(event.target.value)} placeholder={bootstrap.credential.saved ? bootstrap.credential.username : '2613150096'} autoComplete="username" />
              {bootstrap.credential.saved ? <div className="field-note">已保存：{bootstrap.credential.username}；留空则保留原账号，只更新密码。</div> : null}
            </label>
            <label className="form-row">
              <span className="form-label">密码</span>
              <div className="password-wrap">
                <input className="input" type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="输入学校统一身份认证密码" autoComplete="current-password" />
                <button type="button" className="eye-btn" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? '隐藏密码' : '显示密码'}>
                  <AppIcon name="lock" />
                </button>
              </div>
            </label>
            <button className="btn btn-jade" onClick={() => void saveSchool()}><AppIcon name="check" /> 加密保存学校账号</button>
            <div className="notice">验证码由本机 ddddocr 小模型识别；连续 3 次识别失败会停止自动填写，改为手动输入验证码，避免锁号。</div>
            <div className="status-line"><span>验证码识别器</span><span className={`pill ${captcha?.available ? 'jade' : 'gold'}`}>{captcha?.available ? '已就绪' : '未安装 / 人工兜底'}</span></div>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">邮件 · IMAP 收信 / SMTP 发送</div>
              <div className="card-note">IMAP 只读拉取最近邮件；SMTP 发送前必须人工确认。账号与授权码只进 Windows DPAPI 加密库（host=email），不写设置、不进日志。</div>
            </div>
            <span className={`pill ${emailStatus?.saved ? 'jade' : 'crimson'}`}>{emailStatus?.saved ? '凭据已保存' : '未保存凭据'}</span>
          </div>
          <div className="form-stack">
            <label className="switch-row">
              <span><strong>启用邮件桥接</strong><small>按全局消息同步间隔拉取 INBOX；首次只回填最近 80 封，不碰已读/删除状态</small></span>
              <input type="checkbox" checked={settings.emailBridgeEnabled} onChange={(event) => void patch('emailBridgeEnabled', event.target.checked)} />
            </label>
            <label className="form-row">
              <span className="form-label">IMAP 服务器</span>
              <input className="input mono" value={settings.emailImapHost} onChange={(event) => schedulePatch('emailImapHost', event.target.value)} placeholder="imap.example.com" />
            </label>
            <label className="form-row">
              <span className="form-label">IMAP 端口</span>
              <input className="input mono" type="number" min={1} max={65535} value={settings.emailImapPort} onChange={(event) => void patch('emailImapPort', Number(event.target.value))} />
            </label>
            <label className="switch-row">
              <span><strong>IMAP 使用 TLS</strong><small>开启为隐式 TLS（993）；关闭为 STARTTLS（143）</small></span>
              <input type="checkbox" checked={settings.emailImapSecure} onChange={(event) => void patch('emailImapSecure', event.target.checked)} />
            </label>
            <label className="form-row">
              <span className="form-label">SMTP 服务器</span>
              <input className="input mono" value={settings.emailSmtpHost} onChange={(event) => schedulePatch('emailSmtpHost', event.target.value)} placeholder="smtp.example.com" />
            </label>
            <label className="form-row">
              <span className="form-label">SMTP 端口</span>
              <input className="input mono" type="number" min={1} max={65535} value={settings.emailSmtpPort} onChange={(event) => void patch('emailSmtpPort', Number(event.target.value))} />
            </label>
            <label className="switch-row">
              <span><strong>SMTP 使用 TLS</strong><small>开启为 SMTPS（465）；关闭为 STARTTLS（587）</small></span>
              <input type="checkbox" checked={settings.emailSmtpSecure} onChange={(event) => void patch('emailSmtpSecure', event.target.checked)} />
            </label>
            <label className="form-row">
              <span className="form-label">发件人</span>
              <input className="input mono" value={settings.emailFrom} onChange={(event) => schedulePatch('emailFrom', event.target.value)} placeholder="留空使用邮箱账号" />
            </label>
            <label className="switch-row">
              <span><strong>发送前人工确认</strong><small>默认开启：点发送后先弹确认框；后端仍强制要求 confirmed=true，任何调用方都无法静默发送</small></span>
              <input type="checkbox" checked={settings.emailConfirmBeforeSend} onChange={(event) => void patch('emailConfirmBeforeSend', event.target.checked)} />
            </label>
            <label className="form-row">
              <span className="form-label">IMAP 账号</span>
              <input
                className="input mono"
                value={emailUser}
                onChange={(event) => setEmailUser(event.target.value)}
                placeholder={emailStatus?.saved ? '已保存账号；留空则沿用' : 'name@example.com'}
                autoComplete="username"
              />
            </label>
            <label className="form-row">
              <span className="form-label">授权码 / 密码</span>
              <input
                className="input mono"
                type="password"
                value={emailPassword}
                onChange={(event) => setEmailPassword(event.target.value)}
                placeholder={emailStatus?.saved ? '已保存授权码；输入新值覆盖' : 'IMAP/SMTP 授权码（不是网页登录密码）'}
                autoComplete="new-password"
              />
            </label>
            <div className="form-row">
              <span className="form-label">凭据操作</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn btn-mini btn-jade" onClick={() => void saveEmailCredential()}><AppIcon name="check" /> 保存邮箱凭据</button>
                {emailStatus?.saved ? <button className="btn btn-mini btn-ghost" onClick={() => void clearEmailCredential()}>清除凭据</button> : null}
              </div>
            </div>
            <div className="notice">{emailStatus?.saved ? `凭据保存于加密库（host=email，账号：${emailStatus.username}）。IMAP 只读，SMTP 发送前必须确认。` : '尚未保存邮箱凭据：邮件桥接会显示「未配置」，不影响 QQ / 微信 / Telegram。'}</div>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">其他校园系统凭据</div>
              <div className="card-note">缴费平台与图书馆可选；不填时对应页面会明确提示需要登录</div>
            </div>
            <span className={`pill ${feeStatus?.saved || libraryStatus?.saved ? 'jade' : 'stone'}`}>{feeStatus?.saved || libraryStatus?.saved ? '部分已保存' : '未保存'}</span>
          </div>
          <div className="form-stack">
            <div className="settings-subhead">缴费平台 · wsjf.ahmu.edu.cn</div>
            <label className="form-row">
              <span className="form-label">学号</span>
              <input className="input" value={feeUser} onChange={(event) => setFeeUser(event.target.value)} placeholder={feeStatus?.saved ? feeStatus.username : '学号'} autoComplete="username" />
            </label>
            <label className="form-row">
              <span className="form-label">缴费密码</span>
              <input className="input" type="password" value={feePassword} onChange={(event) => setFeePassword(event.target.value)} placeholder="默认身份证后六位" autoComplete="current-password" />
            </label>
            <div className="header-actions">
              <button className="btn btn-mini btn-ghost" onClick={() => void saveFeeCredential()}><AppIcon name="check" /> 保存缴费凭据</button>
              {feeStatus?.saved ? <button className="btn btn-mini btn-ghost" onClick={() => void window.mozhou.clearCredential('wsjf.ahmu.edu.cn').then(setFeeStatus)}>清除</button> : null}
            </div>
            <div className="settings-subhead">图书馆 · findahmu.libsp.cn</div>
            <label className="form-row">
              <span className="form-label">读者账号</span>
              <input className="input" value={libraryUser} onChange={(event) => setLibraryUser(event.target.value)} placeholder={libraryStatus?.saved ? libraryStatus.username : '一卡通号'} autoComplete="username" />
            </label>
            <label className="form-row">
              <span className="form-label">读者密码</span>
              <input className="input" type="password" value={libraryPassword} onChange={(event) => setLibraryPassword(event.target.value)} placeholder="默认身份证后六位" autoComplete="current-password" />
            </label>
            <div className="header-actions">
              <button className="btn btn-mini btn-ghost" onClick={() => void saveLibraryCredential()}><AppIcon name="check" /> 保存图书馆凭据</button>
              {libraryStatus?.saved ? <button className="btn btn-mini btn-ghost" onClick={() => void window.mozhou.clearCredential('findahmu.libsp.cn').then(setLibraryStatus)}>清除</button> : null}
            </div>
            <div className="notice">图书馆优先复用统一身份认证会话；只有 SSO 进不去时才需要单独填读者账号。密码只进 DPAPI 加密库。</div>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">校园网 Dr.COM</div>
              <div className="card-note">断线 15 秒自动重登 · 不占用代理端口</div>
            </div>
            <span className={`pill ${bootstrap.campus.configured ? 'jade' : 'crimson'}`}>{bootstrap.campus.configured ? '已保存' : '未保存'}</span>
          </div>
          <div className="form-stack">
            <label className="form-row">
              <span className="form-label">校园网账号</span>
              <input className="input" value={campusUser} onChange={(event) => setCampusUser(event.target.value)} placeholder="校园网账号" autoComplete="username" />
            </label>
            <label className="form-row">
              <span className="form-label">密码</span>
              <div className="password-wrap">
                <input className="input" type={showCampusPassword ? 'text' : 'password'} value={campusPassword} onChange={(event) => setCampusPassword(event.target.value)} placeholder="校园网密码" autoComplete="current-password" />
                <button type="button" className="eye-btn" onClick={() => setShowCampusPassword((value) => !value)} aria-label={showCampusPassword ? '隐藏密码' : '显示密码'}>
                  <AppIcon name="lock" />
                </button>
              </div>
            </label>
            <label className="form-row">
              <span className="form-label">运营商</span>
              <select className="input" value={settings.campusCarrier} onChange={(event) => void patch('campusCarrier', event.target.value as AppSettings['campusCarrier'])}>
                <option value="telecom">中国电信</option>
                <option value="unicom">中国联通</option>
                <option value="mobile">中国移动</option>
              </select>
            </label>
            <button className="btn btn-jade" onClick={() => void saveCampus()}><AppIcon name="cloud" /> 加密保存校园网凭据</button>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">作业与通知</div>
              <div className="card-note">控制检测节奏与提交边界</div>
            </div>
          </div>
          <div className="form-stack">
            <label className="switch-row">
              <span><strong>自动登录</strong><small>自动填充账号密码并尝试登录学校统一身份认证</small></span>
              <input type="checkbox" checked={settings.autoLogin} onChange={(event) => void patch('autoLogin', event.target.checked)} />
            </label>
            <label className="switch-row">
              <span><strong>自动检测 LMS</strong><small>每 {settings.detectIntervalSec} 秒轮询一次</small></span>
              <input type="checkbox" checked={settings.autoDetect} onChange={(event) => void patch('autoDetect', event.target.checked)} />
            </label>
            <label className="switch-row">
              <span><strong>发布后延迟处理</strong><small>冷却 {settings.processingDelaySec / 60} 分钟后进入审校</small></span>
              <input type="checkbox" checked={settings.processingDelaySec >= 300} onChange={(event) => void patch('processingDelaySec', event.target.checked ? 300 : 0)} />
            </label>
            <label className="switch-row">
              <span><strong>Windows Toast 通知</strong><small>待审、提交、失败都会提醒</small></span>
              <input type="checkbox" checked={settings.notifyToast} onChange={(event) => void patch('notifyToast', event.target.checked)} />
            </label>
            <label className="switch-row">
              <span><strong>提交前必须由我确认</strong><small>强制开启，不允许自动跳过</small></span>
              <input type="checkbox" checked disabled />
            </label>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">启动与后台</div>
              <div className="card-note">关闭窗口后继续同步消息、守护校园网</div>
            </div>
          </div>
          <div className="form-stack">
            <label className="switch-row">
              <span><strong>登录 Windows 后自动启动</strong><small>启动后驻留托盘，不打扰当前工作</small></span>
              <input type="checkbox" checked={settings.launchAtLogin} onChange={(event) => void patch('launchAtLogin', event.target.checked)} />
            </label>
            <label className="switch-row">
              <span><strong>启动时最小化到托盘</strong><small>只启动后台服务，不自动弹窗</small></span>
              <input type="checkbox" checked={settings.startMinimized} onChange={(event) => void patch('startMinimized', event.target.checked)} />
            </label>
            <label className="switch-row">
              <span><strong>关闭窗口后驻留托盘</strong><small>点 X 不退出，消息和校园网继续工作</small></span>
              <input type="checkbox" checked={settings.closeToTray} onChange={(event) => void patch('closeToTray', event.target.checked)} />
            </label>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">教务课表</div>
              <div className="card-note">用于计算当前教学周，不把不同周次的课合并</div>
            </div>
          </div>
          <div className="form-stack">
            <label className="form-row">
              <span className="form-label">开学日期</span>
              <input className="input mono" type="date" value={settings.semesterStartDate} onChange={(event) => void patch('semesterStartDate', event.target.value)} />
            </label>
            <div className="notice">第一次同步课表后，如果还不知道开学日期，先在「我的课表」里填写；墨舟不会猜当前周。</div>
            <label className="form-row">
              <span className="form-label">作息时间</span>
              <textarea
                className="input mono"
                rows={5}
                value={settings.sectionTimes}
                placeholder={'1=08:30-09:10\n2=09:20-10:00\n…'}
                onChange={(event) => void patch('sectionTimes', event.target.value)}
              />
            </label>
            <div className="notice">留空使用安医大默认作息；每行一节，格式 1=08:30-09:10。导出 ICS 时按这里的时间写日历。</div>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">外观</div>
              <div className="card-note">深色适合夜间，浅色适合白天；配色只使用中国传统色</div>
            </div>
          </div>
          <div className="form-stack">
            <label className="form-row">
              <span className="form-label">界面主题</span>
              <select className="input" value={settings.theme} onChange={(event) => void patch('theme', event.target.value as AppSettings['theme'])}>
                <option value="dark">深色 · 墨夜</option>
                <option value="light">浅色 · 宣纸</option>
              </select>
            </label>
            <label className="form-row">
              <span className="form-label">强调色</span>
              <select className="input" value={settings.accent} onChange={(event) => void patch('accent', event.target.value as AppSettings['accent'])}>
                <option value="jade">青绿 · 行动与在线</option>
                <option value="crimson">枣红 · 提醒与重要</option>
              </select>
            </label>
            <label className="switch-row">
              <span><strong>减少动态效果</strong><small>低配电脑更流畅</small></span>
              <input type="checkbox" checked={settings.reduction} onChange={(event) => void patch('reduction', event.target.checked)} />
            </label>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">LLBot · QQ 实时桥接</div>
              <div className="card-note">打开墨舟时自动拉起；OneBot 11 在线后 QQ 可直接回复</div>
            </div>
            <span className={`pill ${llbot?.online ? 'jade' : llbot?.state === 'error' ? 'crimson' : 'gold'}`}>
              {llbot?.online ? '在线' : llbot?.state === 'starting' ? '启动中' : llbot?.state === 'running' ? '进程运行' : llbot?.state === 'not-installed' ? '未安装' : '未运行'}
            </span>
          </div>
          <div className="form-stack">
            <div className="status-line"><span>状态</span><span className="mono">{llbot?.message ?? '检测中…'}</span></div>
            <div className="status-line"><span>程序路径</span><span className="mono" title={llbot?.executable}>{llbot?.executable ? llbot.executable.split('\\').slice(-2).join('\\') : '未找到'}</span></div>
            <div className="form-row">
              <span className="form-label">LLBot 控制</span>
              <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-mini btn-jade" disabled={llbot?.state === 'starting'} onClick={() => void refreshLlbot('start')}>启动</button>
                <button className="btn btn-mini btn-ghost" onClick={() => void refreshLlbot('stop')}>停止</button>
                <button className="btn btn-mini btn-ghost" onClick={() => void window.mozhou.openLlbotWebui().catch(() => undefined)}>打开 WebUI</button>
              </span>
            </div>
            <label className="switch-row">
              <span><strong>随墨舟自动启动</strong><small>检测到 LLBot 不在线时自动拉起，最多每 15 秒重试一次</small></span>
              <input type="checkbox" checked={settings.llbotAutoStart} onChange={(event) => void patch('llbotAutoStart', event.target.checked)} />
            </label>
            <label className="switch-row">
              <span><strong>退出墨舟时保留 LLBot（推荐）</strong><small>LLBot 常驻托盘；关闭墨舟不会误杀管理器</small></span>
              <input type="checkbox" checked={settings.llbotKeepRunningOnExit} onChange={(event) => void patch('llbotKeepRunningOnExit', event.target.checked)} />
            </label>
            <label className="form-row">
              <span className="form-label">LLBot 可执行文件</span>
              <input className="input mono" value={settings.llbotExecutablePath} onChange={(event) => schedulePatch('llbotExecutablePath', event.target.value)} placeholder="留空自动查找 LuckyLillia.exe" />
            </label>
            <label className="form-row">
              <span className="form-label">LLBot WebUI</span>
              <input className="input mono" value={settings.llbotWebUiUrl} onChange={(event) => schedulePatch('llbotWebUiUrl', event.target.value)} placeholder="http://127.0.0.1:3080" />
            </label>
            <div className="notice">首次使用需在 LLBot WebUI 填入 Auth Token（auth.luckylillia.com，支持 GitHub 或微信登录），再扫码登录 QQ。墨舟只负责拉起进程和读取 OneBot 11，不保存 QQ 密码。</div>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">性能与硬件加速</div>
              <div className="card-note">消息解析走工作线程，验证码优先用 NPU / GPU</div>
            </div>
            <span className={`pill ${hardware?.gpu.composition === 'enabled' ? 'jade' : 'gold'}`}>
              {hardware?.gpu.composition === 'enabled' ? 'GPU 合成' : '软件合成'}
            </span>
          </div>
          <div className="form-stack">
            <div className="status-line"><span>CPU</span><span className="mono">{hardware ? `${hardware.cpu.model} · ${hardware.cpu.logicalCores} 线程` : '检测中…'}</span></div>
            <div className="status-line"><span>GPU</span><span className="mono">{hardware?.gpu.devices.length ? hardware.gpu.devices.map((device) => `${device.name}${device.vramMb ? ` ${device.vramMb}MB` : ''}`).join(' / ') : '未识别'}</span></div>
            <div className="status-line"><span>NPU</span><span className={`pill ${hardware?.npu.available ? 'jade' : 'stone'}`}>{hardware?.npu.available ? hardware.npu.name : '未启用'}</span></div>
            <div className="status-line"><span>验证码后端</span><span className="mono">{captcha?.message ?? '检测中…'}</span></div>
            <div className="status-line"><span>消息工作线程</span><span className="mono">{perf ? `${perf.threads} 线程 · 活跃 ${perf.active}${perf.peakActive ? ` / 峰值 ${perf.peakActive}` : ''} · 队列 ${perf.queued}${perf.lastBatchMs ? ` · 最近批次 ${perf.lastBatchMs}ms` : ''}` : '暂无任务'}</span></div>
            <label className="form-row">
              <span className="form-label">消息线程数（0 = 自动）</span>
              <input className="input mono" type="number" min={0} max={32} value={settings.messageWorkerThreads} onChange={(event) => void patch('messageWorkerThreads', Number(event.target.value))} />
            </label>
            <label className="form-row">
              <span className="form-label">验证码识别后端</span>
              <select className="input" value={settings.captchaBackend} onChange={(event) => void patch('captchaBackend', event.target.value as AppSettings['captchaBackend'])}>
                <option value="auto">自动：NPU → GPU → CPU</option>
                <option value="openvino">Intel NPU / OpenVINO</option>
                <option value="cuda">NVIDIA CUDA</option>
                <option value="cpu">只用 CPU</option>
              </select>
            </label>
            <label className="switch-row">
              <span><strong>增量消息解析</strong><small>只解析每个会话的新消息，不再每次全量读 16 万条</small></span>
              <input type="checkbox" checked={settings.messageIncrementalSync} onChange={(event) => void patch('messageIncrementalSync', event.target.checked)} />
            </label>
            <div className="notice">{hardware?.gpu.composition === 'enabled' ? 'Electron GPU 合成已开启。' : '当前为软件合成，GPU 加速未生效。'}验证码后端会实测 DML / CUDA / OpenVINO，成功且最快的才标记为可用，失败自动回退 CPU。QQ 本地索引按会话拆成独立任务，由最多 16 个工作线程动态抢活。</div>
          </div>
        </div>

        <div className="card card-pad" id="settings-message-bridges" style={{ scrollMarginTop: 16 }}>
          <div className="card-head">
            <div>
              <div className="card-title">消息桥接</div>
              <div className="card-note">QQ / 微信 / Telegram / 邮件可接；飞书、钉钉和 Webhook 留有扩展位</div>
            </div>
            <button className="btn btn-mini btn-ghost" onClick={() => void testBridge()}>测试 QQ</button>
          </div>
          <div className="form-stack">
            <label className="form-row">
              <span className="form-label">QQ 读取模式</span>
              <select className="input" value={settings.qqBridgeMode} onChange={(event) => void patch('qqBridgeMode', event.target.value as AppSettings['qqBridgeMode'])}>
                <option value="auto">自动：LLBot 优先，失败回退本地索引</option>
                <option value="onebot">只用 LLBot / OneBot 11</option>
                <option value="local-index">只用 QQ NT 本地索引</option>
              </select>
            </label>
            <label className="form-row">
              <span className="form-label">LLBot 地址</span>
              <input className="input mono" value={settings.qqBridgeUrl} onChange={(event) => void patch('qqBridgeUrl', event.target.value)} placeholder="http://127.0.0.1:3000" />
            </label>
            <label className="form-row">
              <span className="form-label">QQ 本地索引</span>
              <input className="input mono" value={settings.qqLocalIndexPath} onChange={(event) => void patch('qqLocalIndexPath', event.target.value)} placeholder="留空自动查找 dsh-qqnt-chat-export 的 index.sqlite" />
            </label>
            <label className="switch-row">
              <span><strong>微信只读桥接</strong><small>读取 WeChatWatcher 写出的 JSONL，不注入、不解密</small></span>
              <input type="checkbox" checked={settings.wechatBridgeEnabled} onChange={(event) => void patch('wechatBridgeEnabled', event.target.checked)} />
            </label>
            <label className="form-row">
              <span className="form-label">微信输出目录</span>
              <input className="input mono" value={settings.wechatOutputDir} onChange={(event) => void patch('wechatOutputDir', event.target.value)} placeholder="留空使用应用数据目录 / bridges/wechat/output" />
            </label>
            <label className="form-row">
              <span className="form-label">自动同步间隔（秒）</span>
              <input className="input mono" type="number" min={10} max={3600} value={settings.messageSyncIntervalSec} onChange={(event) => void patch('messageSyncIntervalSec', Number(event.target.value))} />
            </label>
            <label className="form-row">
              <span className="form-label">消息保留（天）</span>
              <input className="input mono" type="number" min={7} max={3650} value={settings.messageRetentionDays} onChange={(event) => void patch('messageRetentionDays', Number(event.target.value))} />
            </label>
            <div className="bridge-settings-list">
              {bridgeStatuses.filter((status) => !status.planned).map((status) => (
                <div className="bridge-settings-row" key={status.platform}>
                  <span className={`bridge-dot ${status.connection === 'connected' ? 'online' : status.connection === 'error' ? 'error' : ''}`} />
                  <span>
                    <strong>{status.name}</strong>
                    <small>{status.adapter} · {status.threadCount} 会话 / {status.messageCount} 条</small>
                    <small className="bridge-settings-message">{status.message}</small>
                  </span>
                  <span className={`pill ${status.connection === 'connected' ? 'jade' : status.connection === 'error' ? 'crimson' : 'gold'}`}>{status.connection === 'connected' ? '在线' : status.connection === 'degraded' ? '部分' : status.connection === 'configured' ? '待数据' : status.connection === 'not-configured' ? '未配置' : status.connection === 'error' ? '错误' : '离线'}</span>
                </div>
              ))}
            </div>
            {bridge ? <div className={`notice ${bridge.ok ? '' : 'notice-danger'}`}>{bridge.message}</div> : null}
            <div className="notice">适配器接口：PortalAdapter / LmsAdapter / CnkiAdapter / CampusAdapter / MessageBridge。Telegram 与邮件已是真实适配器；飞书、钉钉与 Webhook 仍走通用 JSONL，接新平台只注册新适配器，不改消息中心。</div>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">Telegram · Bot API 桥接</div>
              <div className="card-note">用 @BotFather 创建的 Bot Token 长轮询收发消息；token 只进 Windows DPAPI 加密库，不写设置、不进日志。</div>
            </div>
            <span className={`pill ${telegramStatus?.saved ? 'jade' : 'crimson'}`}>{telegramStatus?.saved ? 'Token 已保存' : '未保存 Token'}</span>
          </div>
          <div className="form-stack">
            <label className="switch-row">
              <span><strong>启用 Telegram 桥接</strong><small>开启后按下面的间隔长轮询 getUpdates，私聊与群组消息进入消息中心</small></span>
              <input type="checkbox" checked={settings.telegramBridgeEnabled} onChange={(event) => void patch('telegramBridgeEnabled', event.target.checked)} />
            </label>
            <label className="form-row">
              <span className="form-label">Bot Token</span>
              <input
                className="input mono"
                type="password"
                value={telegramToken}
                onChange={(event) => setTelegramToken(event.target.value)}
                placeholder={telegramStatus?.saved ? '已保存 Token；粘贴新 Token 覆盖，留空则不改' : '123456789:ABCdefGhI-JKlmnoPQRsTUVwxyz'}
                autoComplete="off"
              />
            </label>
            <div className="form-row">
              <span className="form-label">Token 操作</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn btn-mini btn-jade" onClick={() => void saveTelegramToken()}><AppIcon name="check" /> 保存 Token</button>
                {telegramStatus?.saved ? <button className="btn btn-mini btn-ghost" onClick={() => void clearTelegramToken()}>清除 Token</button> : null}
              </div>
            </div>
            <label className="form-row">
              <span className="form-label">轮询间隔（秒）</span>
              <input className="input mono" type="number" min={5} max={300} value={settings.telegramPollIntervalSec} onChange={(event) => void patch('telegramPollIntervalSec', Number(event.target.value))} />
            </label>
            <label className="form-row">
              <span className="form-label">长轮询超时（秒）</span>
              <input className="input mono" type="number" min={5} max={60} value={settings.telegramPollTimeoutSec} onChange={(event) => void patch('telegramPollTimeoutSec', Number(event.target.value))} />
            </label>
            <div className="notice">{telegramStatus?.saved ? `Token 保存于加密库（host=telegram，账号占位：${telegramStatus.username}）。` : '尚未保存 Token：未保存时桥接状态显示「未配置」，不影响 QQ / 微信等其它平台。'}</div>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">备份与诊断</div>
              <div className="card-note">数据库快照、运行状态与占用</div>
            </div>
            <button className="btn btn-mini btn-jade" disabled={backupBusy} onClick={() => void createBackup()}>立即备份</button>
          </div>
          <div className="form-stack">
            <div className="status-line"><span>数据库</span><span className="mono">{diagnostics ? `${(diagnostics.databaseBytes / 1048576).toFixed(1)} MB` : '读取中'}</span></div>
            <div className="status-line"><span>日志占用</span><span className="mono">{diagnostics ? `${(diagnostics.logBytes / 1048576).toFixed(1)} MB` : '读取中'}</span></div>
            <div className="status-line"><span>内存占用</span><span className="mono">{diagnostics ? `${(diagnostics.memoryRss / 1048576).toFixed(0)} MB` : '读取中'}</span></div>
            <div className="status-line"><span>运行时长</span><span className="mono">{diagnostics ? `${Math.floor(diagnostics.uptimeSec / 60)} 分钟` : '读取中'}</span></div>
            <div className="form-row">
              <span className="form-label">刷新诊断</span>
              <button className="btn btn-mini btn-ghost" onClick={() => void refreshDiagnostics()}>重新读取</button>
            </div>
            <div className="backup-list">
              {backups.length === 0 ? <div className="notice">还没有备份。</div> : backups.slice(0, 7).map((backup) => (
                <div className="status-line" key={backup.path}>
                  <span className="mono">{backup.name} · {(backup.size / 1048576).toFixed(1)} MB</span>
                  <span style={{ display: 'flex', gap: 6 }}>
                    {confirmingRestore === backup.path ? (
                      <>
                        <button className="btn btn-mini btn-danger" disabled={backupBusy} onClick={() => void restoreBackup(backup.path)}>确认覆盖</button>
                        <button className="btn btn-mini btn-ghost" onClick={() => setConfirmingRestore(null)}>取消</button>
                      </>
                    ) : (
                      <button className="btn btn-mini btn-ghost" disabled={backupBusy} onClick={() => setConfirmingRestore(backup.path)}>恢复</button>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">作业草稿与提交</div>
              <div className="card-note">草稿走本机模型，提交只认 LMS 返回的提交标记；没配置接口就开人工窗口，不伪造回执</div>
            </div>
          </div>
          <div className="form-stack">
            <label className="switch-row">
              <span><strong>自动生成草稿</strong><small>发现作业冷却结束后自动生成并三审三校，仍要你确认才提交</small></span>
              <input type="checkbox" checked={settings.autoDraft} onChange={(event) => void patch('autoDraft', event.target.checked)} />
            </label>
            <label className="switch-row">
              <span><strong>作业确认与自动提交</strong><small>默认关。开启后，只对你已在墨舟里确认过、且三审全过的作业自动走提交通道；提交后仍会回执复核，复核失败或不确定记「不确定」，绝不伪造已提交。三审三校与人工确认为硬闸，任何自动流程都不能绕过。</small></span>
              <input type="checkbox" checked={settings.autoSubmitAfterConfirm} onChange={(event) => void patch('autoSubmitAfterConfirm', event.target.checked)} />
            </label>
            <label className="form-row">
              <span className="form-label">模型接口</span>
              <input className="input mono" defaultValue={settings.llmBaseUrl} onChange={(event) => schedulePatch('llmBaseUrl', event.target.value)} placeholder="http://127.0.0.1:3425/v1" />
            </label>
            <label className="form-row">
              <span className="form-label">模型名</span>
              <input className="input mono" defaultValue={settings.llmModel} onChange={(event) => schedulePatch('llmModel', event.target.value)} placeholder="auto/deepseek-v4.1-flash" />
            </label>
            <div className="form-row">
              <span className="form-label">模型 Key</span>
              <span className={`pill ${(llmKeyStatus?.saved ?? settings.llmApiKeySet) ? 'jade' : 'crimson'}`}>
                {(llmKeyStatus?.saved ?? settings.llmApiKeySet) ? '已保存' : '未保存'}
              </span>
            </div>
            <div className="form-row">
              <input
                className="input mono"
                type="password"
                value={llmKey}
                onChange={(event) => setLlmKey(event.target.value)}
                placeholder={llmKeyStatus?.saved ? '已保存；粘贴新 Key 覆盖，留空则不改' : '本机网关可留空'}
                autoComplete="off"
              />
              <button className="btn btn-mini btn-jade" onClick={() => void saveLlmKey()}>保存</button>
              {llmKeyStatus?.saved ? (
                <button className="btn btn-mini btn-ghost" onClick={() => void clearLlmKey()}>清除</button>
              ) : null}
            </div>
            <div className="field-note">模型 API Key 只存入 Windows DPAPI 加密凭据库（host=llm），设置数据库不再保存明文。</div>
            <label className="form-row">
              <span className="form-label">LMS 提交接口</span>
              <input className="input mono" defaultValue={settings.lmsSubmitEndpoint} onChange={(event) => schedulePatch('lmsSubmitEndpoint', event.target.value)} placeholder="/api/activities/{activityId}/submissions，留空=人工窗口" />
            </label>
            <div className="notice">接口模板里的 <code>{'{activityId}'}</code> 会替换成任务的活动 ID。留空时点「提交」会打开 LMS 作业页并把草稿填进编辑器，由你自己点提交。</div>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">关于与维护</div>
              <div className="card-note">版本、日志与更新检查</div>
            </div>
          </div>
          <div className="form-stack">
            <div className="status-line"><span>当前版本</span><span className="mono">{runtime?.version ?? bootstrap.version}</span></div>
            <div className="status-line"><span>构建时间</span><span className="mono">{runtime?.buildDate ? new Date(runtime.buildDate).toLocaleString('zh-CN') : '未知'}</span></div>
            <div className="status-line"><span>安装路径</span><span className="mono" title={runtime?.execPath}>{runtime?.execPath ? runtime.execPath.split('\\').slice(-2).join('\\') : '未知'}</span></div>
            <div className="status-line"><span>验证码 sidecar</span><span className={`pill ${runtime?.sidecars.captcha ? 'jade' : 'crimson'}`}>{runtime?.sidecars.captcha ? '正常' : '未找到'}</span></div>
            <div className="status-line"><span>校园网 sidecar</span><span className={`pill ${runtime?.sidecars.campus ? 'jade' : 'crimson'}`}>{runtime?.sidecars.campus ? '正常' : '未找到'}</span></div>
            <div className="form-row">
              <span className="form-label">日志目录</span>
              <button className="btn btn-mini btn-ghost" onClick={() => void window.mozhou.openLogs().catch(() => undefined)}>打开日志</button>
            </div>
            <div className="form-row">
              <span className="form-label">诊断包</span>
              <button className="btn btn-mini btn-ghost" onClick={() => void exportDiagnostics()} disabled={diagBusy}>
                {diagBusy ? '正在导出…' : '导出诊断包'}
              </button>
            </div>
            {diagPath ? (
              <div className="notice">
                已导出到 <code>{diagPath}</code>（运行快照 + 脱敏日志尾部，不含数据库内容）。
                <button className="btn btn-mini btn-ghost" onClick={() => void window.mozhou.openPath(diagPath).catch(() => undefined)}>打开</button>
              </div>
            ) : null}
            <div className="form-row">
              <span className="form-label">更新检查</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button className="btn btn-mini btn-ghost" onClick={() => void checkUpdate()} disabled={dl?.phase === 'downloading'}>检查更新</button>
                {update?.status === 'available' ? (
                  <button className="btn btn-mini btn-jade" onClick={() => void downloadUpdate()} disabled={dl?.phase === 'downloading'}>
                    下载更新
                  </button>
                ) : null}
              </div>
            </div>
            {update ? <div className={`notice ${update.status === 'error' ? 'notice-danger' : ''}`}>{update.message}</div> : null}
            {dl?.phase === 'downloading' ? (
              <div className="update-progress">
                <div className="progress"><span style={{ width: `${dl.total ? Math.min(100, Math.round((dl.received / dl.total) * 100)) : 8}%` }} /></div>
                <div className="status-line">
                  <span>下载中</span>
                  <span className="mono">{(dl.received / 1048576).toFixed(1)} / {dl.total ? (dl.total / 1048576).toFixed(1) : '?'} MB</span>
                </div>
              </div>
            ) : null}
            {dl?.phase === 'verifying' ? <div className="notice">下载完成，正在校验 SHA256…</div> : null}
            {dl?.phase === 'ready' ? (
              <div className="form-row">
                <span className="form-label">安装包已就绪（校验通过）</span>
                <button className="btn btn-mini btn-jade" onClick={() => void installUpdate()} disabled={installing}>
                  {installing ? '正在启动安装…' : '立即安装'}
                </button>
              </div>
            ) : null}
            {dlError ? <div className="notice notice-danger">{dlError}</div> : null}
          </div>
        </div>
      </div>
    </>
  )
}
