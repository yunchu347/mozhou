# PDF 文本提取 · pdfjs-dist 6.x on Electron 45 Spike

> 结论先行：**可行。** `pdfjs-dist@6.5.438` 的 `legacy/build/pdf.mjs` 在 Electron 45.6.2 主进程（Node 24.23.0）内可以直接提取中文文本；扫描件返回 0 字符，加密 PDF 抛 `PasswordException`，损坏 PDF 抛 `InvalidPDFException`。实现路线定为「主进程提取 + SQLite FTS5 trigram 索引」，不引入 renderer worker，也不改动 1.11.0 的内置 Chromium PDF viewer（`pdf:open` / `plugins:true` 原样保留）。

## 1. 环境

| 项 | 值 |
| --- | --- |
| Electron | `45.6.2` |
| Chromium | `156.0.8078.129` |
| Node（Electron 内置） | `24.23.0` |
| 平台 | Windows（YUNCHU/win） |
| pdfjs-dist | `6.5.438`（`legacy/build/pdf.mjs`，ESM） |
| 生成 fixture | Chromium `webContents.printToPDF`；加密件由 pypdf 6.21.4 生成 |

## 2. 实测方法

探针脚本：`scripts/spike-pdf-text.mjs`。它做四件事：

1. 用隐藏的 `BrowserWindow` 把中文 HTML 打印成 `normal.pdf`（A4，单页）；
2. 把只有 SVG 图形的 HTML 打印成 `scan.pdf`（无文本层）；
3. 写入一个带 `%PDF-` 头但结构损坏的 `broken.pdf`；
4. 若 `SPIKE_PYTHON` 指向带 pypdf 的 Python，对 `normal.pdf` 做 RC4 加密生成 `encrypted.pdf`。

随后在 Electron 主进程内 `import(pdfjs-dist/legacy/build/pdf.mjs)`，逐页 `getTextContent()` 并汇总字符数。运行命令（必须先清 `ELECTRON_RUN_AS_NODE`，否则 `require('electron')` 退化成路径）：

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$env:SPIKE_PYTHON = 'C:\...\python.exe'
.\node_modules\electron\dist\electron.exe scripts\spike-pdf-text.mjs
```

## 3. 证据（实测输出）

`report.json` 关键字段：

```json
{
  "electron": "45.6.2",
  "chrome": "156.0.8078.129",
  "node": "24.23.0",
  "steps": {
    "normal": { "ok": true, "totalChars": 90,
      "pages": [{ "chars": 90, "preview": "墨舟 PDF 文本提取测试这是一段用于验证中文文本提取的正文，包含标点符号与数字 2026。第二段：全文检索需要把 PDF 文本写入 SQLite FTS5 trigram 索引。" }] },
    "scan": { "ok": true, "totalChars": 0, "pages": [{ "chars": 0, "preview": "" }] },
    "broken": { "ok": true, "rejected": { "name": "InvalidPDFException", "message": "Invalid PDF structure." } }
  },
  "worker": { "ok": true, "totalChars": 90 },
  "limits": {
    "maxPdfBytes": 104857600,
    "overBoundaryRejected": true,
    "atBoundaryAllowed": true,
    "nanRejected": true,
    "pdfExtension": true,
    "insideRoot": true,
    "outsideRootRejected": true,
    "traversalRejected": true
  },
  "encrypted": { "state": "rejected", "error": { "name": "PasswordException", "message": "No password given" } }
}
```

判定：

1. **中文提取**：`normal` 返回 90 字符，`preview` 是完整中文正文 —— `getTextContent()` 正常解码 `ToUnicode` CMap，没有乱码。
2. **扫描件**：`scan` 返回 0 字符，所有页为空 —— 服务据此置 `no_text_layer`，UI 明确提示「扫描件没有文本层，无法提取文字」。
3. **加密**：pypdf 生成的 RC4 加密 PDF 触发 `PasswordException`（"No password given"）——服务映射为 `encrypted`。
4. **损坏**：损坏 PDF 触发 `InvalidPDFException` —— 服务映射为 `corrupt`。
5. **显式 worker**：把 `GlobalWorkerOptions.workerSrc` 指向真实的 `pdf.worker.mjs` 后结果一致（90 字符），证明 worker 文件路径可被显式控制，不依赖 `import.meta.url` 推断。
6. **体积/路径边界**：复用 `src/main/security.ts` 的纯守卫实测 —— 100MiB 整放行、+1 字节拒绝、NaN 拒绝、`.PDF` 大小写放行、目录外与 `..` 穿越拒绝。

## 4. 最终路线

**主进程提取**（`src/main/services/pdfText.ts`）：

- `pdfjsBaseDir()`：开发态取 `node_modules/pdfjs-dist/legacy/build`；打包态取 `process.resourcesPath/pdfjs`。
- `loadPdfjs()` 动态 `import(pathToFileURL(pdf.mjs))`，并显式设置 `GlobalWorkerOptions.workerSrc = pathToFileURL(pdf.worker.mjs)`。
- `extractPdfText()` 逐页 `getTextContent()` → `normalizePageText()`；全空白判 `no_text_layer`；异常交给 `classifyPdfError()`。
- 不把 PDF 字节交给 renderer，避免扩大渲染层攻击面；内置 viewer 仍由 `pdf.ts` 独立窗口负责。

**SQLite 索引**（`src/main/services/database.ts`）：

- `pdf_documents`：path / size / mtime / state / page_count / char_count / message / indexed_at，增量判断用 size+mtime。
- `pdf_pages`：普通页表，FTS5 不可用时 LIKE 兜底。
- `pdf_pages_fts`：`USING fts5(text, path UNINDEXED, page UNINDEXED, tokenize='trigram')`，与 `chat_messages_fts` 同一分词模式，不重建任何旧表。
- 页级行由服务层事务性删除/重建（一份文档可能几百页，SQL 触发器无法按页拆分文本）。

**打包**（`package.json > build.extraResources`）：

- 把 `node_modules/pdfjs-dist/legacy/build/pdf.mjs` 与 `pdf.worker.mjs` 复制到 `resources/pdfjs/`，两者都在 `app.asar` 之外。
- 因此 **不需要 asarUnpack**；Electron 打包后 `process.resourcesPath/pdfjs` 是普通文件路径，`import()` 与 worker 读取都不经过 asar。
- `pdf.mjs` 无静态依赖，`pdf.worker.mjs` 自包含；只复制这两个文件即可，不用带整个 `pdfjs-dist` 包（约 9MB 的 `build/` + `legacy/build/` 全量副本可省掉）。

**打包实测**：`pnpm exec electron-builder --dir` exit 0，产物 `release/win-unpacked/resources/pdfjs/` 下确认存在 `pdf.mjs`（1,098,939 字节）与 `pdf.worker.mjs`（2,436,164 字节），两者都在 `app.asar` 之外；用同一份拷贝在 Node 里实测提取 `docs/spike/fixtures/pdf-text-sample.pdf` 得到 90 字符、预览为正确中文。`@napi-rs/canvas` 缺失只会让 pdfjs 打印渲染相关 warning，不影响 `getTextContent()` 文本提取。

**服务级 E2E**：用真实 `Store` + `PdfTextService` 在 Electron 主进程跑临时目录，`search('全文检索')` 命中 `sample.pdf` 第 1 页，`search('墨舟')` 走 1-2 字 LIKE 兜底同样命中；`scan.pdf` 返回 `state: "no_text_layer"`、`scanned: 1`，不产生命中。

## 5. 备选方案（未启用）

如果目标是「渲染并高亮 PDF 页面」，可改用 renderer + `<canvas>` + `pdf.worker.min.mjs`；但那套方案需要 Vite worker 入口、DOM 环境与额外 CSP 调整，且与本任务「全文检索」无关。当前只做文本提取，主进程路线更小、更快、更安全，故不启用。

## 6. 边界与残余风险

- **扫描件**：没有 OCR，只能明确返回 `no_text_layer`，不产生假命中；后续若接 OCR，可复用 `pdf_pages` 入库即可。
- **加密 PDF**：只报 `encrypted`，不尝试破解密码。
- **超大 PDF**：服务层依赖 `listPdfs()` 的 100MB 过滤 + `isOversizedPdf()`，超过上限不进入提取。
- **首次搜索延迟**：`pdf:search` 首次会扫描并索引下载目录，IPC 超时设为 120s；之后按 size+mtime 增量跳过。
- **页码跳转**：复用 Chromium viewer 的 `#page=N` 片段；不同 Chromium 版本对该片段的滚动定位可能有像素级差异，但页面定位语义稳定。
