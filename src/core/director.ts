import type { GameEvent, SessionState } from './types'
import { applyEvents } from './match'
import { currentTable, lastOffer, remainingAmounts, currentRound } from './match'
import { mulberry32 } from './rng'

interface DirectorOptions {
  speed?: number
  aiEnabled?: boolean
  loop?: boolean
  seed?: number
}

/**
 * 演示导演：按 PRD 事件序列驱动状态机，等价于「后台操作员 + 银行家 + 员工投票」的合成数据源。
 * 接入真实后端后停用它即可，页面与状态机完全复用。
 */
export class Director {
  private timer: ReturnType<typeof setTimeout> | null = null
  private rng: () => number
  private speed: number
  private aiEnabled: boolean
  private loop: boolean
  private stopped = false
  public paused = false

  constructor(
    private state: SessionState,
    private notify: () => void,
    opts: DirectorOptions = {}
  ) {
    this.speed = Math.max(0.2, opts.speed ?? 1)
    this.aiEnabled = opts.aiEnabled ?? true
    this.loop = opts.loop ?? true
    this.rng = mulberry32((opts.seed ?? state.seed) + 9973)
  }

  start(delay = 900) {
    this.stopped = false
    this.schedule(delay)
  }

  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  pause() {
    this.paused = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  resume() {
    if (!this.paused) return
    this.paused = false
    this.schedule(500)
  }

  private schedule(ms: number) {
    if (this.stopped || this.paused) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.step(), Math.max(60, ms / this.speed))
  }

  private step() {
    if (this.stopped || this.paused) return
    const plan = this.plan()
    if (!plan) return
    applyEvents(this.state, plan.events)
    this.notify()
    this.schedule(plan.delay)
  }

  private randomCaseNo(noInitial = true): number {
    const t = currentTable(this.state)
    const pool = t.cases.filter((c) => c.status === 'sealed' && (!noInitial || c.no !== t.initialNo))
    return pool[Math.floor(this.rng() * pool.length)]?.no ?? 0
  }

  private bankerOffer(): number {
    const t = currentTable(this.state)
    const amounts = remainingAmounts(t)
    const mean = amounts.reduce((a, b) => a + b, 0) / (amounts.length || 1)
    const factor = [0.55, 0.72, 0.88, 0.95][Math.min(t.roundNo - 1, 3)]
    const jitter = 0.94 + this.rng() * 0.12
    const raw = mean * factor * jitter
    // 银行家报价取整到百元，且不超过剩余均值（报价参考区间不显示在大屏）
    return Math.max(100, Math.round(Math.min(raw, mean) / 10000) * 10000)
  }

  private plan(): { delay: number; events: GameEvent[] } | null {
    const s = this.state
    const t = currentTable(s)
    const tableNo = t.no

    if (s.page === 'standby') {
      if (t.stage === 'waiting') return { delay: 2600, events: [{ type: 'table_started', tableNo }] }
      if (t.stage === 'settled') {
        const next = s.tables.find((x) => x.stage !== 'settled' && x.no > tableNo)
        if (next) return { delay: 3600, events: [{ type: 'table_changed', tableNo: next.no }] }
        if (s.tables.every((x) => x.stage === 'settled')) {
          return { delay: 3000, events: [{ type: 'show_page', page: 'board' }] }
        }
      }
      return { delay: 2600, events: [{ type: 'table_started', tableNo }] }
    }

    if (s.page === 'select' || t.stage === 'selecting') {
      const pool = t.cases.filter((c) => c.status === 'sealed')
      if (!pool.length) return null
      const pick = pool[Math.floor(this.rng() * pool.length)]
      return { delay: 2400, events: [{ type: 'initial_case_selected', tableNo, caseNo: pick.no }] }
    }

    if (s.page === 'opening') {
      const r = currentRound(t)
      if (r.targetCount > 0 && r.openedNos.length < r.targetCount) {
        const no = this.randomCaseNo()
        if (!no) return null
        return { delay: 1650, events: [{ type: 'case_opened', tableNo, caseNo: no }] }
      }
      // 报价与开箱解耦：只要本轮报价次数未用完就报价，否则进入下一轮开箱
      if ((r.offerCount ?? 0) < (s.config.offerLimit ?? 2) && r.offer == null) {
        return {
          delay: 2200,
          events: [{ type: 'banker_offer_submitted', tableNo, offer: this.bankerOffer() }]
        }
      }
      if (t.roundNo < s.config.rounds) {
        return { delay: 1600, events: [{ type: 'round_continue', tableNo }] }
      }
      return null
    }

    if (s.page === 'offer') {
      const r = currentRound(t)
      const total = r.votes.deal + r.votes.noDeal
      if (total < Math.max(1, (t.voteBase ?? 1) - 1)) {
        const offer = r.offer ?? 0
        const amounts = remainingAmounts(t)
        const mean = amounts.reduce((a, b) => a + b, 0) / (amounts.length || 1)
        const pDeal = Math.min(0.86, Math.max(0.14, 0.5 + (offer - mean) / (mean || 1)))
        const choice = this.rng() < pDeal ? 'deal' : 'no_deal'
        return { delay: 320, events: [{ type: 'vote_submitted', tableNo, choice }] }
      }
      if (this.aiEnabled && !t.aiUsed) {
        // 计算瞬间完成，但结论由状态机锁定 aiRevealSec 秒（默认 5）后才允许出现
        return {
          delay: 1400,
          events: [
            { type: 'ai_analysis_started', tableNo },
            { type: 'ai_analysis_completed', tableNo }
          ]
        }
      }
      if (t.roundNo < s.config.rounds) {
        return {
          delay: 1600,
          events: [
            { type: 'representative_decision', tableNo, decision: 'no_deal' },
            { type: 'round_continue', tableNo }
          ]
        }
      }
      return { delay: 2200, events: this.finalChoice(t.no) }
    }

    if (s.page === 'ai') {
      const remain = s.aiRevealAt - Date.now()
      if (remain > 200) return { delay: remain, events: [] }
      if (t.roundNo < s.config.rounds) {
        return {
          delay: 4200,
          events: [
            { type: 'representative_decision', tableNo, decision: 'no_deal' },
            { type: 'round_continue', tableNo }
          ]
        }
      }
      return { delay: 4200, events: this.finalChoice(t.no) }
    }

    if (s.page === 'decision') {
      return { delay: 3000, events: [{ type: 'settlement_completed', tableNo }] }
    }

    if (s.page === 'settle') {
      const next = s.tables.find((x) => x.stage !== 'settled' && x.no > tableNo)
      if (next) return { delay: 3800, events: [{ type: 'table_changed', tableNo: next.no }] }
      return { delay: 3800, events: [{ type: 'show_page', page: 'board' }] }
    }

    if (s.page === 'board') {
      if (this.loop) {
        return { delay: 8000, events: [{ type: 'session_reset' }] }
      }
      return null
    }

    return null
  }

  /** 最终决策：优先参考 AI，其次比较报价与剩余均值 */
  private finalChoice(tableNo: number): GameEvent[] {
    const t = this.state.tables.find((x) => x.no === tableNo)!
    const offer = lastOffer(t) ?? 0
    const amounts = remainingAmounts(t)
    const mean = amounts.reduce((a, b) => a + b, 0) / (amounts.length || 1)
    let preferNoDeal = mean > offer
    if (t.ai) preferNoDeal = t.ai.recommendation === 'no_deal'
    // 保留 20% 的「逆 AI / 逆期望」戏剧性
    const flip = this.rng() < 0.2
    const decision = flip ? (preferNoDeal ? 'deal' : 'no_deal') : preferNoDeal ? 'no_deal' : 'deal'
    return [{ type: 'representative_decision', tableNo, decision }]
  }
}
