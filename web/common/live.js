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

  const status = (on) => onStatus?.(on)

  const handle = (raw) => {
    let msg = null
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    if (msg && typeof msg === 'object') onMessage?.(msg)
  }

  const schedule = (ms) => {
    if (stopped) return
    clearTimeout(timer)
    timer = setTimeout(connect, ms)
  }

  const connectSse = () => {
    if (stopped) return
    sseMode = true
    try {
      es = new EventSource(`/events?${query.toString()}`)
    } catch {
      schedule(2000)
      return
    }
    es.onopen = () => status(true)
    es.onmessage = (e) => handle(e.data)
    es.onerror = () => status(false) // EventSource 自带重连
  }

  const connect = () => {
    if (stopped) return
    if (sseMode) return connectSse()
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    try {
      ws = new WebSocket(`${proto}//${location.host}/ws?${query.toString()}`)
    } catch {
      return connectSse()
    }
    ws.onopen = () => {
      attempts = 0
      status(true)
      ws.send(JSON.stringify({ type: 'sync' }))
    }
    ws.onmessage = (e) => handle(e.data)
    ws.onerror = () => {
      try {
        ws.close()
      } catch {
        /* ignore */
      }
    }
    ws.onclose = () => {
      status(false)
      if (stopped || sseMode) return
      attempts += 1
      if (attempts >= 2) connectSse()
      else schedule(900)
    }
  }

  connect()

  window.addEventListener('online', () => {
    if (!stopped) {
      sseMode = false
      attempts = 0
      try {
        es?.close()
      } catch {
        /* ignore */
      }
      connect()
    }
  })

  return {
    close() {
      stopped = true
      clearTimeout(timer)
      try {
        ws?.close()
      } catch {
        /* ignore */
      }
      try {
        es?.close()
      } catch {
        /* ignore */
      }
    }
  }
}
