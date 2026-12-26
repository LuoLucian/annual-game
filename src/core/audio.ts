import openSampleUrl from '../../web/common/audio/open.mp3'
import chestSampleUrl from '../../web/common/audio/chest.mp3'
import coinSampleUrl from '../../web/common/audio/coin.mp3'
import tierL1SampleUrl from '../../web/common/audio/tier-l1.mp3'
import tierL2SampleUrl from '../../web/common/audio/tier-l2.mp3'
import tierL3SampleUrl from '../../web/common/audio/tier-l3.mp3'
import tierL4SampleUrl from '../../web/common/audio/tier-l4.mp3'
import tierL5SampleUrl from '../../web/common/audio/tier-l5.mp3'
import clickSampleUrl from '../../web/common/audio/click.mp3'
import callSampleUrl from '../../web/common/audio/call.mp3'
import offerSampleUrl from '../../web/common/audio/offer.mp3'
import settleSampleUrl from '../../web/common/audio/settle.mp3'

export type SfxId =
  | 'open' // SFX-01 普通箱开箱（V4 现场调校版：方向 B 减法轻量，轻气声→轻锁扣→亮木开盖→轻 Cadd9 揭示 0.57s→轻微余韵，总长 1.15s）
  | 'coin' // SFX-02 金额落位硬币轻碰（用户选定 coin_B，CC BY 4.0）
  | 'offer' // SFX-03 银行家报价（用户选定 offer_D 双铃和弦）
  | 'call' // SFX-03b 叫停提醒铜铃（用户选定 call_C bell_01）
  | 'vote' // SFX-04 投票更新
  | 'deal' // SFX-05 成交
  | 'nodeal' // SFX-06 继续博弈
  | 'settle' // SFX-07 结算钟琴和弦
  | 'ai' // SFX-08 AI 分析
  | 'warn' // SFX-09 断网 / 异常
  | 'chest' // SFX-10 初始箱开箱（V4 现场调校版：方向 B 减法轻量，微琶音→轻机关→亮木开盖→轻 Cadd9 揭示 0.80s→轻余韵，总长 1.95s）
  | 'coinBurst' // SFX-11 爆金币（V4 现场调校版：方向 A 气质去噪变清脆，L1–L5 五档母带 1.00/1.70/2.40/3.10/4.00s）
  | 'click' // SFX-12 按钮点击（用户选定 click_C）
  | 'next' // SFX-13 进入下一桌

export const SFX_NOTE =
  '成品音效（V4 现场调校版母带：开箱 open/chest 为方向 B 减法轻量、爆金币 L1–L5 为方向 A 气质去噪清脆版，均按实测动画时长对齐，离线 sound design，第三方源全部 CC0；单币 coin 含 CC BY 4.0：Oculus Audio Pack 01），未解码时自动回退合成兜底'

interface SampleLayer {
  key: string
  gain: number
  rate?: number
  at?: number
  pan?: number
}

const SAMPLE_URLS: Record<string, string> = {
  open: openSampleUrl,
  chest: chestSampleUrl,
  coin: coinSampleUrl,
  tierL1: tierL1SampleUrl,
  tierL2: tierL2SampleUrl,
  tierL3: tierL3SampleUrl,
  tierL4: tierL4SampleUrl,
  tierL5: tierL5SampleUrl,
  click: clickSampleUrl,
  call: callSampleUrl,
  offer: offerSampleUrl,
  settle: settleSampleUrl
}

function tierNum(tier?: string): number {
  if (tier != null && tier.trim() !== '') {
    const n = Number(tier)
    if (Number.isFinite(n)) return Math.max(0, Math.min(7, Math.round(n)))
  }
  if (tier === 'low') return 1
  if (tier === 'high') return 5
  if (tier === 'max') return 7
  return 3
}

const SAMPLE_MIN_GAP_MS: Partial<Record<SfxId, number>> = {
  click: 35,
  coin: 80,
  coinBurst: 900,
  open: 180,
  chest: 250,
  call: 600,
  offer: 220,
  settle: 600
}

/**
 * 音效引擎：开箱/爆金币/点击/叫停/报价/结算优先播放 WebAudio 采样成品（CC0），
 * 其余辅助音保留合成；采样未下载/解码完成时自动回退原合成音，确保现场绝不哑音。
 * 浏览器要求先有用户手势才能出声：默认开启，但真正出声需要第一次点击 / 按键解锁。
 */
class AudioEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private sampleCtx: AudioContext | null = null
  private sampleBuffers = new Map<string, AudioBuffer>()
  private sampleLoads = new Map<string, Promise<AudioBuffer | null>>()
  private lastSampleAt = new Map<string, number>()
  enabled = true

  private ensureCtx() {
    if (this.ctx) {
      this.ensureSamples()
      return this.ctx
    }
    const Ctor =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return null
    try {
      this.ctx = new Ctor()
      this.master = this.ctx.createGain()
      this.master.gain.value = 0.5
      this.master.connect(this.ctx.destination)
      this.ensureSamples()
    } catch {
      this.ctx = null
      this.master = null
    }
    return this.ctx
  }

  private ensureSamples() {
    const ctx = this.ctx
    if (!ctx) return
    if (this.sampleCtx !== ctx) {
      this.sampleCtx = ctx
      this.sampleBuffers.clear()
      this.sampleLoads.clear()
    }
    for (const key of Object.keys(SAMPLE_URLS)) {
      if (this.sampleLoads.has(key)) continue
      const p = fetch(SAMPLE_URLS[key])
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`)
          return r.arrayBuffer()
        })
        .then((data) => ctx.decodeAudioData(data))
        .then((buf) => {
          this.sampleBuffers.set(key, buf)
          return buf
        })
        .catch(() => null)
      this.sampleLoads.set(key, p)
      void p.then((buf) => {
        if (!buf) {
          setTimeout(() => {
            if (this.sampleLoads.get(key) === p) this.sampleLoads.delete(key)
          }, 15000)
        }
      })
    }
  }

  private samplePlan(id: SfxId, opts: { pan?: number; rate?: number; tier?: string }): SampleLayer[] | null {
    switch (id) {
      case 'open':
        return [{ key: 'open', gain: 1.0 }]
      case 'chest':
        return [{ key: 'chest', gain: 0.95 }]
      case 'coin': {
        const rate = opts.tier === 'max' ? 1.14 : opts.tier === 'high' ? 1.06 : 1.0
        return [{ key: 'coin', gain: 0.95, rate, pan: opts.pan }]
      }
      case 'coinBurst': {
        // V4 现场调校版 · 方向 A 气质去噪清脆 五档母带（与员工端 web/common/sfx.js 完全同映射）：
        // 0,1→L1；2,3→L2；4→L3；5,6→L4；7→L5。每档为完整一击：轻冲击 + 硬币金属颗粒主体 + 轻和声/闪光 + tight 0.55s 短混响；时长 1.00/1.70/2.40/3.10/4.00s 逐档递增并对齐实测 CoinBurst 动画
        const t = tierNum(opts.tier ?? 'mid')
        const key = t <= 1 ? 'tierL1' : t <= 3 ? 'tierL2' : t === 4 ? 'tierL3' : t <= 6 ? 'tierL4' : 'tierL5'
        return [{ key, gain: 1.0 }]
      }
      case 'click':
        return [{ key: 'click', gain: 0.72, rate: opts.rate ?? 1.0 }]
      case 'call':
        return [{ key: 'call', gain: 0.95 }]
      case 'offer':
        return [{ key: 'offer', gain: 0.85 }]
      case 'settle':
        return [{ key: 'settle', gain: 1.0 }]
      default:
        return null
    }
  }

  private playSample(id: SfxId, opts: { pan?: number; rate?: number; tier?: string; capMs?: number }): boolean {
    const ctx = this.ctx
    if (!ctx || !this.master) return false
    const plan = this.samplePlan(id, opts)
    if (!plan) return false
    const nowMs = performance.now()
    const minGap = SAMPLE_MIN_GAP_MS[id] ?? 0
    const last = this.lastSampleAt.get(id) ?? -100000
    if (nowMs - last < minGap) return true
    const buffers = plan.map((l) => this.sampleBuffers.get(l.key))
    if (buffers.some((b) => !b)) return false
    this.lastSampleAt.set(id, nowMs)
    const base = ctx.currentTime + 0.008
    plan.forEach((layer, i) => {
      const src = ctx.createBufferSource()
      src.buffer = buffers[i]!
      src.playbackRate.setValueAtTime(layer.rate ?? 1, base + (layer.at ?? 0))
      const g = ctx.createGain()
      g.gain.setValueAtTime(layer.gain, base + (layer.at ?? 0))
      let tail: AudioNode = g
      src.connect(g)
      if (layer.pan != null && typeof ctx.createStereoPanner === 'function') {
        const p = ctx.createStereoPanner()
        p.pan.setValueAtTime(Math.max(-1, Math.min(1, layer.pan)), base)
        g.connect(p)
        tail = p
      }
      tail.connect(this.master!)
      src.onended = () => {
        try {
          src.disconnect()
          g.disconnect()
          tail.disconnect()
        } catch {
          /* already disconnected */
        }
      }
      src.start(base + (layer.at ?? 0))
      if (opts.capMs && opts.capMs > 0) {
        // 场景收口：在指定时长内平滑淡出并停止（用于初始箱开启阶段 CoinBurst 固定 2.50s 后切换下一环节）
        const fadeEnd = base + opts.capMs / 1000
        const fadeStart = Math.max(base + 0.01, fadeEnd - 0.3)
        g.gain.cancelScheduledValues(fadeStart)
        g.gain.setValueAtTime(layer.gain, fadeStart)
        g.gain.linearRampToValueAtTime(0.0001, fadeEnd)
        src.stop(fadeEnd + 0.02)
      }
    })
    return true
  }

  /** 把 AudioContext 拉到 running（必须在用户手势里调用才会被浏览器允许） */
  async resume(): Promise<boolean> {
    const ctx = this.ensureCtx()
    if (!ctx) return false
    if (ctx.state !== 'running') {
      try {
        await ctx.resume()
      } catch {
        /* 手势外调用会被浏览器拒绝，等下一次手势 */
      }
    }
    // resume() 后状态由浏览器异步更新，TS 的窄化类型读不到，这里按字符串比较
    return (ctx.state as string) === 'running'
  }

  async enable(): Promise<boolean> {
    this.enabled = true
    return this.resume()
  }

  disable() {
    this.enabled = false
  }

  isEnabled() {
    return this.enabled
  }

  /** 是否已经真正出声（用于界面提示「轻触屏幕开启音效」） */
  isRunning(): boolean {
    return !!this.ctx && this.ctx.state === 'running'
  }

  private get t() {
    return this.ctx?.currentTime ?? 0
  }

  private tone(
    freq: number,
    dur: number,
    opts: { type?: OscillatorType; gain?: number; at?: number; endFreq?: number } = {}
  ) {
    const ctx = this.ctx
    const master = this.master
    if (!ctx || !master) return
    const start = this.t + (opts.at ?? 0)
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = opts.type ?? 'sine'
    osc.frequency.setValueAtTime(freq, start)
    if (opts.endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.endFreq), start + dur)
    const peak = opts.gain ?? 0.18
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(peak, start + Math.min(0.03, dur * 0.2))
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur)
    osc.connect(gain).connect(master)
    osc.start(start)
    osc.stop(start + dur + 0.02)
  }

  private noise(
    dur: number,
    opts: { freq?: number; q?: number; gain?: number; at?: number; sweepTo?: number; pan?: number } = {}
  ) {
    const ctx = this.ctx
    const master = this.master
    if (!ctx || !master) return
    const start = this.t + (opts.at ?? 0)
    const length = Math.max(1, Math.floor(ctx.sampleRate * dur))
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(opts.freq ?? 900, start)
    filter.Q.value = opts.q ?? 1.1
    if (opts.sweepTo) filter.frequency.exponentialRampToValueAtTime(opts.sweepTo, start + dur)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(opts.gain ?? 0.12, start + dur * 0.18)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur)
    const panner = ctx.createStereoPanner()
    panner.pan.value = opts.pan ?? 0
    src.connect(filter).connect(gain).connect(panner).connect(master)
    src.start(start)
    src.stop(start + dur + 0.02)
  }

  play(id: SfxId, opts: { tier?: string; pan?: number; capMs?: number } = {}) {
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    if (ctx.state !== 'running') {
      // 尚未解锁（或系统把 AudioContext 挂起）：等 resume 成功后补播这一次，
      // 保证「用户第一次点击」的那一声也能听见；超过 0.4 秒的旧音效直接丢弃
      const t0 = Date.now()
      void this.resume().then((ok) => {
        if (ok && this.enabled && Date.now() - t0 < 400) this.emit(id, opts)
      })
      return
    }
    this.emit(id, opts)
  }

  private emit(id: SfxId, opts: { tier?: string; pan?: number; rate?: number; capMs?: number } = {}) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return
    if (this.playSample(id, opts)) return
    switch (id) {
      case 'open':
        this.noise(0.42, { freq: 380, sweepTo: 2200, gain: 0.1 })
        this.tone(180, 0.12, { type: 'square', gain: 0.05, at: 0.34 })
        this.noise(0.05, { freq: 2600, q: 3, gain: 0.09, at: 0.4 })
        break
      case 'coin': {
        const bright = opts.tier === 'high' || opts.tier === 'max'
        this.tone(bright ? 1568 : 1174, 0.12, { type: 'triangle', gain: 0.1 })
        this.tone(bright ? 2093 : 1568, 0.16, { type: 'triangle', gain: 0.075, at: 0.08 })
        if (opts.tier === 'max') this.tone(523, 0.5, { type: 'sine', gain: 0.12, at: 0.16, endFreq: 392 })
        break
      }
      case 'offer':
        this.tone(70, 0.3, { type: 'sine', gain: 0.22 })
        this.tone(62, 0.3, { type: 'sine', gain: 0.18, at: 0.34 })
        this.tone(300, 0.5, { type: 'triangle', gain: 0.06, at: 0.62, endFreq: 620 })
        break
      case 'vote':
        this.noise(0.05, { freq: 3200, q: 4, gain: 0.05, pan: opts.pan ?? 0 })
        break
      case 'deal':
        this.tone(196, 1.2, { type: 'sine', gain: 0.16 })
        this.tone(294, 1.1, { type: 'sine', gain: 0.1, at: 0.02 })
        ;[392, 494, 587].forEach((f, i) =>
          this.tone(f, 0.9, { type: 'triangle', gain: 0.055, at: 0.18 + i * 0.1 })
        )
        break
      case 'nodeal':
        this.tone(58, 0.7, { type: 'sine', gain: 0.28 })
        this.noise(0.9, { freq: 160, sweepTo: 900, gain: 0.09 })
        this.tone(140, 0.7, { type: 'sawtooth', gain: 0.04, at: 0.05, endFreq: 90 })
        break
      case 'settle':
        ;[0, 0.13, 0.26, 0.39, 0.54].forEach((at, i) =>
          this.tone(1046 + i * 130, 0.16, { type: 'triangle', gain: 0.06, at })
        )
        this.tone(523, 0.6, { type: 'sine', gain: 0.09, at: 0.6 })
        break
      case 'ai':
        this.tone(880, 0.07, { type: 'square', gain: 0.04 })
        this.tone(1174, 0.07, { type: 'square', gain: 0.04, at: 0.12 })
        this.tone(1568, 0.09, { type: 'square', gain: 0.04, at: 0.24 })
        this.noise(0.18, { freq: 2400, gain: 0.04, at: 0.36 })
        break
      case 'warn':
        this.tone(523, 0.16, { type: 'sine', gain: 0.1 })
        this.tone(440, 0.24, { type: 'sine', gain: 0.1, at: 0.18 })
        break
      case 'chest':
        // 初始箱开盖：闷响 + 气流 + 金色泛音
        this.tone(96, 0.34, { type: 'sine', gain: 0.24, endFreq: 48 })
        this.noise(0.5, { freq: 420, sweepTo: 2400, gain: 0.09 })
        this.tone(784, 0.5, { type: 'triangle', gain: 0.06, at: 0.12 })
        this.tone(1175, 0.55, { type: 'triangle', gain: 0.05, at: 0.2 })
        break
      case 'coinBurst': {
        // 爆金币：按金额档位决定金币数量、音高与层次
        const tier = Math.max(0, Math.min(7, Number(opts.tier) || 0))
        const count = 5 + tier * 2
        const base = 1046 + tier * 80
        for (let i = 0; i < count; i++) {
          const at = i * Math.max(0.035, 0.08 - tier * 0.005) + Math.random() * 0.025
          const f = base * (1 + ((i * 5) % 7) * 0.09) * (1 + Math.random() * 0.03)
          this.tone(f, 0.14 + tier * 0.02, { type: 'triangle', gain: 0.028 + tier * 0.005, at })
        }
        if (tier >= 4) this.noise(0.55, { freq: 3200, q: 2, gain: 0.03, at: 0.05 })
        if (tier >= 6) {
          this.tone(262, 0.9, { type: 'sine', gain: 0.12, at: 0.02 })
          this.tone(392, 0.8, { type: 'sine', gain: 0.07, at: 0.06 })
        }
        break
      }
      case 'click':
        this.tone(880, 0.045, { type: 'triangle', gain: 0.06 })
        break
      case 'call':
        this.tone(988, 0.14, { type: 'triangle', gain: 0.1 })
        this.tone(1318, 0.18, { type: 'triangle', gain: 0.09, at: 0.16 })
        this.tone(988, 0.2, { type: 'triangle', gain: 0.08, at: 0.32 })
        break
      case 'next':
        this.noise(0.34, { freq: 500, sweepTo: 1800, gain: 0.06 })
        this.tone(523, 0.16, { type: 'triangle', gain: 0.07, at: 0.05 })
        this.tone(784, 0.22, { type: 'triangle', gain: 0.07, at: 0.16 })
        break
    }
  }
}

export const audio = new AudioEngine()

/**
 * 自动解锁：大屏现场无人点按钮也要能出声，因此任意点击 / 触摸 / 按键都顺手解除静音。
 * 同时补上「锁屏、切后台、休眠」后 AudioContext 被系统挂起的恢复，否则后半场会突然没声。
 */
if (typeof window !== 'undefined') {
  const wake = () => {
    if (audio.isEnabled() && !audio.isRunning()) void audio.resume()
  }
  window.addEventListener('pointerdown', wake, { capture: true, passive: true })
  window.addEventListener('touchstart', wake, { capture: true, passive: true })
  window.addEventListener('click', wake, { capture: true, passive: true })
  window.addEventListener('keydown', wake, { capture: true })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) wake()
  })
  window.addEventListener('focus', wake)
  window.addEventListener('pageshow', wake)
  // 看门狗：解锁后若被系统静默挂起，每 2 秒补一次 resume
  window.setInterval(wake, 2000)
}
