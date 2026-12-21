import type { SessionConfig, Tier } from './types'
import { yuan } from './money'

/** 12 档现金奖池（PRD 4.1），金额单位：分 */
export const CASE_AMOUNTS: Array<{ amount: number; tier: Tier }> = [
  { amount: yuan(10), tier: 'floor' },
  { amount: yuan(20), tier: 'floor' },
  { amount: yuan(50), tier: 'low' },
  { amount: yuan(100), tier: 'low' },
  { amount: yuan(200), tier: 'low' },
  { amount: yuan(300), tier: 'low' },
  { amount: yuan(500), tier: 'mid' },
  { amount: yuan(800), tier: 'mid' },
  { amount: yuan(1200), tier: 'high' },
  { amount: yuan(1800), tier: 'high' },
  { amount: yuan(2500), tier: 'high' },
  { amount: yuan(3000), tier: 'max' }
]

export const TIER_LABEL: Record<Tier, string> = {
  floor: '保底',
  low: '低奖',
  mid: '中奖',
  high: '高奖',
  max: '终极大奖'
}

export const DEFAULT_CONFIG: SessionConfig = {
  tableCount: 6,
  // 开箱批次：3 + 1×8 = 11 箱，第 11 箱开出后自动终局（PRD v3.1）
  rounds: 9,
  openPerRound: [3, 1, 1, 1, 1, 1, 1, 1, 1],
  caseAmounts: CASE_AMOUNTS,
  amountMode: 'fixed',
  totalBudget: 0,
  leaderInitialPool: yuan(200),
  votersPerTable: 10,
  aiPerTable: 1,
  leaderPoolCap: null,
  earlyOpenAfter: 5,
  offerLimit: 2,
  maxRevisionsPerOffer: 1,
  aiRevealSec: 5,
  aiReturnSec: 15
}

/** 可开局箱子总数 = 12 档 − 1 个初始箱 = 11 */
export function openableTotal(config: SessionConfig): number {
  return Math.max(1, (config.caseAmounts?.length ?? CASE_AMOUNTS.length) - 1)
}

export function normalizeConfig(patch: Partial<SessionConfig>): SessionConfig {
  const tableCount = Math.min(12, Math.max(1, Math.round(patch.tableCount ?? DEFAULT_CONFIG.tableCount)))
  const open = patch.openPerRound ?? DEFAULT_CONFIG.openPerRound
  const rounds = Math.min(12, Math.max(1, Math.round(patch.rounds ?? open.length)))
  const openPerRound = Array.from({ length: rounds }, (_, i) => {
    const v = open[i] ?? open[open.length - 1] ?? 1
    return Math.min(6, Math.max(1, Math.round(v)))
  })
  return {
    ...DEFAULT_CONFIG,
    ...patch,
    tableCount,
    rounds,
    openPerRound,
    caseAmounts: patch.caseAmounts ?? CASE_AMOUNTS,
    votersPerTable: Math.max(1, patch.votersPerTable ?? DEFAULT_CONFIG.votersPerTable),
    earlyOpenAfter: Math.min(
      12,
      Math.max(1, Math.round(patch.earlyOpenAfter ?? DEFAULT_CONFIG.earlyOpenAfter))
    ),
    offerLimit: Math.min(3, Math.max(1, Math.round(patch.offerLimit ?? DEFAULT_CONFIG.offerLimit))),
    maxRevisionsPerOffer: Math.min(
      3,
      Math.max(0, Math.round(patch.maxRevisionsPerOffer ?? DEFAULT_CONFIG.maxRevisionsPerOffer))
    ),
    aiRevealSec: Math.min(60, Math.max(3, Math.round(patch.aiRevealSec ?? DEFAULT_CONFIG.aiRevealSec))),
    aiReturnSec: Math.min(120, Math.max(3, Math.round(patch.aiReturnSec ?? DEFAULT_CONFIG.aiReturnSec)))
  }
}

export function tierOf(amount: number, defs = CASE_AMOUNTS): Tier {
  const hit = defs.find((d) => d.amount === amount)
  if (hit) return hit.tier
  if (amount <= yuan(20)) return 'floor'
  if (amount <= yuan(300)) return 'low'
  if (amount <= yuan(800)) return 'mid'
  if (amount <= yuan(2500)) return 'high'
  return 'max'
}
