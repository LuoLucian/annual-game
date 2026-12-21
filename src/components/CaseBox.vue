<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import type { GameCase } from '../core/types'
import { TIER_LABEL } from '../core/config'
import { fmtAmount, pad2 } from '../core/money'
import chestClosedSrc from '../assets/chest/chest-a.svg'
import chestOpenSrc from '../assets/chest/chest-a-open.svg'

/** 初始箱选中后的呼吸过渡时长：2.6s 后转 locked（与 chestBreath 动画同周期） */
const INITIAL_SELECT_BREATH_MS = 2600

const props = withDefaults(
  defineProps<{
    item: GameCase
    mode?: 'select' | 'open'
    /** 开箱前的选中过渡（与开箱标志同步置位，避免先闪已开外观） */
    selecting?: boolean
    flipping?: boolean
    /** 初始箱被选中的时间戳；2.6s 内走 selected，之后转 locked */
    selectedAt?: number
    /** 本桌初始箱箱号：已开后保留轻量选中标记 */
    initialNo?: number | null
    /** 大屏可直接点击（现场鼠标/触摸） */
    actionable?: boolean
  }>(),
  { mode: 'open', selecting: false, flipping: false, selectedAt: 0, initialNo: null, actionable: false }
)

const isOpened = computed(() => props.item.status === 'opened')
const isInitial = computed(() => props.item.status === 'initial')
/** 本桌员工选中的初始箱（无论锁定/已开） */
const isPicked = computed(() => props.initialNo != null && props.item.no === props.initialNo)

/** selectedAt 只在选中后 2.6s 内生效；到期自动转 locked */
const holding = ref(false)
let holdTimer: ReturnType<typeof setTimeout> | null = null
watch(
  () => props.selectedAt,
  (at) => {
    if (holdTimer) {
      clearTimeout(holdTimer)
      holdTimer = null
    }
    const elapsed = at ? Date.now() - at : Infinity
    const remain = Math.min(INITIAL_SELECT_BREATH_MS, Math.max(0, INITIAL_SELECT_BREATH_MS - elapsed))
    holding.value = at > 0 && remain > 0
    if (holding.value) holdTimer = setTimeout(() => (holding.value = false), remain)
  },
  { immediate: true }
)
onUnmounted(() => {
  if (holdTimer) clearTimeout(holdTimer)
})

/** 五状态：closed / selected / opening / opened / locked */
const state = computed(() => {
  // 开箱前先走 selected，且与开箱标志同帧置位，渲染首帧不会出现 opened
  if (props.selecting) return 'selected'
  if (isOpened.value) return props.flipping ? 'opening' : 'opened'
  if (isInitial.value && holding.value) return 'selected'
  if (isInitial.value) return 'locked'
  return 'closed'
})

const cap = computed(() => {
  if (state.value === 'opened') return '已开'
  if (state.value === 'opening') return '开箱中'
  if (state.value === 'selected') return '已选择'
  if (isInitial.value) return '已锁定'
  return props.mode === 'select' ? '待开启' : '未开启'
})

/** 16 颗金色粒子：位置、横向漂移、延迟、大小固定可复现，避免运行时随机重排 */
const particles = Array.from({ length: 16 }, (_, i) => ({
  left: 18 + ((i * 37) % 64),
  drift: ((i * 53) % 81) - 40,
  delay: (i % 8) * 22,
  size: 2 + (i % 3)
}))

/** 悬停未开箱时的珠光宝气溢出粒子（固定分布，位置/延迟可复现） */
const glints = Array.from({ length: 14 }, (_, i) => ({
  left: 4 + ((i * 31) % 88),
  top: 10 + ((i * 43) % 72),
  drift: ((i * 37) % 46) - 23,
  delay: (i % 7) * 110,
  size: 6 + (i % 4) * 2
}))
</script>

<template>
  <div
    class="case"
    :data-state="state"
    :data-screen-hit="actionable ? '1' : null"
    :class="[isOpened ? 'opened tier-' + item.tier : '', isInitial ? 'initial' : '', (state === 'selected' && !selecting) || (isOpened && isPicked) ? 'pick' : '', actionable ? 'actionable' : '']"
  >
    <!-- 双层 <img>：闭合 / 开盖，状态只切 data-state，不运行时重绘 -->
    <img class="chest chest-closed" :src="chestClosedSrc" alt="" draggable="false" />
    <img class="chest chest-open" :src="chestOpenSrc" alt="" draggable="false" />

    <span v-if="isInitial" class="badge-initial">初始箱</span>
    <span class="case-cap">{{ cap }}</span>
    <span class="case-no">{{ pad2(item.no) }}</span>

    <div v-if="isOpened && (state === 'opening' || state === 'opened')" class="opened-inner" :class="'tier-' + item.tier">
      <div class="opened-amt">{{ fmtAmount(item.amount) }}</div>
      <div class="opened-tier">{{ TIER_LABEL[item.tier] }}</div>
    </div>

    <span v-if="state === 'opening'" class="chest-particles" aria-hidden="true">
      <i
        v-for="(p, i) in particles"
        :key="i"
        :style="{
          '--x': p.left + '%',
          '--dx': p.drift + 'px',
          '--d': p.delay + 'ms',
          '--s': p.size + 'px'
        }"
      ></i>
    </span>
    <span class="chest-seam" aria-hidden="true"></span>
    <span v-if="actionable && state === 'closed'" class="hover-glints" aria-hidden="true">
      <i
        v-for="(g, i) in glints"
        :key="i"
        :style="{
          '--gx': g.left + '%',
          '--gy': g.top + '%',
          '--gdx': g.drift + 'px',
          '--gd': g.delay + 'ms',
          '--gs': g.size + 'px'
        }"
      ></i>
    </span>
    <span v-if="state === 'opening'" class="burst"></span>
  </div>
</template>
