import { BrowserWindow } from 'electron'
import type { EhallFormSchema, EhallSubmitPayload, EhallSubmitResult, PortalSubmission } from '../../shared/formTypes'
import {
  captchaImageScript,
  clickLoginButtonScript,
  fillCaptchaScript,
  fillLoginScript,
  hasLoginFormScript
} from '../../shared/loginScripts'
import { CaptchaService } from './captcha'
import { CredentialVault } from './credentials'
import { Store } from './database'
import { logInfo, logWarn } from './logger'
import { assertCredentialHost, isAllowedCredentialUrl } from '../security'
import { MozhouError } from './errors'

const FORM_HOST = 'ehall.ahmu.edu.cn'
const RESULT_TIMEOUT_MS = 25_000
const SCHEMA_TIMEOUT_MS = 20_000

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function formSchemaScript(): string {
  return `(function () {
    const clean = function (value) {
      return String(value || '').replace(/\\s+/g, ' ').trim();
    };
    const isVisible = function (el) {
      if (!el || el.disabled) return false;
      if (el.type === 'hidden') return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 1 && rect.height > 1;
    };
    const labelFor = function (el) {
      const row = el.closest('tr');
      if (row) {
        const previous = row.previousElementSibling;
        if (previous) {
          const labels = clean(previous.innerText || previous.textContent).split(/\\s+/).filter(Boolean);
          if (labels.length) {
            const rowControls = Array.from(row.querySelectorAll('input,textarea,select,.infoplus_labelControl'))
              .filter(function (item) {
                if (item === el) return true;
                if (item.type === 'hidden') return false;
                const rect = item.getBoundingClientRect();
                return rect.width > 1 && rect.height > 1;
              });
            const index = rowControls.indexOf(el);
            return labels[Math.min(Math.max(index, 0), labels.length - 1)] || labels[0];
          }
        }
        const cells = Array.from(row.querySelectorAll('th,td'));
        const cell = el.closest('td,th');
        const index = cells.indexOf(cell);
        for (let i = index - 1; i >= 0; i -= 1) {
          const text = clean(cells[i].innerText || cells[i].textContent);
          if (text && text.length <= 100) return text;
        }
        const first = clean((cells[0] || row).innerText || (cells[0] || row).textContent);
        if (first && first.length <= 100) return first;
      }
      if (el.id) {
        const byFor = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (byFor) return clean(byFor.innerText || byFor.textContent);
      }
      return clean(el.getAttribute('aria-label') || el.placeholder || el.title || el.name || el.id);
    };
    const requiredFor = function (el) {
      if (el.required || el.getAttribute('aria-required') === 'true') return true;
      const row = el.closest('tr');
      const rowText = row ? clean(row.innerText || row.textContent) : '';
      const cls = String(el.className || '');
      return /[＊*]/.test(rowText) || /required|notnull|must/i.test(cls);
    };
    const optionLabel = function (el) {
      if (el.id) {
        const byFor = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (byFor) return clean(byFor.innerText || byFor.textContent);
      }
      const parent = el.closest('label');
      if (parent) return clean(parent.innerText || parent.textContent);
      const next = el.nextSibling;
      if (next && next.nodeType === 3) return clean(next.nodeValue);
      return clean(el.value);
    };

    const controls = Array.from(document.querySelectorAll('input,textarea,select')).filter(isVisible);
    const fields = [];
    const seen = new Set();
    for (const el of controls) {
      const name = String(el.name || el.id || '').trim();
      if (!name) continue;
      const tag = el.tagName.toLowerCase();
      const type = String(el.type || '').toLowerCase();
      if (type === 'button' || type === 'submit' || type === 'reset') continue;

      if (type === 'radio') {
        if (seen.has(name)) continue;
        seen.add(name);
        const group = controls.filter(function (item) { return item.type === 'radio' && item.name === name; });
        fields.push({
          key: name,
          label: labelFor(el),
          kind: 'radio',
          required: requiredFor(el),
          options: group.map(function (item) { return { label: optionLabel(item), value: String(item.value) }; })
        });
        continue;
      }

      if (type === 'checkbox') {
        if (seen.has(name)) continue;
        seen.add(name);
        const group = controls.filter(function (item) { return item.type === 'checkbox' && item.name === name; });
        fields.push({
          key: name,
          label: labelFor(el),
          kind: 'checkbox',
          required: requiredFor(el),
          options: group.map(function (item) { return { label: optionLabel(item), value: String(item.value) }; })
        });
        continue;
      }

      if (tag === 'select') {
        if (seen.has(name)) continue;
        seen.add(name);
        const selectOptions = Array.from(el.options || []).map(function (option) {
          return { label: clean(option.textContent), value: String(option.value) };
        }).filter(function (option) { return option.value !== ''; });
        fields.push({
          key: name,
          label: labelFor(el),
          kind: selectOptions.length ? 'select' : 'text',
          required: requiredFor(el),
          options: selectOptions
        });
        continue;
      }

      if (type === 'file') {
        let key = name;
        if (seen.has(key)) {
          let suffix = 2;
          while (seen.has(key + '::' + suffix)) suffix += 1;
          key = key + '::' + suffix;
        }
        seen.add(key);
        fields.push({
          key,
          label: labelFor(el),
          kind: 'file',
          required: requiredFor(el),
          accept: String(el.accept || '')
        });
        continue;
      }

      if (seen.has(name)) continue;
      seen.add(name);
      let kind = 'text';
      if (tag === 'textarea') kind = 'textarea';
      else if (type === 'date') kind = 'date';
      else if (type === 'number') kind = 'number';
      else if (type === 'password') kind = 'text';
      fields.push({
        key: name,
        label: labelFor(el),
        kind,
        required: requiredFor(el),
        placeholder: clean(el.placeholder || '')
      });
    }

    const buttons = Array.from(document.querySelectorAll('a.command_button_content, button, input[type="button"], input[type="submit"]'));
    const submit = buttons.find(function (node) {
      const text = clean((node.innerText || node.value || node.textContent)).toLowerCase();
      return text.indexOf('提交') >= 0 || text.indexOf('submit') >= 0;
    });
    return {
      title: clean(document.title || document.querySelector('h1')?.innerText || ''),
      formUrl: location.href,
      fields,
      submitLabel: submit ? clean((submit.innerText || submit.value || submit.textContent)) : '提交'
    };
  })()`
}

function fillFormScript(values: Record<string, string | string[]>, files: EhallSubmitPayload['files']): string {
  return `(function (values, files) {
    const setNative = function (el, value) {
      const proto = el.tagName.toLowerCase() === 'textarea' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, String(value));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('blur', { bubbles: true }));
    };
    const pick = function (key) {
      const parts = String(key).split('::');
      const name = parts[0];
      const index = Math.max(0, (Number(parts[1]) || 1) - 1);
      const list = Array.from(document.querySelectorAll('[name="' + CSS.escape(name) + '"]')).filter(function (el) {
        if (el.disabled) return false;
        if (String(el.type || '').toLowerCase() !== 'file') return true;
        const rect = el.getBoundingClientRect();
        return rect.width > 1 && rect.height > 1;
      });
      return list[index] || list[0] || null;
    };
    const errors = [];
    for (const [key, raw] of Object.entries(values)) {
      const el = pick(key);
      if (!el) continue;
      const type = String(el.type || '').toLowerCase();
      if (type === 'radio') {
        const desired = Array.isArray(raw) ? raw[0] : raw;
        const radios = Array.from(document.querySelectorAll('input[type="radio"][name="' + CSS.escape(el.name || '') + '"]'));
        const target = radios.find(function (item) { return String(item.value) === String(desired); });
        if (target && !target.checked) target.click();
      } else if (type === 'checkbox') {
        const desired = Array.isArray(raw) ? raw : [raw];
        const boxes = Array.from(document.querySelectorAll('input[type="checkbox"][name="' + CSS.escape(el.name || '') + '"]'));
        for (const box of boxes) {
          const should = desired.indexOf(String(box.value)) >= 0;
          if (should !== box.checked) box.click();
        }
      } else if (el.tagName.toLowerCase() === 'select') {
        el.value = String(Array.isArray(raw) ? raw[0] : raw);
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (type !== 'file') {
        setNative(el, raw);
      }
    }

    const fileEntries = Object.entries(files || {});
    for (const [key, list] of fileEntries) {
      const input = pick(key);
      if (!input || String(input.type).toLowerCase() !== 'file' || !Array.isArray(list) || !list.length) continue;
      try {
        const transfer = new DataTransfer();
        for (const item of list) {
          const binary = atob(item.base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
          transfer.items.add(new File([bytes], item.name, { type: item.mime || 'application/octet-stream' }));
        }
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (error) {
        errors.push('附件 ' + key + ' 注入失败');
      }
    }
    return { ok: errors.length === 0, errors };
  })(${JSON.stringify(values)}, ${JSON.stringify(files)})`
}

function clickSubmitScript(): string {
  return `(function () {
    const clean = function (value) { return String(value || '').replace(/\\s+/g, '').toLowerCase(); };
    const nodes = Array.from(document.querySelectorAll('a.command_button_content, button, input[type="button"], input[type="submit"]'));
    const hit = nodes.find(function (node) {
      const text = clean(node.innerText || node.value || node.textContent);
      return text === '提交' || text.indexOf('提交') >= 0 || text.indexOf('submit') >= 0;
    });
    if (!hit) return { ok: false, message: '没有找到提交按钮' };
    hit.click();
    return { ok: true, label: hit.innerText || hit.value || '提交' };
  })()`
}

function readResultScript(): string {
  return `(function () {
    return {
      title: document.title || '',
      url: location.href,
      text: (document.body && document.body.innerText || '').slice(0, 16000),
      hasLogin: Boolean(document.querySelector('input[type="password"]'))
    };
  })()`
}

function hasFormScript(): string {
  return `(function () {
    return Boolean(document.querySelector('#renderForm, .infoplus_control, input[name^="field"]'));
  })()`
}

export class EhallFormService {
  private window: BrowserWindow | null = null
  private loadedServiceId: string | null = null
  private loadedUrl: string | null = null
  private currentSchema: EhallFormSchema | null = null
  private busy = false

  constructor(
    private readonly store: Store,
    private readonly vault: CredentialVault,
    private readonly captcha: CaptchaService
  ) {}

  async getSchema(serviceId: string, applyUrl: string): Promise<EhallFormSchema> {
    if (this.busy) throw new MozhouError('SUBMIT_FAILED', '上一笔表单任务仍在处理，请稍候')
    this.busy = true
    try {
      const win = await this.ensureWindow()
      await this.loadForm(win, serviceId, applyUrl)
      const raw = await win.webContents.executeJavaScript(formSchemaScript(), true) as {
        title?: string
        formUrl?: string
        fields?: EhallFormSchema['fields']
        submitLabel?: string
      }
      if (!raw || !Array.isArray(raw.fields) || !raw.fields.length) {
        throw new MozhouError('FORM_SCHEMA_FAILED', '没有识别到可填写的表单字段')
      }
      const schema: EhallFormSchema = {
        serviceId,
        title: raw.title || '',
        formUrl: raw.formUrl || applyUrl,
        fields: raw.fields,
        submitLabel: raw.submitLabel || '提交',
        loadedAt: new Date().toISOString()
      }
      this.currentSchema = schema
      logInfo('ehall-form', '表单已解析', { serviceId, fields: schema.fields.length })
      return schema
    } catch (error) {
      if (error instanceof MozhouError) throw error
      throw new MozhouError('FORM_SCHEMA_FAILED', error instanceof Error ? error.message : String(error))
    } finally {
      this.busy = false
    }
  }

  async submit(payload: EhallSubmitPayload): Promise<EhallSubmitResult> {
    if (this.busy) throw new MozhouError('SUBMIT_FAILED', '上一笔表单任务仍在处理，请稍候')
    this.busy = true
    const record = this.store.createPortalSubmission(payload.serviceId, payload.serviceTitle)
    try {
      if (!this.currentSchema || this.currentSchema.serviceId !== payload.serviceId) {
        await this.loadForm(await this.ensureWindow(), payload.serviceId, payload.formUrl)
      }
      const win = await this.ensureWindow()
      const fill = await win.webContents.executeJavaScript(fillFormScript(payload.values, payload.files), true) as {
        ok?: boolean
        errors?: string[]
      }
      if (!fill || fill.ok === false) {
        throw new MozhouError('VALIDATION_FAILED', (fill?.errors && fill.errors[0]) || '表单填写失败')
      }
      const clicked = await win.webContents.executeJavaScript(clickSubmitScript(), true) as { ok?: boolean; message?: string; label?: string }
      if (!clicked?.ok) throw new MozhouError('SUBMIT_FAILED', clicked?.message || '没有找到提交按钮')

      const started = Date.now()
      let last: { title?: string; url?: string; text?: string; hasLogin?: boolean } = {}
      while (Date.now() - started < RESULT_TIMEOUT_MS) {
        await wait(400)
        last = await win.webContents.executeJavaScript(readResultScript(), true) as typeof last
        if (last.hasLogin) {
          throw new MozhouError('AUTH_REQUIRED', '统一身份认证已失效，请到设置重新登录')
        }
        const text = String(last.text || '')
        if (/提交成功|申请已提交|已提交|提交完成|操作成功|受理成功/.test(text)) {
          const receipt = text.match(/(?:流水号|申请编号|受理编号|业务编号)[：:]\s*([A-Za-z0-9\-_]+)/)?.[1]
          const result: EhallSubmitResult = {
            ok: true,
            message: '已提交到学校办事大厅',
            receiptId: receipt,
            submittedAt: new Date().toISOString(),
            status: 'success'
          }
          this.store.updatePortalSubmission(record.id, 'success', result.message, receipt)
          this.loadedServiceId = null
          this.loadedUrl = null
          this.currentSchema = null
          logInfo('ehall-form', '表单提交成功', { serviceId: payload.serviceId, receipt: Boolean(receipt) })
          return result
        }
        if (/校验失败|提交失败|请填写|不能为空|必填项|保存失败/.test(text)) {
          const message = text.split(/\r?\n/).map((line) => line.trim()).find((line) => /校验失败|提交失败|请填写|不能为空|必填项|保存失败/.test(line)) || '学校表单校验未通过'
          throw new MozhouError('VALIDATION_FAILED', message)
        }
      }

      const unknown: EhallSubmitResult = {
        ok: false,
        message: '提交结果未确认，请到办事大厅查看',
        submittedAt: new Date().toISOString(),
        status: 'unknown'
      }
      this.store.updatePortalSubmission(record.id, 'unknown', unknown.message)
      logWarn('ehall-form', '表单提交结果未知', { serviceId: payload.serviceId, url: last?.url })
      return unknown
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.store.updatePortalSubmission(record.id, 'failed', message)
      if (error instanceof MozhouError) throw error
      throw new MozhouError('SUBMIT_FAILED', message)
    } finally {
      this.busy = false
    }
  }

  getSubmissions(): PortalSubmission[] {
    return this.store.listPortalSubmissions()
  }

  dispose(): void {
    if (this.window && !this.window.isDestroyed()) this.window.destroy()
    this.window = null
    this.loadedServiceId = null
    this.loadedUrl = null
    this.currentSchema = null
  }

  private async ensureWindow(): Promise<BrowserWindow> {
    if (this.window && !this.window.isDestroyed()) return this.window
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 960,
      skipTaskbar: true,
      backgroundColor: '#ffffff',
      webPreferences: {
        partition: 'persist:mozhou',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false
      }
    })
    win.setMenuBarVisibility(false)
    win.webContents.setAudioMuted(true)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const guardNavigation = (event: Electron.Event, url: string): void => {
      if (isAllowedCredentialUrl(url)) return
      event.preventDefault()
      logWarn('security', '已拦截办事大厅窗口越权跳转', { url })
    }
    win.webContents.on('will-navigate', guardNavigation)
    win.webContents.on('will-redirect', guardNavigation)
    this.window = win
    return win
  }

  private async loadForm(win: BrowserWindow, serviceId: string, applyUrl: string): Promise<void> {
    if (this.loadedServiceId === serviceId && this.loadedUrl && win.webContents.getURL() === this.loadedUrl) {
      if (await win.webContents.executeJavaScript(hasFormScript(), true)) return
    }
    await this.loadUrl(win, applyUrl)
    if (await win.webContents.executeJavaScript(hasLoginFormScript(), true)) {
      await this.login(win)
      await this.loadUrl(win, applyUrl)
    }
    const found = await this.waitFor(win, hasFormScript(), SCHEMA_TIMEOUT_MS)
    if (!found) {
      const current = await win.webContents.executeJavaScript(readResultScript(), true) as { url?: string; title?: string }
      throw new MozhouError('FORM_SCHEMA_FAILED', '学校表单没有加载出来', `${current?.title || ''} ${current?.url || ''}`.trim())
    }
    this.loadedServiceId = serviceId
    this.loadedUrl = win.webContents.getURL()
  }

  private async loadUrl(win: BrowserWindow, url: string): Promise<void> {
    try {
      await win.loadURL(url)
    } catch (error) {
      if (!String(error).includes('ERR_ABORTED')) {
        throw new MozhouError('SUBMIT_FAILED', `无法加载学校表单：${error instanceof Error ? error.message : String(error)}`)
      }
    }
    await wait(700)
  }

  private async login(win: BrowserWindow): Promise<void> {
    const credential = this.vault.get('ahmu')
    if (!credential) throw new MozhouError('AUTH_REQUIRED', '没有保存统一身份认证凭据，请到设置里保存')
    const currentUrl = win.webContents.getURL()
    try {
      assertCredentialHost(currentUrl)
    } catch (error) {
      logWarn('security', '办事大厅登录页主机不匹配，拒绝填写凭据', { url: currentUrl })
      throw new MozhouError('AUTH_REQUIRED', '办事大厅登录页不是学校域名，已拒绝自动填写，请手动登录')
    }
    const filled = await win.webContents.executeJavaScript(fillLoginScript(credential.username, credential.password), true)
    if (!filled) throw new MozhouError('AUTH_REQUIRED', '没有找到统一身份认证登录框')
    const image = await win.webContents.executeJavaScript(captchaImageScript(), true) as string | null
    if (image) {
      const solved = await this.captcha.solve(image)
      if (solved.ok && solved.text) {
        await win.webContents.executeJavaScript(fillCaptchaScript(solved.text), true)
      }
    }
    await win.webContents.executeJavaScript(clickLoginButtonScript(), true)
    await wait(1_800)
    if (await win.webContents.executeJavaScript(hasLoginFormScript(), true)) {
      throw new MozhouError('AUTH_REQUIRED', '统一身份认证登录失败，请到设置检查账号或验证码')
    }
  }

  private async waitFor(win: BrowserWindow, expression: string, timeoutMs: number): Promise<boolean> {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      if (await win.webContents.executeJavaScript(expression, true)) return true
      await wait(350)
    }
    return false
  }
}
