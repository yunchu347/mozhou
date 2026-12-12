import { useState } from 'react'
import type { AppSettings, BootstrapPayload, CredentialStatus } from '../../shared/types'
import { AppIcon } from '../icons'

export function Onboarding({
  bootstrap,
  onSaveCredential,
  onUpdateSettings,
  onDone
}: {
  bootstrap: BootstrapPayload
  onSaveCredential: (host: string, username: string, password: string) => Promise<CredentialStatus>
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
  onDone: () => void
}) {
  const [step, setStep] = useState(0)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [campusUser, setCampusUser] = useState('')
  const [campusPassword, setCampusPassword] = useState('')
  const [launchAtLogin, setLaunchAtLogin] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const finish = async () => {
    setBusy(true)
    try {
      await onUpdateSettings({ onboardingDone: true, launchAtLogin })
      onDone()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const saveSchool = async () => {
    if (!username.trim() || !password) {
      setStep(2)
      return
    }
    setBusy(true)
    try {
      await onSaveCredential('ahmu', username.trim(), password)
      setMessage('学校账号已加密保存')
      setStep(2)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const saveCampus = async () => {
    // The campus account is optional; only enter the busy path when the user
    // actually typed something, so "完成设置" with empty fields always finishes.
    if (!campusUser.trim() || !campusPassword) {
      setBusy(true)
      setMessage('')
      try {
        await finish()
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error))
        setBusy(false)
      }
      return
    }
    setBusy(true)
    try {
      await onSaveCredential('campus', campusUser.trim(), campusPassword)
      await finish()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
      setBusy(false)
    }
  }

  return (
    <div className="onboarding">
      <div className="onboarding-card">
        <div className="onboarding-brand">
          <div className="brand-mark" aria-hidden="true" />
          <div>
            <div className="onboarding-eyebrow">MOZHOU · AHMU</div>
            <div className="onboarding-title">欢迎使用墨舟</div>
          </div>
        </div>
        <div className="onboarding-steps">
          {[0, 1, 2].map((item) => <span key={item} className={item <= step ? 'active' : ''} />)}
        </div>

        {step === 0 ? (
          <div className="onboarding-body">
            <h2>把校园事务收进一个窗口</h2>
            <p>信息门户、办事大厅、LMS、知网和校园网都在应用内打开，不跳出浏览器。账号密码只保存到 Windows 加密库。</p>
            <div className="onboarding-points">
              <span><AppIcon name="lock" /> DPAPI 加密</span>
              <span><AppIcon name="cloud" /> 校园网守护</span>
              <span><AppIcon name="book" /> LMS 同步</span>
            </div>
            <button className="btn btn-jade onboarding-next" onClick={() => setStep(1)}>开始设置 <AppIcon name="chevron-right" /></button>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="onboarding-body">
            <h2>登录学校统一身份认证</h2>
            <p>用于信息门户、办事大厅、LMS、知网和 WebVPN。密码不写入日志、数据库或记忆库。</p>
            <label className="form-row"><span className="form-label">学号 / 账号</span><input className="input" value={username} onChange={(event) => setUsername(event.target.value)} placeholder={bootstrap.credential.saved ? bootstrap.credential.username : '请输入学号'} /></label>
            <label className="form-row"><span className="form-label">密码</span><input className="input" type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="请输入统一身份认证密码" /></label>
            {message ? <div className="notice">{message}</div> : null}
            <div className="onboarding-actions">
              <button className="btn btn-ghost" onClick={() => setStep(2)}>稍后再说</button>
              <button className="btn btn-jade" disabled={busy} onClick={() => void saveSchool()}>{busy ? '保存中…' : '保存并继续'}</button>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="onboarding-body">
            <h2>连接校园网（可选）</h2>
            <p>填写 Dr.COM 账号后，断线 15 秒会自动重登。没有账号也可以先进入工作台。</p>
            <label className="form-row"><span className="form-label">校园网账号</span><input className="input" value={campusUser} onChange={(event) => setCampusUser(event.target.value)} placeholder="校园网账号" /></label>
            <label className="form-row"><span className="form-label">密码</span><input className="input" type="password" value={campusPassword} onChange={(event) => setCampusPassword(event.target.value)} placeholder="校园网密码" /></label>
            <label className="switch-row">
              <span><strong>登录 Windows 后自动启动墨舟</strong><small>关闭窗口后驻留托盘，消息同步和校园网守护继续运行</small></span>
              <input type="checkbox" checked={launchAtLogin} onChange={(event) => setLaunchAtLogin(event.target.checked)} />
            </label>
            {message ? <div className="notice">{message}</div> : null}
            <div className="onboarding-actions">
              <button className="btn btn-ghost" disabled={busy} onClick={() => void finish()}>跳过</button>
              <button className="btn btn-jade" disabled={busy} onClick={() => void saveCampus()}>{busy ? '保存中…' : '完成设置'}</button>
            </div>
          </div>
        ) : null}

        <div className="onboarding-foot">之后可以在「设置」里随时修改这些选项。</div>
      </div>
    </div>
  )
}
