import { useEffect, useRef, useState } from 'react'
import type { CaptchaResult, WebTarget } from '../../shared/types'
import { AppIcon } from '../icons'

type WebviewElement = HTMLElement & {
  goBack?: () => void
  goForward?: () => void
  reload?: () => void
  executeJavaScript?: (code: string) => Promise<unknown>
  getURL?: () => string
  canGoBack?: () => boolean
  canGoForward?: () => boolean
}

type LoadError = { code: number; description: string; url: string }

function fillLoginScript(username: string, password: string): string {
  return `(function (username, password) {
    const inputs = Array.from(document.querySelectorAll('input'));
    const user = inputs.find(function (input) {
      const hint = ((input.name || '') + ' ' + (input.id || '') + ' ' + (input.placeholder || '') + ' ' + (input.autocomplete || '')).toLowerCase();
      return input.type !== 'password' && /user|account|login|学号|工号|账号/.test(hint);
    });
    const pass = inputs.find(function (input) { return input.type === 'password'; });
    if (!user || !pass) return false;
    const setValue = function (input, value) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    setValue(user, username);
    setValue(pass, password);
    return true;
  })(${JSON.stringify(username)}, ${JSON.stringify(password)})`
}

function hasLoginFormScript(): string {
  return `(function () {
    return Boolean(document.querySelector('input[type="password"]'));
  })()`
}

function clickLoginButtonScript(): string {
  return `(function () {
    const nodes = Array.from(document.querySelectorAll('button, input[type="button"], input[type="submit"], a'));
    const hit = nodes.find(function (node) {
      const text = ((node.textContent || '') + ' ' + (node.value || '')).replace(/\\s+/g, '');
      return text === '登录' || text === '立即登录' || text.indexOf('登录') === 0;
    });
    if (!hit) return false;
    hit.click();
    return true;
  })()`
}

function captchaImageScript(): string {
  return `(function () {
    const hintOf = function (el) {
      return ((el.id || '') + ' ' + (el.className || '') + ' ' + (el.getAttribute('alt') || '') + ' ' + (el.getAttribute('src') || '')).toLowerCase();
    };
    const images = Array.from(document.images || []);
    const image = images.find(function (img) { return /captcha|verify|验证码|checkcode|code/.test(hintOf(img)); });
    if (image) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth || image.width;
        canvas.height = image.naturalHeight || image.height;
        canvas.getContext('2d').drawImage(image, 0, 0);
        return canvas.toDataURL('image/png').split(',')[1];
      } catch (error) { return null; }
    }
    const canvases = Array.from(document.querySelectorAll('canvas'));
    const canvas = canvases.find(function (item) { return /captcha|verify|验证码|checkcode|code/.test(hintOf(item)); });
    if (canvas) return canvas.toDataURL('image/png').split(',')[1];
    return null;
  })()`
}

function fillCaptchaScript(text: string): string {
  return `(function (text) {
    const inputs = Array.from(document.querySelectorAll('input'));
    const input = inputs.find(function (item) {
      const hint = ((item.name || '') + ' ' + (item.id || '') + ' ' + (item.placeholder || '')).toLowerCase();
      return /captcha|verify|验证码|checkcode|code/.test(hint);
    });
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })(${JSON.stringify(text)})`
}

function clickTileScript(tileName: string): string {
  return `(function () {
    const wanted = ${JSON.stringify(tileName)};
    const compact = wanted.replace(/平台|系统|服务/g, '');
    const nodes = Array.from(document.querySelectorAll('a, button, [role="button"]'));
    const hit = nodes.find(function (node) {
      const text = ((node.textContent || '') + ' ' + (node.getAttribute('title') || '')).replace(/\\s+/g, '');
      return text.indexOf(wanted) >= 0 || (compact.length > 1 && text.indexOf(compact) >= 0);
    });
    if (hit) { hit.click(); return true; }
    return false;
  })()`
}

async function recognizeCaptcha(web: WebviewElement): Promise<CaptchaResult> {
  const imageBase64 = await web.executeJavaScript?.(captchaImageScript()) as string | null
  if (!imageBase64) return { ok: false, message: '没有找到验证码图片，请手动输入' }
  return window.mozhou.solveCaptcha(imageBase64)
}

export function WebWorkspace({
  target,
  autoLogin,
  onBack
}: {
  target: WebTarget
  autoLogin: boolean
  onBack: () => void
}) {
  const ref = useRef<WebviewElement | null>(null)
  const autoLoginTried = useRef(false)
  const [loading, setLoading] = useState(true)
  const [tileMiss, setTileMiss] = useState(false)
  const [captchaMsg, setCaptchaMsg] = useState('')
  const [captchaFailures, setCaptchaFailures] = useState(0)
  const [loadError, setLoadError] = useState<LoadError | null>(null)

  useEffect(() => {
    const web = ref.current
    if (!web) return
    const onStart = () => {
      setLoading(true)
      setLoadError(null)
    }
    const onStop = () => setLoading(false)
    const onFinish = () => {
      setLoading(false)
      const execute = web.executeJavaScript?.bind(web)
      if (!execute) return
      const currentUrl = web.getURL?.() ?? target.url
      void (async () => {
        if (!autoLogin) return
        const result = await window.mozhou.autofillCredential()
        if (!result.filled) {
          if (result.reason.includes('拒绝')) setCaptchaMsg(result.reason)
          return
        }
        if (autoLoginTried.current) return
        autoLoginTried.current = true
        setCaptchaMsg('已填充登录表单，正在识别验证码…')
        const captcha = await recognizeCaptcha(web).catch((error) => ({
          ok: false,
          message: error instanceof Error ? error.message : String(error)
        })) as CaptchaResult
        if (captcha.ok && captcha.text) {
          await execute(fillCaptchaScript(captcha.text))
          await execute(clickLoginButtonScript())
          setCaptchaMsg('已自动填入验证码并提交')
        } else {
          setCaptchaFailures((value) => value + 1)
          setCaptchaMsg(captcha.message)
        }
      })().catch(() => undefined)

      if (target.tileName && !/authserver|\/cas\/|login/i.test(currentUrl)) {
        let attempts = 0
        const tryTile = () => {
          attempts += 1
          void execute(clickTileScript(target.tileName as string)).then((ok) => {
            if (ok) {
              setTileMiss(false)
              return
            }
            if (attempts < 8) window.setTimeout(tryTile, 900)
            else setTileMiss(true)
          }).catch(() => {
            if (attempts < 8) window.setTimeout(tryTile, 900)
            else setTileMiss(true)
          })
        }
        window.setTimeout(tryTile, 600)
      }
    }
    const onFail = (event: Event) => {
      const detail = event as Event & { errorCode?: number; errorDescription?: string; validatedURL?: string; isMainFrame?: boolean }
      if (detail.isMainFrame === false) return
      setLoading(false)
      setLoadError({
        code: detail.errorCode ?? -1,
        description: detail.errorDescription ?? '页面加载失败',
        url: detail.validatedURL ?? target.url
      })
    }
    web.addEventListener('did-start-loading', onStart)
    web.addEventListener('did-stop-loading', onStop)
    web.addEventListener('dom-ready', onFinish)
    web.addEventListener('did-finish-load', onFinish)
    web.addEventListener('did-fail-load', onFail as EventListener)
    setCaptchaFailures(0)
    setLoadError(null)
    autoLoginTried.current = false
    return () => {
      web.removeEventListener('did-start-loading', onStart)
      web.removeEventListener('did-stop-loading', onStop)
      web.removeEventListener('dom-ready', onFinish)
      web.removeEventListener('did-finish-load', onFinish)
      web.removeEventListener('did-fail-load', onFail as EventListener)
    }
  }, [target, autoLogin])

  const runManualCaptcha = () => {
    const web = ref.current
    if (!web?.executeJavaScript) {
      setCaptchaMsg('当前页面不支持识别')
      return
    }
    if (captchaFailures >= 3) {
      setCaptchaMsg('已连续 3 次识别失败，请手动输入验证码')
      return
    }
    setCaptchaMsg('识别中…')
    void (async () => {
      try {
        const result = await recognizeCaptcha(web)
        if (result.ok && result.text) {
          await web.executeJavaScript?.(fillCaptchaScript(result.text))
          setCaptchaFailures(0)
          setCaptchaMsg(`已识别：${result.text}`)
        } else {
          setCaptchaFailures((value) => value + 1)
          setCaptchaMsg(`${result.message}（第 ${captchaFailures + 1}/3 次）`)
        }
      } catch (error) {
        setCaptchaFailures((value) => value + 1)
        setCaptchaMsg(error instanceof Error ? error.message : String(error))
      }
    })()
  }

  return (
    <div className="web-shell">
      <div className="web-toolbar">
        <button className="icon-btn" onClick={onBack} aria-label="返回"><AppIcon name="chevron-left" /></button>
        <button className="icon-btn" onClick={() => ref.current?.goBack?.()} aria-label="后退"><AppIcon name="chevron-left" /></button>
        <button className="icon-btn" onClick={() => ref.current?.goForward?.()} aria-label="前进"><AppIcon name="chevron-right" /></button>
        <button className="icon-btn" onClick={() => ref.current?.reload?.()} aria-label="刷新"><AppIcon name="arrow-clockwise" /></button>
        <div className="web-title">
          {target.title} {tileMiss ? <span className="pill gold" style={{ marginLeft: 8 }}>未找到入口，已停在门户首页</span> : null}
          {captchaMsg ? <span className="pill jade" style={{ marginLeft: 8 }}>{captchaMsg}</span> : null}
        </div>
        <button className="btn btn-mini btn-ghost" onClick={runManualCaptcha}>识别验证码</button>
        {loading ? <span className="pill gold">载入中…</span> : <span className="pill jade">应用内</span>}
      </div>
      <div className="web-body">
        <webview ref={ref as never} className="web-view" src={target.url} partition="persist:mozhou" allowpopups webpreferences="contextIsolation=yes, nodeIntegration=no" />
        {loadError ? (
          <div className="web-error-overlay">
            <div className="web-error-card">
              <div className="web-error-code">HTTP / NET {loadError.code}</div>
              <h2>页面没有加载出来</h2>
              <p>{loadError.description}</p>
              <code>{loadError.url}</code>
              <div className="web-error-actions">
                <button className="btn btn-jade" onClick={() => ref.current?.reload?.()}>重新加载</button>
                {target.fallbackUrl ? (
                  <button className="btn btn-ghost" onClick={() => {
                    setLoadError(null)
                    void ref.current?.executeJavaScript?.(`location.href=${JSON.stringify(target.fallbackUrl)}`)
                  }}>使用备用入口</button>
                ) : null}
                <button className="btn btn-ghost" onClick={onBack}>返回工作台</button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
