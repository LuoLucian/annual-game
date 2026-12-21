/**
 * AI 结论生成：概率、期望、建议阈值全部由 engine 计算（PRD 8.3），
 * 本文件只负责把数字解释成现场可读的文案。
 * 默认使用模板生成；配置 AI_MODEL_URL 后可替换为大模型，超时/失败自动回退模板，不阻塞主流程。
 */
import { computeAiReport } from './engine.mjs'

const fmt = (cents) => `¥${Math.round(cents / 100).toLocaleString('zh-CN')}`
const pct = (v) => `${Math.round(v * 100)}%`
const signed = (cents) => (cents === 0 ? '¥0' : `${cents > 0 ? '+' : '−'}${fmt(Math.abs(cents))}`)

/** 大屏结论区固定 60 字以内（含标点），模板与模型输出统一截断 */
export const SUMMARY_MAX = 60
function clampSummary(text) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  return s.length <= SUMMARY_MAX ? s : `${s.slice(0, SUMMARY_MAX - 1)}…`
}

export function buildAiInput(state, table) {
  return {
    sessionId: state.id,
    tableId: table.id,
    tableNo: table.no,
    round: table.roundNo,
    bankerOffer: table.rounds[table.roundNo - 1]?.offer ?? 0,
    initialCaseId: table.initialNo,
    // 初始箱金额属于保密信息，不进入 AI 输入
    initialCaseAmount: null,
    openedCases: table.cases
      .filter((c) => c.status === 'opened')
      .map((c) => ({ caseId: c.no, amount: c.amount })),
    remainingCases: table.cases
      .filter((c) => c.status !== 'opened')
      .map((c) => ({ caseId: c.no, amount: c.amount })),
    voteSummary: {
      dealCount: table.rounds[table.roundNo - 1]?.votes.deal ?? 0,
      noDealCount: table.rounds[table.roundNo - 1]?.votes.noDeal ?? 0,
      totalVoters: Object.keys(table.rounds[table.roundNo - 1]?.ballots ?? {}).length
    },
    leaderPool: state.leaderPool,
    aiUsed: table.aiUsed
  }
}

function templateConclusion(report, input) {
  const n = report.remaining.length
  const head =
    report.recommendation === 'deal'
      ? '本次报价高于剩余箱子的平均价值'
      : report.recommendation === 'no_deal'
        ? '本次报价低于剩余箱子的平均价值'
        : '本次报价与剩余箱子的平均价值接近'

  const reasons = [
    `剩余 ${n} 个可能金额的平均值为 ${fmt(report.mean)}（中位数 ${fmt(report.median)}）`,
    `初始箱高于 / 等于 / 低于报价的概率分别为 ${pct(report.pAbove)} / ${pct(report.pEqual)} / ${pct(report.pBelow)}`,
    `继续博弈的期望收益 ${fmt(report.evContinue)}，接受报价确定收益 ${fmt(report.evDeal)}，期望差 ${signed(report.evDiff)}`
  ]
  if (report.recommendation === 'deal') reasons.push('接受报价可立即锁定现金，避免开出低奖箱')
  if (report.recommendation === 'no_deal') reasons.push('继续博弈在数学期望上更划算，但结果波动更大')

  const risks = []
  if (report.countBelow > 0) {
    risks.push(`仍有 ${pct(report.pBelow)} 的概率开出低于报价的箱子，最低可能 ${fmt(report.min)}`)
  }
  if (report.countAbove > 0) {
    risks.push(`最高可能开出 ${fmt(report.max)}，继续博弈存在上行空间`)
  }
  risks.push('后续轮次银行家报价可能变化，初始箱金额结算前不可知')

  const summary =
    report.recommendation === 'deal'
      ? `剩余 ${n} 箱平均 ${fmt(report.mean)}，低于当前报价 ${fmt(Math.abs(report.evDiff))}；接受报价可先锁定 ${fmt(report.offer)}。`
      : report.recommendation === 'no_deal'
        ? `剩余 ${n} 箱平均 ${fmt(report.mean)}，继续的期望收益比接受报价多 ${fmt(Math.abs(report.evDiff))}。`
        : `剩余平均 ${fmt(report.mean)} 与报价 ${fmt(report.offer)} 接近，两个方向都没有明显优势。`

  const hostScript = `${head}，AI 倾向${
    report.recommendation === 'deal' ? '接受报价' : report.recommendation === 'no_deal' ? '继续博弈' : '中性参考'
  }（置信度：${report.confidence}），但最终请桌代表结合现场投票与规则决定。`

  return {
    summary: clampSummary(summary),
    reasons,
    risks,
    hostScript,
    disclaimer: 'AI 仅作现场决策参考，最终由桌代表和现场规则决定。'
  }
}

async function callModel(input, report, url) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6000)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, metrics: report }),
      signal: controller.signal
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    if (!data || typeof data.summary !== 'string') throw new Error('返回结构不合法')
    return {
      summary: data.summary,
      reasons: Array.isArray(data.reasons) ? data.reasons.filter((x) => typeof x === 'string') : [],
      risks: Array.isArray(data.risks) ? data.risks.filter((x) => typeof x === 'string') : [],
      hostScript: typeof data.hostScript === 'string' ? data.hostScript : '',
      disclaimer: data.disclaimer ?? 'AI 仅作现场决策参考，最终由桌代表和现场规则决定。'
    }
  } finally {
    clearTimeout(timer)
  }
}

/** 生成 AI 结论：永不抛错，失败一律回退模板 */
export async function generateConclusion(input, report) {
  const fallback = templateConclusion(report, input)
  const url = process.env.AI_MODEL_URL
  if (!url) return { ...report, ...fallback, source: 'template' }
  try {
    const model = await callModel(input, report, url)
    const merged = { ...fallback }
    Object.keys(model).forEach((k) => {
      if (Array.isArray(model[k]) && !model[k].length) return
      if (typeof model[k] === 'string' && !model[k]) return
      merged[k] = model[k]
    })
    merged.summary = clampSummary(merged.summary)
    return { ...report, ...merged, source: 'model' }
  } catch (err) {
    console.warn('[ai] 模型调用失败，回退模板：', err.message)
    return { ...report, ...fallback, source: 'template-fallback' }
  }
}

export { computeAiReport }
