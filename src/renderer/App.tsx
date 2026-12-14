import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AppPage,
  AppSettings,
  AssignmentTask,
  BootstrapPayload,
  CredentialStatus,
  EhallService,
  PortalEntry,
  WebTarget
} from '../shared/types'
import { Sidebar } from './components/Sidebar'
import { TitleBar } from './components/TitleBar'
import { CommandPalette } from './components/CommandPalette'
import { EHALL_DETAILS } from '../shared/catalog'
import { Dashboard } from './pages/Dashboard'
import { PortalPage } from './pages/PortalPage'
import { PortalSystemPage } from './pages/PortalSystemPage'
import { EhallPage } from './pages/EhallPage'
import { EhallDetailPage } from './pages/EhallDetailPage'
import { EhallApplyPage } from './pages/EhallApplyPage'
import { LmsPage } from './pages/LmsPage'
import { TimetablePage } from './pages/TimetablePage'
import { RecordsPage, type RecordTab } from './pages/RecordsPage'
import { CnkiPage } from './pages/CnkiPage'
import { CampusPage } from './pages/CampusPage'
import { MessagesPage } from './pages/MessagesPage'
import { NotificationsPage } from './pages/NotificationsPage'
import { MotionLabPage } from './pages/MotionLabPage'
import { SettingsPage } from './pages/SettingsPage'
import { AuditPage } from './pages/AuditPage'
import { HealthPage } from './pages/HealthPage'
import { PdfReaderPage } from './pages/PdfReaderPage'
import { WebWorkspace } from './pages/WebWorkspace'
import { Onboarding } from './pages/Onboarding'
import { setReducedMotion } from './dawnui'

export default function App() {
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null)
  const [page, setPage] = useState<AppPage>('dashboard')
  const [recordsTab, setRecordsTab] = useState<RecordTab>('grades')
  const [selectedService, setSelectedService] = useState<EhallService | null>(null)
  const [selectedPortal, setSelectedPortal] = useState<PortalEntry | null>(null)
  const [webTarget, setWebTarget] = useState<WebTarget | null>(null)
  const [webBackPage, setWebBackPage] = useState<AppPage>('portal-system')
  const [syncing, setSyncing] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [notice, setNotice] = useState('')
  const [noticeKind, setNoticeKind] = useState<'info' | 'error'>('info')
  const [bootError, setBootError] = useState('')
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState('')
  const noticeTimer = useRef<number | null>(null)

  /** One toast slot: auto-dismiss after 4s, and errors get the error style. */
  const showNotice = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    setNotice(text)
    setNoticeKind(kind)
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
    if (!text) return
    noticeTimer.current = window.setTimeout(() => setNotice(''), 4000)
  }, [])

  const refresh = useCallback(async () => {
    try {
      const data = await window.mozhou.getBootstrap()
      setBootstrap(data)
      setBootError('')
    } catch (error) {
      setBootError(error instanceof Error ? error.message : String(error))
    }
  }, [])

  useEffect(() => {
    void refresh()
    let timer = 0
    const tick = () => {
      // Only poll while the window is visible; a hidden tray window should not
      // keep re-rendering the whole tree every 15 seconds.
      if (!document.hidden) void refresh()
    }
    const schedule = () => {
      window.clearInterval(timer)
      timer = window.setInterval(tick, 15_000)
    }
    const onVisibility = () => {
      if (!document.hidden) void refresh()
      schedule()
    }
    schedule()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [refresh])

  useEffect(() => {
    const reduced = bootstrap?.settings.reduction === true
    document.documentElement.dataset.reduction = reduced ? 'true' : 'false'
    // DawnUI 组件读的是 uim-rm class 与全局时钟，不只是 dataset；启动与设置变更都要同步，
    // 否则 MotionLab 离开后仍可能停留在旧的 reduced 状态。
    setReducedMotion(reduced)
  }, [bootstrap?.settings.reduction])

  useEffect(() => {
    document.documentElement.dataset.theme = bootstrap?.settings.theme ?? 'dark'
    document.documentElement.dataset.accent = bootstrap?.settings.accent ?? 'jade'
  }, [bootstrap?.settings.theme, bootstrap?.settings.accent])

  useEffect(() => {
    if (page === 'settings' && settingsSection) return
    document.querySelector('.page-scroll')?.scrollTo({ top: 0 })
  }, [page, settingsSection])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen((value) => !value)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const navigate = (next: AppPage) => {
    setPage(next)
    if (next !== 'settings') setSettingsSection('')
    if (next !== 'ehall-detail' && next !== 'ehall-apply') setSelectedService(null)
    if (next !== 'portal-system') setSelectedPortal(null)
  }

  const openSettings = (section = '') => {
    setSettingsSection(section)
    setPage('settings')
  }

  const openPortal = (entry: PortalEntry) => {
    if (entry.id === 'ehall') {
      setPage('ehall')
      return
    }
    if (entry.id === 'lms' || entry.id === 'graduate-courses') {
      setPage('lms')
      return
    }
    setSelectedPortal(entry)
    setPage('portal-system')
  }

  const openRecords = (tab: RecordTab) => {
    setRecordsTab(tab)
    setPage('records')
  }

  const openService = (service: EhallService) => {
    setSelectedService(service)
    setPage('ehall-detail')
  }

  const openApply = () => {
    if (!selectedService) return
    setPage('ehall-apply')
  }

  const openTask = async (id: string) => {
    try {
      const detail = await window.mozhou.getTaskDetail(id)
      setPage('lms')
      showNotice(`任务详情：${detail.task.title}。请在 LMS 原生页查看任务并处理。`)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : String(error), 'error')
    }
  }

  const openWorkspace = (target: WebTarget, backPage: AppPage = 'portal-system') => {
    setWebTarget(target)
    setWebBackPage(backPage)
    setPage('web')
  }

  const sync = async () => {
    setSyncing(true)
    setNotice('')
    try {
      const result = await window.mozhou.syncLms({ force: true })
      await refresh()
      showNotice(result.message)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setSyncing(false)
    }
  }

  const approve = async (id: string) => {
    try {
      const task = await window.mozhou.approveTask(id)
      if (task) {
        setBootstrap((current) => current ? { ...current, tasks: current.tasks.map((item) => item.id === id ? task : item) } : current)
        showNotice(`已确认：${task.title}`)
      }
    } catch (error) {
      showNotice(error instanceof Error ? error.message : String(error), 'error')
    }
  }

  const approveAll = async () => {
    try {
      const result = await window.mozhou.approveAllTasks()
      const ids = new Set(result.approved.map((task) => task.id))
      setBootstrap((current) =>
        current
          ? { ...current, tasks: current.tasks.map((item) => (ids.has(item.id) ? result.approved.find((task) => task.id === item.id) ?? item : item)) }
          : current
      )
      showNotice(`已确认 ${result.approved.length} 项作业${result.skipped ? `，${result.skipped} 项未过审已跳过` : ''}`)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : String(error), 'error')
    }
  }

  const skip = async (id: string) => {
    try {
      const task = await window.mozhou.skipTask(id)
      if (task) {
        setBootstrap((current) => current ? { ...current, tasks: current.tasks.map((item) => item.id === id ? task : item) } : current)
        showNotice(`已跳过：${task.title}`)
      }
    } catch (error) {
      showNotice(error instanceof Error ? error.message : String(error), 'error')
    }
  }

  /** 任务变了就就地替换，不整页重刷，避免编辑中的草稿被冲掉。 */
  const replaceTask = (task: AssignmentTask | null) => {
    if (!task) return
    setBootstrap((current) =>
      current ? { ...current, tasks: current.tasks.map((item) => (item.id === task.id ? task : item)) } : current
    )
  }

  const draftTask = async (id: string) => {
    replaceTask(await window.mozhou.draftTask(id))
    showNotice('草稿已生成并完成三审三校')
  }

  const saveTaskDraft = async (id: string, content: string) => {
    const task = await window.mozhou.saveTaskDraft(id, content)
    replaceTask(task)
    const passed = task?.reviewPasses.filter((pass) => pass.status === 'passed').length ?? 0
    showNotice(`已保存，审校 ${passed}/3 通过`)
  }

  const submitTask = async (id: string) => {
    const task = await window.mozhou.submitTask(id)
    replaceTask(task)
    showNotice(task?.note ?? '提交状态已更新')
  }

  /** 人工提交窗口：只打开 LMS 页并填入草稿，不改变任务状态、不写提交回执。 */
  const openManualWindow = async (id: string) => {
    try {
      const result = await window.mozhou.openManualWindow(id)
      showNotice(result.message)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : String(error), 'error')
    }
  }

  const saveCredential = async (host: string, username: string, password: string): Promise<CredentialStatus> => {
    const status = await window.mozhou.saveCredential({ host, username, password })
    if (host === 'campus') await window.mozhou.reconnectCampus().catch(() => undefined)
    await refresh()
    return status
  }

  const updateSettings = async (patch: Partial<AppSettings>) => {
    const settings = await window.mozhou.updateSettings(patch)
    setBootstrap((current) => current ? { ...current, settings } : current)
  }

  const reconnect = async () => {
    setReconnecting(true)
    try {
      const status = await window.mozhou.reconnectCampus()
      await refresh()
      showNotice(status.message)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setReconnecting(false)
    }
  }

  if (!bootstrap) {
    return (
      <div className="app-shell">
        <TitleBar />
        <div className="boot-screen">
          <div className="brand-mark" style={{ width: 54, height: 54 }} aria-hidden="true" />
          <div className="boot-title">墨舟正在装载校园工作台</div>
          <div className="boot-note">读取本地配置、加密凭据与任务队列…</div>
          {bootError ? (
            <div className="boot-error">
              <div>{bootError}</div>
              <button className="btn btn-mini btn-jade" onClick={() => void refresh()}>重试</button>
            </div>
          ) : <div className="boot-spinner" aria-label="加载中" />}
        </div>
      </div>
    )
  }

  if (!bootstrap.settings.onboardingDone) {
    return (
      <div className="app-shell">
        <TitleBar />
        <Onboarding
          bootstrap={bootstrap}
          onSaveCredential={saveCredential}
          onUpdateSettings={updateSettings}
          onDone={() => setPage('dashboard')}
        />
      </div>
    )
  }

  return (
    <div className="app-shell">
      <TitleBar onSearch={() => setPaletteOpen(true)} />
      <div className="app-body">
        <Sidebar page={page} bootstrap={bootstrap} onNavigate={navigate} />
        <main className="main">
          {notice ? (
            <div
              className={`toast-line toast-${noticeKind}`}
              role="status"
              aria-live="polite"
              onClick={() => setNotice('')}
            >
              {notice}
            </div>
          ) : null}
          <div className="page-scroll">
              {page === 'dashboard' ? (
                <Dashboard
                  bootstrap={bootstrap}
                  syncing={syncing}
                  onSync={() => void sync()}
                  onNavigate={navigate}
                  onOpenPortal={openPortal}
                  onOpenCnki={() => setPage('cnki')}
                  onApprove={(id) => void approve(id)}
                />
              ) : null}
              {page === 'portal' ? <PortalPage onOpen={openPortal} /> : null}
              {page === 'ehall' ? <EhallPage onOpen={openService} /> : null}
              {page === 'portal-system' && selectedPortal ? (
                <PortalSystemPage
                  entry={selectedPortal}
                  onBack={() => setPage('portal')}
                  onOpenTimetable={() => setPage('timetable')}
                  onOpenRecords={openRecords}
                  onOpenWorkspace={(target) => openWorkspace(target, 'portal-system')}
                />
              ) : null}
              {page === 'ehall-detail' && selectedService ? (
                <EhallDetailPage
                  service={selectedService}
                  detail={EHALL_DETAILS[selectedService.id]}
                  onBack={() => setPage('ehall')}
                  onApply={openApply}
                />
              ) : null}
              {page === 'ehall-apply' && selectedService ? (
                <EhallApplyPage
                  service={selectedService}
                  detail={EHALL_DETAILS[selectedService.id]}
                  onBack={() => setPage('ehall-detail')}
                />
              ) : null}
              {page === 'lms' ? (
                <LmsPage
                  bootstrap={bootstrap}
                  syncing={syncing}
                  onSync={() => void sync()}
                  onOpenLms={() => void sync()}
                  onOpenTask={(id) => void openTask(id)}
                  onApprove={(id) => void approve(id)}
                  onApproveAll={approveAll}
                  onSkip={(id) => void skip(id)}
                  onDraft={draftTask}
                  onSaveDraft={saveTaskDraft}
                  onOpenManualWindow={openManualWindow}
                  onSubmit={submitTask}
                />
              ) : null}
              {page === 'timetable' ? <TimetablePage bootstrap={bootstrap} onUpdateSettings={updateSettings} /> : null}
              {page === 'records' ? (
                <RecordsPage
                  bootstrap={bootstrap}
                  initialTab={recordsTab}
                  onNavigateSettings={() => navigate('settings')}
                  onOpenLibrary={() => openWorkspace({ url: 'https://findahmu.libsp.cn/', title: '图书馆 · 统一检索', fallbackUrl: 'https://tsdag.ahmu.edu.cn/' }, 'records')}
                  onSaveCredential={saveCredential}
                />
              ) : null}
              {page === 'cnki' ? <CnkiPage bootstrap={bootstrap} onOpenWorkspace={(target) => openWorkspace(target, 'cnki')} /> : null}
              {page === 'pdf' ? <PdfReaderPage onError={(message) => showNotice(message, 'error')} /> : null}
              {page === 'campus' ? <CampusPage bootstrap={bootstrap} onReconnect={() => void reconnect()} reconnecting={reconnecting} /> : null}
              {page === 'messages' ? <MessagesPage bootstrap={bootstrap} onOpenSettings={() => openSettings('settings-message-bridges')} /> : null}
              {page === 'notifications' ? (
                <NotificationsPage
                  bootstrap={bootstrap}
                  onNavigate={navigate}
                  onRefresh={refresh}
                />
              ) : null}
              {page === 'motion' ? <MotionLabPage reduced={Boolean(bootstrap.settings.reduction)} /> : null}
              {page === 'web' && webTarget ? (
                <WebWorkspace
                  target={webTarget}
                  autoLogin={bootstrap.settings.autoLogin}
                  onBack={() => setPage(webBackPage)}
                />
              ) : null}
              {page === 'audit' ? <AuditPage /> : null}
              {page === 'health' ? <HealthPage /> : null}
              {page === 'settings' ? (
                <SettingsPage
                  bootstrap={bootstrap}
                  onSaveCredential={saveCredential}
                  onUpdateSettings={updateSettings}
                  focusSection={settingsSection}
                />
              ) : null}
            </div>
        </main>
      </div>
      <CommandPalette
        bootstrap={bootstrap}
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigate}
      />
    </div>
  )
}
