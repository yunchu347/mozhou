import type { BootstrapPayload, CampusStatus } from '../../shared/types'
import { AppIcon } from '../icons'
import { DawnState } from '../components/DawnState'

export function CampusPage({
  bootstrap,
  onReconnect,
  reconnecting
}: {
  bootstrap: BootstrapPayload
  onReconnect: () => void
  reconnecting: boolean
}) {
  const status: CampusStatus = bootstrap.campus
  const autoLogin = bootstrap.settings.autoLogin === true
  return (
    <>
      <div className="page-header">
        <div>
          <div className="eyebrow">CAMPUS NETWORK</div>
          <h1 className="page-title">校园网</h1>
          <div className="page-subtitle">
            墨舟每 5 秒探测一次网络状态{autoLogin ? '，连续掉线 15 秒后自动重登' : '，自动重登已关闭，仅在掉线后提示'}。账号密码保存于 Windows 加密库，不写日志和数据库。
          </div>
        </div>
        <div className="header-actions">
          <span className={`pill ${status.online ? 'jade' : 'crimson'}`}>{status.online ? '在线' : '当前离线'}</span>
          <button className="btn btn-jade" onClick={() => void onReconnect()} disabled={reconnecting}>
            <AppIcon name="sync" /> {reconnecting ? '重连中…' : '立即重连'}
          </button>
        </div>
      </div>

      <div className="dashboard-grid">
        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">连接状态</div>
              <div className="card-note">Dr.COM EPortal · 安医大校园网</div>
            </div>
          </div>
          <div className="big-status">
            <div className={`status-orb ${status.online ? 'online' : 'offline'}`}>
              <AppIcon name="cloud" />
            </div>
            <div>
              <div className="stat-value" style={{ fontSize: 26 }}>{status.online ? '校园网在线' : status.configured ? '等待重连' : '尚未配置'}</div>
              <div className="page-subtitle" style={{ marginTop: 6 }}>{status.message}</div>
              {status.lastError ? <div className="page-subtitle" style={{ marginTop: 4, color: 'var(--crimson-bright)' }}>{status.lastError}</div> : null}
            </div>
          </div>
          {reconnecting ? <DawnState setId="05" index={14} cacheKey="campus-reconnecting" label="正在重连校园网…" /> : null}
          <div className="divider" />
          <div className="status-line"><span>运营商</span><span className="pill">{status.carrier === 'unicom' ? '联通' : status.carrier === 'mobile' ? '移动' : '电信'}</span></div>
          {status.account ? <div className="status-line"><span>在线账号</span><span className="mono">{status.account}</span></div> : null}
          {status.ip ? <div className="status-line"><span>内网 IP</span><span className="mono">{status.ip}</span></div> : null}
          <div className="status-line"><span>最近检查</span><span className="mono">{status.lastCheck ? new Date(status.lastCheck).toLocaleTimeString('zh-CN') : '尚未检查'}</span></div>
          <div className="status-line"><span>连续失败</span><span className={`pill ${status.consecutiveFailures > 0 ? 'crimson' : 'jade'}`}>{status.consecutiveFailures} 次</span></div>
          <div className="status-line"><span>自动重登</span><span className={`pill ${autoLogin ? 'jade' : 'stone'}`}>{autoLogin ? '已启用' : '已关闭'}</span></div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">凭据与守护</div>
              <div className="card-note">账号密码只交给 Windows 凭据库</div>
            </div>
          </div>
          <div className="notice">
            {status.configured && bootstrap.settings.autoLogin
              ? `凭据已保存，自动重登已启用：掉线 15 秒后墨舟会自动重连${status.account ? `（账号 ${status.account}）` : ''}。`
              : status.configured
                ? '凭据已保存；自动重登当前关闭，可在「设置 → 校园网凭据」中开启。'
                : status.online
                  ? `当前已在线：${status.account ?? '校园网账号'}。如果要在掉线后自动重登，请到「设置 → 校园网凭据」把账号密码保存到本机加密库。`
                  : autoLogin
                    ? '首次使用请到「设置 → 校园网凭据」填写账号、密码和运营商。保存后墨舟会尝试登录并持续守护；如果连续掉线 15 秒，会自动重登。'
                    : '首次使用请到「设置 → 校园网凭据」填写账号、密码和运营商；自动重登当前关闭，可在设置中开启。'}
          </div>
          <div style={{ height: 14 }} />
          <div className="status-line"><span>凭据状态</span><span className={`pill ${status.configured ? 'jade' : 'crimson'}`}>{status.configured ? '已保存' : '未保存'}</span></div>
          <div className="status-line"><span>守护策略</span><span className="mono">5s probe / 15s relogin</span></div>
          <div className="status-line"><span>不占用端口</span><span className="pill">仅本机进程</span></div>
        </div>
      </div>
    </>
  )
}
