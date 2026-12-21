import type { AiReport, Confidence, Decision, GameCase } from './types'
import { fmtAmount, fmtMoney, fmtSignedMoney } from './money'

/**
 * AI 分析指标全部由系统按剩余箱子真实金额计算（PRD 8.3）。
 * 剩余金额集合 R = 所有未开启箱子（含初始箱）的金额。初始箱金额在结算前不可知，
 * 因此对「初始箱高于/等于/低于报价」的概率而言，它等价于在 R 中均匀抽取。
 */
export function computeAiReport(cases: GameCase[], offer: number): AiReport {
  const remaining = cases
    .filter((c) => c.status !== 'opened')
    .map((c) => c.amount)
    .sort((a, b) => a - b)
  const n = remaining.length || 1
  const sum = remaining.reduce((a, b) => a + b, 0)
  const mean = Math.round(sum / n)
  const median =
    remaining.length === 0
      ? 0
      : remaining.length % 2 === 1
        ? remaining[(remaining.length - 1) / 2]
        : Math.round((remaining[remaining.length / 2 - 1] + remaining[remaining.length / 2]) / 2)

  const countAbove = remaining.filter((a) => a > offer).length
  const countEqual = remaining.filter((a) => a === offer).length
  const countBelow = remaining.filter((a) => a < offer).length

  const evDiff = mean - offer
  const ratio = offer > 0 ? evDiff / offer : 0

  let recommendation: Decision | 'neutral'
  if (ratio > 0.12) recommendation = 'no_deal'
  else if (ratio < -0.12) recommendation = 'deal'
  else recommendation = 'neutral'

  const abs = Math.abs(ratio)
  const confidence: Confidence = abs >= 0.4 ? '高' : abs >= 0.22 ? '中高' : abs >= 0.1 ? '中' : '低'

  const reasons: string[] = []
  if (evDiff !== 0) {
    reasons.push(
      `剩余 ${n} 箱平均 ${fmtMoney(mean)}，${evDiff > 0 ? '高于' : '低于'}报价 ${fmtMoney(
        Math.abs(evDiff)
      )}`
    )
  } else {
    reasons.push(`剩余 ${n} 箱平均 ${fmtMoney(mean)}，与报价持平`)
  }
  reasons.push(`继续的期望收益比接受报价${evDiff >= 0 ? '多' : '少'} ${fmtMoney(Math.abs(evDiff))}`)
  if (countAbove > countEqual + countBelow) {
    reasons.push(`${n} 个可能金额中有 ${countAbove} 个高于报价`)
  } else if (countBelow > countAbove + countEqual) {
    reasons.push(`${n} 个可能金额中有 ${countBelow} 个低于报价`)
  } else {
    reasons.push(`高于 / 等于 / 低于报价分别为 ${countAbove} / ${countEqual} / ${countBelow} 档`)
  }

  const risks: string[] = []
  if (countBelow > 0) {
    risks.push(
      `仍有 ${Math.round((countBelow / n) * 100)}% 概率开出低于报价的箱子，最低可能 ${fmtMoney(
        remaining[0] ?? 0
      )}`
    )
  }
  risks.push(`后续银行家报价可能变化，初始箱金额仍未揭晓`)

  return {
    offer,
    remaining,
    min: remaining[0] ?? 0,
    max: remaining[remaining.length - 1] ?? 0,
    mean,
    median,
    countAbove,
    countEqual,
    countBelow,
    pAbove: countAbove / n,
    pEqual: countEqual / n,
    pBelow: countBelow / n,
    evContinue: mean,
    evDeal: offer,
    evDiff,
    recommendation,
    confidence,
    reasons,
    risks
  }
}

export function recommendationText(r: AiReport): string {
  if (r.recommendation === 'deal') return '成 交'
  if (r.recommendation === 'no_deal') return '继 续 开 箱'
  return '中 性'
}

export function recommendationCn(r: AiReport): string {
  if (r.recommendation === 'deal') return '建议接受报价'
  if (r.recommendation === 'no_deal') return '建议继续博弈'
  return '中性参考'
}

/** 结算规则（PRD 4.5 / 4.6 / 11），全部整数分运算 */
export function settle(
  decision: Decision,
  offer: number,
  caseAmount: number,
  poolBefore: number,
  poolCap: number | null,
  opts: { forfeit?: boolean } = {}
): {
  employeePrize: number
  employeeDiff: number
  poolDeltaRaw: number
  poolDelta: number
  poolAfter: number
  clamp: 'bottom' | 'top' | null
  poolDeltaSource: 'deal_diff' | 'forfeited_offer' | 'none'
  forfeitedOffer: boolean
  forfeitedDelta: number
} {
  const forfeit = !!opts.forfeit && offer > caseAmount
  let poolAfter = poolBefore
  let poolDeltaRaw = 0
  let clamp: 'bottom' | 'top' | null = null
  let source: 'deal_diff' | 'forfeited_offer' | 'none' = 'none'
  let employeePrize = caseAmount
  let employeeDiff = 0
  let forfeitedOffer = false
  let forfeitedDelta = 0

  if (decision === 'deal') {
    source = 'deal_diff'
    employeePrize = offer
    employeeDiff = offer - caseAmount
    poolDeltaRaw = caseAmount - offer
    poolAfter = poolBefore + poolDeltaRaw
    if (poolAfter < 0) {
      poolAfter = 0
      clamp = 'bottom'
    }
    if (poolCap != null && poolAfter > poolCap) {
      poolAfter = poolCap
      clamp = 'top'
    }
  } else if (forfeit) {
    source = 'forfeited_offer'
    forfeitedOffer = true
    forfeitedDelta = offer - caseAmount
    poolDeltaRaw = forfeitedDelta
    poolAfter = poolBefore + poolDeltaRaw
    if (poolAfter < 0) {
      poolAfter = 0
      clamp = 'bottom'
    }
    if (poolCap != null && poolAfter > poolCap) {
      poolAfter = poolCap
      clamp = 'top'
    }
  }

  return {
    employeePrize,
    employeeDiff,
    poolDeltaRaw,
    poolDelta: poolAfter - poolBefore,
    poolAfter,
    clamp,
    poolDeltaSource: source,
    forfeitedOffer,
    forfeitedDelta
  }
}

/** AI 结论的一句话说明（只在结论区展示） */
export function aiSummary(r: AiReport): string {
  const ev = fmtSignedMoney(r.evDiff)
  if (r.recommendation === 'deal') {
    return `剩余 ${r.remaining.length} 箱平均 ${fmtMoney(r.mean)}，低于报价 ${fmtMoney(
      Math.abs(r.evDiff)
    )}；接受报价可先锁定 ${fmtMoney(r.offer)}。`
  }
  if (r.recommendation === 'no_deal') {
    return `剩余 ${r.remaining.length} 箱平均 ${fmtMoney(r.mean)}，继续的期望收益比接受报价多 ${fmtMoney(
      Math.abs(r.evDiff)
    )}（期望差 ${ev}）。`
  }
  return `剩余平均 ${fmtMoney(r.mean)} 与报价 ${fmtMoney(r.offer)} 接近，期望差 ${ev}，两个方向都没有明显优势。`
}

export { fmtAmount }
