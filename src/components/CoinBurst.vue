<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

/** 大屏结算爆金币：按奖金金额分档，金额越大金币越多、爆发越大 */
const props = defineProps<{ amountCents: number }>()
const canvasRef = ref<HTMLCanvasElement | null>(null)
let raf = 0

interface Coin {
  x: number
  y: number
  vx: number
  vy: number
  g: number
  size: number
  rot: number
  vr: number
  delay: number
  life: number
  born: number
}
interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  r: number
  delay: number
  life: number
  born: number
  color: string
}

function drawCoin(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  rot: number,
  alpha: number
) {
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(x, y)
  ctx.rotate(rot * 0.2)
  ctx.scale(Math.max(0.26, Math.abs(Math.cos(rot))), 1)
  const g = ctx.createRadialGradient(-size * 0.32, -size * 0.36, size * 0.1, 0, 0, size)
  g.addColorStop(0, '#fff9dd')
  g.addColorStop(0.46, '#f6d47f')
  g.addColorStop(1, '#b97a1f')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(0, 0, size, 0, Math.PI * 2)
  ctx.fill()
  ctx.lineWidth = Math.max(1, size * 0.12)
  ctx.strokeStyle = 'rgba(118, 65, 10, 0.78)'
  ctx.stroke()
  ctx.fillStyle = 'rgba(100, 51, 6, 0.92)'
  ctx.font = `700 ${size * 1.02}px Georgia, "Songti SC", serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('¥', 0, size * 0.06)
  ctx.restore()
}

onMounted(() => {
  const canvas = canvasRef.value
  if (!canvas) return
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const W = Math.max(1, window.innerWidth)
  const H = Math.max(1, window.innerHeight)
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  canvas.width = Math.round(W * dpr)
  canvas.height = Math.round(H * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

  const scale = Math.max(0.7, Math.min(1.7, Math.min(W / 1920, H / 1080)))
  const yuan = Math.max(0, Math.round((props.amountCents || 0) / 100))
  let count = 10
  let sparkCount = 6
  let sizeBase = 14
  let power = 1
  if (yuan >= 50) { count = 16; sparkCount = 10; sizeBase = 15 }
  if (yuan >= 100) { count = 24; sparkCount = 15; sizeBase = 16 }
  if (yuan >= 300) { count = 38; sparkCount = 24; sizeBase = 18; power = 1.1 }
  if (yuan >= 500) { count = 54; sparkCount = 32; sizeBase = 20; power = 1.18 }
  if (yuan >= 1000) { count = 76; sparkCount = 44; sizeBase = 22; power = 1.28 }
  if (yuan >= 2000) { count = 102; sparkCount = 58; sizeBase = 25; power = 1.38 }
  if (yuan >= 3000) { count = 132; sparkCount = 74; sizeBase = 28; power = 1.48 }
  if (yuan <= 0) count = 0

  const cx = W / 2
  const cy = H * 0.36
  const coins: Coin[] = []
  const sparks: Spark[] = []
  for (let i = 0; i < count; i++) {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.7
    const sp = ((4.8 + Math.random() * 7.2) * power * scale) / 1
    coins.push({
      x: cx + (Math.random() - 0.5) * Math.min(320, W * 0.3),
      y: cy + (Math.random() - 0.5) * 36 * scale,
      vx: Math.cos(ang) * sp,
      vy: Math.sin(ang) * sp - 1.6 * scale,
      g: 0.2 + Math.random() * 0.06,
      size: sizeBase * scale * (0.72 + Math.random() * 0.66),
      rot: Math.random() * 6.28,
      vr: (Math.random() - 0.5) * 0.27,
      delay: Math.random() * 500,
      life: 1500 + Math.random() * 1100,
      born: 0
    })
  }
  for (let i = 0; i < sparkCount; i++) {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.5
    const sp = (2.4 + Math.random() * 5) * power * scale
    sparks.push({
      x: cx + (Math.random() - 0.5) * Math.min(420, W * 0.42),
      y: cy + (Math.random() - 0.5) * 44 * scale,
      vx: Math.cos(ang) * sp,
      vy: Math.sin(ang) * sp,
      r: (1.6 + Math.random() * 2.8) * scale,
      delay: Math.random() * 420,
      life: 760 + Math.random() * 760,
      born: 0,
      color: Math.random() > 0.35 ? '#ffe6a3' : '#fff7e0'
    })
  }

  const start = performance.now()
  let last = start
  function frame(now: number) {
    const dtMs = Math.min(46, now - last)
    last = now
    const dt = dtMs / 16.67
    const elapsed = now - start
    ctx.clearRect(0, 0, W, H)
    let alive = false
    for (const p of coins) {
      p.born += dtMs
      if (p.born < p.delay) { alive = true; continue }
      const active = p.born - p.delay
      if (active > p.life) continue
      alive = true
      p.vy += p.g * dt
      p.vx *= Math.pow(0.992, dt)
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.rot += p.vr * dt
      const alpha = Math.max(0, Math.min(1, (p.life - active) / 420))
      drawCoin(ctx, p.x, p.y, p.size, p.rot, alpha)
    }
    for (const p of sparks) {
      p.born += dtMs
      if (p.born < p.delay) { alive = true; continue }
      const active = p.born - p.delay
      if (active > p.life) continue
      alive = true
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.vy += 0.03 * dt
      p.vx *= Math.pow(0.985, dt)
      const a = Math.max(0, 1 - active / p.life)
      ctx.save()
      ctx.globalAlpha = a
      ctx.fillStyle = p.color
      ctx.shadowColor = 'rgba(255, 220, 130, 0.9)'
      ctx.shadowBlur = 10 * scale
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.r * (0.45 + a * 0.75), 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
    if (alive && elapsed < 3900) {
      raf = requestAnimationFrame(frame)
    } else {
      raf = 0
      ctx.clearRect(0, 0, W, H)
    }
  }
  raf = requestAnimationFrame(frame)
})

onUnmounted(() => {
  if (raf) cancelAnimationFrame(raf)
})
</script>

<template>
  <canvas ref="canvasRef" class="coin-burst" aria-hidden="true"></canvas>
</template>

<style scoped>
.coin-burst {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  display: block;
  pointer-events: none;
  z-index: 44;
}
</style>
