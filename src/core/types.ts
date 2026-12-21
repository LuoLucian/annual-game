export type Tier = 'floor' | 'low' | 'mid' | 'high' | 'max'
export type PageId =
  | 'standby'
  | 'select'
  | 'opening'
  | 'offer'
  | 'ai'
  | 'decision'
  | 'settle'
  | 'board'
export type Decision = 'deal' | 'no_deal'
export type TableStage = 'waiting' | 'selecting' | 'opening' | 'called' | 'offered' | 'decided' | 'settled'
export type RoundStatus = 'pending' | 'open' | 'archived' | 'locked'

/** 金额一律使用「整数分」存储，避免浮点误差 */
export interface CaseAmountDef {
  amount: number
  tier: Tier
}

export interface SessionConfig {
  /** 员工桌数量，1–12，默认 6 */
  tableCount: number
  /** 报价轮次，默认 3 */
  rounds: number
  /** 每轮开箱数量，如 [3,2,2]，长度不足时按最后一档补齐 */
  openPerRound: number[]
  /** 箱子金额档位（整数分） */
  caseAmounts: CaseAmountDef[]
  /** 金额模式：fixed 固定档位；budget 按整场总预算动态抽取 */
  amountMode?: 'fixed' | 'budget'
  /** 整场总预算（整数分，预算模式） */
  totalBudget?: number
  /** 银行家初始银行家奖金池（整数分），默认 500 元 */
  leaderInitialPool: number
  /** 每桌参与投票人数，默认 10 */
  votersPerTable: number
  /** 每桌 AI 次数，默认 1 */
  aiPerTable: number
  /** 银行家奖金池上限（整数分），null 表示不封顶 */
  leaderPoolCap: number | null
  /** 累计开满多少个箱子后，可随时提前开本桌初始箱结束，默认 5 */
  earlyOpenAfter: number
  /** 每轮开箱的报价次数上限：默认 2（极简 1） */
  offerLimit: number
  /** 每次报价可改价次数上限：默认 1，可配 0–3；0 表示隐藏改价入口 */
  maxRevisionsPerOffer: number
  /** 银行家点「我要报价」后的报价限时（秒），默认 15 */
  quoteSec?: number
  /** AI 计算过程停留时长（秒），默认 5；结论出现前的倒计时 */
  aiRevealSec: number
  /** AI 结论展示完自动回主大屏的停留时长（秒），默认 15 */
  aiReturnSec: number
  /** 大屏操作模式开关（后台控制，默认关闭） */
  screenControl?: boolean
  /** 大屏操作模式无操作自动关闭（分钟） */
  screenIdleMin?: number
  /** 同一报价版本内允许「重新开放投票」的次数 */
  reopenPerVersion?: number
}

export interface GameCase {
  /** 箱号 1–12 */
  no: number
  /** 箱内金额（整数分）；未开箱时为 0（服务端快照会隐藏真实金额） */
  amount: number
  tier: Tier
  status: 'sealed' | 'initial' | 'opened'
  openedAt?: number
}

export interface VoteTally {
  deal: number
  noDeal: number
}

export interface Ballot {
  choice: Decision
  at: number
  /** 投票时对应的报价版本 */
  version?: number | null
}

export interface OfferHistoryEntry {
  version: number
  offer: number
  at: number
  revision: number
}

export interface SupersededBallot {
  voterId: string
  choice: Decision
  at: number
  version: number
}

export interface RoundState {
  no: number
  /** 本轮银行家报价（整数分），null 表示尚未报价 */
  offer: number | null
  /** 本轮已提交报价次数（含改价），用于每轮报价上限；新轮次归零 */
  offerCount?: number
  /** 本批报价的全局版本号（每桌从 1 递增），用于版本校验 */
  offerVersion: number | null
  /** 本批报价已改价次数 */
  offerRevisions: number
  /** 报价去向：pending / accepted / rejected / forfeited / dropped */
  offerStatus?: 'pending' | 'accepted' | 'rejected' | 'forfeited' | 'dropped' | null
  /** 本批报价历史（含改价） */
  offerHistory: OfferHistoryEntry[]
  /** 报价更新时作废的旧票 */
  superseded: SupersededBallot[]
  /** 本轮应开箱数 */
  targetCount: number
  /** 本轮已开的箱号 */
  openedNos: number[]
  votes: VoteTally
  /** 本轮投票明细（服务端下发，按员工标识去重） */
  ballots?: Record<string, Ballot>
  /** 当前报价版本内「重新开放投票」次数与轮次 */
  reopenCount?: number
  revoteEpoch?: number
  status: RoundStatus
  openedAt: number | null
  archivedAt: number | null
}

export type Confidence = '高' | '中高' | '中' | '低'

export interface AiReport {
  offer: number
  /** 本次结论所绑定的报价版本 */
  offerVersion?: number | null
  remaining: number[]
  min: number
  max: number
  mean: number
  median: number
  countAbove: number
  countEqual: number
  countBelow: number
  pAbove: number
  pEqual: number
  pBelow: number
  evContinue: number
  evDeal: number
  evDiff: number
  recommendation: Decision | 'neutral'
  confidence: Confidence
  reasons: string[]
  risks: string[]
}

export interface SettleResult {
  decision: Decision
  bankerOffer: number
  initialNo: number
  caseAmount: number
  employeePrize: number
  /** 员工视角差值 = 报价 − 箱内金额 */
  employeeDiff: number
  /** 银行家视角 = 箱内金额 − 报价 */
  poolDeltaRaw: number
  /** 实际生效的池变化（下限 0 / 上限封顶后） */
  poolDelta: number
  poolBefore: number
  poolAfter: number
  clamp: 'bottom' | 'top' | null
  /** 池变化来源：成交差价 / 放弃报价 / 无变化（三条互斥） */
  poolDeltaSource?: 'deal_diff' | 'forfeited_offer' | 'none'
  /** 未成交且结算瞬间有报价且报价高于箱内：该报价作废并补齐差额 */
  forfeitedOffer?: boolean
  /** 放弃报价带来的名义差额（未触底前的报价 − 箱内） */
  forfeitedDelta?: number
  /** 最后一轮提前开自己的箱：按箱内金额结算，不计算差值 */
  earlyOpen?: boolean
  /** 累计 11 箱开满后自动终局：停止报价，按未成交结算 */
  autoFinal?: boolean
  /** 提前开箱时放弃了待决报价（offered 阶段开启） */
  abandonedOffer?: boolean
  settledAt?: number
}

export interface TableState {
  id?: string
  no: number
  name: string
  stage: TableStage
  cases: GameCase[]
  /** 预算动态模式：本桌金额是否已抽取完成 */
  amountsDrawn?: boolean
  /** 预算动态模式：抽取后的 12 档金额集合（升序，不含箱号映射） */
  amounts?: number[]
  initialNo: number | null
  /** 初始箱被选中的时间戳（毫秒）：大屏据此先走 2.6s selected 呼吸，再转 locked */
  initialSelectedAt?: number
  roundNo: number
  rounds: RoundState[]
  ai: AiReport | null
  aiUsed: boolean
  aiCount?: number
  aiStartedAt: number | null
  /** 本次 AI 结论绑定的报价版本 */
  aiOfferVersion?: number | null
  /** 本桌累计报价版本号（全局，含改价） */
  offerSeq?: number
  /** 本轮已报价次数（每轮最多 offerLimit 次，默认 2 次） */
  roundOfferCount?: number
  /** 本轮剩余报价次数 */
  offerLeft?: number
  /** 本轮报价上限 */
  offerLimit?: number
  /** 银行家 AI 提示剩余次数（仅次数，大屏只在完整轮次后的开箱页展示） */
  bankerAiLeft?: number
  /** 叫停后报价截止时间戳（0 表示暂停/未计时） */
  callStopDeadlineAt?: number
  /** 叫停后是否因使用 AI 提示而暂停报价倒计时 */
  callStopPaused?: boolean

  /** 已扫码去重人数，作为投票分母 */
  voteBase?: number
  /** 服务端下发的已登记人数（与 voteBase 同源，旧包兼容） */
  joined?: number
  decision: Decision | null
  settle: SettleResult | null
  voters: number
}

export interface SessionState {
  id?: string
  name?: string
  status?: string
  config: SessionConfig
  tables: TableState[]
  currentTableNo: number
  page: PageId
  /** AI 结论的解锁时间（毫秒时间戳），首帧只展示计算过程 */
  aiRevealAt: number
  leaderPool: number
  leaderPoolInitial: number
  /** 管理员人工修正银行家奖金池的偏移量（整数分） */
  poolAdjust?: number
  /** 场次种子：每桌独立洗牌可复现 */
  seed: number
  online: boolean
  /** AI 结论展示结束自动返回的时间戳（0 表示不计时） */
  aiReturnAt?: number
  /** 自动返回的目标页面（主大屏） */
  aiReturnTo?: PageId
  /** 大屏操作模式（后台开关，默认关闭） */
  screenControl?: { enabled: boolean; idleMin: number }
}

export interface VoteEvent {
  type: 'vote_submitted' | 'vote_updated'
  tableNo: number
  choice: Decision
  voterId?: string
  /** 投票时对应的报价版本 */
  offerVersion?: number | null
  /** 服务端下发的本轮汇总（以它为准，避免重复计数） */
  tallies?: VoteTally
  at?: number
}

export type GameEvent =
  | { type: 'table_changed'; tableNo: number; at?: number }
  | { type: 'table_started'; tableNo: number; at?: number }
  | { type: 'table_reset'; tableNo: number; at?: number }
  | { type: 'table_amounts_drawn'; tableNo: number; amounts?: number[]; at?: number }
  | { type: 'initial_case_selected'; tableNo: number; caseNo: number; at?: number }
  | { type: 'case_opened'; tableNo: number; caseNo: number; amount?: number; at?: number }
  | {
      type: 'banker_offer_submitted'
      tableNo: number
      offer: number
      /** 改价时带上当前报价版本，用于过期校验 */
      offerVersion?: number | null
      /** 是否为改价（重开投票） */
      asRevision?: boolean
      roundNo?: number
      at?: number
    }
  | VoteEvent
  | { type: 'call_stop'; tableNo: number; by?: string; deadlineAt?: number; at?: number }
  | { type: 'call_stop_cancel'; tableNo: number; reason?: string; at?: number }
  | { type: 'vote_clear'; tableNo: number; at?: number }
  | { type: 'vote_lock'; tableNo: number; at?: number }
  | { type: 'round_continue'; tableNo: number; at?: number }
  | { type: 'ai_analysis_started'; tableNo: number; at?: number }
  | { type: 'ai_analysis_completed'; tableNo: number; report?: AiReport; at?: number }
  | { type: 'ai_returned'; page?: PageId; at?: number }
  | { type: 'representative_decision'; tableNo: number; decision: Decision; at?: number }
  | { type: 'initial_case_opened'; tableNo: number; settle?: SettleResult; at?: number }
  | { type: 'settlement_completed'; tableNo: number; settle?: SettleResult; at?: number }
  | { type: 'manual_pool'; leaderPool: number; at?: number }
  | { type: 'show_page'; page: PageId; at?: number }
  | { type: 'screen_control_set'; enabled: boolean; at?: number }
  | { type: 'session_reset'; at?: number }

