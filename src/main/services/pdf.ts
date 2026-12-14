import { app, BrowserWindow, dialog, type WebContents } from 'electron'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { PdfEntry, PdfIndexStateItem, PdfListResult, PdfOpenResult } from '../../shared/types'
import { logWarn } from './logger'
import { isAllowedPdfPath, isOversizedPdf, isPdfPath, MAX_PDF_BYTES } from '../security'

/**
 * 应用内 PDF 阅读：优先用 Electron 内置 Chromium PDF viewer（webPreferences.plugins=true，
 * 直接 loadURL 到 file:// PDF）。详见 docs/spike/PDF_SPIKE.md。
 *
 * 安全边界（本模块是唯一入口）：
 * - 只允许 .pdf；
 * - 只允许下载目录（<downloads>/Mozhou 与 <downloads>）以及用户在对话框里单选出来的 PDF；
 * - 单文件 ≤ 100MB；
 * - 只读：独立窗口、无 preload、nodeIntegration=false、contextIsolation=true、sandbox=true、
 *   禁用一切新窗口与对外导航。
 */

/** 内置 viewer 的窗口在我们手里，便于复用与清理。 */
let pdfWindow: BrowserWindow | null = null
let pdfWindowPath: string | null = null
let pdfWindowPage = 1

/** 用户经「打开文件」对话框显式选择的 PDF（会话内一次性放行）。 */
const dialogChosen = new Set<string>()

/** 允许打开 PDF 的根目录：下载目录与其下的 Mozhou 子目录。 */
export function pdfRoots(): string[] {
  const downloads = app.getPath('downloads')
  return [downloads, join(downloads, 'Mozhou')]
}

/** 校验一个 PDF 绝对路径是否可打开；返回规范化路径，越界/非 pdf/超限则抛错。 */
export function assertOpenablePdf(target: string): string {
  const chosenRoot = dialogChosen.has(resolve(target))
  const roots = chosenRoot ? [...pdfRoots(), resolve(target)] : pdfRoots()
  if (!isPdfPath(target)) {
    throw new Error('只能打开 PDF 文件（.pdf）')
  }
  if (!isAllowedPdfPath(target, roots)) {
    throw new Error('只允许打开下载目录内或经对话框选择的 PDF')
  }
  const normalized = resolve(target)
  if (!existsSync(normalized)) {
    throw new Error('文件不存在或已被移动')
  }
  const stats = statSync(normalized)
  if (!stats.isFile()) {
    throw new Error('目标不是一个文件')
  }
  if (isOversizedPdf(stats.size)) {
    throw new Error(`PDF 超过大小上限（${Math.round(MAX_PDF_BYTES / 1024 / 1024)}MB）`)
  }
  return normalized
}

/** 列出下载目录内可读的 PDF（仅下载根与其 Mozhou 子目录，不递归）。 */
export function listPdfs(): PdfListResult {
  const byPath = new Map<string, PdfEntry>()
  const skipped: PdfIndexStateItem[] = []
  for (const dir of pdfRoots()) {
    if (!existsSync(dir)) continue
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      continue
    }
    for (const name of names) {
      if (!isPdfPath(name)) continue
      const full = join(dir, name)
      try {
        const stats = statSync(full)
        if (!stats.isFile()) continue
        if (isOversizedPdf(stats.size)) {
          skipped.push({
            path: full,
            name,
            state: 'oversized',
            message: `PDF 超过大小上限（${Math.round(MAX_PDF_BYTES / 1024 / 1024)}MB），无法建立文本索引`
          })
          continue
        }
        byPath.set(full, {
          path: full,
          name,
          size: stats.size,
          modifiedAt: new Date(stats.mtimeMs).toISOString()
        })
      } catch {
        // 单个文件读不到就跳过，不因一个坏文件让整页报错。
      }
    }
  }
  const items = [...byPath.values()].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
  skipped.sort((a, b) => a.name.localeCompare(b.name))
  return { items, skipped, roots: pdfRoots() }
}

/** 弹「打开文件」对话框只选 PDF，选中后登记放行并返回路径（取消返回 null）。 */
export async function pickPdf(parent: BrowserWindow | null): Promise<PdfOpenResult> {
  const options: Electron.OpenDialogOptions = {
    title: '选择要阅读的 PDF',
    properties: ['openFile'],
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  }
  const result = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) {
    return { opened: false, reason: 'canceled' }
  }
  const picked = resolve(result.filePaths[0])
  dialogChosen.add(picked)
  return openPdf(picked)
}

function isInternalPdfUrl(url: string, allowedFile: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'file:') return false
    // 用标准库解码 file:// URL，空格与特殊字符不会被手工拼接弄错。
    const decoded = fileURLToPath(parsed)
    return resolve(decoded).toLowerCase() === resolve(allowedFile).toLowerCase()
  } catch {
    return false
  }
}

function lockDownWindow(win: BrowserWindow, allowedFile: string): void {
  const contents: WebContents = win.webContents
  contents.setWindowOpenHandler(({ url }) => {
    logWarn('security', '已拦截 PDF 窗口弹窗', { url })
    return { action: 'deny' }
  })
  contents.on('will-attach-webview', (event) => {
    event.preventDefault()
    logWarn('security', '已拦截 PDF 窗口内 webview')
  })
  contents.on('will-navigate', (event, url) => {
    if (isInternalPdfUrl(url, allowedFile)) return
    event.preventDefault()
    logWarn('security', '已拦截 PDF 窗口越权跳转', { url })
  })
  contents.on('will-redirect', (event, url) => {
    if (isInternalPdfUrl(url, allowedFile)) return
    event.preventDefault()
    logWarn('security', '已拦截 PDF 窗口越权重定向', { url })
  })
}

/**
 * 在独立只读窗口内打开一个已通过校验的 PDF。
 * 可选 page 仅给全文检索的「跳到第 N 页」用：仍走 file:// + 内置 viewer，
 * 只追加 Chromium PDF viewer 支持的 #page=N 片段，不改 pdf:open 原行为。
 */
export function openPdf(target: string, page = 1): PdfOpenResult {
  const normalized = assertOpenablePdf(target)
  const safePage = Number.isInteger(page) && page > 0 ? page : 1
  const fileUrl = `${pathToFileURL(normalized).toString()}${safePage > 1 ? `#page=${safePage}` : ''}`

  if (pdfWindow && !pdfWindow.isDestroyed() && pdfWindowPath === normalized && pdfWindowPage === safePage) {
    pdfWindow.show()
    pdfWindow.focus()
    return { opened: true, path: normalized }
  }
  if (pdfWindow && !pdfWindow.isDestroyed() && pdfWindowPath === normalized && safePage > 1) {
    pdfWindowPage = safePage
    void pdfWindow.loadURL(fileUrl)
    pdfWindow.show()
    pdfWindow.focus()
    return { opened: true, path: normalized }
  }
  if (pdfWindow && !pdfWindow.isDestroyed()) {
    pdfWindow.destroy()
  }

  const win = new BrowserWindow({
    width: 1040,
    height: 820,
    show: false,
    title: `PDF · ${normalized.split(/[\\/]/).pop() ?? 'PDF'}`,
    backgroundColor: '#1a1a1a',
    webPreferences: {
      // 内置 Chromium PDF viewer 的唯一开关；缺了它 PDF 不会渲染。
      plugins: true,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      // 不注入 preload：这是纯只读渲染视图，不需要任何桥。
      preload: undefined
    }
  })
  pdfWindow = win
  pdfWindowPath = normalized
  pdfWindowPage = safePage
  lockDownWindow(win, normalized)

  win.once('ready-to-show', () => win.show())
  win.on('closed', () => {
    if (pdfWindow === win) {
      pdfWindow = null
      pdfWindowPath = null
      pdfWindowPage = 1
    }
  })

  void win.loadURL(fileUrl)
  return { opened: true, path: normalized }
}

/** 关闭当前 PDF 窗口（退出/切换时清理）。 */
export function disposePdf(): void {
  if (pdfWindow && !pdfWindow.isDestroyed()) pdfWindow.destroy()
  pdfWindow = null
  pdfWindowPath = null
  pdfWindowPage = 1
  dialogChosen.clear()
}
