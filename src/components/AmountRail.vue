<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { session } from '../store'
import { fmtAmount } from '../core/money'
import { tierSlots } from '../core/tiers'
import { railRevealHold } from '../core/drawFx'

const current = computed(
  () => session.tables.find((t) => t.no === session.currentTableNo) ?? session.tables[0]
)
const isBudget = computed(() => session.config.amountMode === 'budget')
const drawnBudget = computed(
  () => !!current.value?.amountsDrawn && (current.value?.amounts?.length ?? 0) > 0
)
const tiers = computed(() => tierSlots(session, current.value))
/** 预算模式未抽取或抽取动画进行中：顶部金额先显示占位，等飞入后替换 */
const pending = computed(() => isBudget.value && (!drawnBudget.value || railRevealHold.value))
const left = computed(() => tiers.value.filter((t) => !t.out).length)

/* 飞入完成替换顶部金额时，让每个金额格依次金色落定 */
const railLanded = ref(false)
let landTimer: ReturnType<typeof setTimeout> | null = null
watch(railRevealHold, (hold, before) => {
  if (before && !hold && isBudget.value && drawnBudget.value) {
    railLanded.value = false
    requestAnimationFrame(() => {
      railLanded.value = true
    })
    if (landTimer) clearTimeout(landTimer)
    landTimer = setTimeout(() => {
      railLanded.value = false
    }, 1300)
  }
})
onUnmounted(() => {
  if (landTimer) clearTimeout(landTimer)
})
</script>

<template>
  <div class="tier-rail">
    <div class="lbl">
      <span class="t">剩 余 金 额</span>
      <span class="s">
        员工 {{ current?.no ?? 1 }} 桌 ·
        <template v-if="pending">待抽取 12 档</template>
        <template v-else>剩 <b>{{ left }}</b> / {{ tiers.length }} 档</template>
      </span>
    </div>
    <div class="tier-grid" :class="{ 'rail-just-drawn': railLanded }">
      <template v-if="pending">
        <span v-for="i in 12" :key="'p' + i" class="tier-chip pending">
          <span class="cur">¥</span>—
        </span>
      </template>
      <template v-else>
        <span
          v-for="(t, i) in tiers"
          :key="i"
          class="tier-chip"
          :class="{ out: t.out }"
          :style="railLanded ? { animationDelay: i * 32 + 'ms' } : undefined"
        >
          <span class="cur">¥</span>{{ fmtAmount(t.amount) }}
        </span>
      </template>
    </div>
  </div>
</template>
