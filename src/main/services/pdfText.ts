import { app } from 'electron'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { PdfIndexStateItem, PdfSearchResult, PdfTextState } from '../../shared/types'
import type { PdfDocumentRecord, Store } from './database'
import { listPdfs } from './pdf'
import { buildSnippet, classifyPdfError, isNoTextLayer, normalizePageText } from './pdfTextCore'
import { isOversizedPdf, MAX_PDF_BYTES } from '../security'
import { logWarn } from './logger'

type PdfjsModule = typeof import('pdfjs-dist')

/**
 * PDF 全文检索：
 * - 使用 pdfjs-dist 6.x 的 legacy ESM 构建，在主进程读取字节、逐页 getTextContent；
 * - 文本写入 SQLite（pdf_documents 状态 + pdf_pages 普通表 + pdf_pages_fts trigram）；
 * - 不触碰 pdf.ts 的内置 Chromium viewer 路径，也不改 webPreferences.plugins。
 *
 * 打包：electron-builder 把 pdfjs-dist 的 pdf.mjs / pdf.worker.mjs 复制到
 * resources/pdfjs（extraResources，位于 asar 之外），因此 worker 不需要 asarUnpack。
 */

let pdfjsPromise: Promise<PdfjsModule> | null = null

/** pdfjs 资源目录：开发时来自 node_modules，打包后来自 resources/pdfjs。 */
export function pdfjsBaseDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'pdfjs')
    : join(app.getAppPath(), 'node_modules', 'pdfjs-dist', 'legacy', 'build')
}

async function loadPdfjs(): Promise<PdfjsModule> {
  if (!pdfjsPromise) {
    const base = pdfjsBaseDir()
    const moduleUrl = pathToFileURL(join(base, 'pdf.mjs')).toString()
    const workerUrl = pathToFileURL(join(base, 'pdf.worker.mjs')).toString()
    pdfjsPromise = import(/* @vite-ignore */ moduleUrl).then((module) => {
      const pdfjs = module as PdfjsModule
      // 显式指定 worker 文件，打包后不依赖 import.meta.url 的目录推断。
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
      return pdfjs
    })
    pdfjsPromise.catch((error) => {
      pdfjsPromise = null
      logWarn('pdfText', 'pdfjs-dist 加载失败', error)
    })
  }
  return pdfjsPromise
}

export interface PdfTextExtraction {
  state: PdfTextState
  pages: string[]
  message: string
}

/** 提取一份 PDF 的逐页文本；失败时返回明确 state，不抛异常给 IPC。 */
export async function extractPdfText(filePath: string): Promise<PdfTextExtraction> {
  if (!existsSync(filePath)) {
    return { state: 'error', pages: [], message: 'PDF 文件不存在或已被移动' }
  }
  try {
    const stats = statSync(filePath)
    if (isOversizedPdf(stats.size)) {
      return { state: 'oversized', pages: [], message: `PDF 超过大小上限（${Math.round(MAX_PDF_BYTES / 1024 / 1024)}MB）` }
    }
  } catch {
    return { state: 'error', pages: [], message: 'PDF 文件读取失败' }
  }
  let data: Uint8Array
  try {
    data = new Uint8Array(readFileSync(filePath))
  } catch {
    return { state: 'error', pages: [], message: 'PDF 文件读取失败' }
  }
  let loading: ReturnType<PdfjsModule['getDocument']> | null = null
  try {
    const pdfjs = await loadPdfjs()
    loading = pdfjs.getDocument({
      data,
      useSystemFonts: true
    })
    const doc = await loading.promise
    const pages: string[] = []
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i)
      try {
        const content = await page.getTextContent()
        const text = content.items.map((item) => ('str' in item ? item.str : '')).join('')
        pages.push(normalizePageText(text))
      } finally {
        page.cleanup()
      }
    }
    if (isNoTextLayer(pages)) {
      return { state: 'no_text_layer', pages: [], message: '扫描件没有文本层，无法提取文字' }
    }
    return { state: 'ok', pages, message: '' }
  } catch (error) {
    const classified = classifyPdfError(error)
    return { state: classified.state, pages: [], message: classified.message }
  } finally {
    if (loading) {
      try {
        await loading.destroy()
      } catch {
        // 销毁失败不影响提取结果。
      }
    }
  }
}

export class PdfTextService {
  constructor(private readonly store: Store) {}

  /** 扫描下载目录，增量提取有变化的 PDF；返回新提取数量。 */
  async indexAll(force = false): Promise<{ indexed: number }> {
    const list = listPdfs()
    const seen = new Set<string>()
    let indexed = 0
    // 超限 PDF 不在 items 里，但必须进入索引表并标记 oversized，
    // 这样 PdfSearchResult.skipped 能明确告诉用户「为什么搜不到这份」。
    const entries = [
      ...list.items.map((item) => ({ ...item, state: undefined as PdfTextState | undefined, message: '' })),
      ...list.skipped.map((item) => ({
        path: item.path,
        name: item.name,
        state: item.state,
        message: item.message
      }))
    ]
    for (const entry of entries) {
      seen.add(entry.path)
      let stats: ReturnType<typeof statSync>
      try {
        stats = statSync(entry.path)
      } catch {
        continue
      }
      const mtime = Math.round(stats.mtimeMs)
      const existing = this.store.getPdfDocument(entry.path)
      if (!force && existing && existing.size === stats.size && existing.mtime === mtime) {
        continue
      }
      const result = entry.state
        ? { state: entry.state, pages: [], message: entry.message }
        : await extractPdfText(entry.path)
      const record: PdfDocumentRecord = {
        path: entry.path,
        name: entry.name,
        size: stats.size,
        mtime,
        state: result.state,
        pageCount: result.pages.length,
        charCount: result.pages.reduce((sum, page) => sum + page.length, 0),
        message: result.message,
        indexedAt: new Date().toISOString()
      }
      this.store.upsertPdfDocument(record, result.pages)
      indexed += 1
    }
    // 文件被移走后，索引也清掉，避免搜索结果指向不存在的路径。
    for (const doc of this.store.listPdfDocuments()) {
      if (!seen.has(doc.path)) this.store.deletePdfDocument(doc.path)
    }
    return { indexed }
  }

  async search(query: string, limit = 30): Promise<PdfSearchResult> {
    await this.indexAll(false)
    const rows = this.store.searchPdfPages(query, limit)
    const counts = this.store.countPdfDocuments()
    const skipped: PdfIndexStateItem[] = this.store
      .listPdfDocuments()
      .filter((doc) => doc.state !== 'ok')
      .map((doc) => ({
        path: doc.path,
        name: doc.name,
        state: doc.state,
        message: doc.message || '未建立文本索引'
      }))
    return {
      query,
      hits: rows.map((row) => ({
        path: row.path,
        name: row.name,
        page: row.page,
        snippet: buildSnippet(row.text, query)
      })),
      indexed: counts.indexed,
      scanned: counts.scanned,
      skipped
    }
  }
}
