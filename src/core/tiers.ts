import type { SessionState, TableState } from './types'
import { CASE_AMOUNTS } from './config'

export interface TierSlot {
  amount: number
  out: boolean
}

/**
 * 12 个金额档位的剩余状态。
 * 未开箱金额由服务端隐藏，因此用「已开出金额」从档位集合里逐个扣减；
 * 同金额重复档位按多重集合处理（开出一个就划掉一个）。
 */
export function tierSlots(session: SessionState, table: TableState | undefined): TierSlot[] {
  const isBudget = session.config.amountMode === 'budget'
  const list = isBudget
    ? table?.amountsDrawn && table?.amounts?.length
      ? table.amounts.slice().sort((a, b) => a - b)
      : []
    : session.config.caseAmounts?.length
      ? session.config.caseAmounts.map((a) => a.amount)
      : CASE_AMOUNTS.map((a) => a.amount)
  const opened = (table?.cases ?? []).filter((c) => c.status === 'opened').map((c) => c.amount)
  const pool = opened.slice()
  return list.map((amount) => {
    const hit = pool.indexOf(amount)
    if (hit >= 0) pool.splice(hit, 1)
    return { amount, out: hit >= 0 }
  })
}

/** 累计已开箱数（不含初始箱） */
export function openedCount(table: TableState | undefined): number {
  return (table?.cases ?? []).filter((c) => c.status === 'opened').length
}

/** 提前开箱是否已解锁（累计开满阈值） */
export function earlyOpenReady(session: SessionState, table: TableState | undefined): boolean {
  const need = session.config.earlyOpenAfter ?? 5
  return !!table && openedCount(table) >= need
}
