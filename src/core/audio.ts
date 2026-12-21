export type SfxId =
  | 'open' // SFX-01 开箱 whoosh + 锁扣
  | 'coin' // SFX-02 金额落位
  | 'offer' // SFX-03 银行家报价
  | 'vote' // SFX-04 投票更新
  | 'deal' // SFX-05 成交
  | 'nodeal' // SFX-06 继续博弈
  | 'settle' // SFX-07 结算
  | 'ai' // SFX-08 AI 分析
  | 'warn' // SFX-09 断网 / 异常

export const SFX_NOTE = '音效为合成占位（无外部素材），落点与画面同帧'

/**
 * 音效引擎：全部由 WebAudio 实时合成，避免现场缺素材。
 * 现场若拿到正式音效，把 play() 内对应分支换成 AudioBufferSourceNode 即可。
 * 浏览器要求先有用户手势才能出声，因此默认静音，需点击控制条「音效」开启。
 */
class AudioEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  enabled = false

  async enable(): Promise<boolean> {
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return false
      this.ctx = new Ctor()
      this.master = this.ctx.createGain()
      this.master.gain.value = 0.5
      this.master.connect(this.ctx.destination)
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume()
    this.enabled = true
    return true
  }

  disable() {
    this.enabled = false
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

  play(id: SfxId, opts: { tier?: string; pan?: number } = {}) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return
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
    }
  }
}

export const audio = new AudioEngine()
