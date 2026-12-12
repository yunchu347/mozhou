import rawEhall from './ehall_services.json'
import rawDetails from './ehall_details.json'
import type { EhallService, EhallServiceDetail, PortalEntry } from './types'

export const PORTAL_ENTRIES: PortalEntry[] = [
  {
    id: 'ehall',
    title: '办事大厅',
    subtitle: '54 项校园服务，学籍、医保、住宿、邮箱一站办',
    group: '服务',
    icon: 'apps',
    url: 'https://ehall.ahmu.edu.cn/ahmu_portal/service.do',
    mode: 'native',
    accent: 'jade'
  },
  {
    id: 'finance',
    title: '智慧财务平台',
    subtitle: '学费、报销、票据与财务查询',
    group: '财务',
    icon: 'wallet',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '智慧财务平台',
    accent: 'gold'
  },
  {
    id: 'jwgl',
    title: '教务系统',
    subtitle: '课表、成绩、选课与考试安排',
    group: '教学',
    icon: 'calendar',
    url: 'https://jwgl.ahmu.edu.cn/eams/login.action',
    mode: 'web',
    accent: 'jade'
  },
  {
    id: 'party',
    title: '党员个人中心',
    subtitle: '组织关系、学习与支部事务',
    group: '党建',
    icon: 'flag',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '党员个人中心',
    accent: 'crimson'
  },
  {
    id: 'student-affairs',
    title: '智慧学工',
    subtitle: '奖助、勤工、请假与学生事务',
    group: '学工',
    icon: 'people',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '智慧学工',
    accent: 'moss'
  },
  {
    id: 'graduate',
    title: '研究生综合管理',
    subtitle: '培养、学位、导师与研究生事务',
    group: '研究生',
    icon: 'book',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '研究生综合管理',
    accent: 'jade'
  },
  {
    id: 'instruments',
    title: '大仪平台',
    subtitle: '大型仪器共享、预约与使用记录',
    group: '科研',
    icon: 'flask',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '大仪平台',
    accent: 'stone'
  },
  {
    id: 'teaching-management',
    title: '教学管理平台',
    subtitle: '教学任务、课程建设与质量工程',
    group: '教学',
    icon: 'board',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '教学管理平台',
    accent: 'gold'
  },
  {
    id: 'library',
    title: '图书馆服务平台',
    subtitle: '馆藏、借阅、数据库与知网入口',
    group: '学习',
    icon: 'library',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '图书馆服务平台',
    accent: 'jade'
  },
  {
    id: 'logistics',
    title: '智慧后勤',
    subtitle: '报修、餐饮、班车与校园生活',
    group: '生活',
    icon: 'tool',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '智慧后勤',
    accent: 'moss'
  },
  {
    id: 'lab-safety',
    title: '实验室安全',
    subtitle: '安全准入、检查与危化品管理',
    group: '科研',
    icon: 'shield',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '实验室安全',
    accent: 'crimson'
  },
  {
    id: 'card',
    title: '一卡通系统',
    subtitle: '余额、消费、挂失与充值',
    group: '生活',
    icon: 'card',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '一卡通系统',
    accent: 'gold'
  },
  {
    id: 'graduate-courses',
    title: '研究生网络课程',
    subtitle: '在线课程、作业与学习进度',
    group: '研究生',
    icon: 'video',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '研究生网络课程',
    accent: 'jade'
  },
  {
    id: 'teaching-eval',
    title: '教学质量评价',
    subtitle: '评教、教学反馈与质量报告',
    group: '教学',
    icon: 'star',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '教学质量评价',
    accent: 'gold'
  },
  {
    id: 'simulation',
    title: '虚拟仿真实验',
    subtitle: '虚拟实验、操作训练与考核',
    group: '实验',
    icon: 'beaker',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '虚拟仿真实验',
    accent: 'moss'
  },
  {
    id: 'apartment',
    title: '公寓系统',
    subtitle: '住宿信息、调宿与公寓服务',
    group: '生活',
    icon: 'home',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '公寓系统',
    accent: 'stone'
  },
  {
    id: 'international',
    title: '外事综合管理',
    subtitle: '因公出国、外专与涉外事务',
    group: '外事',
    icon: 'globe',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '外事综合管理',
    accent: 'jade'
  },
  {
    id: 'party-building',
    title: '智慧党建',
    subtitle: '党建学习、活动与组织管理',
    group: '党建',
    icon: 'flag',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '智慧党建',
    accent: 'crimson'
  },
  {
    id: 'space',
    title: '空间预约系统',
    subtitle: '教室、会议室与场馆预约',
    group: '服务',
    icon: 'calendar',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '空间预约系统',
    accent: 'moss'
  },
  {
    id: 'second-class',
    title: '第二课堂',
    subtitle: '素拓活动、志愿时长与社团',
    group: '成长',
    icon: 'sparkle',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '第二课堂',
    accent: 'gold'
  },
  {
    id: 'simulation-square',
    title: '模拟广场',
    subtitle: '模拟训练、实践项目与竞赛',
    group: '成长',
    icon: 'puzzle',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '模拟广场',
    accent: 'jade'
  },
  {
    id: 'citation',
    title: '收录引用查证',
    subtitle: '论文收录、引用与检索证明',
    group: '科研',
    icon: 'search',
    url: 'https://i.ahmu.edu.cn/web/guest/1',
    mode: 'portal-tile',
    tileName: '收录引用查证',
    accent: 'stone'
  }
]

const departmentCategory = (department: string): string => {
  if (/学工|学生处|团委/.test(department)) return '学生事务'
  if (/教务|教学/.test(department)) return '教学'
  if (/研究生/.test(department)) return '研究生'
  if (/财务/.test(department)) return '财务'
  if (/网络|信息/.test(department)) return '信息化'
  if (/组织|党校/.test(department)) return '党建'
  if (/医院|医保/.test(department)) return '医疗'
  if (/后勤|公寓/.test(department)) return '后勤'
  if (/科研|实验/.test(department)) return '科研'
  return '其他'
}

export const EHALL_SERVICES: EhallService[] = (rawEhall.services as Array<{
  id: string
  title: string
  department: string
  url: string
}>).map((service) => ({
  ...service,
  category: departmentCategory(service.department),
  audience: service.title.includes('教职工') ? '教职工' : '学生'
}))

export const EHALL_DETAILS: Record<string, EhallServiceDetail> = Object.fromEntries(
  (rawDetails.services as EhallServiceDetail[]).map((detail) => [detail.id, detail])
)

export const CAMPUS_URL = 'https://webvpn.ahmu.edu.cn/'
export const CNKI_SEARCH_URL = 'https://webvpn.ahmu.edu.cn/'
export const LMS_URL = 'https://lms.ahmu.edu.cn'
