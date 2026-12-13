import { useEffect, useState } from 'react'
import type { PortalEntry, WebTarget } from '../../shared/types'
import { AppIcon, type IconName } from '../icons'

type RecordAdapter = 'grades' | 'exams' | 'fees' | 'loans'

interface SystemAction {
  title: string
  description: string
  icon: IconName
  dataState: 'live' | 'ready' | 'shell' | 'planned'
  actionId?: 'jwgl.timetable'
  adapter?: RecordAdapter
}

interface SystemDetail {
  summary: string
  facts: Array<[string, string]>
  actions: SystemAction[]
}

const DETAILS: Record<string, SystemDetail> = {
  finance: {
    summary: '学费、住宿费、报销、票据和财务查询都在墨舟内处理。',
    facts: [['主要业务', '缴费与报销'], ['数据来源', '智慧财务平台'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '待缴费用', description: '查看本学期学费、住宿费和补缴记录', icon: 'wallet', dataState: 'ready', adapter: 'fees' },
      { title: '报销进度', description: '查看报销单流转、退回原因和到账状态', icon: 'document', dataState: 'shell' },
      { title: '电子票据', description: '查看、下载和核验学费与报销票据', icon: 'library', dataState: 'shell' }
    ]
  },
  jwgl: {
    summary: '课表、成绩、考试、选课和教学任务在墨舟内集中查看。',
    facts: [['主要业务', '教务教学'], ['数据来源', '教务系统'], ['当前状态', '课表与考试原生接入']],
    actions: [
      { title: '本周课表', description: '按周查看课程、教室和调课变化', icon: 'calendar', dataState: 'live', actionId: 'jwgl.timetable' },
      { title: '成绩查询', description: '按学期查看课程成绩和绩点', icon: 'star', dataState: 'ready', adapter: 'grades' },
      { title: '考试安排', description: '查看考试时间、地点和座位号', icon: 'clock', dataState: 'ready', adapter: 'exams' },
      { title: '选课中心', description: '查看选课轮次、余量和已选课程', icon: 'book', dataState: 'planned' }
    ]
  },
  party: {
    summary: '组织关系、党费、学习记录和党员服务在一个原生页面里。',
    facts: [['主要业务', '党员服务'], ['数据来源', '党员个人中心'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '我的组织关系', description: '查看所在支部、组织关系和转接状态', icon: 'flag', dataState: 'shell' },
      { title: '党费记录', description: '查看应缴、已缴和历史记录', icon: 'wallet', dataState: 'shell' },
      { title: '学习记录', description: '查看党课、主题教育和学习时长', icon: 'book', dataState: 'shell' }
    ]
  },
  'student-affairs': {
    summary: '奖助、勤工、请假、资助和学生事务统一收口。',
    facts: [['主要业务', '学生事务'], ['数据来源', '智慧学工'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '奖助学金', description: '查看奖项、申请条件和评审进度', icon: 'star', dataState: 'shell' },
      { title: '勤工助学', description: '查看岗位、工时和发放记录', icon: 'people', dataState: 'shell' },
      { title: '请假申请', description: '填写请假、查看审批和销假提醒', icon: 'calendar', dataState: 'shell' },
      { title: '学生事务', description: '查看证明、档案和学生服务事项', icon: 'document', dataState: 'planned' }
    ]
  },
  graduate: {
    summary: '研究生培养、学籍、科研和学位事项集中管理。',
    facts: [['主要业务', '研究生培养'], ['数据来源', '研究生综合管理'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '培养计划', description: '查看课程、学分和培养环节', icon: 'book', dataState: 'shell' },
      { title: '科研成果', description: '登记论文、专利和科研项目', icon: 'beaker', dataState: 'shell' },
      { title: '学位申请', description: '查看学位流程、材料和时间节点', icon: 'document', dataState: 'shell' }
    ]
  },
  instruments: {
    summary: '大型仪器共享、预约和使用记录在墨舟内查看。',
    facts: [['主要业务', '科研设施'], ['数据来源', '大仪平台'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '仪器预约', description: '查看可预约设备、时段和费用', icon: 'clock', dataState: 'shell' },
      { title: '使用记录', description: '查看个人和课题组的机时记录', icon: 'document', dataState: 'shell' },
      { title: '共享设备', description: '按学院和类别浏览大型仪器', icon: 'beaker', dataState: 'shell' }
    ]
  },
  'teaching-management': {
    summary: '教学任务、课程建设、质量工程和教学材料集中入口。',
    facts: [['主要业务', '教学管理'], ['数据来源', '教学管理平台'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '教学任务', description: '查看课程、班级和教学安排', icon: 'document', dataState: 'shell' },
      { title: '课程建设', description: '查看课程项目、进度和材料', icon: 'book', dataState: 'shell' },
      { title: '质量工程', description: '查看教改项目、验收和成果', icon: 'star', dataState: 'planned' }
    ]
  },
  library: {
    summary: '馆藏、借阅、数据库和文献服务集中在一个原生页面。',
    facts: [['主要业务', '图书文献'], ['数据来源', '图书馆服务平台'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '馆藏检索', description: '检索纸本图书、期刊和馆藏位置', icon: 'search', dataState: 'shell' },
      { title: '我的借阅', description: '查看借阅、续借和到期提醒', icon: 'book', dataState: 'ready', adapter: 'loans' },
      { title: '数据库', description: '浏览中外文数据库和试用资源', icon: 'library', dataState: 'shell' }
    ]
  },
  logistics: {
    summary: '报修、餐饮、班车、物业和后勤服务统一收口。',
    facts: [['主要业务', '后勤保障'], ['数据来源', '智慧后勤'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '在线报修', description: '提交宿舍、教室和公共设施报修', icon: 'tool', dataState: 'shell' },
      { title: '班车时刻', description: '查看校车线路、站点和发车时间', icon: 'calendar', dataState: 'shell' },
      { title: '餐饮服务', description: '查看食堂营业时间和反馈入口', icon: 'people', dataState: 'planned' }
    ]
  },
  'lab-safety': {
    summary: '实验室安全考试、准入、检查和隐患整改。',
    facts: [['主要业务', '实验室安全'], ['数据来源', '实验室安全平台'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '安全考试', description: '参加实验室准入考试和补考', icon: 'shield', dataState: 'shell' },
      { title: '安全检查', description: '查看检查记录和隐患整改', icon: 'document', dataState: 'shell' },
      { title: '准入资格', description: '查看个人和课题组的准入状态', icon: 'lock', dataState: 'shell' }
    ]
  },
  card: {
    summary: '校园卡余额、消费、挂失和充值记录在墨舟内查看。',
    facts: [['主要业务', '一卡通'], ['数据来源', '一卡通系统'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '卡余额', description: '查看校园卡余额和最近消费', icon: 'wallet', dataState: 'shell' },
      { title: '消费明细', description: '按日期查看食堂、超市和缴费记录', icon: 'document', dataState: 'shell' },
      { title: '挂失与充值', description: '一键挂失、解挂和充值入口', icon: 'wallet', dataState: 'shell' }
    ]
  },
  'graduate-courses': {
    summary: '研究生网络课程、作业和在线学习进度。',
    facts: [['主要业务', '研究生课程'], ['数据来源', '研究生网络课程'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '我的课程', description: '查看已选课程和学习进度', icon: 'video', dataState: 'shell' },
      { title: '课程作业', description: '查看作业、截止时间和提交状态', icon: 'document', dataState: 'shell' },
      { title: '学习记录', description: '查看视频观看时长和完成情况', icon: 'clock', dataState: 'shell' }
    ]
  },
  'teaching-eval': {
    summary: '评教、教学反馈和质量报告集中在一个原生页面。',
    facts: [['主要业务', '教学质量'], ['数据来源', '教学质量评价'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '待评课程', description: '查看本学期需要评价的课程', icon: 'star', dataState: 'shell' },
      { title: '教学反馈', description: '提交对课程和教学的建议', icon: 'chat', dataState: 'shell' },
      { title: '质量报告', description: '查看学院和课程评价结果', icon: 'document', dataState: 'planned' }
    ]
  },
  simulation: {
    summary: '虚拟仿真实验、操作训练和考核记录。',
    facts: [['主要业务', '虚拟实验'], ['数据来源', '虚拟仿真实验'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '实验项目', description: '浏览可用的虚拟仿真实验', icon: 'beaker', dataState: 'shell' },
      { title: '操作训练', description: '进入训练模式并保存练习记录', icon: 'tool', dataState: 'shell' },
      { title: '考核记录', description: '查看实验考核成绩和完成度', icon: 'check', dataState: 'shell' }
    ]
  },
  apartment: {
    summary: '住宿信息、维修、调宿和公寓事务。',
    facts: [['主要业务', '公寓管理'], ['数据来源', '公寓系统'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '我的住宿', description: '查看楼栋、房间和床位信息', icon: 'home', dataState: 'shell' },
      { title: '公寓报修', description: '提交维修单并查看处理进度', icon: 'tool', dataState: 'shell' },
      { title: '调宿申请', description: '查看调宿条件和申请流程', icon: 'document', dataState: 'planned' }
    ]
  },
  international: {
    summary: '因公出国、来访接待和涉外事务。',
    facts: [['主要业务', '外事管理'], ['数据来源', '外事综合管理'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '因公出国', description: '查看出访申请、审批和行程', icon: 'globe', dataState: 'shell' },
      { title: '来访接待', description: '登记来访团组和接待安排', icon: 'people', dataState: 'shell' },
      { title: '涉外事务', description: '查看涉外项目和国际交流', icon: 'document', dataState: 'planned' }
    ]
  },
  'party-building': {
    summary: '组织生活、党建学习和党费记录。',
    facts: [['主要业务', '智慧党建'], ['数据来源', '智慧党建'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '组织生活', description: '查看支部活动、会议和签到', icon: 'flag', dataState: 'shell' },
      { title: '党建学习', description: '查看学习任务和完成情况', icon: 'book', dataState: 'shell' },
      { title: '党费记录', description: '查看党费标准、缴纳和提醒', icon: 'wallet', dataState: 'shell' }
    ]
  },
  space: {
    summary: '会议室、教室、场馆和公共空间预约。',
    facts: [['主要业务', '空间预约'], ['数据来源', '空间预约系统'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '可用空间', description: '按时间、楼栋和容量查找空间', icon: 'search', dataState: 'shell' },
      { title: '我的预约', description: '查看预约、改期和取消记录', icon: 'calendar', dataState: 'shell' },
      { title: '预约规则', description: '查看开放时间、使用规范和违约规则', icon: 'info', dataState: 'shell' }
    ]
  },
  'second-class': {
    summary: '第二课堂活动、学时、社团和成长记录。',
    facts: [['主要业务', '第二课堂'], ['数据来源', '第二课堂'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '活动广场', description: '浏览活动、报名和签到', icon: 'sparkle', dataState: 'shell' },
      { title: '我的学时', description: '查看学时构成、完成度和预警', icon: 'clock', dataState: 'shell' },
      { title: '社团组织', description: '查看社团、成员和活动记录', icon: 'people', dataState: 'shell' }
    ]
  },
  'simulation-square': {
    summary: '模拟训练、答题演练和综合能力训练。',
    facts: [['主要业务', '模拟训练'], ['数据来源', '模拟广场'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '训练项目', description: '选择模拟场景和训练任务', icon: 'apps', dataState: 'shell' },
      { title: '答题记录', description: '查看得分、错题和训练建议', icon: 'document', dataState: 'shell' },
      { title: '能力画像', description: '查看个人训练数据和能力变化', icon: 'star', dataState: 'planned' }
    ]
  },
  citation: {
    summary: '论文收录、引用和检索证明服务。',
    facts: [['主要业务', '科研查证'], ['数据来源', '收录引用查证'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '收录查询', description: '按论文标题、作者和 DOI 查询收录', icon: 'search', dataState: 'shell' },
      { title: '引用报告', description: '生成引用次数和引用明细', icon: 'document', dataState: 'shell' },
      { title: '检索证明', description: '申请盖章检索证明和交付', icon: 'library', dataState: 'planned' }
    ]
  },
  'party-center': {
    summary: '党员个人中心、组织关系和党员服务。',
    facts: [['主要业务', '党员服务'], ['数据来源', '党员个人中心'], ['当前状态', '原生入口已接入']],
    actions: [
      { title: '个人信息', description: '查看党员信息和所在支部', icon: 'people', dataState: 'shell' },
      { title: '组织关系', description: '查看转接、接收和介绍信', icon: 'flag', dataState: 'shell' },
      { title: '党员服务', description: '查看党员活动和志愿服务', icon: 'sparkle', dataState: 'shell' }
    ]
  }
}

export function PortalSystemPage({
  entry,
  onBack,
  onOpenTimetable,
  onOpenRecords,
  onOpenWorkspace
}: {
  entry: PortalEntry
  onBack: () => void
  onOpenTimetable: () => void
  onOpenRecords: (tab: RecordAdapter) => void
  onOpenWorkspace: (target: WebTarget) => void
}) {
  const detail = DETAILS[entry.id] ?? {
    summary: entry.subtitle,
    facts: [['主要业务', entry.group], ['数据来源', entry.title], ['当前状态', '应用内原系统入口']],
    actions: [
      { title: entry.title, description: entry.subtitle, icon: 'apps' as IconName, dataState: 'shell' as const }
    ]
  }
  const [activeAction, setActiveAction] = useState<SystemAction | null>(null)
  const [recordStates, setRecordStates] = useState<Partial<Record<RecordAdapter, string>>>({})

  // 只读缓存状态：有缓存显示“已接通”，适配器就绪但没数据时显示“适配器就绪”。
  useEffect(() => {
    let alive = true
    void Promise.all([
      window.mozhou.getGrades().then((snapshot) => ['grades', snapshot.state] as const).catch(() => null),
      window.mozhou.getExams().then((snapshot) => ['exams', snapshot.state] as const).catch(() => null),
      window.mozhou.getFees().then((snapshot) => ['fees', snapshot.state] as const).catch(() => null),
      window.mozhou.getLoans().then((snapshot) => ['loans', snapshot.state] as const).catch(() => null)
    ]).then((pairs) => {
      if (!alive) return
      const next: Partial<Record<RecordAdapter, string>> = {}
      for (const pair of pairs) if (pair) next[pair[0]] = pair[1]
      setRecordStates(next)
    })
    return () => { alive = false }
  }, [])

  const stateOf = (action: SystemAction): SystemAction['dataState'] => {
    if (!action.adapter) return action.dataState
    return recordStates[action.adapter] === 'ok' ? 'live' : 'ready'
  }
  const stateLabel = (state: SystemAction['dataState']): string =>
    state === 'live' ? '已接通' : state === 'ready' ? '适配器就绪' : state === 'shell' ? '界面就绪' : '接入中'
  const stateClass = (state: SystemAction['dataState']): string =>
    state === 'live' ? 'jade' : state === 'ready' ? 'gold' : state === 'shell' ? 'gold' : 'stone'
  const openAction = (action: SystemAction) => {
    if (action.adapter) {
      onOpenRecords(action.adapter)
      return
    }
    if (action.actionId === 'jwgl.timetable') {
      onOpenTimetable()
      return
    }
    if (action.dataState === 'shell') {
      onOpenWorkspace({
        url: entry.url,
        title: entry.title,
        tileName: entry.tileName,
        fallbackUrl: entry.url
      })
    }
  }

  const liveState = activeAction ? stateOf(activeAction) : null

  return (
    <div className="portal-system-page">
      <div className="detail-backbar">
        <button className="back-btn" onClick={onBack}>
          <AppIcon name="chevron-left" />
          返回校园入口
        </button>
        <span className="detail-breadcrumb">校园入口 <span>/</span> {entry.title}</span>
        <span className="pill jade detail-native-pill">原生页面</span>
      </div>

      <header className="portal-system-hero">
        <span className={`portal-icon ${entry.accent}`}><AppIcon name="apps" /></span>
        <div>
          <div className="eyebrow">CAMPUS SYSTEM · NATIVE WORKSPACE</div>
          <h1 className="page-title">{entry.title}</h1>
          <p className="page-subtitle">{detail.summary}</p>
        </div>
        <span className="pill gold">{entry.group}</span>
      </header>

      <div className="portal-system-facts">
        {detail.facts.map(([label, value]) => (
          <div className="portal-system-fact" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>

      <div className="portal-system-actions">
        {detail.actions.map((action) => (
          <button className="system-action-card" key={action.title} onClick={() => setActiveAction(action)}>
            <span className="portal-icon jade"><AppIcon name={action.icon} /></span>
            <span className="system-action-main">
              <strong>{action.title}</strong>
              <small>{action.description}</small>
            </span>
            <span className={`pill ${stateClass(stateOf(action))}`}>{stateLabel(stateOf(action))}</span>
          </button>
        ))}
      </div>

      {activeAction ? (
        <section className="apply-card portal-system-action-panel">
          <div className="detail-card-head">
            <span className="detail-card-kicker">{activeAction.title}</span>
            <span className="detail-card-rule" />
            <span className={`pill ${stateClass(liveState ?? activeAction.dataState)}`}>{stateLabel(liveState ?? activeAction.dataState)}</span>
          </div>
          <p className="detail-copy">{activeAction.description}</p>
          <div className="portal-system-note">
            <AppIcon name="info" />
            <span>
              {liveState === 'live'
                ? '这个功能已经接入墨舟原生数据，不会展示占位数据。'
                : liveState === 'ready'
                  ? '适配器已经就绪，点开后在“学业档案”里同步真实数据；登录不上时会明确提示。'
                  : activeAction.dataState === 'shell'
                    ? '当前先提供应用内原系统入口，不会伪造数据镜像；数据适配器接入后再显示原生内容。'
                    : '这个功能还在接入学校接口，接入前不会展示占位数据。'}
            </span>
          </div>
          {(liveState ?? activeAction.dataState) !== 'planned' ? (
            <div className="header-actions" style={{ marginTop: 14 }}>
              <button className="btn btn-jade" onClick={() => openAction(activeAction)}>
                <AppIcon name={liveState === 'live' || liveState === 'ready' ? 'star' : 'globe'} />
                {liveState === 'live' || liveState === 'ready' ? '打开学业档案' : '在墨舟内打开原系统'}
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="portal-system-note">
        <AppIcon name="info" />
        <span>高频事务已在墨舟原生页完成；尚未接入数据适配器的系统，可以通过应用内原系统入口继续使用，不会再显示“已接入”的假状态。</span>
      </div>
    </div>
  )
}
