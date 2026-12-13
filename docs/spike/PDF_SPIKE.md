# PDF 应用内阅读 · Electron 内置 Chromium PDF Viewer Spike

> 结论先行：**Electron 45.6.2 自带 Chromium 156 的 PDF viewer 可用**，无需新增 `pdfjs-dist` 依赖。路线确定为「`BrowserWindow` + `webPreferences.plugins: true` 直接 `loadURL(file://…pdf)`，由内置 `mhjfbmdgcfjbbpaeojofohoefgiehjai` 扩展渲染」。

## 1. 环境

| 项 | 值 |
| --- | --- |
| Electron | `45.6.2`（`node_modules/electron/package.json`） |
| Chromium | `156.0.8078.129`（spike 运行时 `process.versions.chrome`） |
| Node | `24.23.0` |
| 平台 | Windows（YUNCHU/win） |

## 2. 实测方法

探针脚本 `scripts/spike-pdf-viewer.cjs`：生成一份最小合法 PDF（单页、无外链资源），用
`new BrowserWindow({ show:false, webPreferences:{ plugins:true, contextIsolation:true, nodeIntegration:false, sandbox:true } })`
打开 `file:///…/spike.pdf`，等待 4 秒后探测：

- 顶层文档 `document.contentType`；
- `navigator.plugins` 是否存在 PDF 插件；
- `webContents.mainFrame.frames` 是否出现内置 viewer 的 `chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html` 帧。

运行（必须先清 `ELECTRON_RUN_AS_NODE`，否则 `require('electron')` 退化成 Node 模块路径）：

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
.\node_modules\electron\dist\electron.exe scripts\spike-pdf-viewer.cjs
```

## 3. 证据（实测输出）

```json
SPIKE_RESULT {
  "electron": "45.6.2",
  "chrome": "156.0.8078.129",
  "pluginsEnabled": true,
  "top": {
    "url": "file:///C:/Users/chuyu/AppData/Local/Temp/mozhou-pdf-spike-Md6EfV/spike.pdf",
    "contentType": "application/pdf",
    "hasPdfEmbed": false,
    "plugins": 5,
    "pdfPlugin": true
  },
  "frames": [
    { "bodyLen": 223, "embedType": null, "hasPdfEmbed": false,
      "url": "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html" }
  ],
  "rendersPdf": true,
  "error": null
}
```

二次探测（进入 viewer 帧）：

```json
VERDICT { "viewerFrame": true, "detail": { "bodyChildren": 3, "bodyHTMLlen": 223 } }
```

判定依据：

1. `contentType === 'application/pdf'` —— Chromium 把该 file:// 资源识别为 PDF。
2. `pdfPlugin === true`、`navigator.plugins.length === 5` —— PDF 插件已注册。
3. 主文档下挂载了 `chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html` 帧 —— 这正是 Chrome 内置 PDF viewer 扩展（`mhjfbmdgcfjbbpaeojofohoefgiehjai`）的固定 ID，说明内置 viewer 接管了渲染。
4. 该 viewer 帧内的 `embed#plugin` 位于 **closed shadow root**，外部 `querySelector` 查不到（`hasShadowEmbed:false` 属预期，不代表失败）；帧本身存在 + contentType=pdf + 插件存在，三者已构成充分证据。

> 注意：`webPreferences.plugins` 默认在 Electron 中为 **false**，必须显式置 `true`，否则内置 PDF viewer 不会挂载，会退化成空白页或下载提示。这是本次路线唯一的关键开关。

## 4. 最终路线（已定）

**采用 Electron 内置 Chromium PDF viewer。** 不引入 `pdfjs-dist`。

- 打开方式：独立 `BrowserWindow`（`pdfWindow.ts`）→ `webPreferences.plugins = true` → `loadURL('file://' + encodePath(pdf))`。
- 安全配置（详见 `src/main/services/pdf.ts` 与 `scripts/check-pdf.mjs`）：
  - `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、不注入 preload；
  - `setWindowOpenHandler(() => ({ action:'deny' }))` 禁止新窗口；
  - `will-navigate` / `will-redirect` 白名单：仅允许 `file://` 且指向当前已授权的单个 PDF 路径，其他一律 `preventDefault`；
  - `will-attach-webview` 一律拒绝；禁用 `webSecurity` 保持默认开启。
- 渲染进程 `PdfReaderPage.tsx` 只负责：列出下载目录内可读 `.pdf`、点击调用 `pdf:open` 让主进程弹独立阅读窗；空态 / 错误态显式提示。

## 5. 备选方案（仅在真机内置 viewer 不可用时启用）

若某台机器/某发行版内置 viewer 反常失效（例如企业策略禁用 plugins 扩展），回退 **`pdfjs-dist`**：

- 依赖：`pnpm add pdfjs-dist`（纯前端渲染，无 native 依赖，不进 `asarUnpack`）。
- worker：使用 `pdfjs-dist/build/pdf.worker.min.mjs`，以 `new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url)` + Vite `worker` 方式加载；electron-vite 打包时 worker 作为独立 chunk 输出到 `out/renderer/assets`。
- 渲染：`PdfReaderPage` 内用 `<canvas>` + `getDocument({ data })` 单页/连续页渲染，主进程 `pdf:read` 返回 base64 或主进程侧转 `Buffer` 经 IPC（structured clone 支持 `Uint8Array`）。
- 安全不变：仍只在主进程做「仅 `.pdf` + 限定目录 + 100MB + 拒绝 `..`」的路径校验后才把字节交给渲染层。
- 该方案当前**不启用**，只作为 spike 失败时的兜底记录；本仓库未装 `pdfjs-dist`。
