/** 手机端 / 后台共用：金额格式化、接口请求、实时连接（WebSocket 优先，SSE 兜底） */
import { play as sfxPlay } from '/common/sfx.js'

export const fmtYuan = (cents) => Math.round((cents ?? 0) / 100).toLocaleString('zh-CN')
export const money = (cents) => `¥${fmtYuan(cents)}`
export const signed = (cents) => {
  const v = Math.round(cents ?? 0)
  if (v === 0) return '¥0'
  return `${v > 0 ? '+' : '−'}¥${fmtYuan(Math.abs(v))}`
}
export const pct = (part, total) => (total ? Math.round((part / total) * 100) : 0)
export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

let toastEl = null
let toastTimer = null
export function toast(msg, isError = false) {
  sfxPlay(isError ? 'warn' : 'ok')
  if (!toastEl) {
    toastEl = document.createElement('div')
    toastEl.className = 'toast'
    document.body.appendChild(toastEl)
  }
  toastEl.textContent = msg
  toastEl.classList.toggle('err', isError)
  toastEl.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600)
}

export async function api(path, body, headers = {}) {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  let data = null
  try {
    data = await res.json()
  } catch {
    data = { ok: false, error: `返回解析失败 (${res.status})` }
  }
  if (!res.ok || data?.ok === false) {
    const err = new Error(data?.error ?? `请求失败 (${res.status})`)
    err.status = res.status
    err.data = data
    throw err
  }
  return data
}

/**
 * 实时连接：先连 WebSocket，连续失败后自动切换 SSE。
 * onMessage 会收到 {type:'snapshot'|'table_state'|事件名,...}
 */
/**
 * 版本检测：启动时与每 60 秒比对 /api/version。
 * 页面入口已 no-store，点击提示后强制 reload 即可拿到新构建。
 */
export function startVersionWatch({ intervalMs = 60000 } = {}) {
  if (location.protocol === 'file:') return () => {}
  const tag = document.getElementById('buildTag')
  const localVersion = tag?.dataset.version ?? ''
  const localBuild = tag?.dataset.build ?? ''
  let serverFp = ''
  let shown = false
  let timer = 0

  function show() {
    if (shown) return
    shown = true
    const btn = document.createElement('button')
    btn.id = 'versionToast'
    btn.type = 'button'
    btn.className = 'version-toast'
    btn.textContent = '检测到新版本，点击刷新'
    btn.addEventListener('click', () => location.reload())
    document.body.appendChild(btn)
  }

  async function check() {
    try {
      const res = await fetch(`/api/version?t=${Date.now()}`, { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json()
      const fp = `${data.version ?? ''}|${data.buildTime ?? ''}`
      if (!serverFp) serverFp = fp
      // 服务端构建变了，或本页 HTML 本身就是旧构建，都提示刷新
      if (fp !== serverFp || (localBuild && `${localVersion}|${localBuild}` !== fp)) show()
    } catch {
      /* 服务重启/离线时忽略，下一轮再试 */
    }
  }

  check()
  timer = setInterval(check, Math.max(5000, intervalMs))
  document.addEventListener('visibilitychange', check)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', check)
  }
}

export function createRealtime({ role = 'staff', tableNo = 0, onMessage, onStatus }) {
  const query = new URLSearchParams({ role })
  if (role === 'staff') query.set('table', String(tableNo))

  let stopped = false
  let ws = null
  let es = null
  let attempts = 0
  let sseMode = false
  let timer = null
  let lastMsgAt = Date.now()

  const status = (on) => onStatus?.(on)

  const handle = (raw) => {
    let msg = null
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return
    lastMsgAt = Date.now()
    if (msg.type === 'pong' || msg.type === 'heartbeat') return
    onMessage?.(msg)
  }

  const clearReconnect = () => {
    if (timer) clearTimeout(timer)
    timer = null
  }
  const schedule = (ms) => {
    if (stopped) return
    clearReconnect()
    timer = setTimeout(connect, ms)
  }
  const dropConnections = () => {
    clearReconnect()
    if (ws) {
      const old = ws
      ws = null
      old.onopen = old.onmessage = old.onerror = old.onclose = null
      try {
        old.close()
      } catch {
        /* ignore */
      }
    }
    if (es) {
      const old = es
      es = null
      old.onopen = old.onmessage = old.onerror = null
      try {
        old.close()
      } catch {
        /* ignore */
      }
    }
  }

  const connectSse = () => {
    if (stopped) return
    sseMode = true
    dropConnections()
    lastMsgAt = Date.now()
    try {
      const source = new EventSource(`/events?${query.toString()}`)
      es = source
      source.onopen = () => {
        if (es !== source) return
        lastMsgAt = Date.now()
        status(true)
      }
      source.onmessage = (e) => {
        if (es !== source) return
        handle(e.data)
      }
      source.onerror = () => {
        if (es !== source) return
        status(false)
        // EventSource 自带重连；被浏览器彻底关闭时手动重建
        if (source.readyState === 2) {
          es = null
          schedule(2000)
        }
      }
    } catch {
      schedule(2000)
    }
  }

  const connect = () => {
    if (stopped) return
    if (sseMode) return connectSse()
    clearReconnect()
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    let sock = null
    try {
      sock = new WebSocket(`${proto}//${location.host}/ws?${query.toString()}`)
    } catch {
      return connectSse()
    }
    ws = sock
    lastMsgAt = Date.now()
    sock.onopen = () => {
      if (ws !== sock) return
      attempts = 0
      lastMsgAt = Date.now()
      status(true)
      try {
        sock.send(JSON.stringify({ type: 'sync' }))
      } catch {
        /* ignore */
      }
    }
    sock.onmessage = (e) => {
      if (ws !== sock) return
      handle(e.data)
    }
    sock.onerror = () => {
      if (ws !== sock) return
      try {
        sock.close()
      } catch {
        /* ignore */
      }
    }
    sock.onclose = () => {
      if (ws !== sock || stopped) return
      ws = null
      status(false)
      attempts += 1
      if (attempts >= 2) connectSse()
      else schedule(900)
    }
  }

  const reconnectNow = () => {
    if (stopped) return
    sseMode = false
    attempts = 0
    dropConnections()
    connect()
  }

  // 手机锁屏 / 切网后 WebSocket 可能变成“假连接”（onclose 不触发）：定时检查静默时长并强制重连
  const monitor = setInterval(() => {
    if (stopped || document.hidden) return
    const silent = Date.now() - lastMsgAt
    if (!sseMode) {
      if (ws && ws.readyState === 1 && silent > 22_000) reconnectNow()
      else if (!ws && !timer) schedule(800)
    } else if (es && silent > 45_000) {
      connectSse()
    } else if (!es && !timer) {
      schedule(1200)
    }
  }, 5_000)

  // 应用层心跳：服务端回 pong，顺便刷新 lastMsgAt，避免依赖代理层 WS ping 帧
  const heartbeat = setInterval(() => {
    if (stopped || document.hidden) return
    if (!sseMode && ws && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify({ type: 'ping' }))
      } catch {
        /* ignore */
      }
    }
  }, 8_000)

  const onVisible = () => {
    if (document.hidden || stopped) return
    lastMsgAt = Date.now()
    if (sseMode || !ws || ws.readyState > 1) reconnectNow()
    else if (ws.readyState === 1) {
      try {
        ws.send(JSON.stringify({ type: 'sync' }))
      } catch {
        /* ignore */
      }
    }
  }
  const onOffline = () => status(false)

  connect()

  window.addEventListener('online', reconnectNow)
  window.addEventListener('offline', onOffline)
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('pageshow', onVisible)

  return {
    close() {
      stopped = true
      clearInterval(monitor)
      clearInterval(heartbeat)
      window.removeEventListener('online', reconnectNow)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pageshow', onVisible)
      dropConnections()
    }
  }
}