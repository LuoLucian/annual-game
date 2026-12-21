<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { cancelScreenAction, confirmScreenAction, confirmRequest } from '../core/actions'
import { session } from '../store'
import { lastOffer } from '../core/match'
import { fmtAmount, pad2 } from '../core/money'

/**
 * 大屏操作二次确认层（PRD v3.4）：
 * 第一次点击目标只弹出本层，第二次点击「确认」才真正提交；
 * 开箱明确提示不可撤销。
 */
const t = computed(
  () => session.tables.find((x) => x.no === session.currentTableNo) ?? session.tables[0]
)

const copy = computed(() => {
  const r = confirmRequest.value
  if (!r) return null
  if (r.kind === 'select') {
    return {
      tag: '选 择 初 始 箱',
      title: `把 #${pad2(r.caseNo ?? 0)} 作为初始箱？`,
      desc: `员工 ${t.value?.no ?? '—'} 桌的初始箱选定后金额保密，直到结算环节才揭晓。`,
      warn: '确认后本桌立即锁定该箱，需要改动请联系后台回退。',
      ok: '确认选箱'
    }
  }
  if (r.kind === 'open') {
    return {
      tag: '开 箱 确 认',
      title: `确认开启 #${pad2(r.caseNo ?? 0)}？`,
      desc: '箱内金额会立刻在大屏公开，并计入本批与累计开箱数。',
      warn: '开箱不可撤销，请核对箱号后再确认。',
      ok: '确认开箱'
    }
  }
  if (r.kind === 'open_initial') {
    const offerVal = lastOffer(t.value) ?? 0
    const fromOffer = t.value?.stage === 'offered' && offerVal > 0
    return {
      tag: '开 启 自 己 的 箱 子',
      title: fromOffer
        ? `放弃 ¥${fmtAmount(offerVal)} 报价，打开初始箱？`
        : `开启初始箱 #${pad2(t.value?.initialNo ?? 0)} 并结束本桌？`,
      desc: fromOffer
        ? `不成交：放弃银行家 ¥${fmtAmount(offerVal)} 的报价，公开初始箱 #${pad2(t.value?.initialNo ?? 0)} 的金额，并直接进入与银行家报价对比的结算页。`
        : `将公开初始箱金额，按箱内金额直接结算员工奖金，员工 ${t.value?.no ?? '—'} 桌随即结束。`,
      warn: fromOffer
        ? '确认后本桌立即结束，不能继续开箱或重新报价；初始箱金额作为本桌奖金，若低于银行家报价差额计入银行家奖金池。'
        : '确认后本桌立即进入结算，不能继续开箱；如有待决报价会作废并按规则处理。',
      ok: fromOffer ? '确认不成交并开箱' : '确认开启并结算'
    }
  }
  if (r.kind === 'deal' || r.kind === 'no_deal') {
    const offerVal = lastOffer(t.value) ?? 0
    const isDeal = r.kind === 'deal'
    return {
      tag: '桌 代 表 决 策',
      title: isDeal ? '确认成交？' : '确认不成交？',
      desc: isDeal
        ? `接受银行家 ¥${fmtAmount(offerVal)} 报价，整桌奖金锁定，随后进入结算展示。`
        : `拒绝银行家 ¥${fmtAmount(offerVal)} 报价，本批投票锁定；大屏展示本轮决策后继续开箱。`,
      warn: isDeal
        ? '确认后本桌进入成交结算，无法在本页撤回；如需更正请联系后台回退。'
        : '确认后本桌进入不成交决策展示，无法在本页撤回；如需更正请联系后台回退。',
      ok: isDeal ? '确认成交' : '确认不成交'
    }
  }
  return {
    tag: 'A I  分 析',
    title: '使用本桌 AI 分析？',
    desc: `每桌仅 1 次机会（本桌已用 ${t.value?.aiCount ?? 0} 次），结论会展示在大屏并保留在报价页。`,
    warn: '使用后不返还次数，改价也不会重新计算。',
    ok: '确认使用 AI'
  }
})

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    cancelScreenAction()
  } else if (e.key === 'Enter') {
    e.preventDefault()
    confirmScreenAction()
  }
}

onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div v-if="copy" class="ac-mask" @click.self="cancelScreenAction">
    <div class="ac-card" :class="confirmRequest?.kind">
      <div class="ac-tag">{{ copy.tag }}</div>
      <div class="ac-title">{{ copy.title }}</div>
      <p class="ac-desc">{{ copy.desc }}</p>
      <p class="ac-warn">{{ copy.warn }}</p>
      <div class="ac-actions">
        <button class="ac-btn ghost" type="button" data-screen-hit="1" @click="cancelScreenAction">
          取消 <small>Esc</small>
        </button>
        <button class="ac-btn gold" type="button" data-screen-hit="1" @click="confirmScreenAction">
          {{ copy.ok }} <small>Enter</small>
        </button>
      </div>
    </div>
  </div>
</template>
