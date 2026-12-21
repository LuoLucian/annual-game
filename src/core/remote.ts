import type { GameEvent, SessionState } from './types'
import { applyEvent } from './match'

/**
 * 实时数据源：WebSocket（ws:// wss://）或 SSE（http:// https://）。
 *
 * 消息约定（与 PRD 7.3 事件同名）：
 *   1) 单条事件：{ "type": "case_opened", "tableNo": 3, "caseNo": 7 }
 *   2) 全量快照：{ "type": "snapshot", "state": { ...SessionState } }
 *
 * 服务端在连接建立时先下发一次 snapshot，之后只推事件即可；
 * 断线后自动重连（1s → 2s → 4s → 8s，上限 8s），重连期间保留最后一份数据。
 */
export class RemoteSource {
  private ws: WebSocket | null = null
  private es: EventSource | null = null
  private retry = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private monitorTimer: ReturnType<typeof setInterval> | null = null
  private stopped = false
  private lastMsgAt = Date.now()

  constructor(
    private url: string,
    private state: SessionState,
    private onStatus: (online: boolean) => void
  ) {}

  private onVisible = () => {
    if (this.stopped || document.hidden) return
    this.reconnectNow()
  }
  private onOnline = () => this.reconnectNow()

  start() {
    this.stopped = false
    this.lastMsgAt = Date.now()
    this.connect()
    // 应用层心跳：及时发现被代理/网络静默掐断的“假连接”
    this.pingTimer = setInterval(() => {
      if (this.stopped || document.hidden) return
      if (this.ws && this.ws.readyState === 1) {
        try {
          this.ws.send(JSON.stringify({ type: 'ping' }))
        } catch {
          /* ignore */
        }
      }
    }, 6000)
    this.monitorTimer = setInterval(() => {
      if (this.stopped || document.hidden) return
      const silent = Date.now() - this.lastMsgAt
      if (this.ws && this.ws.readyState === 1) {
        if (silent > 15000) this.reconnectNow()
      } else if (this.es) {
        if (silent > 45000) this.reconnectNow()
      } else if (!this.timer) {
        this.reconnectNow()
      }
    }, 4000)
    document.addEventListener('visibilitychange', this.onVisible)
    window.addEventListener('online', this.onOnline)
    window.addEventListener('pageshow', this.onVisible)
  }

  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.pingTimer) clearInterval(this.pingTimer)
    if (this.monitorTimer) clearInterval(this.monitorTimer)
    this.pingTimer = null
    this.monitorTimer = null
    document.removeEventListener('visibilitychange', this.onVisible)
    window.removeEventListener('online', this.onOnline)
    window.removeEventListener('pageshow', this.onVisible)
    this.dropConnections()
  }

  private dropConnections() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.ws) {
      const old = this.ws
      this.ws = null
      old.onopen = old.onmessage = old.onerror = old.onclose = null
      try {
        old.close()
      } catch {
        /* ignore */
      }
    }
    if (this.es) {
      const old = this.es
      this.es = null
      old.onopen = old.onmessage = old.onerror = null
      try {
        old.close()
      } catch {
        /* ignore */
      }
    }
  }

  private reconnectNow() {
    if (this.stopped) return
    this.retry = 0
    this.lastMsgAt = Date.now()
    this.dropConnections()
    this.connect()
  }

  private reconnect() {
    if (this.stopped) return
    this.onStatus(false)
    const wait = Math.min(8000, 1000 * 2 ** this.retry)
    this.retry += 1
    if (this.timer) clearTimeout(this.timer)
    this.dropConnections()
    this.timer = setTimeout(() => this.connect(), wait)
  }

  private connect() {
    if (this.stopped) return
    this.timer = null
    this.lastMsgAt = Date.now()
    if (/^wss?:/.test(this.url)) this.connectWs()
    else this.connectSse()
  }

  private connectWs() {
    let ws: WebSocket | null = null
    try {
      ws = new WebSocket(this.url)
    } catch {
      this.reconnect()
      return
    }
    this.ws = ws
    ws.onopen = () => {
      if (this.ws !== ws) return
      this.retry = 0
      this.lastMsgAt = Date.now()
      this.onStatus(true)
      try {
        ws?.send(JSON.stringify({ type: 'sync' }))
      } catch {
        /* ignore */
      }
    }
    ws.onmessage = (e) => {
      if (this.ws !== ws) return
      this.lastMsgAt = Date.now()
      this.handle(e.data)
    }
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.reconnect()
    }
    ws.onerror = () => {
      if (this.ws !== ws) return
      try {
        ws?.close()
      } catch {
        /* ignore */
      }
    }
  }

  private connectSse() {
    let es: EventSource | null = null
    try {
      es = new EventSource(this.url)
    } catch {
      this.reconnect()
      return
    }
    this.es = es
    es.onopen = () => {
      if (this.es !== es) return
      this.retry = 0
      this.lastMsgAt = Date.now()
      this.onStatus(true)
    }
    es.onmessage = (e) => {
      if (this.es !== es) return
      this.lastMsgAt = Date.now()
      this.handle(e.data)
    }
    es.onerror = () => {
      if (this.es !== es) return
      this.es = null
      try {
        es?.close()
      } catch {
        /* ignore */
      }
      this.reconnect()
    }
  }

  private handle(raw: string) {
    let msg: unknown
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return
    const data = msg as Record<string, unknown>
    if (data.type === 'pong' || data.type === 'heartbeat') return
    if (data.type === 'snapshot' && data.state && typeof data.state === 'object') {
      const state = data.state as Record<string, unknown>
      Object.assign(this.state, state)
      // 服务端时间与本机时钟可能不同：把 AI 结论解锁时间换算到本机时间轴，
      // 保证「首帧计算过程至少 aiRevealSec 秒（默认 5）」在现场任何一台电脑上都成立。
      if (typeof data.serverTime === 'number') {
        const skew = Date.now() - data.serverTime
        // 服务端时间与本机时钟可能不同：把 AI 相关时间换算到本机时间轴，
        // 保证「首帧计算过程至少 aiRevealSec 秒（默认 5）」「结论停留时间」在任何电脑上都成立。
        if (typeof state.aiRevealAt === 'number' && state.aiRevealAt) {
          this.state.aiRevealAt = state.aiRevealAt + skew
        }
        if (typeof state.aiReturnAt === 'number' && state.aiReturnAt) {
          this.state.aiReturnAt = state.aiReturnAt + skew
        }
        // 初始箱 selected 呼吸过渡同样按服务端时间戳计时
        const tables = (state as { tables?: Array<{ initialSelectedAt?: number }> }).tables
        if (Array.isArray(tables)) {
          tables.forEach((t) => {
            if (t && typeof t.initialSelectedAt === 'number' && t.initialSelectedAt) {
              t.initialSelectedAt += skew
            }
          })
        }
      }
      return
    }
    if (typeof data.type === 'string') {
      applyEvent(this.state, data as unknown as GameEvent)
    }
  }
}