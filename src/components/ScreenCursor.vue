<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

/**
 * 新岁鎏金自定义光标（大屏操作模式）：
 * - 朱漆金边指针 + 鎏金手型，带暖金光晕与轻量落点涟漪；
 * - 层级高于确认弹层，弹层里也能看见并精确点击；
 * - 关闭大屏操作模式后组件卸载，系统光标恢复。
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
  return !!el.closest('button, a, [data-screen-hit], input, select, textarea, [role="button"]')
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
  }, 820)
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
      <i></i><i></i>
    </div>

    <div
      class="screen-cursor"
      :class="{ hover, hidden: !visible }"
      :style="{ transform: `translate3d(${x}px, ${y}px, 0)` }"
    >
      <span class="cur-aura"></span>

      <!-- 指针：朱漆质感 + 鎏金镶边 + 金珠尖端 -->
      <svg v-if="!hover" class="cur-arrow" width="34" height="44" viewBox="0 0 34 44">
        <defs>
          <linearGradient id="curArrowFill" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#c72433" />
            <stop offset="0.48" stop-color="#8f1020" />
            <stop offset="1" stop-color="#560812" />
          </linearGradient>
          <linearGradient id="curArrowEdge" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#fff6dc" />
            <stop offset="0.5" stop-color="#f0cb82" />
            <stop offset="1" stop-color="#b27a2b" />
          </linearGradient>
        </defs>
        <path
          class="cur-body"
          d="M4.6 2.2 L4.6 32.8 L12.5 25.9 L17.5 39 L23.8 36.4 L18.8 23.5 L30.4 23.5 Z"
        />
        <path class="cur-shine" d="M7.2 6.4 L7.2 27.8 L11.4 23.9" />
        <path class="cur-vein" d="M15.6 27.4 L19.4 25.8" />
        <circle class="cur-gem" cx="4.5" cy="2.4" r="1.45" />
      </svg>

      <!-- 手型：香槟鎏金掌面 + 深绛描边 + 立体高光 -->
      <svg v-else class="cur-hand" width="36" height="42" viewBox="0 0 36 42">
        <defs>
          <linearGradient id="curHandFill" x1="0" y1="0" x2="0.9" y2="1">
            <stop offset="0" stop-color="#fff4d8" />
            <stop offset="0.42" stop-color="#edc57a" />
            <stop offset="0.78" stop-color="#d19b45" />
            <stop offset="1" stop-color="#a87124" />
          </linearGradient>
          <linearGradient id="curHandEdge" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#8b1a26" />
            <stop offset="1" stop-color="#4d0711" />
          </linearGradient>
        </defs>
        <path
          class="hand-body"
          d="M10.8 20 V7.8 a3 3 0 0 1 6 0 V17 h1 V10 a2.8 2.8 0 0 1 5.6 0 V17.6 h1 V12.1 a2.6 2.6 0 0 1 5.2 0 V19.2 h1 V15 a2.4 2.4 0 0 1 4.8 0 V26.4 c0 6.9-4.7 11.4-11.4 11.4 h-3.2 c-4.5 0-8-2.3-10-5.9 l-3.5-5.8 a2.7 2.7 0 0 1 4.2-3.2 l2.3 2.7 Z"
        />
        <path class="hand-shine" d="M13.8 8.3 V16.6 M19.8 10.6 V17.2 M25.2 12.7 V18.4 M30.4 15.5 V20.2" />
        <path class="hand-palm" d="M12.4 29.8 C16 32.4 21 33.2 25.6 31.8" />
        <circle class="hand-gem" cx="11.9" cy="35.8" r="1.2" />
      </svg>
    </div>
  </div>
</template>
