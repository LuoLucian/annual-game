<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { audio } from '../core/audio'

/** 大屏结算爆金币：按奖金金额分档，金额越大金币越多、光效/宝石/金条/金币雨越强 */
const props = defineProps<{ amountCents: number; mode?: 'chest' | 'award' }>()
const canvasRef = ref<HTMLCanvasElement | null>(null)
let raf = 0

interface Coin {
  kind: 'coin' | 'ingot' | 'rain'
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
  diamond: boolean
}
interface Ring {
  delay: number
  life: number
  maxR: number
  color: string
  born: number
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

function drawIngot(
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
  ctx.rotate(rot * 0.18)
  const w = size * 2.3
  const h = size * 1.05
  const g = ctx.createLinearGradient(0, -h, 0, h)
  g.addColorStop(0, '#fff7d6')
  g.addColorStop(0.42, '#ffd76e')
  g.addColorStop(1, '#a86a14')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.moveTo(-w * 0.5, h * 0.28)
  ctx.quadraticCurveTo(-w * 0.46, -h * 0.5, -w * 0.24, -h * 0.5)
  ctx.lineTo(w * 0.24, -h * 0.5)
  ctx.quadraticCurveTo(w * 0.46, -h * 0.5, w * 0.5, h * 0.28)
  ctx.quadraticCurveTo(w * 0.48, h * 0.55, w * 0.28, h * 0.55)
  ctx.lineTo(-w * 0.28, h * 0.55)
  ctx.quadraticCurveTo(-w * 0.48, h * 0.55, -w * 0.5, h * 0.28)
  ctx.closePath()
  ctx.fill()
  ctx.lineWidth = Math.max(1, size * 0.1)
  ctx.strokeStyle = 'rgba(113, 62, 8, 0.72)'
  ctx.stroke()
  ctx.fillStyle = 'rgba(255, 251, 230, 0.7)'
  ctx.beginPath()
  ctx.ellipse(-w * 0.14, -h * 0.28, w * 0.16, h * 0.13, -0.25, 0, Math.PI * 2)
  ctx.fill()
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
  // 0 低额 ~ 7 顶奖：金币数量、尺寸、光爆、宝石、金条、金币雨分档变化
  let tier = 0
  if (yuan >= 50) tier = 1
  if (yuan >= 100) tier = 2
  if (yuan >= 300) tier = 3
  if (yuan >= 500) tier = 4
  if (yuan >= 1000) tier = 5
  if (yuan >= 2000) tier = 6
  if (yuan >= 3000) tier = 7
  if (yuan <= 0) tier = -1

  const levels = [
    { count: 10, sparks: 6, size: 14, power: 1.0, rings: 1, rain: 0, ingots: 0, dur: 3200, palette: ['#ffe6a3', '#fff7e0'] },
    { count: 16, sparks: 10, size: 15, power: 1.0, rings: 1, rain: 0, ingots: 0, dur: 3400, palette: ['#ffe6a3', '#fff7e0'] },
    { count: 24, sparks: 15, size: 16, power: 1.04, rings: 1, rain: 0, ingots: 0, dur: 3600, palette: ['#ffe6a3', '#ffd27a', '#fff7e0'] },
    { count: 38, sparks: 24, size: 18, power: 1.1, rings: 1, rain: 0, ingots: 0, dur: 3900, palette: ['#ffd27a', '#ffb347', '#ffe6a3', '#ff9aa8'] },
    { count: 54, sparks: 32, size: 20, power: 1.18, rings: 2, rain: 20, ingots: 0, dur: 4200, palette: ['#ffe6a3', '#ffc857', '#ff9aa8', '#b9ffe8'] },
    { count: 76, sparks: 44, size: 22, power: 1.28, rings: 2, rain: 34, ingots: 4, dur: 4600, palette: ['#ffe6a3', '#ffc857', '#ff9aa8', '#8ff5d0', '#b8c8ff'] },
    { count: 102, sparks: 58, size: 25, power: 1.38, rings: 3, rain: 50, ingots: 8, dur: 5000, palette: ['#fff3c4', '#ffd166', '#ff8fa3', '#7cf0c1', '#9fc4ff', '#e2b8ff'] },
    { count: 132, sparks: 74, size: 28, power: 1.48, rings: 3, rain: 70, ingots: 12, dur: 5400, palette: ['#fff3c4', '#ffd166', '#ff8fa3', '#7cf0c1', '#9fc4ff', '#e2b8ff', '#ffef9f'] }
  ]
  const cfg = tier >= 0 ? levels[tier] : { count: 0, sparks: 0, size: 14, power: 1, rings: 0, rain: 0, ingots: 0, dur: 2000, palette: ['#ffe6a3'] }
  // 初始箱开启阶段（mode=chest）该画布固定 2.50s 后被 award 阶段替换：L4/L5 完整母带 3.10/4.00s 超出时在此 2.45s 内淡出收干净；
  // award 阶段（完整 4.60–5.41s 动画）不设 cap，L1–L5 完整播放
  if (tier >= 0) audio.play('coinBurst', { tier: String(tier), capMs: props.mode === 'chest' ? 2450 : undefined })
  // 最终获得金额（award）比开箱瞬间再强化一档光环，保证「拿到的那份钱」更醒目
  const ringCount = cfg.rings + (props.mode === 'award' && tier >= 0 ? 1 : 0)
  const power = cfg.power * (props.mode === 'award' ? 1.1 : 1)
  const cx = W / 2
  const cy = H * 0.36
  const coins: Coin[] = []
  const sparks: Spark[] = []
  const rings: Ring[] = []

  for (let i = 0; i < ringCount; i++) {
    rings.push({
      delay: i * 220,
      life: 980 + i * 220,
      maxR: Math.min(W, H) * (0.2 + power * 0.12) * (1 + i * 0.32),
      color: tier >= 5 ? cfg.palette[(i + 1) % cfg.palette.length] : '#ffd27a',
      born: 0
    })
  }
  const addBurstCoin = (kind: 'coin' | 'ingot', idxCount: number) => {
    for (let i = 0; i < idxCount; i++) {
      const ang = -Math.PI / 2 + (Math.random() - 0.5) * (kind === 'ingot' ? 1.2 : 1.7)
      const sp = ((kind === 'ingot' ? 3.6 : 4.8) + Math.random() * (kind === 'ingot' ? 5.6 : 7.2)) * power * scale
      coins.push({
        kind,
        x: cx + (Math.random() - 0.5) * Math.min(kind === 'ingot' ? 220 : 320, W * 0.3),
        y: cy + (Math.random() - 0.5) * 36 * scale,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - 1.6 * scale,
        g: 0.2 + Math.random() * 0.06,
        size: (cfg.size + (kind === 'ingot' ? 2 : 0)) * scale * (0.72 + Math.random() * 0.66),
        rot: Math.random() * 6.28,
        vr: (Math.random() - 0.5) * 0.27,
        delay: Math.random() * 500,
        life: 1500 + Math.random() * 1100,
        born: 0
      })
    }
  }
  addBurstCoin('coin', cfg.count)
  addBurstCoin('ingot', cfg.ingots)
  // 高额档额外金币雨（从顶部持续落下）
  for (let i = 0; i < cfg.rain; i++) {
    coins.push({
      kind: 'rain',
      x: Math.random() * W,
      y: -20 - Math.random() * H * 0.55,
      vx: (Math.random() - 0.5) * 0.7 * scale,
      vy: (2.4 + Math.random() * 2.6) * scale,
      g: 0.035,
      size: cfg.size * scale * (0.58 + Math.random() * 0.55),
      rot: Math.random() * 6.28,
      vr: (Math.random() - 0.5) * 0.2,
      delay: Math.random() * 1200,
      life: 3600 + Math.random() * 1400,
      born: 0
    })
  }
  for (let i = 0; i < cfg.sparks; i++) {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.6
    const sp = (2.4 + Math.random() * (4.5 + tier * 0.55)) * power * scale
    sparks.push({
      x: cx + (Math.random() - 0.5) * Math.min(420, W * 0.42),
      y: cy + (Math.random() - 0.5) * 44 * scale,
      vx: Math.cos(ang) * sp,
      vy: Math.sin(ang) * sp,
      r: (1.6 + Math.random() * 2.8 + (tier >= 5 ? 0.5 : 0)) * scale,
      delay: Math.random() * 420,
      life: 760 + Math.random() * 760,
      born: 0,
      color: cfg.palette[Math.floor(Math.random() * cfg.palette.length)],
      diamond: tier >= 3 && Math.random() > 0.45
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
    for (const r of rings) {
      r.born += dtMs
      if (r.born < r.delay) { alive = true; continue }
      const active = r.born - r.delay
      if (active > r.life) continue
      alive = true
      const t = active / r.life
      const ease = 1 - Math.pow(1 - t, 3)
      ctx.save()
      ctx.globalAlpha = Math.pow(1 - t, 1.7) * 0.85
      ctx.strokeStyle = r.color
      ctx.lineWidth = Math.max(1.5, (3.8 - t * 2.6) * scale)
      ctx.shadowColor = r.color
      ctx.shadowBlur = 18 * scale
      ctx.beginPath()
      ctx.arc(cx, cy, Math.max(4, r.maxR * ease), 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
    }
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
      if (p.kind === 'ingot') drawIngot(ctx, p.x, p.y, p.size, p.rot, alpha)
      else drawCoin(ctx, p.x, p.y, p.size, p.rot, alpha)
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
      ctx.shadowColor = p.color
      ctx.shadowBlur = 10 * scale
      const rr = p.r * (0.45 + a * 0.75)
      if (p.diamond) {
        ctx.translate(p.x, p.y)
        ctx.rotate(active * 0.004 + p.delay)
        ctx.beginPath()
        ctx.moveTo(0, -rr * 1.25)
        ctx.lineTo(rr, 0)
        ctx.lineTo(0, rr * 1.25)
        ctx.lineTo(-rr, 0)
        ctx.closePath()
        ctx.fill()
      } else {
        ctx.beginPath()
        ctx.arc(p.x, p.y, rr, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }
    if (alive && elapsed < cfg.dur) {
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
