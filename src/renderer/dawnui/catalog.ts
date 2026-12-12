/* The catalogue the DawnUI site filters on, copied from vendor/dawnui/site-catalog.js so the type of
   every component stays in step with the upstream ordering (1 → 36 per set). */

export interface DawnType {
  key: string
  en: string
  zh: string
}

export const DAWN_TYPES: DawnType[] = [
  { key: 'buttons', en: 'Buttons & actions', zh: '按钮与操作' },
  { key: 'toggles', en: 'Toggles & checks', zh: '开关与勾选' },
  { key: 'sliders', en: 'Sliders & dials', zh: '滑块与旋钮' },
  { key: 'inputs', en: 'Inputs & forms', zh: '输入与表单' },
  { key: 'menus', en: 'Menus & navigation', zh: '菜单与导航' },
  { key: 'lists', en: 'Cards & lists', zh: '卡片与列表' },
  { key: 'loaders', en: 'Loaders & progress', zh: '加载与进度' },
  { key: 'status', en: 'Status & feedback', zh: '状态与反馈' },
  { key: 'text', en: 'Text & numbers', zh: '文字与数字' },
]

export const DAWN_TYPE_BY_SET: Record<string, string[]> = {
  '04': `loaders inputs toggles menus loaders buttons loaders loaders menus toggles loaders toggles
         lists loaders buttons buttons buttons toggles sliders inputs menus lists sliders lists
         menus loaders buttons loaders menus toggles toggles sliders toggles text lists buttons`.trim().split(/\s+/),
  '05': `loaders buttons loaders status loaders loaders sliders status inputs menus buttons loaders
         menus status status status status text buttons toggles toggles toggles status loaders
         buttons buttons loaders status lists loaders text status lists inputs loaders loaders`.trim().split(/\s+/),
  '06': `status inputs buttons menus toggles loaders menus lists buttons lists status inputs
         inputs menus status buttons lists inputs inputs toggles lists lists status lists
         sliders inputs buttons toggles buttons sliders buttons buttons buttons buttons status status`.trim().split(/\s+/),
  '07': `sliders sliders sliders sliders sliders sliders menus menus buttons toggles toggles lists
         inputs inputs inputs inputs inputs inputs status lists inputs menus menus menus
         sliders inputs toggles inputs toggles toggles menus status lists buttons status menus`.trim().split(/\s+/),
  '08': `buttons loaders inputs status menus toggles status loaders buttons loaders inputs status
         loaders toggles status buttons buttons sliders buttons inputs sliders loaders inputs loaders
         status buttons inputs status loaders buttons sliders menus buttons lists buttons inputs`.trim().split(/\s+/),
}

export const DAWN_SET_ABOUT: Record<string, [string, string]> = {
  '04': ['Springy loops: toggles, tab bars, dials and loaders with a little overshoot.', '带回弹的循环动效：开关、标签栏、旋钮与加载动画。'],
  '05': ['Timed micro-interactions: loaders, reactions, toggles, status and text.', '按节奏循环的微交互：加载、点赞、开关、状态与文字。'],
  '06': ['Operated, not watched: mechanisms borrowed from gears, latches, cameras and records.', '可以亲手操作：从齿轮、卡扣、相机和唱片里借来的机械原理。'],
  '07': ['Atomic web controls done precisely: sliders, pickers, menus, inputs and switches.', '精确的原子级网页控件：滑块、选择器、菜单、输入框与开关。'],
  '08': ['Everyday components real products ship: buttons, badges, sheets, uploads and status.', '真实产品里天天用到的组件：按钮、徽标、面板、上传与状态。'],
}

/** Sets 06 and 07 only accept pointer and keyboard input inside a `.z-inner` container. */
export function needsInner(setId: string): boolean {
  return setId === '06' || setId === '07'
}
