<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

/**
 * 喜庆自定义光标（PRD v3.4）：仅在大屏操作模式开启时启用。
 * - 红金箭头指针，比系统箭头大一号；悬停可点击元素变金色手型；
 * - 点击时落一圈很轻的金色涟漪；
 * - 关闭模式后组件卸载，系统光标恢复。
 */
const x = ref(-200)
const y = ref(-200)
const visible = ref(false)
const hover = ref(false)
const ripples = ref<Array<{ id: number; x: number; y: number }>>([])

let rid = 0
let raf = 0
let pending = false
let nextX = 0
let nextY = 0

function hitTest(cx: number, cy: number): boolean {
  const el = document.elementFromPoint(cx, cy) as HTMLElement | null
  if (!el) return false
  return !!el.closest('button, a, [data-screen-hit], input, select, textarea')
}

function flush() {
  pending = false
  x.value = nextX
  y.value = nextY
  visible.value = true
  hover.value = hitTest(nextX, nextY)
}

function onMove(e: PointerEvent) {
  nextX = e.clientX
  nextY = e.clientY
  if (pending) return
  pending = true
  raf = requestAnimationFrame(flush)
}

function onDown(e: PointerEvent) {
  const id = ++rid
  ripples.value = [...ripples.value, { id, x: e.clientX, y: e.clientY }]
  setTimeout(() => {
    ripples.value = ripples.value.filter((r) => r.id !== id)
  }, 620)
}

function onLeave() {
  visible.value = false
}

onMounted(() => {
  document.documentElement.classList.add('screen-cursor-on')
  window.addEventListener('pointermove', onMove, { passive: true })
  window.addEventListener('pointerdown', onDown, { passive: true })
  document.addEventListener('pointerleave', onLeave)
})

onUnmounted(() => {
  document.documentElement.classList.remove('screen-cursor-on')
  window.removeEventListener('pointermove', onMove)
  window.removeEventListener('pointerdown', onDown)
  document.removeEventListener('pointerleave', onLeave)
  if (raf) cancelAnimationFrame(raf)
})
</script>

<template>
  <div class="screen-cursor-wrap" aria-hidden="true">
    <div
      v-for="r in ripples"
      :key="r.id"
      class="screen-ripple"
      :style="{ transform: `translate3d(${r.x}px, ${r.y}px, 0)` }"
    >
      <i></i>
    </div>

    <div
      class="screen-cursor"
      :class="{ hover, hidden: !visible }"
      :style="{ transform: `translate3d(${x}px, ${y}px, 0)` }"
    >
      <!-- 箭头：深红填充 + 金色描边 -->
      <svg v-if="!hover" class="cur-arrow" width="30" height="40" viewBox="0 0 30 40">
        <path
          d="M4.6 2.4 L4.6 30.2 L11.4 23.6 L15.8 35.4 L21.2 33.3 L16.8 21.8 L26 21.8 Z"
          fill="#8f1220"
          stroke="#f0c97a"
          stroke-width="1.7"
          stroke-linejoin="round"
        />
        <path d="M7.4 6 L7.4 24.6 L11.4 20.8" fill="none" stroke="#ffdca0" stroke-width="1" opacity=".55" />
      </svg>
      <!-- 悬停：金色手型 -->
      <svg v-else class="cur-hand" width="34" height="40" viewBox="0 0 34 40">
        <path
          d="M9 21.5 V10.2 a2.7 2.7 0 0 1 5.4 0 V18.4 h1 V5.6 a2.7 2.7 0 0 1 5.4 0 V18 h1 V8.2 a2.5 2.5 0 0 1 5 0 V19 h1 V12.2 a2.3 2.3 0 0 1 4.6 0 V26 c0 6.6-4.4 11-11 11 h-2.6 c-4.2 0-7.6-2.2-9.6-5.6 l-3.6-5.8 a2.5 2.5 0 0 1 4-3 L9 26.4 Z"
          fill="#f5d79b"
          stroke="#6d1119"
          stroke-width="1.6"
          stroke-linejoin="round"
        />
      </svg>
    </div>
  </div>
</template>
