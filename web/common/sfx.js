/**
 * 员工端 / 银行家端通用音效（优先播放 /common/audio/ 下成品采样：V4 现场调校版母带 open 为方向 B 减法轻量、coins L1–L5 为方向 A 气质去噪清脆版，均按实测动画时长对齐，第三方源全部 CC0；单币 coin 为 CC BY 4.0 Oculus，署名见 /common/audio/ATTRIBUTION.txt；失败时自动回退 WebAudio 合成兜底）
 * 浏览器要求先有用户手势才能出声：任意触摸 / 点击 / 按键都会自动解锁，
 * 且手势当次触发的音效会在 resume 完成后补播一次（首次点击也有声）。
 * 可通过 play('tap') 等直接调用；所有音效都不阻塞界面。
 */
let ctx = null
let master = null
let unlocked = false
let muted = false

const SAMPLE_URLS = {
  open: '/common/audio/open.mp3',
  coin: '/common/audio/coin.mp3',
  tierL1: '/common/audio/tier-l1.mp3',
  tierL2: '/common/audio/tier-l2.mp3',
  tierL3: '/common/audio/tier-l3.mp3',
  tierL4: '/common/audio/tier-l4.mp3',
  tierL5: '/common/audio/tier-l5.mp3',
  click: '/common/audio/click.mp3',
  tick: '/common/audio/click-tick.mp3',
  call: '/common/audio/call.mp3',
  offer: '/common/audio/offer.mp3',
  settle: '/common/audio/settle.mp3'
}
const sampleBuffers = new Map()
const sampleLoads = new Map()
const lastSampleAt = new Map()
const SAMPLE_MIN_GAP = { tick: 30, tap: 45, pick: 45, open: 160, call: 600, offer: 220, cash: 220, coins: 900, result: 600, gain: 500 }

function loadSamples() {
  const c = ctx
  if (!c) return
  for (const [key, url] of Object.entries(SAMPLE_URLS)) {
    if (sampleLoads.has(key)) continue
    const p = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status)
        return r.arrayBuffer()
      })
      .then((data) => c.decodeAudioData(data))
      .then((buf) => {
        sampleBuffers.set(key, buf)
        return buf
      })
      .catch(() => null)
    sampleLoads.set(key, p)
    p.then((buf) => {
      if (!buf) setTimeout(() => { if (sampleLoads.get(key) === p) sampleLoads.delete(key) }, 15000)
    })
  }
}

function samplePlan(id, opts) {
  const t = Math.max(0, Math.min(7, Number(opts.tier) || 0))
  switch (id) {
    case 'tap':
      return [{ key: 'click', gain: 0.72 }]
    case 'pick':
      return [{ key: 'click', gain: 0.8, rate: 1.1 }]
    case 'tick':
      return [{ key: 'tick', gain: 1.0 }]
    case 'open':
      return [{ key: 'open', gain: 0.95 }]
    case 'call':
      return [{ key: 'call', gain: 0.95 }]
    case 'offer':
      return [{ key: 'offer', gain: 0.85, rate: 1.04 }]
    case 'cash':
      return [{ key: 'offer', gain: 0.85, rate: 0.96 }]
    case 'coins': {
      // V4 现场调校版（方向 A 气质去噪清脆）五档母带，与大屏 src/core/audio.ts 同一套映射：0,1→L1；2,3→L2；4→L3；5,6→L4；7→L5；时长 1.00/1.70/2.40/3.10/4.00s 均短于员工端循环周期 3.27–5.27s
      const tk = t <= 1 ? 'tierL1' : t <= 3 ? 'tierL2' : t === 4 ? 'tierL3' : t <= 6 ? 'tierL4' : 'tierL5'
      return [{ key: tk, gain: 1.0 }]
    }
    case 'result':
      return [{ key: 'settle', gain: 0.95 }]
    case 'gain':
      return [{ key: 'settle', gain: 0.8, rate: 1.05 }]
    default:
      return null
  }
}

function playSample(id, opts) {
  const c = ctx
  if (!c || !master) return false
  const plan = samplePlan(id, opts || {})
  if (!plan) return false
  const nowMs = performance.now()
  const minGap = SAMPLE_MIN_GAP[id] || 0
  if (nowMs - (lastSampleAt.get(id) ?? -100000) < minGap) return true
  const buffers = plan.map((l) => sampleBuffers.get(l.key))
  if (buffers.some((b) => !b)) return false
  lastSampleAt.set(id, nowMs)
  const base = c.currentTime + 0.008
  plan.forEach((layer, i) => {
    const start = base + (layer.at || 0)
    const src = c.createBufferSource()
    src.buffer = buffers[i]
    src.playbackRate.setValueAtTime(layer.rate || 1, start)
    const g = c.createGain()
    g.gain.setValueAtTime(layer.gain, start)
    src.connect(g).connect(master)
    src.onended = () => {
      try { src.disconnect(); g.disconnect() } catch (e) { /* noop */ }
    }
    src.start(start)
  })
  return true
}

function ensure() {
  if (ctx) {
    loadSamples()
    return ctx
  }
  const Ctor = window.AudioContext || window.webkitAudioContext
  if (!Ctor) return null
  try {
    ctx = new Ctor()
    master = ctx.createGain()
    master.gain.value = 0.55
    master.connect(ctx.destination)
    loadSamples()
  } catch {
    ctx = null
  }
  return ctx
}

/** 尝试把 AudioContext 拉到 running；iOS 锁屏后会变成 suspended / interrupted */
function start() {
  const c = ensure()
  if (!c) return Promise.resolve(false)
  if (c.state === 'running') return Promise.resolve(true)
  try {
    return c.resume().then(
      () => c.state === 'running',
      () => false
    )
  } catch {
    return Promise.resolve(false)
  }
}

export function unlock() {
  unlocked = true
  return start()
}

export function setMuted(v) {
  muted = !!v
}

export function isUnlocked() {
  return unlocked
}

export function isRunning() {
  return !!ctx && ctx.state === 'running'
}

if (typeof window !== 'undefined') {
  // 手势捕获阶段就创建/恢复 AudioContext，保证在用户激活窗口内完成 resume
  const onGesture = () => {
    void unlock()
  }
  window.addEventListener('pointerdown', onGesture, { capture: true, passive: true })
  window.addEventListener('touchstart', onGesture, { capture: true, passive: true })
  window.addEventListener('touchend', onGesture, { capture: true, passive: true })
  window.addEventListener('click', onGesture, { capture: true, passive: true })
  window.addEventListener('keydown', onGesture, { capture: true })
  // 切回前台 / 页面恢复时重新拉起 AudioContext（部分手机浏览器锁屏后会挂起）
  const resumeIfNeeded = () => {
    if (!ctx) return
    if (ctx.state !== 'running') void start()
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) resumeIfNeeded()
  })
  window.addEventListener('pageshow', resumeIfNeeded)
  window.addEventListener('focus', resumeIfNeeded)
  // 看门狗：解锁后若被系统静默挂起，每 2 秒补一次 resume，避免「整场后半段没声音」
  setInterval(resumeIfNeeded, 2000)
}

export function play(id, opts = {}) {
  if (muted) return
  const c = ensure()
  if (!c) return
  if (c.state !== 'running') {
    // 还没解锁（例如报价 / 结算音效由服务端推送触发）：等 resume 成功再补播，
    // 但只补播 0.4 秒内触发的那一声，避免解锁后突然响起一串过期音效
    const t0 = Date.now()
    unlocked = true
    void start().then((okNow) => {
      if (okNow && !muted && Date.now() - t0 < 400) emit(id, opts)
    })
    return
  }
  unlocked = true
  emit(id, opts)
}

function emit(id, opts) {
  const c = ctx
  if (!c || c.state !== 'running' || muted) return
  if (playSample(id, opts)) return

  const now = () => c.currentTime
  const tone = (freq, dur, { type = 'sine', gain = 0.12, at = 0, endFreq = 0 } = {}) => {
    const start = now() + at
    const osc = c.createOscillator()
    const g = c.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, start)
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + dur)
    g.gain.setValueAtTime(0.0001, start)
    g.gain.exponentialRampToValueAtTime(gain, start + Math.min(0.03, dur * 0.2))
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur)
    osc.connect(g).connect(master)
    osc.start(start)
    osc.stop(start + dur + 0.02)
  }
  const noise = (dur, { freq = 900, q = 1.1, gain = 0.08, at = 0, sweepTo = 0 } = {}) => {
    const start = now() + at
    const length = Math.max(1, Math.floor(c.sampleRate * dur))
    const buffer = c.createBuffer(1, length, c.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
    const src = c.createBufferSource()
    src.buffer = buffer
    const filter = c.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(freq, start)
    filter.Q.value = q
    if (sweepTo) filter.frequency.exponentialRampToValueAtTime(sweepTo, start + dur)
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, start)
    g.gain.exponentialRampToValueAtTime(gain, start + dur * 0.18)
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur)
    src.connect(filter).connect(g).connect(master)
    src.start(start)
    src.stop(start + dur + 0.02)
  }

  switch (id) {
    case 'tap':
      tone(880, 0.045, { type: 'triangle', gain: 0.05 })
      break
    case 'tick':
      tone(1320, 0.03, { type: 'square', gain: 0.035 })
      break
    case 'ok':
      tone(784, 0.1, { type: 'triangle', gain: 0.07 })
      tone(1046, 0.14, { type: 'triangle', gain: 0.06, at: 0.08 })
      break
    case 'warn':
      tone(440, 0.1, { type: 'sine', gain: 0.08 })
      tone(320, 0.18, { type: 'sine', gain: 0.08, at: 0.11 })
      break
    case 'pick':
      tone(660, 0.07, { type: 'triangle', gain: 0.06 })
      tone(990, 0.06, { type: 'triangle', gain: 0.04, at: 0.05 })
      break
    case 'vote':
      tone(880, 0.08, { type: 'triangle', gain: 0.07 })
      tone(1318, 0.14, { type: 'triangle', gain: 0.06, at: 0.07 })
      break
    case 'open':
      noise(0.36, { freq: 420, sweepTo: 2000, gain: 0.07 })
      break
    case 'call':
      tone(988, 0.1, { type: 'square', gain: 0.05 })
      tone(988, 0.1, { type: 'square', gain: 0.05, at: 0.16 })
      tone(1318, 0.16, { type: 'square', gain: 0.055, at: 0.32 })
      noise(0.3, { freq: 1600, sweepTo: 2600, gain: 0.04, at: 0.02 })
      break
    case 'offer': {
      // 银行家新报价提醒
      tone(880, 0.16, { type: 'triangle', gain: 0.08 })
      tone(1174, 0.22, { type: 'triangle', gain: 0.07, at: 0.14 })
      noise(0.16, { freq: 2600, q: 2, gain: 0.035, at: 0.14 })
      break
    }
    case 'cash': {
      // 银行家提交报价 / 出价
      noise(0.22, { freq: 600, sweepTo: 2400, gain: 0.06 })
      ;[1046, 1318, 1568].forEach((f, i) => tone(f, 0.12, { type: 'triangle', gain: 0.07, at: 0.06 + i * 0.07 }))
      noise(0.12, { freq: 3200, q: 3, gain: 0.045, at: 0.26 })
      break
    }
    case 'ai':
      tone(880, 0.06, { type: 'square', gain: 0.035 })
      tone(1174, 0.06, { type: 'square', gain: 0.035, at: 0.1 })
      tone(1568, 0.09, { type: 'square', gain: 0.04, at: 0.2 })
      noise(0.16, { freq: 2400, gain: 0.03, at: 0.3 })
      break
    case 'coins': {
      const tier = Math.max(0, Math.min(7, Number(opts.tier) || 0))
      const count = 3 + tier
      const base = 1046 + tier * 90
      for (let i = 0; i < count; i++) {
        const at = i * (0.045 - Math.min(0.02, tier * 0.002)) + Math.random() * 0.02
        const f = base * (1 + ((i * 7) % 5) * 0.12) * (1 + Math.random() * 0.04)
        tone(f, 0.12 + tier * 0.012, { type: 'triangle', gain: 0.035 + tier * 0.004, at })
      }
      if (tier >= 4) noise(0.35, { freq: 3200, q: 2.2, gain: 0.025, at: 0.05 })
      break
    }
    case 'result': {
      // 员工端本桌结算揭晓（金额越高越隆重）
      const tier = Math.max(0, Math.min(7, Number(opts.tier) || 0))
      const notes = [523, 659, 784, 1046]
      if (tier >= 5) notes.push(1318)
      notes.forEach((f, i) => tone(f, 0.22 + tier * 0.012, { type: 'triangle', gain: 0.075, at: i * 0.085 }))
      if (tier >= 3) {
        tone(262, 0.5, { type: 'sine', gain: 0.08, at: 0.02 })
        noise(0.4, { freq: 2800, q: 2, gain: 0.03, at: 0.02 })
      }
      break
    }
    case 'gain': {
      // 银行家端：本桌赚钱
      ;[523, 659, 784, 1046, 1318].forEach((f, i) =>
        tone(f, 0.3, { type: 'triangle', gain: 0.09, at: i * 0.09 })
      )
      tone(262, 0.7, { type: 'sine', gain: 0.1, at: 0.02 })
      noise(0.55, { freq: 3000, q: 1.8, gain: 0.04, at: 0.1 })
      for (let i = 0; i < 5; i++) tone(1568 + i * 140, 0.12, { type: 'triangle', gain: 0.035, at: 0.5 + i * 0.06 })
      break
    }
    case 'loss': {
      // 银行家端：本桌亏钱
      ;[392, 330, 262, 196].forEach((f, i) => tone(f, 0.3, { type: 'sawtooth', gain: 0.055, at: i * 0.12 }))
      tone(110, 0.55, { type: 'sine', gain: 0.14, at: 0.05 })
      noise(0.5, { freq: 260, sweepTo: 90, gain: 0.07, at: 0.02 })
      break
    }
    case 'even':
      tone(523, 0.16, { type: 'triangle', gain: 0.06 })
      tone(523, 0.2, { type: 'triangle', gain: 0.05, at: 0.16 })
      break
  }
}
