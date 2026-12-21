<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { fmtAmount } from '../core/money'

const props = withDefaults(
  defineProps<{
    value: number
    gold?: boolean
    duration?: number
    delay?: number
    animate?: boolean
  }>(),
  { gold: false, duration: 900, delay: 0, animate: true }
)

const shown = ref(0)
let raf = 0
let timer: ReturnType<typeof setTimeout> | null = null

function stop() {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  if (timer) clearTimeout(timer)
  timer = null
}

function run() {
  stop()
  const target = props.value
  if (!props.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    shown.value = target
    return
  }
  shown.value = 0
  timer = setTimeout(() => {
    const t0 = performance.now()
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / props.duration)
      const e = 1 - Math.pow(1 - p, 3)
      shown.value = Math.round(target * e)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
  }, props.delay)
}

watch(() => props.value, run, { immediate: true })
onUnmounted(stop)

const text = computed(() => fmtAmount(shown.value))
</script>

<template>
  <span class="money" :class="{ gold }"><span class="cur">¥</span>{{ text }}</span>
</template>
