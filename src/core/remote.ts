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
  private stopped = false

  constructor(
    private url: string,
    private state: SessionState,
    private onStatus: (online: boolean) => void
  ) {}

  start() {
    this.stopped = false
    this.connect()
  }

  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.ws?.close()
    this.es?.close()
    this.ws = null
    this.es = null
  }

  private reconnect() {
    if (this.stopped) return
    this.onStatus(false)
    const wait = Math.min(8000, 1000 * 2 ** this.retry)
    this.retry += 1
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.connect(), wait)
  }

  private connect() {
    if (this.stopped) return
    if (/^wss?:/.test(this.url)) this.connectWs()
    else this.connectSse()
  }

  private connectWs() {
    try {
      const ws = new WebSocket(this.url)
      this.ws = ws
      ws.onopen = () => {
        this.retry = 0
        this.onStatus(true)
        ws.send(JSON.stringify({ type: 'sync' }))
      }
      ws.onmessage = (e) => this.handle(e.data)
      ws.onclose = () => this.reconnect()
      ws.onerror = () => ws.close()
    } catch {
      this.reconnect()
    }
  }

  private connectSse() {
    try {
      const es = new EventSource(this.url)
      this.es = es
      es.onopen = () => {
        this.retry = 0
        this.onStatus(true)
      }
      es.onmessage = (e) => this.handle(e.data)
      es.onerror = () => {
        es.close()
        this.es = null
        this.reconnect()
      }
    } catch {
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
    if (data.type === 'snapshot' && data.state && typeof data.state === 'object') {
      const state = data.state as Record<string, unknown>
      Object.assign(this.state, state)
      // 服务端时间与本机时钟可能不同：把 AI 结论解锁时间换算到本机时间轴，
      // 保证「首帧计算过程至少 aiRevealSec 秒（默认 5）」在现场任何一台电脑上都成立。
      if (typeof data.serverTime === 'number') {
        const skew = Date.now() - data.serverTime
        // 服务端时间与本机时钟可能不同：把 AI 相关时间换算到本机时间轴，
        // 保证「首帧计算过程至少 aiRevealSec 秒（默认 5）」「结论停留 15 秒」在任何电脑上都成立。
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
