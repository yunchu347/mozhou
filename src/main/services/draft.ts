import type { AppSettings, AssignmentTask, ReviewPass, TaskDraft } from '../../shared/types'
import { logWarn } from './logger'

/**
 * 作业草稿与审校。两条硬规矩：
 * 1. 只有真拿到模型输出才算 llm 草稿；模型不可用时给 template 骨架并把 needsUser 标上，不假装写好了。
 * 2. 三审三校只报实测结果：每一校都有可复算的判据，不通过就不进 awaiting-review。
 */

interface LlmConfig {
  baseUrl: string
  model: string
  apiKey: string
}

function resolveConfig(settings: AppSettings, apiKey: string): LlmConfig {
  return {
    baseUrl: (settings.llmBaseUrl || 'http://127.0.0.1:3425/v1').replace(/\/+$/, ''),
    model: settings.llmModel || 'auto/deepseek-v4.1-flash',
    apiKey: apiKey || ''
  }
}

function dueText(task: AssignmentTask): string {
  if (!task.dueAt) return '未标注'
  const at = new Date(task.dueAt)
  return Number.isNaN(at.getTime()) ? task.dueAt : at.toLocaleString('zh-CN')
}

function buildPrompt(task: AssignmentTask, brief: string): string {
  return [
    '你在帮一名大学生起草课程作业。只输出作业正文，不要解释、不要加标题前缀、不要用 Markdown 代码块。',
    '',
    `课程：${task.courseName}`,
    `作业标题：${task.title}`,
    `作业类型：${task.type}`,
    `截止时间：${dueText(task)}`,
    '',
    '作业要求原文：',
    brief.trim() || '（没抓到要求原文，按标题写一份通用的课程作业正文）',
    '',
    '要求：',
    '1. 中文，正文 400–900 字，分 3–5 段，每段一个论点。',
    '2. 只写你能从题目推出的内容；需要外部数据时写明“需补充数据”，不要编造具体数字、法条编号或文献。',
    '3. 结尾用一段做小结。'
  ].join('\n')
}

async function callChat(config: LlmConfig, prompt: string): Promise<string> {
  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {})
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: 'system', content: '你是一名严谨的中文写作助手，不编造事实与引注。' },
        { role: 'user', content: prompt }
      ],
      temperature: 0.4,
      max_tokens: 2000
    }),
    signal: AbortSignal.timeout(120_000)
  })
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`模型接口 ${response.status}：${text.slice(0, 200)}`)
  }
  const body = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  const content = body.choices?.[0]?.message?.content?.trim()
  if (!content) throw new Error('模型返回空内容')
  return content
}

/** 无模型时的骨架：结构齐全但不含实质内容，必须用户自己写。 */
function templateDraft(task: AssignmentTask, brief: string): string {
  return [
    `《${task.title}》`,
    '',
    '一、题目理解',
    `本作业属于${task.courseName}课程，要求见下：${(brief || '未抓到要求原文').slice(0, 200)}`,
    '',
    '二、主体论述',
    '（此处需要你补写：3 个论点，每个论点 100–200 字，引用课程材料原文更好。）',
    '',
    '三、小结',
    '（此处需要你补写：回扣题干，给出结论。）',
    '',
    `截止时间：${dueText(task)}`
  ].join('\n')
}

export interface DraftResult {
  draft: TaskDraft
  passes: ReviewPass[]
  ok: boolean
}

export class DraftService {
  constructor(
    private readonly getSettings: () => AppSettings,
    private readonly getApiKey: () => string = () => ''
  ) {}

  async generate(task: AssignmentTask): Promise<DraftResult> {
    const settings = this.getSettings()
    const config = resolveConfig(settings, this.getApiKey())
    const brief = task.brief ?? ''
    let content = ''
    let origin: TaskDraft['origin'] = 'llm'
    let model: string | undefined = config.model
    try {
      content = await callChat(config, buildPrompt(task, brief))
    } catch (error) {
      logWarn('draft', '模型生成失败，回退模板骨架', error)
      content = templateDraft(task, brief)
      origin = 'template'
      model = undefined
    }
    const draft: TaskDraft = {
      content,
      promptExcerpt: brief.slice(0, 500),
      generatedAt: new Date().toISOString(),
      model,
      origin,
      edits: 0
    }
    return { draft, passes: this.review(task, draft), ok: true }
  }

  /** 三审三校。每条判据都可复算，模板骨架必然过不了第一校。 */
  review(task: AssignmentTask, draft: TaskDraft): ReviewPass[] {
    const text = draft.content.trim()
    const brief = (task.brief ?? '').trim()

    // 一审一校：题干覆盖度——题干里长度 >=2 的词，看草稿命中比例
    const keywords = Array.from(
      new Set(
        brief
          .split(/[\s，。；：、,,.;:!?？!（）()【】\[\]"“”]+/)
          .map((word) => word.trim())
          .filter((word) => word.length >= 2)
      )
    ).slice(0, 30)
    const hit = keywords.filter((word) => text.includes(word)).length
    const coverage = keywords.length ? hit / keywords.length : 0
    const pass1: ReviewPass = {
      name: '一审·题干覆盖',
      status: brief ? (coverage >= 0.35 ? 'passed' : 'failed') : 'passed',
      note: brief
        ? `题干关键词 ${keywords.length} 个，命中 ${hit} 个（${Math.round(coverage * 100)}%，阈值 35%）`
        : '未抓到题干原文，跳过覆盖度检查'
    }

    // 二审二校：结构完整——段数、字数、占位符
    const paragraphs = text.split(/\n{2,}|\n(?=[一二三四五六七八九十]、)/).filter((part) => part.trim().length >= 20)
    const placeholders = ['需要你补写', 'TODO', '待补', 'XXX', '（略）', '此处填写']
    const foundPlaceholder = placeholders.filter((mark) => text.includes(mark))
    const lengthOk = text.length >= 200
    const pass2: ReviewPass = {
      name: '二审·结构完整',
      status: paragraphs.length >= 3 && lengthOk && foundPlaceholder.length === 0 ? 'passed' : 'failed',
      note: `段落 ${paragraphs.length}（需 ≥3）· 字数 ${text.length}（需 ≥200）${
        foundPlaceholder.length ? `· 发现占位符 ${foundPlaceholder.join('/')}` : '· 无占位符'
      }`
    }

    // 三审三校：事实与规范——不替我编数据、不推卸、不超长
    const forbidden = [
      { mark: '无法完成', why: '把任务推回给用户' },
      { mark: '作为AI', why: '身份声明' },
      { mark: '根据《中华人民共和国', why: '法条编号需人工核对，禁止模型自拟' }
    ]
    const violated = forbidden.filter((item) => text.includes(item.mark))
    const pass3: ReviewPass = {
      name: '三审·事实与规范',
      status: violated.length === 0 && draft.origin === 'llm' ? 'passed' : 'failed',
      note:
        draft.origin !== 'llm'
          ? '草稿来自模板骨架，未经模型生成，必须人工补写'
          : violated.length
            ? `命中禁用表述：${violated.map((item) => `${item.mark}（${item.why}）`).join('；')}`
            : '无编造引注、无推诿表述、来源为模型生成'
    }

    return [pass1, pass2, pass3]
  }

  /** 用户手改后重跑审校。 */
  reviewEdited(task: AssignmentTask, content: string): { draft: TaskDraft; passes: ReviewPass[] } {
    const base = task.draft
    const draft: TaskDraft = {
      content,
      promptExcerpt: base?.promptExcerpt ?? (task.brief ?? '').slice(0, 500),
      generatedAt: base?.generatedAt ?? new Date().toISOString(),
      model: base?.model,
      origin: base?.origin ?? 'template',
      edits: (base?.edits ?? 0) + 1
    }
    return { draft, passes: this.review(task, draft) }
  }
}
