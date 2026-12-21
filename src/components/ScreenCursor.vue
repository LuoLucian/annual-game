<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

/**
 * 羊年祥瑞自定义光标（大屏操作模式）：
 * - 玉白鎏金羊首造型，取消手型；整体缩小到约 28px，落点对准羊鼻；
 * - 移动时喷出金红星屑拖尾，点击保留轻量金红涟漪；
 * - 层级高于二次确认弹层（9995），弹层内也能看见并精确点击。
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
  lastTrailAt = now
  lastTrailX = cx
  lastTrailY = cy
  const count = burst ? 4 : 1
  for (let i = 0; i < count; i++) {
    const id = ++tid
    const ang = Math.random() * Math.PI * 2
    const drift = (burst ? 10 : 4) + Math.random() * 8
    trail.value.push({
      id,
      x: cx + (Math.random() - 0.5) * 6,
      y: cy + (Math.random() - 0.5) * 6,
      dx: Math.cos(ang) * drift,
      dy: Math.sin(ang) * drift - 5,
      s: 0.55 + Math.random() * 0.65,
      tone: Math.floor(Math.random() * 3)
    })
    setTimeout(() => {
      trail.value = trail.value.filter((p) => p.id !== id)
    }, 760)
  }
  if (trail.value.length > 20) trail.value = trail.value.slice(-20)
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

    <!-- 落点对准羊鼻（SVG 内 18,25，28px 显示下约 15,21），整体向左上偏移 -->
    <div
      class="screen-cursor"
      :class="{ hover, hidden: !visible }"
      :style="{ transform: `translate3d(${x - 15}px, ${y - 21}px, 0)` }"
    >
      <span class="cur-aura"></span>

      <svg class="cur-sheep" width="28" height="27" viewBox="0 0 36 34">
        <defs>
          <linearGradient id="sheepHorn" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#fff6dc" />
            <stop offset="0.45" stop-color="#f0c97a" />
            <stop offset="1" stop-color="#a97425" />
          </linearGradient>
          <linearGradient id="sheepHornDark" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#8c3a1c" />
            <stop offset="1" stop-color="#4c130d" />
          </linearGradient>
          <linearGradient id="sheepWool" x1="0.15" y1="0" x2="0.85" y2="1">
            <stop offset="0" stop-color="#fffdf6" />
            <stop offset="0.55" stop-color="#f7ead0" />
            <stop offset="1" stop-color="#dcc298" />
          </linearGradient>
          <linearGradient id="sheepFace" x1="0.2" y1="0" x2="0.8" y2="1">
            <stop offset="0" stop-color="#fffaf0" />
            <stop offset="0.62" stop-color="#f3dfba" />
            <stop offset="1" stop-color="#d8b47e" />
          </linearGradient>
          <radialGradient id="sheepBell" cx="0.35" cy="0.3" r="0.8">
            <stop offset="0" stop-color="#fff4d2" />
            <stop offset="0.55" stop-color="#eec474" />
            <stop offset="1" stop-color="#a77226" />
          </radialGradient>
        </defs>

        <!-- 双盘角：深绛底衬 + 鎏金描线 -->
        <g class="sheep-horns">
          <path
            class="horn-dark"
            d="M14.6 10.4 C12.4 5.2 6.2 4.6 4.2 9.1 C2.6 12.8 5.0 16.7 8.8 16.5 C11.4 16.3 12.9 14.4 12.2 12.6 M21.4 10.4 C23.6 5.2 29.8 4.6 31.8 9.1 C33.4 12.8 31.0 16.7 27.2 16.5 C24.6 16.3 23.1 14.4 23.8 12.6"
          />
          <path
            class="horn-gold"
            d="M14.6 10.4 C12.4 5.2 6.2 4.6 4.2 9.1 C2.6 12.8 5.0 16.7 8.8 16.5 C11.4 16.3 12.9 14.4 12.2 12.6 M21.4 10.4 C23.6 5.2 29.8 4.6 31.8 9.1 C33.4 12.8 31.0 16.7 27.2 16.5 C24.6 16.3 23.1 14.4 23.8 12.6"
          />
        </g>

        <!-- 玉白羊毛云冠 -->
        <g class="sheep-wool">
          <circle cx="18" cy="9.3" r="4.3" />
          <circle cx="13.6" cy="11.9" r="3.3" />
          <circle cx="22.4" cy="11.9" r="3.3" />
          <ellipse cx="18" cy="13.2" rx="6.2" ry="3.3" />
        </g>

        <!-- 羊面：温润象牙渐变，鼻尖朝下 -->
        <path
          class="sheep-face"
          d="M13.3 13.2 C13.5 17.5 15.5 21.9 18 25.4 C20.5 21.9 22.5 17.5 22.7 13.2 C20.7 12.2 15.3 12.2 13.3 13.2 Z"
        />
        <path class="face-shine" d="M15.7 15.2 C15.9 18.1 16.8 20.6 18 22.8" />

        <!-- 朱砂额印 + 墨玉眼 + 赤金鼻 -->
        <circle class="sheep-mark" cx="18" cy="13.9" r="1.05" />
        <circle class="sheep-eye" cx="15.55" cy="17.3" r="0.92" />
        <circle class="sheep-eye" cx="20.45" cy="17.3" r="0.92" />
        <circle class="eye-glint" cx="15.85" cy="17" r="0.28" />
        <circle class="eye-glint" cx="20.75" cy="17" r="0.28" />
        <path class="sheep-nose" d="M16.85 21.5 Q18 20.8 19.15 21.5 Q18.4 22.8 18 23 Q17.6 22.8 16.85 21.5 Z" />

        <!-- 赤绳金铃：一点新岁年味 -->
        <path class="sheep-collar" d="M14.4 25.5 C16.2 27.2 19.8 27.2 21.6 25.5" />
        <circle class="sheep-bell" cx="18" cy="29.6" r="2.1" />
        <path class="bell-slit" d="M18 28.3 V30.3" />
      </svg>
    </div>
  </div>
</template>
