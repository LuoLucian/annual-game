import type { PageId, SessionState, TableState } from './types'
import { applyEvents, createSession } from './match'
import { aiRevealMs } from './match'
import { yuan } from './money'

interface HistoricalSpec {
  offer: number
  caseAmount: number
  decision: 'deal' | 'no_deal'
}

/** 已结算桌的示例结果：一正、一不变、一负，覆盖银行家奖金池三种走向 */
const HISTORY: HistoricalSpec[] = [
  { offer: yuan(800), caseAmount: yuan(1200), decision: 'deal' },
  { offer: yuan(1200), caseAmount: yuan(2500), decision: 'no_deal' },
  { offer: yuan(800), caseAmount: yuan(1200), decision: 'deal' }
]

const ROUND1_OPENED = [yuan(10), yuan(20), yuan(50)]
const ROUND2_OPENED = [yuan(100)]

function tableNo(state: SessionState, no: number): TableState {
  return state.tables.find((t) => t.no === no)!
}

function caseNoOf(t: TableState, amount: number): number {
  return t.cases.find((c) => c.amount === amount)?.no ?? 0
}

function settleHistory(state: SessionState, no: number, spec: HistoricalSpec) {
  const t = tableNo(state, no)
  const initial = caseNoOf(t, spec.caseAmount)
  applyEvents(state, [
    { type: 'table_started', tableNo: no },
    { type: 'initial_case_selected', tableNo: no, caseNo: initial },
    { type: 'banker_offer_submitted', tableNo: no, roundNo: 1, offer: spec.offer },
    { type: 'representative_decision', tableNo: no, decision: spec.decision },
    { type: 'settlement_completed', tableNo: no }
  ])
}

function openCases(state: SessionState, no: number, amounts: number[]) {
  applyEvents(
    state,
    amounts.map((amount) => ({
      type: 'case_opened' as const,
      tableNo: no,
      caseNo: caseNoOf(tableNo(state, no), amount)
    }))
  )
}

function vote(state: SessionState, no: number, deal: number, noDeal: number) {
  const events = [
    ...Array.from({ length: deal }, () => ({ type: 'vote_submitted' as const, tableNo: no, choice: 'deal' as const })),
    ...Array.from({ length: noDeal }, () => ({ type: 'vote_submitted' as const, tableNo: no, choice: 'no_deal' as const }))
  ]
  applyEvents(state, events)
}

/**
 * 构造用于评审的静态场景：pages 参数直达任意页面时，箱子状态、开箱数、投票、银行家奖金池
 * 与结算数值必须自洽，不能是「只有版式没有数据」的空壳。
 */
export function buildScenario(patch: Parameters<typeof createSession>[0], page: PageId, seed = 20260101): SessionState {
  const state = createSession(patch, seed)
  const count = state.config.tableCount
  const cur = Math.min(3, count)

  for (let i = 1; i < cur; i++) settleHistory(state, i, HISTORY[i - 1])

  state.currentTableNo = cur
  const t = tableNo(state, cur)
  const initial = caseNoOf(t, yuan(1200))

  if (page === 'standby') {
    state.page = 'standby'
    return state
  }

  if (page === 'select') {
    applyEvents(state, [{ type: 'table_started', tableNo: cur }])
    t.cases.forEach((c) => (c.status = 'sealed'))
    const picked = t.cases.find((c) => c.no === initial)!
    picked.status = 'initial'
    t.initialNo = picked.no
    t.initialSelectedAt = Date.now()
    t.stage = 'selecting'
    state.page = 'select'
    return state
  }

  applyEvents(state, [
    { type: 'table_started', tableNo: cur },
    { type: 'initial_case_selected', tableNo: cur, caseNo: initial }
  ])
  openCases(state, cur, ROUND1_OPENED)
  applyEvents(state, [
    { type: 'banker_offer_submitted', tableNo: cur, offer: yuan(600) }
  ])
  vote(state, cur, 5, 4)
  applyEvents(state, [
    { type: 'representative_decision', tableNo: cur, decision: 'no_deal' },
    { type: 'round_continue', tableNo: cur }
  ])
  openCases(state, cur, ROUND2_OPENED)

  if (page === 'opening') {
    state.page = 'opening'
    return state
  }

  applyEvents(state, [
    { type: 'banker_offer_submitted', tableNo: cur, offer: yuan(800) }
  ])
  vote(state, cur, 6, 3)

  if (page === 'offer') {
    state.page = 'offer'
    return state
  }

  applyEvents(state, [
    { type: 'ai_analysis_started', tableNo: cur },
    { type: 'ai_analysis_completed', tableNo: cur }
  ])

  if (page === 'ai') {
    state.aiRevealAt = Date.now() + aiRevealMs(state.config)
    state.page = 'ai'
    return state
  }
  state.aiRevealAt = Date.now() - 1

  if (page === 'decision') {
    applyEvents(state, [{ type: 'representative_decision', tableNo: cur, decision: 'deal' }])
    return state
  }

  applyEvents(state, [
    { type: 'representative_decision', tableNo: cur, decision: 'deal' },
    { type: 'settlement_completed', tableNo: cur }
  ])

  if (page === 'settle') {
    state.page = 'settle'
    return state
  }

  if (page === 'board') {
    state.page = 'board'
    return state
  }

  return state
}
