<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

/**
 * 羊年祥瑞指针（大屏操作模式）：
 * - 清晰的传统指针轮廓，尖端即真实落点（热点在左上角），一眼能看出点在哪；
 * - 玉白鎏金箭身 + 深绛描边，尾部卷一枚鎏金羊角纹，保留羊年精致感；
 * - 整体缩小到约 24px，移动时在身后留下金红玉白星屑拖尾，不遮挡指针尖端；
 * - 层级高于二次确认弹层（9995），弹层内也能看见并精确点击；不再有手型。
 */
const x = ref(-200)
const y = ref(-200)
const visible = ref(false)
const hover = ref(false)
interface TrailParticle {
  id: number
  x: number
  y: number
  dx: number
  dy: number
  s: number
  tone: number
}
const trail = ref<TrailParticle[]>([])
const ripples = ref<Array<{ id: number; x: number; y: number }>>([])

let rid = 0
let tid = 0
let raf = 0
let pending = false
let nextX = 0
let nextY = 0
let lastTrailAt = 0
let lastTrailX = -999
let lastTrailY = -999

function hitTest(cx: number, cy: number): boolean {
  const el = document.elementFromPoint(cx, cy) as HTMLElement | null
  if (!el) return false
  return !!el.closest('button, a, [data-screen-hit], input, select, textarea, [role="button"]')
}

function spawnTrail(cx: number, cy: number, burst = false) {
  const now = performance.now()
  const dist = Math.hypot(cx - lastTrailX, cy - lastTrailY)
  if (!burst && (now - lastTrailAt < 28 || dist < 2.5)) return
  // 拖尾落在指针后方（上一次位置），避免遮挡指针尖端
  const bx = Number.isFinite(lastTrailX) && lastTrailX > -500 ? lastTrailX : cx
  const by = Number.isFinite(lastTrailY) && lastTrailY > -500 ? lastTrailY : cy
  lastTrailAt = now
  lastTrailX = cx
  lastTrailY = cy
  const count = burst ? 4 : 1
  for (let i = 0; i < count; i++) {
    const id = ++tid
    const ang = Math.random() * Math.PI * 2
    const drift = (burst ? 9 : 4) + Math.random() * 7
    trail.value.push({
      id,
      x: bx + 6 + (Math.random() - 0.5) * 8,
      y: by + 8 + (Math.random() - 0.5) * 8,
      dx: Math.cos(ang) * drift,
      dy: Math.sin(ang) * drift - 4,
      s: 0.5 + Math.random() * 0.55,
      tone: Math.floor(Math.random() * 3)
    })
    setTimeout(() => {
      trail.value = trail.value.filter((p) => p.id !== id)
    }, 720)
  }
  if (trail.value.length > 18) trail.value = trail.value.slice(-18)
}

function flush() {
  pending = false
  x.value = nextX
  y.value = nextY
  visible.value = true
  hover.value = hitTest(nextX, nextY)
  spawnTrail(nextX, nextY)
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
  spawnTrail(e.clientX, e.clientY, true)
  setTimeout(() => {
    ripples.value = ripples.value.filter((r) => r.id !== id)
  }, 760)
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
    <!-- 星屑拖尾：金 / 朱红 / 玉白三色微光 -->
    <span
      v-for="p in trail"
      :key="p.id"
      class="cur-trail"
      :class="'tone-' + p.tone"
      :style="{
        transform: `translate3d(${p.x}px, ${p.y}px, 0)`,
        '--dx': p.dx + 'px',
        '--dy': p.dy + 'px',
        '--s': p.s
      }"
    >
      <i></i>
    </span>

    <div
      v-for="r in ripples"
      :key="r.id"
      class="screen-ripple"
      :style="{ transform: `translate3d(${r.x}px, ${r.y}px, 0)` }"
    >
      <i></i><i></i>
    </div>

    <!-- 指针尖端在 SVG 的 (2.4, 2)，24px 显示下热点约 (2, 2) -->
    <div
      class="screen-cursor"
      :class="{ hover, hidden: !visible }"
      :style="{ transform: `translate3d(${x - 2}px, ${y - 2}px, 0)` }"
    >
      <span class="cur-aura"></span>

      <svg class="cur-pointer" width="24" height="27" viewBox="0 0 28 32">
        <defs>
          <linearGradient id="ptrBody" x1="0.1" y1="0" x2="0.9" y2="1">
            <stop offset="0" stop-color="#fffaf0" />
            <stop offset="0.42" stop-color="#f7e3ba" />
            <stop offset="0.76" stop-color="#e4bd75" />
            <stop offset="1" stop-color="#bd8737" />
          </linearGradient>
          <linearGradient id="ptrEdge" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#7c1220" />
            <stop offset="0.55" stop-color="#570913" />
            <stop offset="1" stop-color="#36050b" />
          </linearGradient>
          <linearGradient id="ptrHorn" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#fff6dc" />
            <stop offset="0.5" stop-color="#f0c97a" />
            <stop offset="1" stop-color="#a97425" />
          </linearGradient>
        </defs>

        <!-- 尾部鎏金羊角纹：深绛底衬 + 金色卷角 -->
        <path
          class="horn-dark"
          d="M15.8 27.2 C19.6 28.8 23.4 27.1 24.2 23.8 C24.8 21.1 22.7 18.9 20.2 19.6 C18.5 20.1 18.0 21.9 19.1 22.9 C20.0 23.7 21.3 23.2 21.4 22.2"
        />
        <path
          class="horn-gold"
          d="M15.8 27.2 C19.6 28.8 23.4 27.1 24.2 23.8 C24.8 21.1 22.7 18.9 20.2 19.6 C18.5 20.1 18.0 21.9 19.1 22.9 C20.0 23.7 21.3 23.2 21.4 22.2"
        />

        <!-- 指针主体：尖端清晰，玉白到鎏金渐变 -->
        <path class="ptr-body" d="M2.4 2 L2.4 23.2 L8.1 18 L12.2 27.2 L16.6 25.1 L12.5 16 L21.6 16 Z" />
        <path class="ptr-shine" d="M4.9 6.4 V18.6 L7.7 16.1" />
        <path class="ptr-gem" d="M8.2 11.4 L9.5 12.8 L8.2 14.2 L6.9 12.8 Z" />
      </svg>
    </div>
  </div>
</template>
