/**
 * 服务端权威游戏引擎（Node ESM）。
 * 规则与大屏端 src/core/match.ts 保持一致，金额一律使用「整数分」。
 * 大屏只接收事件与快照，所有判定（开箱数、投票去重、AI、结算、奖金池）都在这里完成。
 */

/** AI 首帧计算过程默认停留时长（秒），后台可通过 aiRevealSec 配置 */
export const AI_REVEAL_SEC_DEFAULT = 5

/** 取 AI 计算过程停留毫秒数（配置优先，默认 5 秒） */
export function aiRevealMs(config) {
  const sec = Number(config?.aiRevealSec ?? AI_REVEAL_SEC_DEFAULT)
  return Math.max(1, Number.isFinite(sec) ? sec : AI_REVEAL_SEC_DEFAULT) * 1000
}

/** 12 档现金奖池（PRD 4.1），单位：分 */
export const CASE_AMOUNTS = [
  { amount: 1000, tier: 'floor' },
  { amount: 2000, tier: 'floor' },
  { amount: 5000, tier: 'low' },
  { amount: 10000, tier: 'low' },
  { amount: 20000, tier: 'low' },
  { amount: 30000, tier: 'low' },
  { amount: 50000, tier: 'mid' },
  { amount: 80000, tier: 'mid' },
  { amount: 120000, tier: 'high' },
  { amount: 180000, tier: 'high' },
  { amount: 250000, tier: 'high' },
  { amount: 300000, tier: 'max' }
]

export const DEFAULT_CONFIG = {
  tableCount: 6,
  /** 已废弃（v1.2.5 取消轮次/批次）：仅保留字段兼容旧场次存档 */
  rounds: 9,
  openPerRound: [3, 1, 1, 1, 1, 1, 1, 1, 1],
  caseAmounts: CASE_AMOUNTS,
  /** 金额模式：fixed = 经典固定档位；budget = 按整场总预算动态抽取（每桌初始化抽取一次） */
  amountMode: 'fixed',
  /** 预算动态模式：整场游戏总预算（分），仅作为每桌顶奖抽取的参考，超出不影响兑付 */
  totalBudget: 0,
  leaderInitialPool: 20000,
  votersPerTable: 10,
  aiPerTable: 1,
  leaderPoolCap: null,
  /** 累计开满多少个箱子后，可随时提前开本桌初始箱结束（默认 5） */
  earlyOpenAfter: 5,
  /** 每轮开箱的报价次数上限：默认 2（极简 1） */
  offerLimit: 2,
  /** 每次报价可改价次数上限：默认 1，可配 0–3；0 表示隐藏改价入口 */
  maxRevisionsPerOffer: 1,
  /** 银行家点「我要报价」后必须报出价格的限时（秒），默认 30；超时自动恢复开箱 */
  quoteSec: 30,
  /** AI 计算过程停留时长（秒），默认 5；结论出现前的倒计时 */
  aiRevealSec: 5,
  /** AI 结论展示完自动回主大屏的停留时长（秒），默认 15 */
  aiReturnSec: 8,
  /** 大屏操作模式：默认开启（v1.2.4），后台可随时关闭 */
  screenControl: true,
  /** 大屏操作模式无操作自动关闭（分钟） */
  screenIdleMin: 10,
  /** 同一报价版本内允许「重新开放投票」的次数，默认 1 */
  reopenPerVersion: 1
}

/** 大屏操作模式无操作自动关闭阈值（毫秒） */
export function screenIdleMs(config) {
  const min = Number(config?.screenIdleMin ?? DEFAULT_CONFIG.screenIdleMin)
  return Math.max(1, Number.isFinite(min) ? min : DEFAULT_CONFIG.screenIdleMin) * 60_000
}

/** 大屏操作模式是否生效：由后台开关决定，不再因空闲自动关闭 */
export function screenControlActive(state) {
  return !!state?.config?.screenControl
}

/** 可开局箱子总数 = 12 档 − 1 个初始箱 = 11 */
export function openableTotal(config) {
  return Math.max(1, (config?.caseAmounts?.length ?? CASE_AMOUNTS.length) - 1)
}

export function yuan(v) {
  return Math.round(Number(v) * 100)
}

export function normalizeConfig(patch = {}) {
  const tableCount = Math.min(12, Math.max(1, Math.round(patch.tableCount ?? DEFAULT_CONFIG.tableCount)))
  const open = Array.isArray(patch.openPerRound) && patch.openPerRound.length ? patch.openPerRound : DEFAULT_CONFIG.openPerRound
  const rounds = Math.min(12, Math.max(1, Math.round(patch.rounds ?? open.length)))
  const openPerRound = Array.from({ length: rounds }, (_, i) => {
    const v = open[i] ?? open[open.length - 1] ?? 1
    return Math.min(6, Math.max(1, Math.round(v)))
  })
  const amounts = Array.isArray(patch.caseAmounts) && patch.caseAmounts.length === 12 ? patch.caseAmounts : CASE_AMOUNTS
  return {
    ...DEFAULT_CONFIG,
    ...patch,
    tableCount,
    rounds,
    openPerRound,
    caseAmounts: amounts.map((a) => ({
      amount: Math.max(0, Math.round(a.amount)),
      tier: a.tier ?? tierOf(a.amount, CASE_AMOUNTS)
    })),
    amountMode: patch.amountMode === 'budget' ? 'budget' : 'fixed',
    totalBudget: Math.max(0, Math.round(Number(patch.totalBudget ?? DEFAULT_CONFIG.totalBudget ?? 0) || 0)),
    leaderInitialPool: Math.max(0, Math.round(patch.leaderInitialPool ?? DEFAULT_CONFIG.leaderInitialPool)),
    votersPerTable: Math.max(1, Math.round(patch.votersPerTable ?? DEFAULT_CONFIG.votersPerTable)),
    aiPerTable: Math.max(1, Math.round(patch.aiPerTable ?? DEFAULT_CONFIG.aiPerTable)),
    earlyOpenAfter: Math.min(
      12,
      Math.max(1, Math.round(patch.earlyOpenAfter ?? DEFAULT_CONFIG.earlyOpenAfter))
    ),
    offerLimit: Math.min(3, Math.max(1, Math.round(patch.offerLimit ?? DEFAULT_CONFIG.offerLimit))),
    /** 报价上限口径标记：per-round 表示每轮开箱最多 offerLimit 次（旧存档无此字段，将在读取时迁移为 2 次/轮） */
    offerLimitRule: 'per-round',
    maxRevisionsPerOffer: Math.min(
      3,
      Math.max(0, Math.round(patch.maxRevisionsPerOffer ?? DEFAULT_CONFIG.maxRevisionsPerOffer))
    ),
    // 旧场次默认的 15 秒统一迁移为新的 30 秒默认值；自定义的其他秒数保留
    quoteSec: Math.min(
      60,
      Math.max(5, Math.round(Number(patch.quoteSec ?? DEFAULT_CONFIG.quoteSec) === 15 ? DEFAULT_CONFIG.quoteSec : (patch.quoteSec ?? DEFAULT_CONFIG.quoteSec)))
    ),
    aiRevealSec: Math.min(60, Math.max(3, Math.round(patch.aiRevealSec ?? DEFAULT_CONFIG.aiRevealSec))),
    aiReturnSec: Math.min(120, Math.max(3, Math.round(patch.aiReturnSec ?? DEFAULT_CONFIG.aiReturnSec))),
    screenIdleMin: Math.min(60, Math.max(1, Math.round(patch.screenIdleMin ?? DEFAULT_CONFIG.screenIdleMin))),
    reopenPerVersion: Math.min(
      3,
      Math.max(0, Math.round(patch.reopenPerVersion ?? DEFAULT_CONFIG.reopenPerVersion))
    ),
    // 每次新建场次默认开启大屏操作模式，传 false 才关闭（现场少一次点后台的操作）
    screenControl: patch.screenControl == null ? true : !!patch.screenControl,
    leaderPoolCap:
      patch.leaderPoolCap == null || patch.leaderPoolCap === '' ? null : Math.max(0, Math.round(patch.leaderPoolCap))
  }
}

export function tierOf(amount, defs = CASE_AMOUNTS) {
  const hit = defs.find((d) => d.amount === amount)
  if (hit) return hit.tier
  if (amount <= 2000) return 'floor'
  if (amount <= 30000) return 'low'
  if (amount <= 80000) return 'mid'
  if (amount <= 250000) return 'high'
  return 'max'
}

export function mulberry32(seed) {
  let a = seed >>> 0
  return function () {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function shuffle(list, rng) {
  const arr = list.slice()
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

export function newSessionId(now = new Date()) {
  const y = String(now.getFullYear()).slice(2)
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase()
  return `S${y}${m}${d}-${rand}`
}

/**
 * 报价片段（v1.2.5 起不再表示「批次/轮次」）：
 * 仅用于归档一次报价及其投票，开箱数量与它无关，对外统一显示累计「已开 X / 11 箱」。
 */
function makeRound(no, targetCount = 0) {
  return {
    no,
    offer: null,
    /** 本轮已提交的报价次数（含改价），用于每轮报价上限；新轮次归零 */
    offerCount: 0,
    /** 本批报价的全局版本号（每桌从 1 递增），给版本校验用 */
    offerVersion: null,
    /** 报价去向：null / pending / accepted / rejected / forfeited / dropped */
    offerStatus: null,
    /** 本批当前报价已改价次数 */
    offerRevisions: 0,
    /** 本批报价历史（含改价） */
    offerHistory: [],
    /** 当前报价版本内「重新开放投票」已用次数 */
    reopenCount: 0,
    /** 已废弃（v1.2.5 取消批次）：保留字段，逻辑不再使用 */
    targetCount,
    openedNos: [],
    votes: { deal: 0, noDeal: 0 },
    ballots: {},
    /** 报价更新时作废的旧票，保留用于审计与导出 */
    superseded: [],
    status: 'pending',
    openedAt: null,
    archivedAt: null
  }
}

/** 预算动态模式：已结算桌实际支出合计（分） */
export function budgetSpent(state) {
  return state.tables.reduce(
    (sum, t) => sum + (t.stage === 'settled' ? Number(t.settle?.employeePrize ?? 0) : 0),
    0
  )
}

/** 预算动态模式：当前剩余预算与每桌参考预算（分）；未用完预算自动滚动到后续桌 */
export function budgetSnapshot(state) {
  const total = Math.max(0, Number(state.config?.totalBudget ?? 0))
  const spent = budgetSpent(state)
  const remaining = total - spent
  const remainingTables = Math.max(1, state.tables.filter((t) => t.stage !== 'settled').length)
  return {
    total,
    spent,
    remaining,
    remainingTables,
    perTable: Math.max(0, Math.round(remaining / remainingTables))
  }
}

/** 预算模式单桌顶奖范围（元）：顶奖最低 2000、最高 4000，整元取整 */
export const BUDGET_TOP_MIN_YUAN = 2000
export const BUDGET_TOP_MAX_YUAN = 4000

/**
 * 按「剩余预算 / 剩余桌数」决定顶奖概率倾斜：
 * 兑付越多（参考预算越低）越偏向小顶奖，兑付越少（剩余预算越多）越偏向大顶奖；
 * 始终在 ¥2,000–¥4,000 整百金额中随机，不会固定为 ¥2,000。
 */
export function pickBudgetTopYuan(perTableCents, rng = () => 0.5) {
  const refYuan = Math.max(0, Number(perTableCents ?? 0)) / 100
  const r = refYuan / BUDGET_TOP_MAX_YUAN
  const k = Math.max(-1.2, Math.min(1.2, (r - 0.75) * 4))
  const tops = []
  for (let top = BUDGET_TOP_MIN_YUAN; top <= BUDGET_TOP_MAX_YUAN; top += 100) tops.push(top)
  const weights = tops.map((top) => Math.exp(k * ((top - 3000) / 1000)))
  const total = weights.reduce((a, b) => a + b, 0)
  let pick = rng() * total
  for (let i = 0; i < tops.length; i++) {
    pick -= weights[i]
    if (pick <= 0) return tops[i]
  }
  return tops[tops.length - 1]
}

/**
 * 生成 12 个互不相同、按位数取整的金额（十位金额取整到 10；百位及以上取整到 100，如 2500、1800）。
 * 以固定玩法的大奖/小奖比例为基准并轻微随机浮动，严格递增且不重复。
 */
export function scaleBudgetAmounts(baseDefs, topCents, rng = () => 0.5) {
  const defs = baseDefs.map((d) => ({ ...d })).sort((a, b) => a.amount - b.amount)
  const n = defs.length
  const baseMax = Math.max(1, ...defs.map((d) => d.amount))
  const topYuan = Math.min(
    BUDGET_TOP_MAX_YUAN,
    Math.max(BUDGET_TOP_MIN_YUAN, Math.round(Math.round(topCents / 100) / 100) * 100)
  )

  // 按位数取整后的可选金额池：10..90（整十）→ 100..top（整百，如 1800、2500）
  const pool = []
  for (let v = 10; v < 100; v += 10) pool.push(v)
  for (let v = 100; v <= topYuan; v += 100) pool.push(v)

  const chosen = []
  let prevIdx = -1
  for (let i = 0; i < n - 1; i++) {
    // 在固定玩法比例附近做 ±12% 轻微浮动，让每桌抽出的金额随机变化
    const raw = (defs[i].amount / baseMax) * topYuan * (0.88 + rng() * 0.24)
    const maxIdx = pool.length - n + i
    let bestIdx = prevIdx + 1
    let bestScore = Infinity
    for (let j = prevIdx + 1; j <= maxIdx; j++) {
      const score = Math.abs(Math.log((pool[j] + 1e-6) / (raw + 1e-6)))
      if (score < bestScore) {
        bestScore = score
        bestIdx = j
      }
    }
    chosen.push(pool[bestIdx])
    prevIdx = bestIdx
  }
  chosen.push(topYuan)
  return chosen.map((yuan, i) => ({ amount: yuan * 100, tier: defs[i]?.tier ?? 'low' }))
}

export function createTable(config, no, seed) {
  const rng = mulberry32(seed + no * 7919)
  const budgetMode = config.amountMode === 'budget'
  const shuffled = budgetMode
    ? config.caseAmounts.map((def) => ({ amount: 0, tier: def.tier }))
    : shuffle(config.caseAmounts, rng)
  return {
    id: `T${no}`,
    no,
    name: `员工 ${no} 桌`,
    stage: 'waiting',
    cases: shuffled.map((def, i) => ({
      no: i + 1,
      amount: budgetMode ? 0 : def.amount,
      tier: def.tier,
      status: 'sealed'
    })),
    /** 预算动态模式：本桌 12 档金额需在选初始箱前通过抽取互动生成一次 */
    amountsDrawn: !budgetMode,
    amountsDrawnAt: 0,
    budgetTarget: 0,
    budgetAllocation: 0,
    budgetRemainingBefore: 0,
    budgetRoll: 1,
    initialNo: null,
    initialSelectedAt: 0,
    roundNo: 1,
    rounds: [makeRound(1, 0)],
    /**
     * 银行家「我要报价」叫停（v1.2.5）：
     * { active, at, by, resolvedAt, resolvedBy, canceledAt }；叫停不计报价次数。
     */
    callStop: null,
    callStopCount: 0,
    ai: null,
    aiUsed: false,
    aiCount: 0,
    aiStartedAt: null,
    aiOfferVersion: null,
    /** 银行家 AI 提示：每桌 1 次，结果与次数随本桌重置 */
    aiHint: null,
    aiHintCount: 0,
    /** 大屏可见的银行家 AI 剩余次数：只在完整轮次结束后刷新 */
    bankerAiRevealLeft: 1,
    /** 本桌累计报价版本号（全局，含改价），用于版本校验与审计；每轮次数上限见 round.offerCount */
    offerSeq: 0,
    decision: null,
    settle: null,
    voters: config.votersPerTable,
    /** 已加入本桌的设备（deviceId → 首次/最近加入时间），用于跨场次去重与人数上限 */
    devices: {}
  }
}

export function createSession(patch = {}, seed = Date.now(), meta = {}) {
  const config = normalizeConfig(patch)
  const tables = Array.from({ length: config.tableCount }, (_, i) => createTable(config, i + 1, seed))
  const now = Date.now()
  return {
    id: meta.id ?? newSessionId(),
    name: meta.name ?? '2026 公司年会 · 一掷千金',
    status: 'active',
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
    aiReturnTo: 'offer',
    /** 大屏操作模式最近一次操作时间（默认开启，保持开启直到后台手动关闭） */
    screenControlAt: config.screenControl ? now : 0,
    screenControlExpiresAt: 0,
    createdAt: now,
    updatedAt: now
  }
}

export function currentTable(state) {
  return state.tables.find((t) => t.no === state.currentTableNo) ?? state.tables[0]
}

export function currentRound(table) {
  const r = table.rounds.find((x) => x.no === table.roundNo) ?? table.rounds[table.rounds.length - 1]
  // 兼容旧场次存档：缺失本轮报价次数时按本轮报价历史长度补齐
  if (r && r.offerCount == null) r.offerCount = r.offerHistory?.length ?? 0
  return r
}

function ensureRound(table, no, config) {
  let r = table.rounds.find((x) => x.no === no)
  if (!r) {
    r = makeRound(no, 0)
    table.rounds.push(r)
  }
  return r
}

/** 当前批次是否有待决报价（投票阶段） */
export function pendingOffer(table) {
  const r = currentRound(table)
  if (r.offer == null || r.offerVersion == null) return null
  if (r.status !== 'open') return null
  return r
}

/** 本轮开箱剩余报价次数（每轮最多 offerLimit 次，默认 2 次；新轮次重新计数） */
export function offerLeft(table, config) {
  const r = currentRound(table)
  const used = r?.offerCount ?? r?.offerHistory?.length ?? 0
  return Math.max(0, (config?.offerLimit ?? 2) - used)
}

/** 已开普通箱数（v1.2.5 口径：不计初始箱，初始箱单列展示，X 永远不超过 11） */
export function openedCount(table) {
  return table.cases.filter((c) => c.status === 'opened' && c.no !== table.initialNo).length
}

/** 已开出的普通箱（按开箱先后排序，仅含已公开的箱号与金额；不含初始箱） */
export function openedCasesPublic(table) {
  const order = []
  for (const r of table.rounds ?? []) {
    for (const no of r.openedNos ?? []) {
      if (no !== table.initialNo && !order.includes(no)) order.push(no)
    }
  }
  for (const c of table.cases) {
    if (c.status === 'opened' && c.no !== table.initialNo && !order.includes(c.no)) order.push(c.no)
  }
  return order
    .map((no) => table.cases.find((c) => c.no === no))
    .filter(Boolean)
    .map((c) => ({ no: c.no, amount: c.amount, tier: c.tier }))
}

/** 银行家最早可叫停/报价前的必需开箱数：取首批开箱数（默认 3） */
export function firstOfferNeed(config) {
  const raw = Number(config?.openPerRound?.[0] ?? 3)
  const want = Number.isFinite(raw) ? Math.max(1, Math.round(raw)) : 3
  return Math.min(want, Math.max(1, openableTotal(config || {})))
}

/** 投票分母：按已扫码去重人数统计 */
export function voteBase(table) {
  const joined = Object.keys(table.devices ?? {}).length
  return joined
}

export function remainingCases(table) {
  return table.cases.filter((c) => c.status !== 'opened')
}

export function remainingAmounts(table) {
  return remainingCases(table)
    .map((c) => c.amount)
    .sort((a, b) => a - b)
}

export function lastOffer(table) {
  for (let i = table.rounds.length - 1; i >= 0; i--) {
    if (table.rounds[i].offer != null) return table.rounds[i].offer
  }
  return null
}

export function totalPrize(state) {
  return state.tables.reduce((sum, t) => sum + (t.settle?.employeePrize ?? 0), 0)
}

/** AI 指标（PRD 8.3），全部按剩余箱子真实金额计算 */
export function computeAiReport(cases, offer) {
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

  let recommendation = 'neutral'
  if (ratio > 0.12) recommendation = 'no_deal'
  else if (ratio < -0.12) recommendation = 'deal'

  const abs = Math.abs(ratio)
  const confidence = abs >= 0.4 ? '高' : abs >= 0.22 ? '中高' : abs >= 0.1 ? '中' : '低'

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
    reasons: [],
    risks: []
  }
}

/** 银行家报价参考区间：只下发到银行家端，不上大屏 */
export function referenceRange(table) {
  const amounts = remainingAmounts(table)
  const n = amounts.length || 1
  const sum = amounts.reduce((a, b) => a + b, 0)
  const mean = Math.round(sum / n)
  const round10 = (v) => Math.round(v / 1000) * 1000
  const low = Math.max(amounts[0] ?? 0, round10(mean * 0.55))
  const high = Math.min(amounts[amounts.length - 1] ?? mean, round10(mean * 0.9))
  return {
    low,
    high,
    mean,
    evDiff: mean - (lastOffer(table) ?? 0),
    remainingCount: amounts.length,
    min: amounts[0] ?? 0,
    max: amounts[amounts.length - 1] ?? 0,
    hint: `剩余 ${amounts.length} 箱平均 ¥${(mean / 100).toFixed(0)}，参考区间约为平均值的 55%–90%`
  }
}

/**
 * 银行家 AI 提示：根据剩余金额给出建议报价、区间与一句理由。
 * 建议价与区间均按 10 元整数倍，且不超过当前最大箱金额。
 */
export function bankerHint(table) {
  const amounts = remainingAmounts(table)
  const n = Math.max(1, amounts.length)
  const sum = amounts.reduce((a, b) => a + b, 0)
  const mean = sum / n
  const min = amounts[0] ?? 0
  const max = amounts[amounts.length - 1] ?? 0
  const variance = amounts.reduce((acc, a) => acc + (a - mean) ** 2, 0) / n
  const sd = Math.sqrt(variance)
  const cv = mean > 0 ? sd / mean : 0
  const yuan = (v) => Math.round(v / 100)
  // 报价与全部金额统一按 10 元（1000 分）取整，且不超过剩余最高箱金额
  const cap = Math.max(1000, Math.floor(Math.max(max, 1000) / 1000) * 1000)
  const round10 = (v) => Math.min(cap, Math.max(1000, Math.round(v / 1000) * 1000))

  // 员工接受概率模型：员工面对的是「初始箱在剩余未开箱中均匀分布」的期望值 mean。
  // 剩余金额波动越大（cv 高），员工越偏好落袋为安，接受门槛相对越低；
  // 波动越小，员工越倾向按期望值继续开箱，要求报价更接近 mean。
  const threshold = Math.max(0.68, Math.min(0.92, 0.88 - Math.min(0.14, cv * 0.14)))
  const slope = 11
  const acceptProb = (x) => {
    if (mean <= 0) return 0
    const z = slope * (x / mean - threshold)
    return 1 / (1 + Math.exp(-z))
  }

  // 银行家目标：最大化「成交后每桌期望收益 (mean − 报价) × 预估接受概率」
  let offer = round10(mean * threshold)
  let bestScore = -Infinity
  for (let ratio = 0.45; ratio <= 1.04; ratio += 0.01) {
    const x = round10(mean * ratio)
    const score = (mean - x) * acceptProb(x)
    if (score > bestScore) {
      bestScore = score
      offer = x
    }
  }
  offer = Math.max(1000, Math.min(cap, offer))

  const low = Math.min(offer, round10(mean * Math.max(0.45, threshold - 0.12)))
  const high = Math.max(offer, round10(mean * Math.min(1.05, threshold + 0.14)))
  const pAccept = acceptProb(offer)
  const countAbove = amounts.filter((a) => a > offer).length
  const countBelow = amounts.filter((a) => a < offer).length
  const pAbove = countAbove / n
  const pBelow = countBelow / n
  const pct = (x) => Math.round(x * 100)
  const offerRatio = mean > 0 ? offer / mean : 0
  const advantage = pAbove > 0.5 ? '初始箱大概率高于报价，适合压价试探' : '初始箱大概率不高于报价，建议贴近均值稳妥成交'
  const reason =
    `剩余 ${n} 箱均值 ¥${yuan(mean)}（¥${yuan(min)}–¥${yuan(max)}），初始箱高于报价概率 ${pct(pAbove)}%、低于 ${pct(pBelow)}%。` +
    `建议报 ¥${yuan(offer)}（约均值 ${pct(offerRatio)}%，预估接受率 ${pct(pAccept)}%，${advantage}）；稳妥价 ¥${yuan(high)}，试探价 ¥${yuan(low)}。`

  return {
    offer,
    low,
    high,
    reason,
    remainingCount: n,
    mean: Math.round(mean),
    min,
    max,
    sd: Math.round(sd),
    cv: Math.round(cv * 1000) / 1000,
    offerRatio: Math.round(offerRatio * 1000) / 1000,
    pAccept: Math.round(pAccept * 1000) / 1000,
    pAbove: Math.round(pAbove * 1000) / 1000,
    pBelow: Math.round(pBelow * 1000) / 1000,
    expectedProfit: Math.round(mean - offer)
  }
}

/** 结算规则（PRD 4.5 / 4.6） */
/**
 * 结算规则（PRD v3.3）：三条互斥，一笔结算只命中一条
 * 1) 成交：奖金池 += 箱内 − 报价，最低 0
 * 2) 未成交且结算瞬间存在待决报价且 报价 > 箱内：奖金池 += 报价 − 箱内（报价置 forfeited）
 * 3) 其他未成交：奖金池不变
 * bankerDelta 始终记录池的实际变化量（触底/封顶后）。
 */
export function settle(decision, offer, caseAmount, poolBefore, poolCap, opts = {}) {
  const forfeit = !!opts.forfeit && (offer ?? 0) > (caseAmount ?? 0)
  let poolAfter = poolBefore
  let poolDeltaRaw = 0
  let clamp = null
  let source = 'none'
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
    // 触底/封顶时按实际变化量记录，便于现场对账
    poolDelta: poolAfter - poolBefore,
    bankerDelta: poolAfter - poolBefore,
    poolAfter,
    clamp,
    poolDeltaSource: source,
    forfeitedOffer,
    forfeitedDelta
  }
}

function syncPool(state) {
  const delta = state.tables.reduce((acc, t) => acc + (t.settle?.poolDelta ?? 0), 0)
  state.leaderPool = Math.max(0, state.leaderPoolInitial + delta + (state.poolAdjust ?? 0))
}

export function ballotsOf(round) {
  return Object.values(round.ballots ?? {})
}

export function recount(round) {
  const ballots = round.ballots ?? {}
  let deal = 0
  let noDeal = 0
  Object.values(ballots).forEach((b) => {
    if (b.choice === 'deal') deal += 1
    else noDeal += 1
  })
  return { deal, noDeal }
}

/**
 * 换桌（设备转桌）：把一台手机从原桌名单移到目标桌。
 * - 原桌未结算：移出名单（人数分母 -1），并撤销该设备在原桌当前轮次的票（票数同步 -1，旧票归档到 superseded）
 * - 原桌已结算：保留原桌历史人数与票数（不改写已归档结果），仅更新设备归属与目标桌名单
 * - 目标桌已结算：不允许转入（没有意义，且会污染已归档数据）
 */
function moveDevice(state, id, fromNo, toNo, at) {
  const to = state.tables.find((t) => t.no === toNo)
  if (!to) return { ok: false, error: '目标桌号不存在' }
  const from = state.tables.find((t) => t.no === fromNo) ?? null
  if (from && from.no === to.no) return { ok: false, error: '本机已在目标桌' }
  if (to.stage === 'settled') return { ok: false, error: `员工 ${to.no} 桌已结算，不能转入` }
  if (!state.deviceHome) state.deviceHome = {}

  if (from && from.stage !== 'settled') {
    if (from.devices) delete from.devices[id]
    const r = currentRound(from)
    if (r && r.ballots && r.ballots[id]) {
      if (!Array.isArray(r.superseded)) r.superseded = []
      r.superseded.push({
        voterId: id,
        choice: r.ballots[id].choice,
        at: r.ballots[id].at,
        version: r.offerVersion ?? 0,
        reason: 'table_moved'
      })
      delete r.ballots[id]
      r.votes = recount(r)
    }
  }

  if (!to.devices) to.devices = {}
  to.devices[id] = { firstAt: to.devices[id]?.firstAt ?? at, lastAt: at, movedFrom: from?.no ?? null }
  state.deviceHome[id] = to.no
  if (state.pendingMoves) delete state.pendingMoves[id]
  return { ok: true }
}

/**
 * 唯一状态变更入口。返回 { ok, error }，失败时不改动状态。
 * 事件可携带 at（服务端时间戳），保证审计日志与回放可复现。
 */
export function applyEvent(state, event) {
  const at = Number(event.at) || Date.now()
  const config = state.config
  const table = state.tables.find((t) => t.no === event.tableNo)

  if (event.type === 'show_page') {
    state.page = event.page
    // 手动切页视为结束 AI 展示：取消自动返回计时
    if (event.page !== 'ai') state.aiReturnAt = 0
    return { ok: true }
  }

  if (event.type === 'screen_control_set') {
    // 大屏操作模式：只能由后台手动开关，开启后一直保持，不再按空闲自动关闭
    const enabled = !!event.enabled
    config.screenControl = enabled
    state.screenControlAt = enabled ? at : 0
    state.screenControlExpiresAt = 0
    state.updatedAt = at
    return { ok: true }
  }

  if (event.type === 'ai_returned') {
    state.page = event.page ?? state.aiReturnTo ?? 'offer'
    state.aiReturnAt = 0
    return { ok: true }
  }

  if (event.type === 'session_reset') {
    return { ok: false, error: 'session_reset 由服务端重建场次处理' }
  }

  if (event.type === 'manual_pool') {
    const target = Math.max(0, Math.round(Number(event.leaderPool) || 0))
    const delta = state.tables.reduce((acc, t) => acc + (t.settle?.poolDelta ?? 0), 0)
    state.poolAdjust = target - state.leaderPoolInitial - delta
    syncPool(state)
    return { ok: true }
  }

  if (!table) return { ok: false, error: `桌号 ${event.tableNo} 不存在` }

  switch (event.type) {
    case 'device_joined': {
      // 设备入场登记：同一 deviceId 重复进入不增加人数；不设人数上限，分母按实时去重人数
      const id = String(event.deviceId ?? '').slice(0, 64)
      if (!id) return { ok: false, error: '缺少设备标识' }
      if (!state.deviceHome) state.deviceHome = {}
      const owner = state.deviceHome[id]
      if (owner && owner !== table.no) {
        return {
          ok: false,
          error: `本机已在 ${owner} 桌，如需换桌请联系工作人员`,
          ownerTableNo: owner,
          conflict: 'other_table'
        }
      }
      state.deviceHome[id] = table.no
      if (!table.devices) table.devices = {}
      const roster = table.devices
      if (roster[id]) {
        roster[id].lastAt = at
        return { ok: true }
      }
      roster[id] = { firstAt: at, lastAt: at }
      return { ok: true }
    }
    case 'devices_cleared': {
      // 现场换手机 / 清了缓存的兜底：清空本桌设备登记，人数从 0 重新计
      table.devices = {}
      if (state.deviceHome) {
        Object.keys(state.deviceHome).forEach((id) => {
          if (state.deviceHome[id] === table.no) delete state.deviceHome[id]
        })
      }
      if (state.pendingMoves) {
        Object.keys(state.pendingMoves).forEach((id) => {
          if (state.pendingMoves[id].fromTableNo === table.no) delete state.pendingMoves[id]
        })
      }
      return { ok: true }
    }
    case 'device_move_requested': {
      // 手机重扫了别桌二维码：登记一条待后台确认的换桌申请（tableNo = 原桌，toTableNo = 目标桌）
      const id = String(event.deviceId ?? '').slice(0, 64)
      if (!id) return { ok: false, error: '缺少设备标识' }
      const to = state.tables.find((t) => t.no === Number(event.toTableNo))
      if (!to) return { ok: false, error: '目标桌号不存在' }
      if (to.stage === 'settled') return { ok: false, error: `员工 ${to.no} 桌已结算，不能转入` }
      if (!state.deviceHome) state.deviceHome = {}
      const owner = state.deviceHome[id] ?? table.no
      if (owner === to.no) return { ok: true }
      if (!state.pendingMoves) state.pendingMoves = {}
      state.pendingMoves[id] = {
        deviceId: id,
        fromTableNo: owner,
        toTableNo: to.no,
        at,
        by: event.by === 'admin' ? 'admin' : 'device'
      }
      return { ok: true }
    }
    case 'device_move_resolved': {
      // 后台确认 / 忽略换桌申请；也支持后台直接指定设备转桌（带 fromTableNo）
      const id = String(event.deviceId ?? '').slice(0, 64)
      if (!id) return { ok: false, error: '缺少设备标识' }
      const pending = state.pendingMoves?.[id] ?? null
      const accept = event.accept !== false
      const fromNo = Number(event.fromTableNo ?? pending?.fromTableNo ?? state.deviceHome?.[id] ?? 0)
      const toNo = Number(event.toTableNo ?? pending?.toTableNo ?? 0)
      if (!accept) {
        if (!pending) return { ok: false, error: '没有待确认的换桌申请' }
        delete state.pendingMoves[id]
        return { ok: true }
      }
      if (!toNo) return { ok: false, error: '缺少目标桌号' }
      if (!fromNo) return { ok: false, error: '该设备还没有加入任何桌' }
      return moveDevice(state, id, fromNo, toNo, at)
    }
    case 'table_changed': {
      state.currentTableNo = table.no
      state.page = 'standby'
      return { ok: true }
    }
    case 'table_started': {
      // 先校验再改状态：提交失败时不能把当前桌静默切走
      if (table.stage === 'settled') return { ok: false, error: '本桌已结算，不能重新开始' }
      if (table.stage !== 'waiting') return { ok: false, error: '本桌已开始，如需重来请使用「重开本桌」' }
      state.currentTableNo = table.no
      table.stage = 'selecting'
      state.page = 'select'
      return { ok: true }
    }
    case 'table_reset': {
      if (state.deviceHome) {
        Object.keys(state.deviceHome).forEach((id) => {
          if (state.deviceHome[id] === table.no) delete state.deviceHome[id]
        })
      }
      if (state.pendingMoves) {
        Object.keys(state.pendingMoves).forEach((id) => {
          const p = state.pendingMoves[id]
          if (p.fromTableNo === table.no || p.toTableNo === table.no) delete state.pendingMoves[id]
        })
      }
      const fresh = createTable(config, table.no, state.seed)
      const idx = state.tables.findIndex((t) => t.no === table.no)
      state.tables[idx] = fresh
      state.currentTableNo = table.no
      state.page = 'standby'
      syncPool(state)
      return { ok: true }
    }
    case 'table_amounts_drawn': {
      // 预算动态模式：每桌初始化时通过一次抽取互动生成 12 档金额
      if (config.amountMode !== 'budget') return { ok: false, error: '当前为固定档位模式，无需抽取金额' }
      if (table.amountsDrawn) return { ok: false, error: '本桌金额已抽取，不能重复抽取' }
      if (table.stage === 'settled') return { ok: false, error: '本桌已结算，不能抽取金额' }
      if (table.stage !== 'selecting' && table.stage !== 'waiting') {
        return { ok: false, error: '请在本桌初始化选箱阶段抽取金额' }
      }
      const snap = budgetSnapshot(state)
      const rng = mulberry32(((state.seed ^ (table.no * 7919) ^ (at & 0xffffffff)) >>> 0) || 1)
      // 预算仅作参考：按剩余预算/剩余桌数动态调整大奖概率——已兑付越多（剩余均价越低）越偏向小顶奖，
      // 已兑付越少（剩余预算越宽裕）越偏向大顶奖；顶奖在 ¥2,000–¥4,000 整百金额中随机，不固定为 ¥2,000。
      const refYuan = snap.perTable / 100
      const topYuan = pickBudgetTopYuan(snap.perTable, rng)
      const target = topYuan * 100
      const scaled = scaleBudgetAmounts(config.caseAmounts, target, rng)
      const roll = refYuan > 0 ? topYuan / refYuan : 1
      const order = shuffle(
        scaled.map((x, i) => ({ ...x, i })),
        mulberry32(((state.seed + table.no * 104729 + at) >>> 0) || 2)
      )
      table.cases.forEach((c, i) => {
        c.amount = order[i]?.amount ?? scaled[i]?.amount ?? 0
        c.tier = order[i]?.tier ?? scaled[i]?.tier ?? 'low'
        c.status = 'sealed'
      })
      table.amountsDrawn = true
      table.amountsDrawnAt = at
      table.budgetTarget = target
      table.budgetAllocation = snap.perTable
      table.budgetRemainingBefore = snap.remaining
      table.budgetRoll = roll
      state.updatedAt = at
      return { ok: true }
    }
    case 'initial_case_selected': {
      if (table.stage === 'settled') return { ok: false, error: '本桌已结算' }
      if (table.stage !== 'selecting') return { ok: false, error: '已选初始箱，如需更换请先回退或重开本桌' }
      if (config.amountMode === 'budget' && !table.amountsDrawn) {
        return { ok: false, error: '请先抽取本桌奖金档位，再选择初始箱' }
      }
      const target = table.cases.find((c) => c.no === event.caseNo)
      if (!target) return { ok: false, error: '箱子不存在' }
      if (target.status === 'opened') return { ok: false, error: '该箱已开启，不能作为初始箱' }
      table.cases.forEach((c) => {
        if (c.status === 'initial') c.status = 'sealed'
      })
      target.status = 'initial'
      table.initialNo = target.no
      table.initialSelectedAt = at
      table.stage = 'opening'
      table.roundNo = 1
      table.rounds = [makeRound(1, 0)]
      table.callStop = null
      table.callStopCount = 0
      table.decision = null
      table.settle = null
      table.ai = null
      table.aiUsed = false
      table.aiCount = 0
      table.aiStartedAt = null
      table.aiOfferVersion = null
      table.aiHint = null
      table.aiHintCount = 0
      table.bankerAiRevealLeft = 1
      table.offerSeq = 0
      state.aiReturnAt = 0
      state.currentTableNo = table.no
      state.page = 'opening'
      return { ok: true }
    }
    case 'case_opened': {
      // v1.2.5：取消批次，开箱只要求「当前处于开箱阶段」；叫停 / 报价待决 / 决策 / 结算时暂停
      if (table.stage === 'called') {
        return { ok: false, error: '银行家已叫停，等待报价，暂不能开箱' }
      }
      if (table.stage !== 'opening') {
        return { ok: false, error: '当前阶段不能开箱，请等报价与决策完成' }
      }
      const target = table.cases.find((c) => c.no === event.caseNo)
      if (!target) return { ok: false, error: '箱子不存在' }
      if (target.status !== 'sealed') return { ok: false, error: '该箱已开启或为初始箱' }
      const r = currentRound(table)
      target.status = 'opened'
      target.openedAt = at
      if (Number.isFinite(event.amount)) target.amount = event.amount
      if (!r.openedNos.includes(target.no)) r.openedNos.push(target.no)
      // 开下一个箱子后重新获得完整 2 次报价机会（拒绝成交后未开箱前不会刷新次数）
      if (r.offer == null) r.offerCount = 0
      table.stage = 'opening'
      state.currentTableNo = table.no
      state.page = 'opening'

      // 累计 11 箱全部开出：自动终局，停止报价，公开初始箱金额并按未成交结算
      const total = openableTotal(config)
      if (openedCount(table) >= total) {
        const initial = table.cases.find((c) => c.status === 'initial')
        // 自动开初始箱同样与银行家最后一次报价比较结算
        const offer = lastOffer(table) ?? 0
        const pending = r.offer != null && r.offerVersion != null && (r.status === 'open' || r.status === 'locked')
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
      return { ok: true }
    }
    case 'banker_hint_used': {
      if (table.stage === 'settled') return { ok: false, error: '本桌已结算' }
      if ((table.aiHintCount ?? 0) >= 1) return { ok: false, error: '本桌 AI 提示已用完' }
      // 叫停报价期间使用 AI 提示：停止报价限时，让银行家看完建议与区间再从容出价
      if (table.stage === 'called' && table.callStop?.active) {
        table.callStop.deadlineAt = 0
        table.callStop.paused = true
        table.callStop.pausedAt = at
        table.callStop.pausedBy = 'ai'
      }
      table.aiHintCount = 1
      table.aiHint = {
        ...event.hint,
        roundNo: table.roundNo,
        offerVersion: currentRound(table).offerVersion ?? null,
        createdAt: at
      }
      state.updatedAt = at
      return { ok: true }
    }
    case 'banker_offer_submitted': {
      if (table.stage === 'settled' || table.stage === 'decided') {
        return { ok: false, error: '本桌已确认决策，不能再报价' }
      }
      if (!table.initialNo) return { ok: false, error: '尚未选择初始箱' }
      // 报价与开箱解耦：选完初始箱后随时可报价；叫停（called）后直接进入报价
      if (table.stage !== 'opening' && table.stage !== 'offered' && table.stage !== 'called') {
        return { ok: false, error: '当前阶段不能报价' }
      }
      const offer = Math.max(10, Math.round(Number(event.offer) || 0))
      // 报价上限统一口径：预算动态模式按本桌实际抽出的最高档，固定档位按配置最高档
      const drawnMax = table.cases.reduce((m, c) => Math.max(m, c.amount || 0), 0)
      const tableMax = drawnMax > 0 ? drawnMax : Math.max(...config.caseAmounts.map((a) => a.amount))
      if (offer > tableMax) return { ok: false, error: `报价不能超过本桌最高档 ¥${tableMax / 100}` }
      // 首轮保护：银行家必须等前 3 个箱子开完才能叫停/报价（与叫停接口同一口径）
      const needFirst = firstOfferNeed(config)
      if (openedCount(table) < needFirst) {
        return { ok: false, error: `需先开满前 ${needFirst} 个箱子才能报价（当前已开 ${openedCount(table)} 箱）` }
      }
      // 点「我要报价」后限时报价：超时后不再接受提交（定时任务会同时自动恢复开箱）
      const quoteSec = config.quoteSec ?? 30
      if (table.stage === 'called' && table.callStop?.active && table.callStop.deadlineAt && at > table.callStop.deadlineAt) {
        return { ok: false, error: `报价超时（${quoteSec} 秒内需报出价格），已恢复开箱，请重新叫停报价` }
      }
      const r = currentRound(table)
      // 只要还处于待决报价阶段（含投票已锁定但桌代表尚未决策），就视为同一笔待决报价，允许改价一次
      const pending = r.offer != null && r.offerVersion != null && (table.stage === 'offered' || r.status === 'open')
      const asRevision = !!event.asRevision
      const roundOfferUsed = r.offerCount ?? r.offerHistory?.length ?? 0
      const roundOfferLimit = config.offerLimit ?? 2
      // 每轮开箱最多报价 N 次（默认 2 次，含改价）；新轮次自动重新计数，不再限制整桌总次数
      if (roundOfferUsed >= roundOfferLimit) {
        return { ok: false, error: `本轮 ${roundOfferLimit} 次报价已用完，开下一个箱子后才能重新报价` }
      }

      if (pending) {
        if (!asRevision) {
          return { ok: false, error: '本报价待决中，如需调价请使用「改价」' }
        }
        if ((config.maxRevisionsPerOffer ?? 1) <= 0) {
          return { ok: false, error: '本场已关闭改价' }
        }
        if ((r.offerRevisions ?? 0) >= (config.maxRevisionsPerOffer ?? 1)) {
          return { ok: false, error: `本报价已改价 ${r.offerRevisions} 次，达到上限` }
        }
        // 版本校验：银行家手机基于旧版本改价时返回最新版本
        if (event.offerVersion != null && Number(event.offerVersion) !== r.offerVersion) {
          return { ok: false, error: '报价已更新，请刷新后重试', staleVersion: r.offerVersion }
        }
      } else {
        if (asRevision) return { ok: false, error: '当前没有可改价的待决报价' }
      }

      // 报价更新：旧票置 superseded 并清空，投票重新开启
      const oldBallots = r.ballots ?? {}
      Object.entries(oldBallots).forEach(([voterId, b]) => {
        r.superseded.push({ voterId, choice: b.choice, at: b.at, version: r.offerVersion ?? 0 })
      })
      r.ballots = {}
      r.votes = { deal: 0, noDeal: 0 }

      table.offerSeq = (table.offerSeq ?? 0) + 1
      r.offerCount = roundOfferUsed + 1
      const version = table.offerSeq
      r.offer = offer
      r.offerVersion = version
      r.offerRevisions = pending ? (r.offerRevisions ?? 0) + 1 : 0
      // 新报价版本：重新开放投票的次数按版本重新计数
      r.reopenCount = 0
      r.offerStatus = 'pending'
      r.status = 'open'
      r.openedAt = at
      r.offerHistory.push({ version, offer, at, revision: r.offerRevisions })
      // 叫停已兑现为报价：关闭 active 标记，不额外计一次报价
      if (table.callStop?.active) {
        table.callStop.active = false
        table.callStop.resolvedAt = at
        table.callStop.resolvedBy = 'offer'
      }
      table.stage = 'offered'
      state.currentTableNo = table.no
      state.page = 'offer'
      return { ok: true }
    }
    case 'vote_submitted':
    case 'vote_updated': {
      const r = currentRound(table)
      if (r.status !== 'open') return { ok: false, error: '本轮投票未开放或已锁定' }
      const choice = event.choice === 'deal' ? 'deal' : 'no_deal'
      const voterId = event.voterId || `anon-${Math.random().toString(36).slice(2)}`
      // 报价版本校验：改价后旧版本提交一律拒绝，并返回最新版本
      if (event.offerVersion != null && Number(event.offerVersion) !== r.offerVersion) {
        return { ok: false, error: '报价已更新，请重新投票', staleVersion: r.offerVersion }
      }
      if (event.voterId) {
        const prev = r.ballots[voterId]
        const epoch = r.revoteEpoch ?? 0
        // 投票二次确认后锁定：本报价版本内不可改，需银行家改价或重新开放投票
        if (prev && (prev.version ?? r.offerVersion) === r.offerVersion && (prev.epoch ?? 0) === epoch) {
          return { ok: false, error: '本报价已确认，银行家改价或重新开放投票后才能再投' }
        }
        r.ballots[voterId] = { choice, at, version: r.offerVersion, epoch, confirmed: true }
      } else {
        // 兼容演示事件（无身份）：直接累加计数，不设人数上限
        if (choice === 'deal') r.votes.deal += 1
        else r.votes.noDeal += 1
        return { ok: true }
      }
      r.votes = recount(r)
      return { ok: true }
    }
    case 'vote_clear': {
      const r = currentRound(table)
      r.ballots = {}
      r.votes = { deal: 0, noDeal: 0 }
      return { ok: true }
    }
    case 'vote_lock': {
      const r = currentRound(table)
      if (r.status !== 'open') return { ok: false, error: '本轮投票未开放或已锁定' }
      r.status = 'locked'
      return { ok: true }
    }
    case 'vote_reopen': {
      // 按当前报价重新开放投票（不产生新报价版本、不消耗报价次数）
      // PRD v3.4：每个报价版本默认只能重开 1 次；重开后旧票作废、比例清零
      if (table.stage === 'settled') return { ok: false, error: '本桌已结算' }
      if (table.stage === 'decided') return { ok: false, error: '桌代表已确认决策，请先回退或改价' }
      const r = currentRound(table)
      if (r.offer == null) return { ok: false, error: '本批尚未报价' }
      if (r.status === 'open') return { ok: false, error: '本批投票已处于开放状态' }
      const limit = Math.max(0, Number(config.reopenPerVersion ?? 1))
      if ((r.reopenCount ?? 0) >= limit) {
        return { ok: false, error: `第 ${r.offerVersion} 次报价的重开投票已用完（每版本 ${limit} 次），如需重投请银行家改价` }
      }
      // 旧票作废留档，比例清零后重新投票
      Object.entries(r.ballots ?? {}).forEach(([voterId, b]) => {
        r.superseded.push({ voterId, choice: b.choice, at: b.at, version: r.offerVersion ?? 0 })
      })
      r.ballots = {}
      r.votes = { deal: 0, noDeal: 0 }
      r.reopenCount = (r.reopenCount ?? 0) + 1
      r.revoteEpoch = (r.revoteEpoch ?? 0) + 1
      r.status = 'open'
      table.stage = 'offered'
      state.page = 'offer'
      return { ok: true }
    }
    case 'call_stop': {
      // 银行家「我要报价」（v1.2.5）：开箱阶段任意时刻叫停，暂停本桌开箱并进入报价
      if (!table) return { ok: false, error: '桌号不存在' }
      if (table.stage === 'settled') return { ok: false, error: '本桌已结算，不能叫停' }
      if (table.stage === 'called') return { ok: false, error: '已叫停，请直接提交报价' }
      if (table.stage === 'offered') return { ok: false, error: '已报价待决，不能叫停' }
      if (table.stage === 'decided') return { ok: false, error: '桌代表已确认决策，不能叫停' }
      if (table.stage !== 'opening') return { ok: false, error: '当前不在开箱阶段，不能叫停' }
      if (!table.initialNo) return { ok: false, error: '尚未选择初始箱，不能叫停' }
      // 首轮保护：前 3 个箱子开完前不能叫停去报价
      const needFirst = firstOfferNeed(config)
      if (openedCount(table) < needFirst) {
        return { ok: false, error: `需先开满前 ${needFirst} 个箱子才能叫停报价（当前已开 ${openedCount(table)} 箱）` }
      }
      // 本轮报价次数已用完时不允许叫停，避免叫停后无法提交报价
      if (offerLeft(table, config) <= 0) {
        return { ok: false, error: `本轮 ${config.offerLimit ?? 2} 次报价已用完，开下一个箱子后才能再次叫停` }
      }
      if (state.page === 'ai') return { ok: false, error: 'AI 分析展示中，不能叫停' }
      const quoteSec = config.quoteSec ?? 30
      table.callStop = {
        active: true,
        at,
        deadlineAt: at + quoteSec * 1000,
        by: event.by ?? 'banker',
        resolvedAt: null,
        resolvedBy: null,
        canceledAt: null,
        consumed: false
      }
      table.callStopCount = (table.callStopCount ?? 0) + 1
      table.stage = 'called'
      state.currentTableNo = table.no
      state.page = 'opening'
      return { ok: true }
    }
    case 'call_stop_pause': {
      // 银行家使用 AI 提示时暂停报价限时，不再自动超时恢复开箱
      if (!table) return { ok: false, error: '桌号不存在' }
      if (table.stage !== 'called' || !table.callStop?.active) {
        return { ok: false, error: '当前没有计时中的叫停报价' }
      }
      table.callStop.deadlineAt = 0
      table.callStop.paused = true
      table.callStop.pausedAt = at
      table.callStop.pausedBy = event.by ?? 'ai'
      return { ok: true }
    }
    case 'call_stop_cancel': {
      // 后台撤销叫停 / 报价超时：恢复开箱，叫停记录保留在审计里
      if (!table) return { ok: false, error: '桌号不存在' }
      if (table.stage !== 'called') return { ok: false, error: '当前没有待撤销的叫停' }
      const reason = event.reason ?? 'manual'
      if (table.callStop) {
        table.callStop.active = false
        table.callStop.canceledAt = at
        table.callStop.cancelReason = reason
      }
      // 点「我要报价」后限时内未报出价格：消耗本轮 1 次报价次数；后台手动撤销不计次
      if (reason === 'timeout') {
        const r = currentRound(table)
        const used = r.offerCount ?? r.offerHistory?.length ?? 0
        const limit = config.offerLimit ?? 2
        r.offerCount = Math.min(limit, used + 1)
        if (table.callStop) table.callStop.consumed = true
      }
      table.stage = 'opening'
      state.currentTableNo = table.no
      state.page = 'opening'
      return { ok: true }
    }
    case 'round_continue': {
      // v1.2.5：取消批次推进限制，决策「继续开箱」后直接接着开下一箱
      if (table.stage === 'settled') return { ok: false, error: '本桌已结算' }
      if (table.stage === 'called') return { ok: false, error: '银行家已叫停，请先报价或由后台撤销叫停' }
      const r = currentRound(table)
      if (r.status === 'open') return { ok: false, error: '本次报价待决，请先完成投票与桌代表决策' }
      if (table.stage === 'decided' && table.decision === 'deal') {
        return { ok: false, error: '桌代表已确认成交，请先完成结算' }
      }
      const prevOfferUsed = r.offerCount ?? r.offerHistory?.length ?? 0
      r.status = 'archived'
      r.archivedAt = at
      table.decision = null
      table.roundNo += 1
      const nextRound = ensureRound(table, table.roundNo, config)
      // 拒绝成交后，未开下一个箱子前不刷新报价次数：把本轮已用次数结转到新报价片段，
      // 只有后续真正开箱（case_opened）后才重新获得完整 2 次报价机会。
      nextRound.offerCount = Math.min(config.offerLimit ?? 2, prevOfferUsed)
      // 完整一轮结束后才更新大屏可见的银行家 AI 剩余次数
      table.bankerAiRevealLeft = Math.max(0, 1 - (table.aiHintCount ?? 0))
      table.stage = 'opening'
      state.page = 'opening'
      state.decisionReturnAt = 0
      return { ok: true }
    }
    case 'ai_analysis_started': {
      if (table.aiCount >= config.aiPerTable) return { ok: false, error: '本桌 AI 次数已用完' }
      const r = currentRound(table)
      if (r.offer == null || r.offerVersion == null || r.status !== 'open') {
        return { ok: false, error: '当前没有待决报价，暂不能使用 AI 分析' }
      }
      table.aiCount += 1
      table.aiStartedAt = at
      // 绑定当次报价版本：之后改价既不返还次数，也不重算本次结论
      table.aiOfferVersion = r.offerVersion
      state.aiRevealAt = at + aiRevealMs(config)
      state.aiReturnAt = 0
      if (state.page !== 'ai') state.aiReturnTo = state.page
      state.currentTableNo = table.no
      state.page = 'ai'
      return { ok: true }
    }
    case 'ai_analysis_completed': {
      const r = currentRound(table)
      const offer = r.offer ?? lastOffer(table) ?? 0
      const report = event.report ?? computeAiReport(table.cases, offer)
      table.ai = { ...report, offerVersion: table.aiOfferVersion ?? r.offerVersion ?? null }
      table.aiUsed = true
      const base = table.aiStartedAt ?? at
      state.aiRevealAt = Math.max(state.aiRevealAt || 0, base + aiRevealMs(config))
      // 结论展示完成后自动回主大屏（默认停留 15 秒，可配）
      state.aiReturnAt = Math.max(state.aiRevealAt, at) + Math.max(3, config.aiReturnSec ?? 8) * 1000
      state.aiReturnTo = state.aiReturnTo && state.aiReturnTo !== 'ai' ? state.aiReturnTo : 'offer'
      state.page = 'ai'
      return { ok: true }
    }
    case 'representative_decision': {
      if (table.stage === 'settled') return { ok: false, error: '本桌已结算' }
      const r = currentRound(table)
      if (r.offer == null || r.offerVersion == null) return { ok: false, error: '请先由银行家提交报价' }
      if (table.stage !== 'offered') return { ok: false, error: '当前阶段不能确认决策' }
      r.status = 'locked'
      table.decision = event.decision === 'no_deal' ? 'no_deal' : 'deal'
      r.offerStatus = table.decision === 'deal' ? 'accepted' : 'rejected'
      if (table.callStop?.active) {
        table.callStop.active = false
        table.callStop.resolvedAt = at
        table.callStop.resolvedBy = 'decision'
      }
      table.stage = 'decided'
      state.currentTableNo = table.no
      state.page = 'decision'
      // 不成交：展示 10 秒后自动回开箱（期间可点击立即返回）；成交：展示 5 秒后自动进入结算
      state.decisionReturnAt = at + (table.decision === 'no_deal' ? 10000 : 5000)
      return { ok: true }
    }
    case 'initial_case_opened': {
      // 累计开满 N 箱（默认 5）后，可随时提前开启本桌初始箱结束：
      // 开箱金额与银行家最后一次报价比较；报价高于箱内时按差额补充银行家奖金池（PRD v3.3 第二条）。
      if (table.stage === 'settled') return { ok: false, error: '本桌已结算' }
      if (table.stage !== 'opening' && table.stage !== 'offered' && table.stage !== 'called') {
        return { ok: false, error: '只能在开箱、叫停或报价待决阶段提前开箱' }
      }
      if (!table.initialNo) return { ok: false, error: '尚未选择初始箱' }
      const need = Math.max(1, Number(config.earlyOpenAfter ?? 5))
      const openedCount = table.cases.filter((c) => c.status === 'opened' && c.no !== table.initialNo).length
      if (openedCount < need) {
        return { ok: false, error: `本桌已开 ${openedCount} 箱，累计开满 ${need} 箱后才能提前开箱` }
      }
      const initial = table.cases.find((c) => c.no === table.initialNo)
      if (!initial || initial.status !== 'initial') return { ok: false, error: '初始箱已揭晓，不能重复开箱' }
      const r = currentRound(table)
      // 与银行家最后一次报价比较结算（包含本轮待决报价或之前轮次最后一次报价）
      const offer = lastOffer(table) ?? 0
      // 投票已锁定时仍属于「本轮有报价待决」，同样要更新报价去向，避免历史里停留在 pending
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
        settledAt: at
      }
      table.stage = 'settled'
      // 若本轮仍有待决报价：报价高于箱内置 forfeited，否则按 dropped 记录
      if (pending) r.offerStatus = offer > initial.amount ? 'forfeited' : 'dropped'
      if (table.callStop?.active) {
        table.callStop.active = false
        table.callStop.resolvedAt = at
        table.callStop.resolvedBy = 'early_open'
      }
      table.rounds.forEach((x) => {
        if (x.status === 'open') x.status = 'locked'
      })
      syncPool(state)
      state.currentTableNo = table.no
      state.page = 'settle'
      return { ok: true }
    }
    case 'settlement_completed': {
      if (table.stage === 'settled') return { ok: false, error: '本桌已结算' }
      if (!table.initialNo) return { ok: false, error: '尚未选择初始箱，不能结算' }
      if (!table.decision) return { ok: false, error: '请先确认桌代表的选择（成交 / 继续开箱）' }
      const decision = table.decision ?? event.decision ?? 'no_deal'
      const offer = lastOffer(table) ?? 0
      const initial = table.cases.find((c) => c.no === table.initialNo)
      const caseAmount = initial?.amount ?? 0
      const calc = settle(decision, offer, caseAmount, state.leaderPool, config.leaderPoolCap, {
        // 不成交：与提前开箱 / 11 箱自动终局同一口径，最后报价高于初始箱的差额补充奖金池
        forfeit: decision !== 'deal' && offer > 0
      })
      // 服务端已算好结算明细时直接采用（回放与快照保持完全一致）
      table.settle = {
        decision,
        bankerOffer: offer,
        initialNo: table.initialNo ?? 0,
        caseAmount,
        poolBefore: state.leaderPool,
        ...calc,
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
            ? table.settle.poolDeltaSource === 'forfeited_offer'
              ? 'forfeited'
              : 'dropped'
            : 'rejected'
      if (table.callStop?.active) {
        table.callStop.active = false
        table.callStop.resolvedAt = at
        table.callStop.resolvedBy = 'settle'
      }
      table.rounds.forEach((r) => {
        if (r.status === 'open') r.status = 'locked'
      })
      syncPool(state)
      state.currentTableNo = table.no
      state.page = 'settle'
      return { ok: true }
    }
    case 'next_table': {
      const next = state.tables.find((t) => t.no > table.no && t.stage !== 'settled')
      if (!next) {
        state.page = 'board'
        return { ok: true }
      }
      state.currentTableNo = next.no
      next.stage = 'selecting'
      state.page = 'select'
      return { ok: true }
    }
    default:
      return { ok: false, error: `未知事件 ${event.type}` }
  }
}

/** 对外快照：隐藏初始箱与未开箱的真实金额，投票明细不下发大屏 */
export function publicSession(state) {
  // 设备归属与「每桌人数」配置属于内部数据，不下发大屏
  const { deviceHome, pendingMoves, screenControlAt, screenControlExpiresAt, ...rest } = state
  const { votersPerTable, totalBudget, ...config } = state.config
  // 空闲到期但自动关闭定时器还没落地的瞬间，也要按「已关闭」下发，避免角标还在但点不动
  const screenOn = screenControlActive(state)
  return {
    ...rest,
    config,
    /** 大屏操作模式：只下发开关与空闲阈值，绝对时间戳留在服务端 */
    screenControl: {
      enabled: screenOn,
      idleMin: state.config.screenIdleMin ?? 10
    },
    tables: state.tables.map((t) => {
      // 大屏不下发银行家 AI 提示（aiHint / aiHintCount），避免暴露银行家使用 AI
      // callStop 也不整对象下发：其中 pausedBy / pausedAt 会暴露银行家用了 AI 提示暂停倒计时
      const { devices, voters, aiHint, aiHintCount, callStop, ...pub } = t
      return {
        ...pub,
        voteBase: voteBase(t),
        /** v1.2.5：各端统一按累计开箱数展示「已开 X / 11 箱」 */
        openedCount: openedCount(t),
        openTotal: openableTotal(state.config),
        callStopped: !!t.callStop?.active,
        callStopAt: t.callStop?.at ?? 0,
        quoteSec: state.config.quoteSec ?? 30,
        /** 银行家 AI 提示剩余次数：只随完整轮次结束更新，大屏在回到开箱页时展示 */
        bankerAiLeft: t.bankerAiRevealLeft ?? 1,
        /** 预算动态模式：是否已抽取本桌金额，以及排序后的 12 档金额（不含箱号映射） */
        amountsDrawn: t.amountsDrawn !== false,
        amounts:
          t.amountsDrawn !== false
            ? t.cases.map((c) => c.amount).sort((a, b) => a - b)
            : [],
        roundOfferCount: currentRound(t).offerCount ?? 0,
        offerLimit: state.config.offerLimit ?? 2,
        offerLeft: offerLeft(t, state.config),
        rounds: t.rounds.map((r) => ({
          no: r.no,
          offer: r.offer,
          offerCount: r.offerCount ?? r.offerHistory?.length ?? 0,
          offerVersion: r.offerVersion,
          offerRevisions: r.offerRevisions,
          offerStatus: r.offerStatus ?? null,
          offerHistory: (r.offerHistory ?? []).map((h) => ({ ...h })),
          targetCount: r.targetCount,
          openedNos: r.openedNos.slice(),
          votes: { ...r.votes },
          status: r.status,
          openedAt: r.openedAt,
          archivedAt: r.archivedAt
        })),
        cases: t.cases.map((c) => ({
          no: c.no,
          tier: c.tier,
          status: c.status,
          amount: c.status === 'opened' || t.stage === 'settled' ? c.amount : 0
        }))
      }
    })
  }
}

/**
 * 后台视图：白名单构造，未开箱金额一律不下发（后台只看到箱号与状态）。
 * 配置里只给金额档位集合（caseAmounts），洗牌分配后的箱号映射不出现。
 * AI 仅保留概率与倾向，不含任何金额字段。
 */
export function adminSession(state) {
  const c = state.config
  return {
    id: state.id,
    name: state.name,
    status: state.status,
    page: state.page,
    currentTableNo: state.currentTableNo,
    leaderPool: state.leaderPool,
    leaderPoolInitial: state.leaderPoolInitial,
    poolAdjust: state.poolAdjust ?? 0,
    seed: state.seed,
    createdAt: state.createdAt,
    updatedAt: state.updatedAt,
    /** 待后台确认的换桌申请（设备重扫别桌二维码后产生） */
    pendingMoves: Object.values(state.pendingMoves ?? {}).map((m) => ({ ...m })),
    config: {
      tableCount: c.tableCount,
      rounds: c.rounds,
      openPerRound: c.openPerRound.slice(),
      caseAmounts: c.caseAmounts.map((a) => ({ amount: a.amount, tier: a.tier })),
      amountMode: c.amountMode === 'budget' ? 'budget' : 'fixed',
      totalBudget: c.totalBudget ?? 0,
      leaderInitialPool: c.leaderInitialPool,
      aiPerTable: c.aiPerTable,
      leaderPoolCap: c.leaderPoolCap,
      earlyOpenAfter: c.earlyOpenAfter ?? 5,
      offerLimit: c.offerLimit ?? 2,
      maxRevisionsPerOffer: c.maxRevisionsPerOffer ?? 1,
      aiRevealSec: c.aiRevealSec ?? 5,
      aiReturnSec: c.aiReturnSec ?? 8,
      screenIdleMin: c.screenIdleMin ?? 10,
      reopenPerVersion: c.reopenPerVersion ?? 1,
      quoteSec: c.quoteSec ?? 30
    },
    /** 大屏操作模式：默认开启，保持开启直到后台手动关闭 */
    screenControl: {
      enabled: screenControlActive(state),
      idleMin: c.screenIdleMin ?? 10,
      lastAt: state.screenControlAt ?? 0,
      expiresAt: 0,
      leftMs: 0
    },
    tables: state.tables.map((t) => ({
      no: t.no,
      name: t.name,
      stage: t.stage,
      initialNo: t.initialNo,
      roundNo: t.roundNo,
      amountsDrawn: t.amountsDrawn !== false,
      budgetTarget: t.budgetTarget ?? 0,
      budgetAllocation: t.budgetAllocation ?? 0,
      budgetRemainingBefore: t.budgetRemainingBefore ?? 0,
      openedCount: openedCount(t),
      openTotal: openableTotal(c),
      callStopped: !!t.callStop?.active,
      callStop: t.callStop ? { ...t.callStop } : null,
      callStopDeadlineAt: t.callStop?.deadlineAt ?? 0,
      callStopPaused: !!t.callStop?.active && !!t.callStop?.paused,
      callStopCount: t.callStopCount ?? 0,
      joined: Object.keys(t.devices ?? {}).length,
      voteBase: voteBase(t),
      offerSeq: t.offerSeq ?? 0,
      roundOfferCount: currentRound(t).offerCount ?? 0,
      offerLimit: c.offerLimit ?? 2,
      offerLeft: offerLeft(t, c),
      maxRevisionsPerOffer: c.maxRevisionsPerOffer ?? 1,
      aiOfferVersion: t.aiOfferVersion ?? null,
      ai: t.ai
        ? {
            offer: t.ai.offer,
            offerVersion: t.ai.offerVersion ?? null,
            pAbove: t.ai.pAbove,
            pEqual: t.ai.pEqual,
            pBelow: t.ai.pBelow,
            recommendation: t.ai.recommendation,
            confidence: t.ai.confidence
          }
        : null,
      aiUsed: t.aiUsed,
      aiCount: t.aiCount,
      aiStartedAt: t.aiStartedAt,
      aiHint: t.aiHint ? { ...t.aiHint } : null,
      aiHintCount: t.aiHintCount ?? 0,
      aiHintLeft: Math.max(0, 1 - (t.aiHintCount ?? 0)),
      decision: t.decision,
      settle: t.settle ? { ...t.settle } : null,
      cases: t.cases.map((x) => ({
        no: x.no,
        status: x.status,
        // 未开箱（含初始箱）一律为 null，后台不渲染任何箱内金额
        amount: x.status === 'opened' ? x.amount : null
      })),
      rounds: t.rounds.map((r) => ({
        no: r.no,
        offer: r.offer,
        offerCount: r.offerCount ?? r.offerHistory?.length ?? 0,
        offerVersion: r.offerVersion,
        offerRevisions: r.offerRevisions,
        offerStatus: r.offerStatus ?? null,
        targetCount: r.targetCount,
        openedNos: r.openedNos.slice(),
        votes: { ...r.votes },
        status: r.status,
        openedAt: r.openedAt,
        archivedAt: r.archivedAt,
        ballots: r.ballots ? { ...r.ballots } : {},
        supersededCount: (r.superseded ?? []).length,
        reopenCount: r.reopenCount ?? 0,
        reopenLeft: Math.max(0, (c.reopenPerVersion ?? 1) - (r.reopenCount ?? 0)),
        revoteEpoch: r.revoteEpoch ?? 0
      }))
    }))
  }
}

/** 员工端视图：只给本桌需要的信息，不含 AI、不含箱内未开金额 */
/** 本桌实际 12 档金额：预算动态模式使用抽取后的金额集合，未抽取时为空 */
export function tableAmountDefs(config, table) {
  if (config.amountMode === 'budget') {
    if (!table.amountsDrawn) return []
    return table.cases
      .map((c) => ({ amount: c.amount, tier: c.tier }))
      .sort((a, b) => a.amount - b.amount)
  }
  return config.caseAmounts
}

/** 12 档金额的剩余状态：只给金额集合与是否已开出，不含箱号对应关系 */
export function tierStates(config, table) {
  const pool = table.cases.filter((c) => c.status === 'opened').map((c) => c.amount)
  return tableAmountDefs(config, table).map(({ amount }) => {
    const hit = pool.indexOf(amount)
    if (hit >= 0) {
      pool.splice(hit, 1)
      return { amount, out: true }
    }
    return { amount, out: false }
  })
}

export function tableView(state, tableNo) {
  const t = state.tables.find((x) => x.no === tableNo)
  if (!t) return null
  const r = currentRound(t)
  const current = state.tables.find((x) => x.no === state.currentTableNo)
  return {
    sessionId: state.id,
    sessionName: state.name,
    config: {
      tableCount: state.config.tableCount,
      rounds: state.config.rounds,
      openPerRound: state.config.openPerRound,
      earlyOpenAfter: state.config.earlyOpenAfter ?? 5,
      offerLimit: state.config.offerLimit ?? 2,
      maxRevisionsPerOffer: state.config.maxRevisionsPerOffer ?? 1,
      aiRevealSec: state.config.aiRevealSec ?? 5,
      aiReturnSec: state.config.aiReturnSec ?? 8,
      aiPerTable: state.config.aiPerTable ?? 1,
      reopenPerVersion: state.config.reopenPerVersion ?? 1
    },
    /** 大屏操作模式当前状态（员工端/银行家端不需展示，仅用于判断锁定原因） */
    screenControl: {
      enabled: screenControlActive(state),
      idleMin: state.config.screenIdleMin ?? 10
    },
    leaderPool: state.leaderPool,
    leaderPoolInitial: state.leaderPoolInitial,
    currentTableNo: state.currentTableNo,
    page: state.page,
    table: {
      no: t.no,
      name: t.name,
      stage: t.stage,
      roundNo: t.roundNo,
      joined: Object.keys(t.devices ?? {}).length,
      voteBase: voteBase(t),
      offerSeq: t.offerSeq ?? 0,
      roundOfferCount: r.offerCount ?? 0,
      offerLimit: state.config.offerLimit ?? 2,
      offerLeft: offerLeft(t, state.config),
      maxRevisionsPerOffer: state.config.maxRevisionsPerOffer ?? 1,
      tiers: tierStates(state.config, t),
      tierLeft: tierStates(state.config, t).filter((x) => !x.out).length,
      aiCount: t.aiCount ?? 0,
      aiPerTable: state.config.aiPerTable ?? 1,
      initialNo: t.initialNo,
      openedCount: openedCount(t),
      openTotal: openableTotal(state.config),
      /** v1.2.5 银行家叫停：员工端据此显示「银行家叫停，准备报价」并禁用开箱入口 */
      callStopped: !!t.callStop?.active,
      callStopAt: t.callStop?.at ?? 0,
      callStopDeadlineAt: t.callStop?.deadlineAt ?? 0,
      quoteSec: state.config.quoteSec ?? 30,
      remainingCount: t.cases.filter((c) => c.status !== 'opened').length,
      /** 员工端顶部宝箱展示：本桌已开出的宝箱（按开箱顺序，金额均已公开） */
      openedCases: openedCasesPublic(t),
      targetCount: r.targetCount,
      openedThisRound: r.openedNos.slice(),
      offer: r.offer,
      offerVersion: r.offerVersion,
      offerRevisions: r.offerRevisions ?? 0,
      /** 当前报价版本的「重新开放投票」剩余次数 */
      reopenLeft: Math.max(0, (state.config.reopenPerVersion ?? 1) - (r.reopenCount ?? 0)),
      /** 重开轮次：重开后旧票作废，员工端据此解锁重投 */
      revoteEpoch: r.revoteEpoch ?? 0,
      roundStatus: r.status,
      votes: { ...r.votes },
      voted: Object.keys(r.ballots ?? {}).length,
      decision: t.decision,
      settle: t.settle,
      rounds: t.rounds.map((x) => ({
        no: x.no,
        offer: x.offer,
        offerCount: x.offerCount ?? x.offerHistory?.length ?? 0,
        offerVersion: x.offerVersion,
        votes: { ...x.votes },
        status: x.status,
        reopenCount: x.reopenCount ?? 0
      }))
    },
    currentTableNoByStage: current ? current.stage : null
  }
}
