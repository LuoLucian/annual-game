<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { cancelScreenAction, confirmScreenAction, confirmRequest } from '../core/actions'
import { session } from '../store'
import { pad2 } from '../core/money'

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
  return {
    tag: 'A I  分 析',
    title: '使用本桌 AI 分析？',
    desc: `每桌仅 1 次机会（本桌已用 ${t.value?.aiCount ?? 0} 次），结论只在大屏展示。`,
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
