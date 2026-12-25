import type {
  Decision,
  GameCase,
  GameEvent,
  RoundState,
  SessionConfig,
  SessionState,
  TableState
} from './types'
import { normalizeConfig, openableTotal, tierOf } from './config'
import { mulberry32, shuffle } from './rng'
import { computeAiReport, settle } from './ai'

/** AI 首帧计算过程默认停留：5 秒（后台可通过 aiRevealSec 配置） */
export const AI_REVEAL_SEC_DEFAULT = 5

/** 取 AI 计算过程停留毫秒数（配置优先，默认 5 秒） */
export function aiRevealMs(config?: Partial<SessionConfig>): number {
  const sec = Number(config?.aiRevealSec ?? AI_REVEAL_SEC_DEFAULT)
  return Math.max(1, Number.isFinite(sec) ? sec : AI_REVEAL_SEC_DEFAULT) * 1000
}

function makeCase(no: number, amount: number, tier: GameCase['tier']): GameCase {
  return { no, amount, tier, status: 'sealed' }
}

function makeRound(no: number, targetCount: number): RoundState {
  return {
    no,
    offer: null,
    offerCount: 0,
    offerVersion: null,
    offerRevisions: 0,
    offerHistory: [],
    superseded: [],
    targetCount,
    openedNos: [],
    votes: { deal: 0, noDeal: 0 },
    status: 'pending',
    openedAt: null,
    archivedAt: null
  }
}

/** 银行家最早可叫停/报价前必须开满的箱数：取首批开箱数（默认 3） */
export function firstOfferNeed(config: SessionConfig): number {
  const raw = Number(config.openPerRound?.[0] ?? 3)
  const want = Number.isFinite(raw) ? Math.max(1, Math.round(raw)) : 3
  return Math.min(want, Math.max(1, openableTotal(config)))
}

/** 每桌独立洗牌：箱号固定 1..12，金额按本桌种子打乱 */
export function createTable(config: SessionConfig, no: number, seed: number): TableState {
  const rng = mulberry32(seed + no * 7919)
  const shuffled = shuffle(config.caseAmounts, rng)
  return {
    no,
    name: `员工 ${no} 桌`,
    stage: 'waiting',
    cases: shuffled.map((def, i) => makeCase(i + 1, def.amount, def.tier)),
    initialNo: null,
    initialSelectedAt: 0,
    roundNo: 1,
    rounds: [makeRound(1, 0)],
    ai: null,
    aiUsed: false,
    aiCount: 0,
    aiStartedAt: null,
    aiOfferVersion: null,
    offerSeq: 0,
    voteBase: config.votersPerTable,
    decision: null,
    settle: null,
    voters: config.votersPerTable
  }
}

export function createSession(patch: Partial<SessionConfig>, seed = 20260101): SessionState {
  const config = normalizeConfig(patch)
  const tables = Array.from({ length: config.tableCount }, (_, i) =>
    createTable(config, i + 1, seed)
  )
  return {
    config,
    tables,
    currentTableNo: 1,
    page: 'standby',
    aiRevealAt: 0,
    leaderPool: config.leaderInitialPool,
    leaderPoolInitial: config.leaderInitialPool,
    poolAdjust: 0,
    seed,
    online: true,
    aiReturnAt: 0,
    aiReturnTo: 'offer'
  }
}

export function currentTable(state: SessionState): TableState {
  return state.tables.find((t) => t.no === state.currentTableNo) ?? state.tables[0]
}

export function currentRound(table: TableState): RoundState {
  return table.rounds.find((r) => r.no === table.roundNo) ?? table.rounds[table.rounds.length - 1]
}

function ensureRound(table: TableState, no: number, config: SessionConfig): RoundState {
  let r = table.rounds.find((x) => x.no === no)
  if (!r) {
    r = makeRound(no, config.openPerRound[no - 1] ?? config.openPerRound[config.openPerRound.length - 1] ?? 1)
    table.rounds.push(r)
  }
  return r
}

/** 当前批次是否有待决报价（投票阶段） */
export function pendingOffer(table: TableState): RoundState | null {
  const r = currentRound(table)
  if (r.offer == null || r.offerVersion == null) return null
  if (r.status !== 'open') return null
  return r
}

/** 本轮报价剩余次数（每轮最多 offerLimit 次，默认 2 次；新轮次重新计数） */
export function offerLeft(table: TableState, config: SessionConfig): number {
  const r = currentRound(table)
  const used = r?.offerCount ?? r?.offerHistory?.length ?? 0
  return Math.max(0, (config.offerLimit ?? 2) - used)
}

/** 同步大屏扁平字段：快照初始化后，事件流也要让报价次数 / 叫停计时保持实时 */
function syncRoundQuota(table: TableState, config: SessionConfig): void {
  const r = currentRound(table)
  table.roundOfferCount = r?.offerCount ?? r?.offerHistory?.length ?? 0
  table.offerLimit = config.offerLimit ?? 2
  table.offerLeft = Math.max(0, table.offerLimit - table.roundOfferCount)
}

/** 完整轮次后返回开箱页时，服务端会附带银行家 AI 剩余提示次数 */
function syncBankerAiLeft(table: TableState, event: GameEvent): void {
  const left = (event as { bankerAiLeft?: number }).bankerAiLeft
  if (typeof left === 'number') table.bankerAiLeft = left
}

/** 已开箱数（不含初始箱） */
export function openedCount(table: TableState): number {
  return table.cases.filter((c) => c.status === 'opened').length
}

export function remainingCases(table: TableState): GameCase[] {
  return table.cases.filter((c) => c.status !== 'opened')
}

export function openedCases(table: TableState): GameCase[] {
  return table.cases.filter((c) => c.status === 'opened')
}

export function remainingAmounts(table: TableState): number[] {
  return remainingCases(table)
    .map((c) => c.amount)
    .sort((a, b) => a - b)
}

export function openedThisRound(table: TableState): GameCase[] {
  const r = currentRound(table)
  return r.openedNos.map((no) => table.cases.find((c) => c.no === no)!).filter(Boolean)
}

export function totalPrize(state: SessionState): number {
  return state.tables.reduce((sum, t) => sum + (t.settle?.employeePrize ?? 0), 0)
}

export function settledTables(state: SessionState): TableState[] {
  return state.tables.filter((t) => t.stage === 'settled')
}

export function lastOffer(table: TableState): number | null {
  for (let i = table.rounds.length - 1; i >= 0; i--) {
    if (table.rounds[i].offer != null) return table.rounds[i].offer
  }
  return null
}

export function latestAiReport(table: TableState): ReturnType<typeof computeAiReport> | null {
  if (table.ai) return table.ai
  const offer = lastOffer(table)
  if (offer == null || !table.initialNo) return null
  return computeAiReport(table.cases, offer)
}

function syncPool(state: SessionState) {
  // 银行家奖金池 = 初始池 + 已结算桌的池变化 + 人工修正偏移（变化值已在结算时做过下限 0 / 封顶）
  const delta = state.tables.reduce((acc, t) => acc + (t.settle?.poolDelta ?? 0), 0)
  state.leaderPool = Math.max(0, state.leaderPoolInitial + delta + (state.poolAdjust ?? 0))
}

/**
 * 唯一的状态变更入口：演示脚本与真实后端（WebSocket / SSE）都通过 PRD 事件驱动，
 * 接入后端时只需替换数据源，无需改动任何页面组件。
 */
export function applyEvent(state: SessionState, event: GameEvent): void {
  const now = Date.now()
  const at = event.at ?? now
  const config = state.config
  const tableOf = (no: number) => state.tables.find((t) => t.no === no)

  if (event.type === 'show_page') {
    state.page = event.page
    if (event.page !== 'ai') state.aiReturnAt = 0
    return
  }

  if (event.type === 'ai_returned') {
    state.page = event.page ?? state.aiReturnTo ?? 'offer'
    state.aiReturnAt = 0
    return
  }

  if (event.type === 'session_reset') {
    const fresh = createSession(config, state.seed + 1)
    Object.assign(state, fresh)
    return
  }

  if (event.type === 'manual_pool') {
    const delta = state.tables.reduce((acc, t) => acc + (t.settle?.poolDelta ?? 0), 0)
    state.poolAdjust = event.leaderPool - state.leaderPoolInitial - delta
    syncPool(state)
    return
  }

  if (event.type === 'screen_control_set') {
    state.screenControl = {
      enabled: !!event.enabled,
      idleMin: state.screenControl?.idleMin ?? state.config.screenIdleMin ?? 10
    }
    return
  }

  const table = tableOf(event.tableNo)

  // 服务端随事件下发的各桌已扫码人数：换桌 / 清空登记 / 重开本桌后立即同步，不用等下一次快照
  const joinCounts = (event as { joinCounts?: Record<string, number> }).joinCounts
  if (joinCounts) {
    state.tables.forEach((t) => {
      const n = joinCounts[String(t.no)]
      if (typeof n === 'number') {
        t.voteBase = n
        t.joined = n
      }
    })
  }
  if (!table) return

  // 服务端在事件里带上最新扫码人数：大屏不用等下一次快照也能显示「已投 x / y 人」
  if (typeof (event as { voteBase?: number }).voteBase === 'number') {
    table.voteBase = (event as { voteBase?: number }).voteBase
  }

  switch (event.type) {
    case 'table_changed': {
      state.currentTableNo = event.tableNo
      state.page = 'standby'
      break
    }
    case 'table_started': {
      state.currentTableNo = event.tableNo
      table.stage = 'selecting'
      if (table.amountsDrawn == null) table.amountsDrawn = config.amountMode !== 'budget'
      state.page = 'select'
      break
    }
    case 'table_reset': {
      // 异常兜底：重开本桌（保持本桌种子，箱号金额映射不变）
      const idx = state.tables.findIndex((t) => t.no === table.no)
      const fresh = createTable(config, table.no, state.seed)
      if (config.amountMode === 'budget') {
        fresh.amountsDrawn = false
        fresh.amounts = []
        fresh.cases.forEach((c) => {
          c.amount = 0
        })
      }
      state.tables[idx] = fresh
      state.currentTableNo = table.no
      state.page = 'standby'
      syncPool(state)
      break
    }
    case 'table_amounts_drawn': {
      table.amountsDrawn = true
      const evAmounts = (event as { amounts?: number[] }).amounts
      if (Array.isArray(evAmounts)) table.amounts = evAmounts.slice()
      break
    }
    case 'initial_case_selected': {
      const target = table.cases.find((c) => c.no === event.caseNo)
      if (!target) return
      table.cases.forEach((c) => {
        if (c.status === 'initial') c.status = 'sealed'
      })
      target.status = 'initial'
      table.initialNo = target.no
      table.initialSelectedAt = at
      table.stage = 'opening'
      table.roundNo = 1
      table.rounds = [makeRound(1, 0)]
      table.decision = null
      table.settle = null
      table.ai = null
      table.aiUsed = false
      table.aiCount = 0
      table.aiStartedAt = null
      table.aiOfferVersion = null
      table.offerSeq = 0
      table.callStopPaused = false
      table.callStopDeadlineAt = 0
      syncRoundQuota(table, config)
      state.aiReturnAt = 0
      state.currentTableNo = table.no
      state.page = 'opening'
      break
    }
    case 'case_opened': {
      const target = table.cases.find((c) => c.no === event.caseNo)
      if (!target || target.status !== 'sealed') return
      target.status = 'opened'
      if (typeof event.amount === 'number') target.amount = event.amount
      target.openedAt = at
      const r = ensureRound(table, table.roundNo, config)
      if (!r.openedNos.includes(target.no)) r.openedNos.push(target.no)
      // 开下一个箱子后重新获得完整报价次数
      if (r.offer == null) r.offerCount = 0
      table.callStopPaused = false
      table.callStopDeadlineAt = 0
      syncRoundQuota(table, config)
      table.stage = 'opening'
      state.currentTableNo = table.no
      state.page = 'opening'
      // 累计 11 箱全部开出：自动终局，停止报价，公开初始箱金额并按未成交结算
      if (openedCount(table) >= openableTotal(config)) {
        const initial = table.cases.find((c) => c.status === 'initial')
        // 自动开初始箱同样与银行家最后一次报价比较结算
        const offer = lastOffer(table) ?? 0
        const pending = r.offer != null && r.status === 'open'
        if (initial) {
          initial.status = 'opened'
          initial.openedAt = at
          const calc = settle('no_deal', offer, initial.amount, state.leaderPool, config.leaderPoolCap, {
            forfeit: offer > 0
          })
          table.decision = 'no_deal'
          table.settle = {
            decision: 'no_deal',
            bankerOffer: offer,
            initialNo: initial.no,
            caseAmount: initial.amount,
            poolBefore: state.leaderPool,
            ...calc,
            earlyOpen: false,
            autoFinal: true,
            abandonedOffer: offer > 0,
            settledAt: at
          }
          table.stage = 'settled'
          if (pending) r.offerStatus = offer > initial.amount ? 'forfeited' : 'dropped'
          table.rounds.forEach((x) => {
            if (x.status === 'open') x.status = 'locked'
          })
          syncPool(state)
          state.page = 'settle'
        }
      }
      break
    }
    case 'call_stop': {
      if (table.stage === 'settled' || table.stage === 'offered' || table.stage === 'decided') return
      if (table.stage !== 'opening') return
      table.stage = 'called'
      table.callStopPaused = false
      if (event.deadlineAt !== undefined) table.callStopDeadlineAt = Number(event.deadlineAt) || 0
      state.currentTableNo = table.no
      break
    }
    case 'call_stop_cancel': {
      if (table.stage !== 'called') return
      // 报价超时恢复开箱：消耗本轮 1 次报价次数（后台手动撤销不计次）
      if (event.reason === 'timeout') {
        const r = currentRound(table)
        const used = r.offerCount ?? r.offerHistory?.length ?? 0
        const limit = config.offerLimit ?? 2
        r.offerCount = Math.min(limit, used + 1)
      }
      table.callStopPaused = false
      table.callStopDeadlineAt = 0
      syncRoundQuota(table, config)
      table.stage = 'opening'
      state.currentTableNo = table.no
      state.page = 'opening'
      break
    }
    case 'banker_offer_submitted': {
      if (table.stage !== 'opening' && table.stage !== 'called' && table.stage !== 'offered') return
      if (!table.initialNo) return
      const r = currentRound(table)
      // 待决报价含投票已锁定但尚未决策的情况，此时仍允许银行家改价一次
      const pending = r.offer != null && r.offerVersion != null && (table.stage === 'offered' || r.status === 'open')
      const asRevision = !!event.asRevision
      const roundOfferUsed = r.offerCount ?? r.offerHistory?.length ?? 0
      if (roundOfferUsed >= (config.offerLimit ?? 2)) return
      if (pending) {
        if (!asRevision) return
        if ((config.maxRevisionsPerOffer ?? 1) <= 0) return
        if ((r.offerRevisions ?? 0) >= (config.maxRevisionsPerOffer ?? 1)) return
        if (event.offerVersion != null && Number(event.offerVersion) !== r.offerVersion) return
      } else {
        if (asRevision) return
      }
      // 报价更新：旧票置 superseded 并清空，投票重新开启
      r.superseded ??= []
      Object.entries(r.ballots ?? {}).forEach(([voterId, b]) => {
        r.superseded.push({ voterId, choice: b.choice, at: b.at, version: r.offerVersion ?? 0 })
      })
      r.ballots = {}
      r.votes = { deal: 0, noDeal: 0 }
      table.offerSeq = (table.offerSeq ?? 0) + 1
      r.offerCount = roundOfferUsed + 1
      r.offer = event.offer
      r.offerVersion = table.offerSeq
      r.offerRevisions = pending ? (r.offerRevisions ?? 0) + 1 : 0
      r.offerStatus = 'pending'
      r.status = 'open'
      r.openedAt = at
      r.offerHistory ??= []
      r.offerHistory.push({ version: r.offerVersion, offer: event.offer, at, revision: r.offerRevisions })
      table.callStopPaused = false
      table.callStopDeadlineAt = 0
      syncRoundQuota(table, config)
      table.stage = 'offered'
      state.currentTableNo = table.no
      state.page = 'offer'
      break
    }
    case 'vote_submitted':
    case 'vote_updated': {
      const r = currentRound(table)
      // 服务端下发 tallies 时以它为唯一权威：快照会清空本地 ballots，
      // 若再用本地 ballots 重算，票数会被打回 1
      const authoritative = event.tallies
      if (authoritative) r.votes = { deal: authoritative.deal, noDeal: authoritative.noDeal }
      if (r.status !== 'open') return
      if (event.offerVersion != null && Number(event.offerVersion) !== r.offerVersion) return
      if (event.voterId) {
        // 同一员工本轮只保留一个选择：改票覆盖原记录，不重复计数
        const ballots = (r.ballots ??= {})
        ballots[event.voterId] = { choice: event.choice, at, version: r.offerVersion }
        if (!authoritative) {
          let deal = 0
          let noDeal = 0
          Object.values(ballots).forEach((b) => (b.choice === 'deal' ? (deal += 1) : (noDeal += 1)))
          r.votes = { deal, noDeal }
        }
        return
      }
      if (authoritative) return
      if (event.choice === 'deal') r.votes.deal += 1
      else r.votes.noDeal += 1
      break
    }
    case 'vote_clear': {
      const r = currentRound(table)
      r.votes = { deal: 0, noDeal: 0 }
      r.ballots = {}
      break
    }
    case 'vote_lock': {
      const r = currentRound(table)
      if (r.status === 'open') r.status = 'locked'
      break
    }
    case 'round_continue': {
      // 与后端 engine 保持一致：不再限制批次推进与最大轮次，决策「继续开箱」后直接进入下一轮
      if (table.stage === 'settled') return
      const r = currentRound(table)
      if (r.status === 'open') return
      if (table.stage === 'decided' && table.decision === 'deal') return
      const prevUsed = r.offerCount ?? r.offerHistory?.length ?? 0
      r.status = 'archived'
      r.archivedAt = at
      table.decision = null
      table.roundNo += 1
      const nextRound = ensureRound(table, table.roundNo, config)
      // 拒绝成交后未开新箱前结转已用报价次数，开箱后才刷新为完整 2 次
      nextRound.offerCount = Math.min(config.offerLimit ?? 2, prevUsed)
      table.callStopPaused = false
      table.callStopDeadlineAt = 0
      syncRoundQuota(table, config)
      syncBankerAiLeft(table, event)
      table.stage = 'opening'
      state.page = 'opening'
      break
    }
    case 'ai_analysis_started': {
      const r = currentRound(table)
      if (r.offer == null || r.offerVersion == null || r.status !== 'open') break
      table.aiCount = (table.aiCount ?? 0) + 1
      table.aiStartedAt = at
      // 绑定当次报价版本：之后改价既不返还次数，也不重算本次结论
      table.aiOfferVersion = r.offerVersion
      // 首帧只展示计算过程，至少停留 aiRevealSec 秒（默认 5）后才允许结论出现
      state.aiRevealAt = now + aiRevealMs(config)
      state.aiReturnAt = 0
      if (state.page !== 'ai') state.aiReturnTo = state.page
      state.page = 'ai'
      break
    }
    case 'ai_analysis_completed': {
      const offer = currentRound(table).offer ?? lastOffer(table) ?? 0
      const report = event.report ?? computeAiReport(table.cases, offer)
      table.ai = { ...report, offerVersion: table.aiOfferVersion ?? currentRound(table).offerVersion ?? null }
      table.aiUsed = true
      const base = table.aiStartedAt ?? now
      state.aiRevealAt = Math.max(state.aiRevealAt, base + aiRevealMs(config))
      // 结论展示完成后自动回主大屏（默认停留 15 秒，可配）
      state.aiReturnAt = Math.max(state.aiRevealAt, at) + Math.max(3, config.aiReturnSec ?? 8) * 1000
      state.aiReturnTo = state.aiReturnTo && state.aiReturnTo !== 'ai' ? state.aiReturnTo : 'offer'
      state.page = 'ai'
      break
    }
    case 'representative_decision': {
      const r = currentRound(table)
      if (r.offer == null || r.offerVersion == null) return
      r.status = 'locked'
      table.decision = event.decision
      r.offerStatus = event.decision === 'deal' ? 'accepted' : 'rejected'
      table.stage = 'decided'
      state.currentTableNo = table.no
      state.page = 'decision'
      break
    }
    case 'initial_case_opened': {
      // 以服务端事件为准：该事件只在服务端校验通过后广播，客户端不再用本地开箱计数做二次拦截，
      // 避免本地少算箱数（漏收 case_opened）时把结算事件吞掉、大屏停在开箱页
      const initial = table.cases.find((c) => c.no === table.initialNo)
      if (!initial || (initial.status !== 'initial' && initial.status !== 'sealed')) break
      const r = currentRound(table)
      // 与银行家最后一次报价比较结算（包含本轮待决报价或之前轮次最后一次报价）
      const offer = lastOffer(table) ?? 0
      const pending = r.offer != null && r.offerVersion != null && (r.status === 'open' || r.status === 'locked')
      initial.status = 'opened'
      initial.openedAt = at
      const calc = settle('no_deal', offer, initial.amount, state.leaderPool, config.leaderPoolCap, {
        forfeit: offer > 0
      })
      table.decision = 'no_deal'
      table.settle = {
        decision: 'no_deal',
        bankerOffer: offer,
        initialNo: initial.no,
        caseAmount: initial.amount,
        poolBefore: state.leaderPool,
        ...calc,
        earlyOpen: true,
        autoFinal: false,
        abandonedOffer: offer > 0,
        settledAt: at,
        // 服务端下发的结算明细优先
        ...(event.settle ?? {})
      }
      table.stage = 'settled'
      if (pending) r.offerStatus = offer > initial.amount ? 'forfeited' : 'dropped'
      table.rounds.forEach((r) => {
        if (r.status === 'open') r.status = 'locked'
      })
      syncPool(state)
      state.currentTableNo = table.no
      state.page = 'settle'
      break
    }
    case 'settlement_completed': {
      const decision: Decision = table.decision ?? 'no_deal'
      const offer = lastOffer(table) ?? 0
      const initial = table.cases.find((c) => c.no === table.initialNo)
      const caseAmount = event.settle?.caseAmount ?? initial?.amount ?? 0
      const calc = settle(decision, offer, caseAmount, state.leaderPool, config.leaderPoolCap, {
        // 与后端一致：不成交且最后报价高于初始箱时，差额补充奖金池
        forfeit: decision !== 'deal' && offer > 0
      })
      table.settle = {
        decision,
        bankerOffer: offer,
        initialNo: table.initialNo ?? 0,
        caseAmount,
        poolBefore: state.leaderPool,
        ...calc,
        // 服务端下发的结算明细优先，避免大屏拿不到保密金额时算错
        ...(event.settle ?? {}),
        settledAt: at
      }
      if (initial) initial.status = 'opened'
      table.stage = 'settled'
      const cr = currentRound(table)
      cr.offerStatus =
        decision === 'deal'
          ? 'accepted'
          : offer > 0
            ? calc.poolDeltaSource === 'forfeited_offer'
              ? 'forfeited'
              : 'dropped'
            : 'rejected'
      table.rounds.forEach((r) => {
        if (r.status === 'open') r.status = 'locked'
      })
      syncPool(state)
      state.currentTableNo = table.no
      state.page = 'settle'
      break
    }
  }
}

export function applyEvents(state: SessionState, events: GameEvent[]): void {
  events.forEach((e) => applyEvent(state, e))
}

export { tierOf }
