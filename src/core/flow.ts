import type { SessionState } from './types'
import { currentRound, firstOfferNeed } from './match'
import { openedCount } from './tiers'

export type FlowTone = 'live' | 'wait' | 'done' | 'ai'

export interface FlowHint {
  text: string
  detail: string
  tone: FlowTone
}

/**
 * 大屏常驻流程提示：按当前阶段自动切换文案（PRD v3.4）。
 * 文案只描述「现场在等什么」，不复述比分与金额，避免与主舞台信息重复。
 */
export function flowHint(s: SessionState): FlowHint {
  const t = s.tables.find((x) => x.no === s.currentTableNo) ?? s.tables[0]
  const settled = !!t?.settle || t?.stage === 'settled'
  if (t && settled) {
    return {
      text: '本桌已结束',
      detail: t.settle?.earlyOpen ? '已提前开箱 · 等待下一桌' : '结果已公布 · 等待下一桌',
      tone: 'done'
    }
  }
  if (!t) return { text: '等待入场', detail: '请员工扫码加入本桌', tone: 'wait' }

  switch (s.page) {
    case 'standby':
      return { text: '等待入场', detail: `员工 ${t.no} 桌 · 扫码加入后开始`, tone: 'wait' }
    case 'select':
      return { text: '等待选择初始宝箱', detail: `员工 ${t.no} 桌 · 第 ${t.roundNo} 批`, tone: 'live' }
    case 'opening': {
      if (t.stage === 'called') {
        return { text: '银行家正在报价', detail: '开箱已暂停 · 等待正式报价', tone: 'wait' }
      }
      const opened = openedCount(t)
      const total = Math.max(1, (s.config.caseAmounts?.length ?? 12) - 1)
      const firstNeed = firstOfferNeed(s.config)
      return opened < firstNeed
        ? {
            text: '等待开箱',
            detail: `已开 ${opened} / ${total} 箱 · 开满前 ${firstNeed} 箱后银行家可叫停报价`,
            tone: 'live'
          }
        : {
            text: '等待银行家报价',
            detail: `已开 ${opened} / ${total} 箱 · 银行家可随时叫停报价`,
            tone: 'wait'
          }
    }
    case 'offer': {
      const r = currentRound(t)
      if (r.status !== 'open') {
        return { text: '等待决策', detail: '桌代表口头决策中，由后台代确认', tone: 'wait' }
      }
      const base = t.voteBase ?? 0
      return { text: '银行家已报价', detail: `请桌代表做出选择 · 已投 ${r.votes.deal + r.votes.noDeal} 人 / ${base} 人`, tone: 'live' }
    }
    case 'ai':
      return { text: 'AI 分析中', detail: '结论仅作现场参考', tone: 'ai' }
    case 'decision':
      return t.decision === 'no_deal'
        ? { text: '继续开箱', detail: '桌代表已决策 · 10 秒后回到开箱页', tone: 'wait' }
        : { text: '成交确认', detail: '桌代表已选择成交 · 5 秒后自动进入结算', tone: 'done' }
    case 'board':
      return {
        text: '全场总榜',
        detail: `${s.tables.filter((x) => x.stage === 'settled').length} / ${s.tables.length} 桌已结束`,
        tone: 'wait'
      }
    default:
      return { text: '等待入场', detail: '请员工扫码加入本桌', tone: 'wait' }
  }
}
