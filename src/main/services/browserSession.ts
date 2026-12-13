import { BrowserWindow } from 'electron'
import type { CredentialVault } from './credentials'
import type { CaptchaService } from './captcha'
import {
  captchaImageScript,
  clickLoginButtonScript,
  fillCaptchaScript,
  fillLoginScript,
  hasLoginFormScript
} from '../../shared/loginScripts'
import { assertCredentialHost, isAllowedSessionUrl } from '../security'
import { logWarn } from './logger'

export interface HiddenSessionOptions {
  url: string
  credentialHost?: string
  /** 登录页额外允许的域名（例如图书馆 CAS 的跳转域名）。 */
  timeoutMs?: number
}

export interface HiddenSession {
  win: BrowserWindow
  finalUrl: string
  loggedIn: boolean
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 统一创建隐藏会话窗口。安全约束：无 node、无 preload、拒绝弹窗、导航只走校内白名单。
 * 调用方负责 job 结束后 destroy。
 */
export function createHiddenSession(): BrowserWindow {
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      partition: 'persist:mozhou',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const guard = (event: Electron.Event, url: string): void => {
    if (isAllowedSessionUrl(url)) return
    event.preventDefault()
    logWarn('security', '已拦截隐藏会话越权跳转', { url })
  }
  win.webContents.on('will-navigate', guard)
  win.webContents.on('will-redirect', guard)
  return win
}

async function load(win: BrowserWindow, url: string): Promise<void> {
  try {
    await win.loadURL(url)
  } catch (error) {
    // 登录跳转常以 ERR_ABORTED 结束，只要页面已有内容就继续走登录检测。
    if (!win.webContents.getURL()) throw error
  }
}

async function hasLoginForm(win: BrowserWindow): Promise<boolean> {
  try {
    return Boolean(await win.webContents.executeJavaScript(hasLoginFormScript(), true))
  } catch {
    return false
  }
}

async function fillAndSubmit(
  win: BrowserWindow,
  vault: CredentialVault,
  captcha: CaptchaService,
  credentialHost: string
): Promise<boolean> {
  const credential = vault.get(credentialHost)
  if (!credential) return false
  const currentUrl = win.webContents.getURL()
  assertCredentialHost(currentUrl)
  const filled = await win.webContents.executeJavaScript(
    fillLoginScript(credential.username, credential.password),
    true
  ) as boolean
  if (!filled) return false

  // 有验证码就识别一次；识别失败不阻塞，交给页面提示或下一次重试。
  try {
    const image = await win.webContents.executeJavaScript(captchaImageScript(), true) as string | null
    if (image) {
      const solved = await captcha.solve(image)
      if (solved.ok && solved.text) {
        await win.webContents.executeJavaScript(fillCaptchaScript(solved.text), true)
      }
    }
  } catch (error) {
    logWarn('session', '验证码识别失败，继续尝试提交', error)
  }

  await win.webContents.executeJavaScript(clickLoginButtonScript(), true).catch(() => false)
  return true
}

/**
 * 打开页面并在需要时用加密凭据登录。返回 loggedIn=false 时不代表失败，
 * 调用方可以用页面内容判断是否需要用户手动登录。
 */
export async function openHiddenSession(
  options: HiddenSessionOptions,
  vault: CredentialVault,
  captcha: CaptchaService
): Promise<HiddenSession> {
  const win = createHiddenSession()
  const timeoutMs = options.timeoutMs ?? 30_000
  try {
    await load(win, options.url)
    await wait(800)
    let loggedIn = false
    if (options.credentialHost && await hasLoginForm(win)) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const started = await fillAndSubmit(win, vault, captcha, options.credentialHost)
        if (!started) break
        await wait(2500)
        if (!(await hasLoginForm(win))) {
          loggedIn = true
          break
        }
        await wait(1000)
      }
      if (!loggedIn) loggedIn = !(await hasLoginForm(win))
    } else if (options.credentialHost) {
      // 没有登录表单说明复用了已有会话。
      loggedIn = true
    }
    // 给 SSO 多段跳转留出时间。
    const deadline = Date.now() + Math.min(timeoutMs, 15_000)
    while (Date.now() < deadline && win.webContents.isLoading()) await wait(500)
    return { win, finalUrl: win.webContents.getURL(), loggedIn }
  } catch (error) {
    if (!win.isDestroyed()) win.destroy()
    throw error
  }
}

export function closeHiddenSession(win: BrowserWindow | undefined): void {
  if (win && !win.isDestroyed()) win.destroy()
}

/** 在页面里执行同源 fetch，返回 JSON；用于图书馆这类纯 API 系统。 */
export async function fetchJsonInPage<T>(
  win: BrowserWindow,
  url: string,
  init: { method?: string; body?: string; contentType?: string } = {}
): Promise<T> {
  const script = `(async function () {
    const response = await fetch(${JSON.stringify(url)}, {
      method: ${JSON.stringify(init.method ?? 'GET')},
      credentials: 'include',
      headers: { 'Content-Type': ${JSON.stringify(init.contentType ?? 'application/json')} },
      body: ${init.body ? JSON.stringify(init.body) : 'undefined'}
    });
    const text = await response.text();
    let data = null;
    try { data = JSON.parse(text); } catch (error) { data = { raw: text }; }
    return { status: response.status, data: data };
  })()`
  return win.webContents.executeJavaScript(script, true) as Promise<T>
}
