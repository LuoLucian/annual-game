import type { SessionState, TableState } from './types'
import { roundLabel } from './view-labels'
import { fmtAmount, fmtSignedMoney } from './money'
import { currentRound, firstOfferNeed, lastOffer, remainingCases } from './match'
import { openedCount } from './tiers'

export { roundLabel }

export function stateChip(s: SessionState): string {
  switch (s.page) {
    case 'standby':
      return '等待入场'
    case 'select':
      return '等待桌代表选择初始箱'
    case 'opening': {
      const t = s.tables.find((x) => x.no === s.currentTableNo) ?? s.tables[0]
      if (t?.settle || t?.stage === 'settled') return '本桌已结算 · 初始箱已揭晓'
      if (t?.stage === 'called') return '开箱暂停 · 银行家正在报价'
      return '开箱中 · 等待银行家报价'
    }
    case 'offer':
      return '投票进行中'
    case 'ai':
      return 'AI 分析展示中'
    case 'decision':
      return s.tables.find((t) => t.no === s.currentTableNo)?.decision === 'no_deal'
        ? '桌代表已确认 · 继续开箱'
        : '桌代表已确认 · 成交'
    case 'settle':
      return s.tables.find((t) => t.no === s.currentTableNo)?.settle?.earlyOpen
        ? '本桌已提前开箱 · 按箱内金额结算'
        : '本桌已结算'
    case 'board':
      return `全场总榜 · ${s.tables.filter((t) => t.stage === 'settled').length} 桌已结算`
  }
}

export function hostLine(s: SessionState): string {
  const t = s.tables.find((x) => x.no === s.currentTableNo) ?? s.tables[0]
  const total = s.tables.length
  switch (s.page) {
    case 'standby':
      return `请 <b>员工 ${t.no} 桌</b> 扫描桌卡二维码，银行家报价后自动开放投票`
    case 'select':
      return `请 <b>员工 ${t.no} 桌</b> 桌代表在舞台上选择 1 个初始箱，选中后由后台代确认`
    case 'opening': {
      if (t.settle || t.stage === 'settled') {
        return `员工 ${t.no} 桌已结算 · 初始箱 #${t.initialNo ?? '—'} 揭晓 ¥${fmtAmount(
          t.settle?.caseAmount ?? 0
        )} · 员工已选`
      }
      if (t.stage === 'called') {
        return '银行家已叫停开箱，正在填写报价，请全场稍候'
      }
      const opened = openedCount(t)
      const total = Math.max(1, (s.config.caseAmounts?.length ?? 12) - 1)
      const firstNeed = firstOfferNeed(s.config)
      return opened < firstNeed
        ? `正在开启箱子，已开 <b>${opened} / ${total}</b> 箱；开满前 <b>${firstNeed}</b> 箱后银行家可叫停报价`
        : `已开 <b>${opened} / ${total}</b> 箱，等待银行家决定是否报价`
    }
    case 'offer': {
      const r = currentRound(t)
      return `银行家已报价 <b>¥${fmtAmount(r.offer ?? 0)}</b>，请员工 ${t.no} 桌投票：成交还是继续开箱？`
    }
    case 'ai':
      return 'AI 分析仅作现场参考，最终选择由桌代表结合投票与规则决定'
    case 'decision':
      return t.decision === 'no_deal'
        ? `员工 ${t.no} 桌选择 <b>继续开箱</b>，拒绝报价，直接开启初始箱定胜负`
        : `员工 ${t.no} 桌选择 <b>成交</b>，接受 ¥${fmtAmount(lastOffer(t) ?? 0)} 报价，现在开启初始箱`
    case 'settle': {
      const st = t.settle
      if (!st) return `员工 ${t.no} 桌结算完成`
      if (st.earlyOpen) {
        const abandon = st.abandonedOffer ? `（放弃报价 ¥${fmtAmount(st.bankerOffer)}）` : ''
        if (st.poolDeltaSource === 'forfeited_offer') {
          return `员工 ${t.no} 桌提前开箱${abandon}，领取箱内 <b>¥${fmtAmount(
            st.caseAmount
          )}</b>；报价高于箱内，按差额 <b>¥${fmtAmount(st.forfeitedDelta ?? 0)}</b> 补入银行家奖金池`
        }
        return `员工 ${t.no} 桌提前开箱${abandon}，领取箱内 <b>¥${fmtAmount(
          st.caseAmount
        )}</b>；不计算员工差值，银行家奖金池不变`
      }
      if (st.decision === 'no_deal') {
        return `员工 ${t.no} 桌未成交，获得箱内 <b>¥${fmtAmount(st.caseAmount)}</b>；银行家奖金池不变`
      }
      const dir = st.employeeDiff >= 0 ? '多拿' : '少拿'
      return `员工 ${t.no} 桌获得 <b>¥${fmtAmount(st.employeePrize)}</b>，比箱内${dir} <b>¥${fmtAmount(
        Math.abs(st.employeeDiff)
      )}</b>；银行家奖金池 <b>¥${fmtAmount(st.poolBefore)} → ¥${fmtAmount(st.poolAfter)}</b>`
    }
    case 'board': {
      const done = s.tables.filter((x) => x.settle)
      const sorted = done.slice().sort((a, b) => (b.settle?.employeePrize ?? 0) - (a.settle?.employeePrize ?? 0))
      return sorted.length
        ? `已完成 <b>${done.length} / ${total} 桌</b>，当前最高奖金 <b>员工 ${sorted[0].no} 桌 ¥${fmtAmount(
            sorted[0].settle?.employeePrize ?? 0
          )}</b>`
        : `全场总榜，等待首桌挑战开始`
    }
  }
}

export function tablePoolLog(t: TableState | undefined): string {
  if (!t || !t.settle) return '尚无银行家奖金池变化'
  const st = t.settle
  if (st.earlyOpen) return `员工 ${t.no} 桌提前开箱 · 按箱内金额结算 · 池不变`
  if (st.decision === 'no_deal') return `员工 ${t.no} 桌继续开箱 · 池不变`
  if (st.poolDelta === 0) return `员工 ${t.no} 桌成交价与箱内持平 · 池不变`
  return `员工 ${t.no} 桌${st.employeeDiff < 0 ? '少拿' : '多拿'} ¥${fmtAmount(
    Math.abs(st.employeeDiff)
  )} → 池 ${st.poolDelta > 0 ? '+' : '−'}¥${fmtAmount(Math.abs(st.poolDelta))}`
}

export function remainingHint(t: TableState): string {
  return `剩余 ${remainingCases(t).length} 箱，含初始箱可能金额，结算时揭晓`
}

export { fmtSignedMoney }
