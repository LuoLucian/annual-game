import type { SessionState } from './types'
import { currentRound } from './match'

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
      const r = currentRound(t)
      const left = Math.max(0, r.targetCount - r.openedNos.length)
      return left > 0
        ? { text: '等待开箱', detail: `第 ${t.roundNo} 批 · 还剩 ${left} 个箱子`, tone: 'live' }
        : { text: '等待银行家报价', detail: `第 ${t.roundNo} 批已开满`, tone: 'wait' }
    }
    case 'offer': {
      const r = currentRound(t)
      if (r.status !== 'open') {
        return { text: '等待决策', detail: '桌代表口头决策中，由后台代确认', tone: 'wait' }
      }
      const base = t.voteBase ?? 0
      return { text: '投票进行中', detail: `已投 ${r.votes.deal + r.votes.noDeal} 人 / ${base} 人`, tone: 'live' }
    }
    case 'ai':
      return { text: 'AI 分析中', detail: '结论仅作现场参考', tone: 'ai' }
    case 'decision':
      return { text: '等待结算', detail: '桌代表已决策 · 后台确认结算', tone: 'wait' }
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
