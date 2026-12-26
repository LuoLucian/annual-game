/**
 * 《一掷千金》现场实时服务
 * - HTTP：静态托管大屏（dist）+ 员工投票端 /join + 银行家端 /banker + 后台 /admin + 桌卡 /cards
 * - 实时：WebSocket（/ws）为主，SSE（/events）兜底，断线由客户端自动重连
 * - 状态：server/engine.mjs 权威计算，事件名沿用 PRD 7.3
 * - 持久化：data/session.json（原子写）+ data/audit.jsonl（审计）
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import QRCode from 'qrcode'
import { GameStore } from './store.mjs'
import {
  aiRevealMs,
  adminSession,
  bankerHint,
  computeAiReport,
  currentRound,
  currentTable,
  firstOfferNeed,
  lastOffer,
  openableTotal,
  openedCount,
  publicSession,
  screenControlActive,
  settle,
  tableView,
  tierStates
} from './engine.mjs'
import { buildAiInput, generateConclusion } from './ai.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const DIST = path.join(ROOT, 'dist')
const WEB = path.join(ROOT, 'web')
const DATA = process.env.DATA_DIR ?? path.join(ROOT, 'data')
const PORT = Number(process.env.PORT ?? 8787)

const store = new GameStore({ dataDir: DATA })
const restored = store.init()

/* ---------------------------------- 工具 ---------------------------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg'
}

function json(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text)
  })
  res.end(text)
}

function ok(res, extra = {}) {
  json(res, 200, { ok: true, ...extra })
}

function fail(res, status, error, extra = {}) {
  json(res, status, { ok: false, error, ...extra })
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 1_000_000) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('JSON 解析失败'))
      }
    })
    req.on('error', reject)
  })
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

function yuanText(cents) {
  return (Math.round((cents ?? 0) / 100)).toLocaleString('zh-CN')
}

function clock(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** 构建水印：各端页面显示版本号 + 构建时间，便于确认现场是否在跑旧包 */
let buildInfoCache = { at: -1, info: null }
function buildInfo() {
  const file = path.join(ROOT, 'build-info.json')
  let at = -1
  try {
    at = fs.statSync(file).mtimeMs
  } catch {
    at = -1
  }
  // 按文件 mtime 失效：替换 dist/build-info.json 后无需重启即可读到新版本
  if (buildInfoCache.info && buildInfoCache.at === at) return buildInfoCache.info
  let info = null
  if (at >= 0) {
    try {
      info = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      info = null
    }
  }
  if (!info) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
      info = { version: pkg.version, buildTime: '' }
    } catch {
      info = { version: 'unknown', buildTime: '' }
    }
  }
  buildInfoCache = { at, info }
  return info
}

/** 端口占用时尽量打印占用进程名与 PID，避免现场静默复用旧服务 */
function portOwnerHint(port) {
  const run = (cmd) => {
    try {
      return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2500 }).trim()
    } catch {
      return ''
    }
  }
  if (process.platform === 'win32') {
    const lines = run('netstat -ano -p tcp')
      .split(/\r?\n/)
      .filter((l) => new RegExp(`:${port}\\s+\\S+\\s+LISTENING`, 'i').test(l))
    const pids = [...new Set(lines.map((l) => l.trim().split(/\s+/).pop()).filter(Boolean))]
    if (!pids.length) return ''
    const owners = pids.map((pid) => {
      const csv = run(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`)
      const name = (csv.split(',')[0] ?? '').replace(/^"|"$/g, '') || '未知进程'
      return `${name} (PID ${pid})`
    })
    return `占用进程：${owners.join('、')}`
  }
  const detail = run(`lsof -nP -iTCP:${port} -sTCP:LISTEN`) || run(`ss -ltnp 'sport = :${port}'`)
  if (!detail) return ''
  const lines = detail.split(/\r?\n/).slice(1, 6).join('\n') || detail
  return `占用详情：\n${lines}`
}

/* ------------------------------- 实时连接 -------------------------------- */

const wsClients = new Set()
const sseClients = new Set()

function send(ws, payload) {
  if (ws.readyState !== ws.OPEN) return
  try {
    ws.send(JSON.stringify({ ...payload, serverTime: Date.now() }))
  } catch {
    /* 忽略单连接写失败 */
  }
}

function screenSnapshot() {
  return { type: 'snapshot', state: publicSession(store.state) }
}

function staffPayload(tableNo) {
  return { type: 'table_state', state: tableView(store.state, tableNo) }
}

function onlineCount() {
  let n = 0
  wsClients.forEach((c) => (n += 1))
  sseClients.forEach((c) => (n += 1))
  return n
}

/** 各桌已扫码人数（服务端权威值）：随名单类事件广播给大屏与后台 */
function joinedCounts() {
  const counts = {}
  store.state.tables.forEach((t) => {
    counts[t.no] = Object.keys(t.devices ?? {}).length
  })
  return counts
}
/** 会改变各桌已扫码人数的事件 */
const ROSTER_EVENTS = new Set([
  'device_joined',
  'devices_cleared',
  'device_move_resolved',
  'table_reset'
])

/** v1.3.0：银行家端只收刷新信号，不下发投票 / 人数等任何可反推结果的事件 */
function bankerSignal() {
  return { type: 'banker_refresh', tableNo: store.state.currentTableNo }
}

/** 广播事件：大屏/后台收原始事件，手机端收本桌快照，银行家只收刷新信号 */
/** 大屏事件：隐藏银行家 AI 提示与暂停事件；仅在完整轮次结束回到开箱页时才更新 AI 剩余次数 */
function screenEvent(event) {
  if (event.type === 'banker_hint_used' || event.type === 'call_stop_pause') return null
  const s = store.state
  if (event.type === 'table_amounts_drawn') {
    const t = s.tables.find((x) => x.no === event.tableNo)
    if (t) {
      return {
        ...event,
        amountsDrawn: true,
        amounts: t.cases.map((c) => c.amount).sort((a, b) => a - b)
      }
    }
  }
  if (event.type === 'round_continue' && s.page === 'opening') {
    const t = currentTable(s)
    if (t && t.stage === 'opening' && t.roundNo > 1) {
      return { ...event, bankerAiLeft: t.bankerAiRevealLeft ?? 1 }
    }
  }
  return event
}

function broadcast(event) {
  // 大屏不接收银行家 AI 提示与计时暂停事件，避免暴露银行家使用 AI
  const forScreen = screenEvent(event)
  wsClients.forEach((client) => {
    if (client.role === 'staff') send(client.ws, staffPayload(client.tableNo))
    else if (client.role === 'banker') send(client.ws, bankerSignal())
    else if (forScreen) send(client.ws, forScreen)
  })
  sseClients.forEach((client) => {
    const payload =
      client.role === 'staff'
        ? staffPayload(client.tableNo)
        : client.role === 'banker'
          ? bankerSignal()
          : forScreen
    if (!payload) return
    client.res.write(`data: ${JSON.stringify({ ...payload, serverTime: Date.now() })}\n\n`)
  })
}

/** 全员快照（场次新建/回退/定时校正） */
function broadcastSnapshot() {
  wsClients.forEach((client) => {
    if (client.role === 'staff') send(client.ws, staffPayload(client.tableNo))
    else if (client.role === 'banker') send(client.ws, bankerSignal())
    else send(client.ws, screenSnapshot())
  })
  sseClients.forEach((client) => {
    const payload =
      client.role === 'staff'
        ? staffPayload(client.tableNo)
        : client.role === 'banker'
          ? bankerSignal()
          : screenSnapshot()
    client.res.write(`data: ${JSON.stringify({ ...payload, serverTime: Date.now() })}\n\n`)
  })
}

/* AI 结论展示结束自动回主大屏（默认停留 15 秒，可配；后台可手动立即返回） */
let aiReturnTimer = null
function clearAiReturnTimer() {
  if (aiReturnTimer) clearTimeout(aiReturnTimer)
  aiReturnTimer = null
}
function scheduleAiReturn() {
  clearAiReturnTimer()
  const s = store.state
  if (!s.aiReturnAt || s.page !== 'ai') return
  const delay = Math.max(0, s.aiReturnAt - Date.now())
  aiReturnTimer = setTimeout(() => {
    aiReturnTimer = null
    if (store.state.page !== 'ai' || !store.state.aiReturnAt) return
    store.commit(
      { type: 'ai_returned', page: store.state.aiReturnTo || 'offer' },
      { actor: 'ai', detail: 'AI 展示结束，自动返回主大屏', silent: true }
    )
  }, delay)
}

store.on((msg) => {
  if (msg.type === 'snapshot') {
    // 建场 / 重置后要重新挂空闲计时，否则默认开启的模式永远不会自动关闭
    scheduleScreenOff()
    broadcastSnapshot()
  }
  else if (msg.type === 'event') {
    const ev = msg.event
    // 大屏靠事件增量更新：投票 / 扫码类事件补上最新扫码人数，避免分母一直停在旧值
    if (ev && (ev.type === 'vote_submitted' || ev.type === 'vote_updated' || ev.type === 'device_joined')) {
      const t = tableByNo(ev.tableNo)
      if (t) ev.voteBase = Object.keys(t.devices ?? {}).length
    }
    // 任何会改变各桌名单的事件都带上全场人数（含换桌两端、清空登记、重开本桌），
    // 大屏/后台按服务端人数直接刷新，不用等下一次全量快照
    if (ev && ROSTER_EVENTS.has(ev.type)) ev.joinCounts = joinedCounts()
    broadcast(ev)
    // 结算类事件后再补一次全量快照：服务端 page 为权威值，
    // 彻底避免某个大屏漏收/重复处理事件后停在开箱页不进结算
    if (ev?.type === 'settlement_completed' || ev?.type === 'initial_case_opened') broadcastSnapshot()
    if (msg.event?.type === 'ai_analysis_completed') scheduleAiReturn()
    else if (msg.event?.type === 'ai_returned' || (msg.event?.type === 'show_page' && msg.event.page !== 'ai')) {
      clearAiReturnTimer()
    }
    if (msg.event?.type === 'representative_decision') scheduleDecisionReturn(msg.event.tableNo)
    if (
      msg.event?.type === 'round_continue' ||
      msg.event?.type === 'settlement_completed' ||
      msg.event?.type === 'initial_case_opened'
    ) {
      clearDecisionTimer()
    }
    if (msg.event?.type === 'screen_control_set') {
      scheduleScreenOff()
      // 开关变化用快照同步，保证大屏端光标与可点状态立刻跟着变
      broadcastSnapshot()
    }
  }
})

/* 大屏操作模式不再因空闲自动关闭：只要后台没有手动关闭，大屏光标与选箱/开箱操作始终保持可用 */
let screenOffTimer = null
function clearScreenOffTimer() {
  if (screenOffTimer) clearTimeout(screenOffTimer)
  screenOffTimer = null
}
function scheduleScreenOff() {
  clearScreenOffTimer()
}

/* 修复旧版本遗留状态：自动关闭后又被导航动作续期，出现 config 关闭但到期时间仍在未来 */
if (
  store.state.config.screenControl === false &&
  Number(store.state.screenControlExpiresAt ?? 0) > Date.now()
) {
  store.commit(
    { type: 'screen_control_set', enabled: true },
    { actor: 'system', detail: '恢复旧版本异常关闭的大屏操作模式' }
  )
}

/** 大屏发起的请求带此标识：报价/决策/结算等写接口一律拒绝（PRD v3.4） */
function fromScreen(req) {
  return String(req.headers['x-screen-source'] ?? '') === 'screen'
}

/* 决策页过渡：
   - 成交：展示 5 秒后自动结算并跳转结算画面（无需后台再点确认）
   - 不成交：展示 10 秒后自动回开箱页（期间可在大屏点击立即返回） */
const DECISION_RETURN_MS = 10_000
const DEAL_AUTO_SETTLE_MS = 5_000
let decisionTimer = null
function clearDecisionTimer() {
  if (decisionTimer) clearTimeout(decisionTimer)
  decisionTimer = null
}
function autoSettleDeal(tableNo) {
  const s = store.state
  const t = tableByNo(tableNo)
  if (!t || t.stage === 'settled' || t.decision !== 'deal') return
  const offer = lastOffer(t) ?? 0
  const initial = t.cases.find((c) => c.no === t.initialNo)
  const caseAmount = initial?.amount ?? 0
  const calc = settle(t.decision, offer, caseAmount, s.leaderPool, s.config.leaderPoolCap)
  const payload = {
    decision: t.decision,
    bankerOffer: offer,
    initialNo: t.initialNo ?? 0,
    caseAmount,
    poolBefore: s.leaderPool,
    ...calc
  }
  store.commit(
    { type: 'settlement_completed', tableNo, settle: payload },
    { actor: 'auto', detail: `成交确认展示 5 秒结束，自动结算员工 ${tableNo} 桌`, silent: true }
  )
}
function scheduleDecisionReturn(tableNo, remainMs = null) {
  clearDecisionTimer()
  const t0 = tableByNo(tableNo)
  if (!t0 || t0.stage !== 'decided') return
  if (t0.decision === 'deal') {
    const delay = remainMs == null ? DEAL_AUTO_SETTLE_MS : Math.max(0, remainMs)
    decisionTimer = setTimeout(() => {
      decisionTimer = null
      autoSettleDeal(tableNo)
    }, delay)
    return
  }
  if (t0.decision !== 'no_deal') return
  const delay = remainMs == null ? DECISION_RETURN_MS : Math.max(0, remainMs)
  decisionTimer = setTimeout(() => {
    decisionTimer = null
    const s = store.state
    if (s.page !== 'decision') return
    const t = tableByNo(tableNo)
    if (!t || t.stage === 'settled') return
    if (t.decision !== 'no_deal') return
    const result = store.commit(
      { type: 'round_continue', tableNo },
      { actor: 'auto', detail: '决策结果展示 10 秒结束，自动回到开箱继续下一箱', silent: true }
    )
    if (result.ok) return
    store.commit(
      { type: 'show_page', page: 'opening' },
      { actor: 'auto', detail: '决策结果展示结束，自动回到开箱页', silent: true }
    )
  }, delay)
}

/* 重启恢复：服务在决策页被重启时，按持久化的 decisionReturnAt 重新挂上自动结算/自动返回，
   否则大屏会永久停在决策页（成交不结算、不成交不回开箱） */
function restoreDecisionTimer() {
  const s = store.state
  if (s.page !== 'decision') return
  const t = tableByNo(s.currentTableNo)
  if (!t || t.stage !== 'decided' || !t.decision) return
  const deadline = Number(s.decisionReturnAt ?? 0)
  const remain = deadline > 0 ? Math.max(0, deadline - Date.now()) : null
  scheduleDecisionReturn(t.no, remain)
}

/* --------------------------------- 业务 --------------------------------- */

function tableByNo(no) {
  return store.state.tables.find((t) => t.no === Number(no)) ?? null
}

/**
 * 本桌最高可报金额（分）：
 * - 预算动态模式：取本桌实际抽出的最高档（可能高于或低于固定档顶奖）
 * - 尚未抽取 / 固定档位：回退到配置里的最高档
 */
function tableMaxAmount(table, config = store.state.config) {
  const drawnMax = (table?.cases ?? []).reduce((m, c) => Math.max(m, c.amount || 0), 0)
  if (drawnMax > 0) return drawnMax
  return Math.max(...config.caseAmounts.map((a) => a.amount))
}

async function runAi(tableNo, actor) {
  const table = tableByNo(tableNo)
  if (!table) return { ok: false, error: '桌号不存在' }
  if (table.aiCount >= store.state.config.aiPerTable) return { ok: false, error: '本桌 AI 次数已用完' }
  const round = currentRound(table)
  if (round.offer == null || round.status !== 'open') {
    return { ok: false, error: '当前没有待决报价，暂不能使用 AI 分析' }
  }
  const offer = round.offer
  const offerVersion = round.offerVersion
  const result = store.commit(
    { type: 'ai_analysis_started', tableNo: table.no },
    { actor, detail: `触发 AI 分析（基于第 ${offerVersion} 次报价）` }
  )
  if (!result.ok) return result

  const input = buildAiInput(store.state, table)
  const report = computeAiReport(table.cases, offer)
  const startedAt = table.aiStartedAt
  const sessionId = store.state.id
  // 若期间重置场次/回退掉了本次 AI 开始事件，则丢弃迟到的结论；
  // 改价不会让本次分析作废（结论按触发时的报价版本展示）
  const stillValid = () =>
    store.state.id === sessionId && tableByNo(table.no)?.aiStartedAt === startedAt

  generateConclusion(input, report)
    .then((conclusion) => {
      const wait = Math.max(0, startedAt + aiRevealMs(store.state.config) - Date.now())
      setTimeout(() => {
        if (!stillValid()) return
        store.commit(
          { type: 'ai_analysis_completed', tableNo: table.no, report: conclusion },
          { actor: 'ai', detail: `AI 结论：${conclusion.recommendation} · ${conclusion.confidence}` }
        )
      }, wait)
    })
    .catch((err) => {
      console.error('[ai] 生成失败，使用计算结果兜底', err)
      if (!stillValid()) return
      // 兜底：指标已由系统算好，仍然下发结论，避免大屏停在计算中
      store.commit(
        {
          type: 'ai_analysis_completed',
          tableNo: table.no,
          report: {
            ...report,
            summary: 'AI 文案生成失败，已回退为系统计算结果。',
            reasons: [
              `剩余 ${report.remaining.length} 箱，平均值 ${Math.round(report.mean / 100)} 元`,
              `高于报价概率 ${Math.round(report.pAbove * 100)}%`,
              `期望差 ${report.evDiff >= 0 ? '+' : '−'}${Math.abs(Math.round(report.evDiff / 100))} 元`
            ],
            risks: ['AI 文案暂时不可用，请以现场数据为准'],
            hostScript: 'AI 文案暂时不可用，请以现场计算结果为准。',
            disclaimer: 'AI 仅作现场决策参考，最终由桌代表和现场规则决定。'
          }
        },
        { actor: 'ai', detail: 'AI 文案失败，回退系统计算结果' }
      )
    })

  return { ok: true }
}

/* ------------------------------- CSV 导出 -------------------------------- */

function csv(rows) {
  const body = rows
    .map((row) =>
      row
        .map((cell) => {
          const s = String(cell ?? '')
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
        })
        .join(',')
    )
    .join('\r\n')
  return `\ufeff${body}\r\n`
}

function exportSettlement() {
  const rows = [['桌号', '桌名', '最终决策', '终局方式', '银行家报价(元)', '报价次数', '初始箱号', '初始箱金额(元)', '员工桌奖金(元)', '员工差值(元)', '银行家奖金池实际变化(元)', '池变化来源', '放弃报价差额(元)', '报价去向', '结算前(元)', '结算后(元)', '封顶/下限', '结算时间']]
  const offerStatusLabel = (v) =>
    v === 'pending' ? '待定' : v === 'accepted' ? '成交' : v === 'rejected' ? '已拒绝' : v === 'forfeited' ? '作废（B>C 补池）' : v === 'dropped' ? '释放（B≤C 或系统）' : ''
  store.state.tables.forEach((t) => {
    const s = t.settle
    if (!s) return
    const lastOfferRound = [...t.rounds].reverse().find((x) => x.offer != null)
    rows.push([
      t.no,
      t.name,
      s.decision === 'deal' ? '成交' : '继续开箱',
      s.earlyOpen ? '提前开箱' : s.autoFinal ? '11 箱开满自动终局' : '桌代表确认',
      s.bankerOffer / 100,
      t.offerSeq ?? '',
      s.initialNo,
      s.caseAmount / 100,
      s.employeePrize / 100,
      s.employeeDiff / 100,
      s.bankerDelta / 100,
      s.poolDeltaSource === 'deal_diff' ? '成交差价' : s.poolDeltaSource === 'forfeited_offer' ? '放弃报价' : '无变化',
      (s.forfeitedDelta ?? 0) / 100,
      offerStatusLabel(lastOfferRound?.offerStatus),
      s.poolBefore / 100,
      s.poolAfter / 100,
      s.clamp === 'bottom' ? '扣至 0' : s.clamp === 'top' ? '触及上限' : '',
      s.settledAt ? new Date(s.settledAt).toLocaleString('zh-CN') : ''
    ])
  })
  rows.push([])
  rows.push([
    '汇总', '', '', '', '', '', '', '员工奖金合计',
    store.state.tables.reduce((a, t) => a + (t.settle?.employeePrize ?? 0), 0) / 100,
    '', '', '', '', '', '银行家奖金池', store.state.leaderPool / 100, '', ''
  ])
  return csv(rows)
}

function exportVotes() {
  const rows = [['桌号', '报价次数', '员工标识', '投票选择', '投票时间', '报价状态']]
  store.state.tables.forEach((t) => {
    t.rounds.forEach((r) => {
      Object.entries(r.ballots ?? {}).forEach(([voterId, ballot]) => {
        rows.push([
          t.no,
          r.no,
          voterId,
          ballot.choice === 'deal' ? '成交' : '继续开箱',
          ballot.at ? new Date(ballot.at).toLocaleString('zh-CN') : '',
          r.status === 'open' ? '进行中' : r.status === 'archived' ? '已归档' : '已锁定'
        ])
      })
      ;(r.superseded ?? []).forEach((s) => {
        rows.push([
          t.no,
          r.no,
          s.voterId,
          s.choice === 'deal' ? '成交' : '继续开箱',
          s.at ? new Date(s.at).toLocaleString('zh-CN') : '',
          `报价已更新（第 ${s.version} 次报价，作废）`
        ])
      })
    })
  })
  return csv(rows)
}

function exportSignoff() {
  const rows = [['桌号', '桌名', '员工桌奖金(元)', '决策', '箱内金额(元)', '桌代表签字', '财务签字', '领取时间']]
  store.state.tables.forEach((t) => {
    if (!t.settle) return
    rows.push([
      t.no,
      t.name,
      t.settle.employeePrize / 100,
      t.settle.decision === 'deal' ? '成交' : '继续开箱',
      t.settle.caseAmount / 100,
      '',
      '',
      ''
    ])
  })
  return csv(rows)
}

function exportAudit() {
  const records = store.readAudit(5000).slice().reverse()
  const rows = [['时间', '操作人', '动作', '桌号', '说明']]
  records.forEach((r) => {
    rows.push([clock(r.ts), r.actor ?? '', r.action ?? '', r.tableNo ?? '', r.detail ?? ''])
  })
  return csv(rows)
}

/* --------------------------------- 页面 ---------------------------------- */

function firstHeader(req, name) {
  const v = req.headers[name]
  if (Array.isArray(v)) return String(v[0] ?? '').split(',')[0].trim()
  return String(v ?? '').split(',')[0].trim()
}

/**
 * 对外访问地址：优先 PUBLIC_BASE_URL 环境变量，其次 data/public-base.txt
 * （cloudflared 快速隧道脚本会把随机公网域名写入该文件，无需重启），
 * 最后回退到反向代理头 X-Forwarded-Proto / X-Forwarded-Host。
 */
let publicBaseCache = { at: 0, value: '' }
function publicBase(req) {
  const env = String(process.env.PUBLIC_BASE_URL ?? '').trim()
  if (env) return env.replace(/\/+$/, '')
  if (Date.now() - publicBaseCache.at > 3000) {
    let value = ''
    try {
      const file = path.join(DATA, 'public-base.txt')
      if (fs.existsSync(file)) value = fs.readFileSync(file, 'utf8').trim()
    } catch {
      value = ''
    }
    publicBaseCache = { at: Date.now(), value }
  }
  if (publicBaseCache.value) return publicBaseCache.value.replace(/\/+$/, '')
  const proto = firstHeader(req, 'x-forwarded-proto') || (req.socket.encrypted ? 'https' : 'http')
  const host = firstHeader(req, 'x-forwarded-host') || req.headers.host || `127.0.0.1:${PORT}`
  return `${proto}://${host}`
}

function baseUrls(req) {
  const host = req.headers.host ?? `127.0.0.1:${PORT}`
  const lanIp = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address)[0]
  const lanHost = process.env.LAN_HOST || (lanIp ? `${lanIp}:${PORT}` : host)
  return {
    local: `http://${host}`,
    lan: `http://${lanHost}`,
    public: publicBase(req),
    host,
    lanIp,
    lanHost
  }
}

function cardsHtml(req) {
  const urls = baseUrls(req)
  // 现场生成的二维码必须指向手机能访问的地址：本地打开时自动改用局域网地址
  let base = urls.public
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(base)) base = urls.lan
  const s = store.state
  const pages = s.tables.map((t) => {
    // 桌卡只带桌号：服务端自动绑定当前场次，已打印的卡可跨场次复用
    const url = `${base}/join?t=${t.no}`
    const qr = `/api/qr?size=760&text=${encodeURIComponent(url)}`
    return `<div class="sheet-wrap">
      <div class="sheet-tag"><span>员工 ${t.no} 桌 · A4 桌卡</span><span>210 × 297 mm · 单页</span></div>
      <div class="page" data-table="${t.no}" data-url="${escapeHtml(url)}">
        <div class="frame"></div>
        <header class="brand">
          <img class="brand-logo" src="/brand/yti-logo-color.svg" alt="YTI 英泰工业集团" />
          <div class="brand-txt"><b>英泰工业集团 · 一掷千金</b><span>DEAL OR NO DEAL</span></div>
          <div class="event">2026 公司年会</div>
        </header>
        <div class="table-block">
          <div class="table-kicker"><i></i>TABLE<i></i></div>
          <div class="table-no">${String(t.no).padStart(2, '0')}</div>
          <div class="table-label"><i></i>员工 ${t.no} 桌<i></i></div>
        </div>
        <section class="scan">
          <div class="qr-board"><img src="${qr}" alt="员工 ${t.no} 桌投票二维码" /></div>
          <p class="scan-note">微信扫码，<em>加入本桌投票</em></p>
        </section>
        <footer class="foot"><span>DEAL OR NO DEAL</span><i></i><span>2026 ANNUAL PARTY</span></footer>
      </div>
    </div>`
  })
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>英泰工业集团 · 一掷千金｜A4 桌卡</title>
<style>
  :root {
    --paper: #f7efdf; --ink: #1c1410; --ink-2: #5c4a3c;
    --red: #8e1122; --gold: #a97b2c;
    --f-sans: "PingFang SC", "HarmonyOS Sans SC", "Noto Sans CJK SC", "Source Han Sans SC", "Microsoft YaHei", sans-serif;
    --f-serif: "Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", "SimSun", serif;
    --f-num: "DIN Alternate", "Helvetica Neue", "Noto Serif CJK SC", serif;
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { background: #0b0507; }
  body { font-family: var(--f-sans); color: var(--ink); -webkit-font-smoothing: antialiased;
    -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .deck-head { max-width: 210mm; margin: 0 auto; padding: 40px 0 26px;
    color: rgba(251, 243, 230, .72); font-size: 13px; letter-spacing: .5px;
    display: flex; align-items: baseline; justify-content: space-between; gap: 16px; }
  .deck-head b { color: #f0c97a; font-size: 15px; letter-spacing: 2px; font-weight: 600; }
  .deck-head span { font-size: 11px; color: rgba(251, 243, 230, .4); }
  .deck { display: flex; flex-direction: column; align-items: center; gap: 34px; padding: 0 24px 64px; }
  .sheet-wrap { display: flex; flex-direction: column; gap: 10px; }
  .sheet-tag { font-size: 11px; letter-spacing: 2px; color: rgba(251, 243, 230, .38);
    display: flex; justify-content: space-between; width: 210mm; }
  .page { position: relative; width: 210mm; height: 297mm; background: var(--paper);
    overflow: hidden; box-shadow: 0 30px 80px rgba(0, 0, 0, .55); }
  .page::before { content: ""; position: absolute; inset: 0; pointer-events: none;
    background: radial-gradient(120mm 90mm at 50% 30%, rgba(255, 255, 255, .5), transparent 70%),
      repeating-linear-gradient(135deg, rgba(169, 123, 44, .028) 0 1px, transparent 1px 4px); }
  .frame { position: absolute; inset: 9mm; border: .3mm solid rgba(169, 123, 44, .42); pointer-events: none; }
  .frame::before, .frame::after { content: ""; position: absolute; width: 4mm; height: 4mm; border: .3mm solid var(--gold); }
  .frame::before { left: -1.2mm; top: -1.2mm; border-right: 0; border-bottom: 0; }
  .frame::after { right: -1.2mm; bottom: -1.2mm; border-left: 0; border-top: 0; }
  .brand { position: absolute; left: 18mm; right: 18mm; top: 15mm; display: flex; align-items: center; gap: 3.4mm; }
  .brand-logo { width: 24mm; height: auto; display: block; flex: none; }
  .brand-txt { display: flex; flex-direction: column; gap: 1.4mm; }
  .brand-txt b { font-size: 10.5pt; font-weight: 700; letter-spacing: 1.6pt; color: var(--ink); line-height: 1.1; }
  .brand-txt span { font-family: var(--f-num); font-size: 6pt; letter-spacing: 1.4pt; color: var(--gold); line-height: 1; }
  .event { margin-left: auto; font-size: 8pt; letter-spacing: 2pt; color: var(--ink-2); }
  .table-block { position: absolute; left: 0; right: 0; top: 40mm; text-align: center; }
  .table-kicker { display: flex; align-items: center; justify-content: center; gap: 3mm;
    font-family: var(--f-num); font-size: 8pt; letter-spacing: 6pt; color: var(--gold); text-indent: 6pt; }
  .table-kicker i { width: 10mm; height: .25mm; background: rgba(169, 123, 44, .5); display: block; }
  .table-no { margin-top: 2mm; font-family: var(--f-serif); font-weight: 700; font-size: 300pt;
    line-height: .9; letter-spacing: -.02em; color: var(--red); font-feature-settings: "lnum" 1, "tnum" 1; }
  .table-label { margin-top: 3mm; display: flex; align-items: center; justify-content: center; gap: 4mm;
    font-size: 13pt; letter-spacing: 5pt; color: var(--ink); text-indent: 5pt; }
  .table-label i { width: 1.6mm; height: 1.6mm; background: var(--gold); transform: rotate(45deg); display: block; }
  .scan { position: absolute; left: 0; right: 0; top: 166mm; display: flex; flex-direction: column; align-items: center; }
  .qr-board { width: 80mm; height: 80mm; background: #fff; border: .3mm solid rgba(169, 123, 44, .45);
    display: grid; place-items: center; padding: 10mm; box-shadow: 0 2mm 5mm rgba(28, 20, 16, .06); }
  .qr-board img { display: block; width: 60mm; height: 60mm; image-rendering: pixelated; }
  .scan-note { margin-top: 6.5mm; font-size: 14pt; font-weight: 600; letter-spacing: 1.2pt; color: var(--ink); }
  .scan-note em { font-style: normal; color: var(--red); }
  .foot { position: absolute; left: 18mm; right: 18mm; bottom: 17mm; display: flex; align-items: center; gap: 4mm;
    font-family: var(--f-num); font-size: 6.5pt; letter-spacing: 2.4pt; color: var(--gold); }
  .foot i { flex: 1; height: .2mm; background: rgba(169, 123, 44, .35); }
  @page { size: A4; margin: 0; }
  @media print {
    html, body { background: #fff; }
    .deck-head, .sheet-tag { display: none; }
    .deck { display: block; padding: 0; gap: 0; }
    .sheet-wrap { display: block; }
    .page { box-shadow: none; page-break-after: always; break-after: page; width: 210mm; height: 297mm; }
    .page::before { display: none; }
    .sheet-wrap:last-child .page { page-break-after: auto; break-after: auto; }
  }
</style></head>
<body>
  <div class="deck-head" id="deckHead">
    <div><b>A4 桌卡</b>　英泰工业集团 · 一掷千金 · 每桌一张 · 桌号 + 二维码</div>
    <span>210 × 297 mm · ${s.config.tableCount} 桌 · v${escapeHtml(buildInfo().version)} · 二维码指向 ${escapeHtml(base)}</span>
  </div>
  <div class="deck" id="deck">${pages.join('')}</div>
</body></html>`
}

/* --------------------------------- 静态 ---------------------------------- */

function serveFile(res, file, cache = 'no-cache') {
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not Found')
      return
    }
    const ext = path.extname(file).toLowerCase()
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': cache
    })
    fs.createReadStream(file).pipe(res)
  })
}

function serveFrom(res, baseDir, rel) {
  const target = path.resolve(baseDir, `.${path.posix.sep}${rel}`)
  if (!target.startsWith(baseDir)) {
    res.writeHead(403)
    res.end()
    return
  }
  serveFile(res, target, rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
}

/** 手机端页面版本水印：优先注入页面内的占位符，避免浮层遮挡按钮（v1.3.1） */
function buildTagHtml() {
  const info = buildInfo()
  const d = info.buildTime ? new Date(info.buildTime) : null
  const pad = (n) => String(n).padStart(2, '0')
  const t =
    d && !Number.isNaN(d.getTime())
      ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
      : '未知'
  return `<span id="buildTag" class="build-tag" data-version="${escapeHtml(info.version)}" data-build="${escapeHtml(info.buildTime ?? '')}">v${escapeHtml(info.version)} · ${t}</span>`
}

function serveHtmlPage(res, file) {
  fs.readFile(file, 'utf8', (err, html) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not Found')
      return
    }
    const tag = buildTagHtml()
    // 页面内预留 <!--BUILD_TAG--> 时按文档流注入，不再使用 fixed 浮层遮挡底部按钮
    let out
    if (html.includes('<!--BUILD_TAG-->')) {
      out = html.replace('<!--BUILD_TAG-->', tag)
    } else if (html.includes('id="buildTag"')) {
      out = html
    } else {
      out = html.replace(
        '</body>',
        `<div style="position:fixed;right:8px;bottom:6px;z-index:9999;pointer-events:none;font:11px/1.4 ui-monospace,Menlo,Consolas,monospace;color:rgba(110,84,48,.8);background:rgba(255,255,255,.72);border:1px solid rgba(160,130,80,.35);border-radius:4px;padding:2px 6px">${tag}</div></body>`
      )
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      // 页面入口禁止缓存：替换 dist 后刷新即可拿到新哈希资源
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(out)
    })
    res.end(out)
  })
}

/* --------------------------------- 路由 ---------------------------------- */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host ?? 'local'}`)
  const p = url.pathname

  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  try {
    /* ---------------- 页面 ---------------- */
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      if (!fs.existsSync(path.join(DIST, 'index.html'))) {
        res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end('<h1>大屏尚未构建</h1><p>请执行 <code>npm start</code>（会先构建大屏）或 <code>npm run build:screen</code>。</p>')
        return
      }
      serveFile(res, path.join(DIST, 'index.html'), 'no-store')
      return
    }
    if (req.method === 'GET' && p.startsWith('/assets/')) {
      serveFrom(res, DIST, p.slice(1))
      return
    }
    if (req.method === 'GET' && (p === '/join' || p === '/join/' || p === '/join/index.html')) {
      serveHtmlPage(res, path.join(WEB, 'join/index.html'))
      return
    }
    if (req.method === 'GET' && (p === '/banker' || p === '/banker/' || p === '/banker/index.html')) {
      serveHtmlPage(res, path.join(WEB, 'banker/index.html'))
      return
    }
    if (req.method === 'GET' && (p === '/admin' || p === '/admin/' || p === '/admin/index.html')) {
      serveHtmlPage(res, path.join(WEB, 'admin/index.html'))
      return
    }
    if (req.method === 'GET' && p.startsWith('/common/')) {
      serveFrom(res, WEB, p.slice(1))
      return
    }
    if (req.method === 'GET' && p.startsWith('/brand/')) {
      serveFrom(res, WEB, p.slice(1))
      return
    }
    if (req.method === 'GET' && /^\/(join|banker|admin)\/.+\.(js|css|png|svg)$/.test(p)) {
      serveFrom(res, WEB, p.slice(1))
      return
    }
    if (req.method === 'GET' && p === '/cards') {
      const html = cardsHtml(req)
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(html)
      return
    }
    if (req.method === 'GET' && p === '/favicon.ico') {
      res.writeHead(204)
      res.end()
      return
    }

    /* ---------------- 公共接口 ---------------- */
    if (req.method === 'GET' && p === '/api/version') {
      const body = { ...buildInfo(), serverTime: Date.now() }
      // 仅本机诊断请求附带进程信息：外网/手机只看到版本号与构建时间
      const addr = req.socket.remoteAddress ?? ''
      const loopback = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
      if (loopback) {
        body.pid = process.pid
        body.cwd = process.cwd()
        body.root = ROOT
        body.dataDir = DATA
        body.node = process.version
        body.platform = `${process.platform} ${process.arch}`
      }
      ok(res, body)
      return
    }

    if (req.method === 'GET' && p === '/api/health') {      ok(res, {
        sessionId: store.state.id,
        page: store.state.page,
        currentTableNo: store.state.currentTableNo,
        tableCount: store.state.config.tableCount,
        clients: onlineCount(),
        aiRevealSec: store.state.config.aiRevealSec ?? 5,
        aiMinComputeMs: aiRevealMs(store.state.config),
        aiModel: process.env.AI_MODEL_URL ? 'model' : 'template'
      })
      return
    }

    if (req.method === 'GET' && p === '/api/qr') {
      const text = url.searchParams.get('text') ?? ''
      const size = Math.min(800, Math.max(160, Number(url.searchParams.get('size') ?? 360)))
      if (!text) return fail(res, 400, '缺少 text')
      const buf = await QRCode.toBuffer(text, { width: size, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#2b0a10', light: '#ffffff' } })
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600', 'Content-Length': buf.length })
      res.end(buf)
      return
    }

    if (req.method === 'GET' && p === '/api/join/state') {
      // 桌卡只带桌号（?t=1 / ?table=1），场次由服务端自动绑定当前场次，已打印的卡可跨场次复用
      const tableNo = Number(url.searchParams.get('t') ?? url.searchParams.get('table'))
      if (!tableByNo(tableNo)) return fail(res, 404, '桌号不存在')
      const table = tableByNo(tableNo)
      const device = String(url.searchParams.get('device') ?? url.searchParams.get('voter') ?? '').slice(0, 64)
      if (device && !(table.devices ?? {})[device]) {
        const reg = store.commit({ type: 'device_joined', tableNo, deviceId: device }, { silent: true, actor: `device:T${tableNo}` })
        if (!reg.ok) {
          // 已加入别桌：带上原桌号，员工端据此发起「换桌申请」
          return fail(res, 409, reg.error, {
            sessionId: store.state.id,
            full: true,
            conflict: reg.conflict ?? null,
            ownerTableNo: reg.ownerTableNo ?? null,
            pendingMove: store.state.pendingMoves?.[device] ?? null
          })
        }
      }
      // 设备身份兜底：清缓存后仍可用 cookie 找回同一身份
      if (device) {
        const cookieDevice = (req.headers.cookie ?? '').match(/(?:^|;\s*)dond_device=([^;]+)/)?.[1] ?? ''
        if (decodeURIComponent(cookieDevice) !== device) {
          res.setHeader('Set-Cookie', `dond_device=${encodeURIComponent(device)}; Path=/; Max-Age=31536000; SameSite=Lax`)
        }
      }
      const view = tableView(store.state, tableNo)
      const round = currentRound(table)
      const voter = device
      view.myChoice = voter && round.ballots[voter] ? round.ballots[voter].choice : null
      view.myChoiceRound = voter && round.ballots[voter] ? round.no : null
      view.myChoiceVersion = voter && round.ballots[voter] ? round.ballots[voter].version ?? round.offerVersion : null
      view.myDevice = device
      view.pendingMove = store.state.pendingMoves?.[device] ?? null
      ok(res, { data: view, serverTime: Date.now() })
      return
    }

    /* 手机重扫了别桌二维码：登记换桌申请，等后台确认后由服务端把设备转过去 */
    if (req.method === 'POST' && p === '/api/join/table-change') {
      if (fromScreen(req)) return fail(res, 403, '大屏无权限提交换桌申请')
      const body = await readBody(req)
      const deviceId = String(body.deviceId ?? '').slice(0, 64)
      const toTableNo = Number(body.toTableNo)
      if (!deviceId) return fail(res, 400, '缺少设备标识')
      if (!tableByNo(toTableNo)) return fail(res, 404, '目标桌号不存在')
      const owner = Number(store.state.deviceHome?.[deviceId] ?? 0)
      if (!owner) return fail(res, 409, '本机还没有加入任何桌，请直接刷新本页')
      const result = store.commit(
        { type: 'device_move_requested', tableNo: owner, toTableNo, deviceId },
        { actor: `device:${deviceId.slice(-6)}`, detail: `申请换桌：员工 ${owner} 桌 → 员工 ${toTableNo} 桌` }
      )
      if (!result.ok) return fail(res, 409, result.error)
      broadcastSnapshot()
      ok(res, { pendingMove: store.state.pendingMoves?.[deviceId] ?? null })
      return
    }

    if (req.method === 'POST' && p === '/api/join/vote') {
      if (fromScreen(req)) return fail(res, 403, '大屏无权限提交员工投票')
      const body = await readBody(req)
      const tableNo = Number(body.tableNo)
      const table = tableByNo(tableNo)
      if (!table) return fail(res, 404, '桌号不存在')
      const voterId = String(body.deviceId ?? body.voterId ?? '').slice(0, 64)
      if (!voterId) return fail(res, 400, '缺少设备标识')
      if (!(table.devices ?? {})[voterId]) {
        // 同一设备只能属于一桌：已加入别桌时给出明确提示，而不是笼统让人刷新
        const owner = store.state.deviceHome?.[voterId]
        if (owner && owner !== tableNo) {
          return fail(res, 409, `本机已在 ${owner} 桌，如需换桌请联系工作人员`, { ownerTableNo: owner, conflict: 'other_table' })
        }
        return fail(res, 409, '请刷新页面后重新加入本桌')
      }
      if (store.state.currentTableNo !== tableNo) return fail(res, 409, '当前未轮到本桌')
      const round = currentRound(table)
      // 改价后旧版本投票一律拒绝，返回最新版本与大屏同款数据，前端自动刷新
      if (body.offerVersion != null && Number(body.offerVersion) !== round.offerVersion) {
        const latestView = tableView(store.state, tableNo)
        latestView.myChoice = null
        latestView.myChoiceVersion = null
        return fail(res, 409, '报价已更新，请重新投票', {
          offerVersion: round.offerVersion ?? null,
          data: latestView
        })
      }
      const previous = round.ballots[voterId]?.choice ?? null
      const type = previous ? 'vote_updated' : 'vote_submitted'
      const result = store.commit(
        {
          type,
          tableNo,
          choice: body.choice === 'deal' ? 'deal' : 'no_deal',
          voterId,
          offerVersion: body.offerVersion == null ? null : Number(body.offerVersion)
        },
        { actor: `staff:T${tableNo}`, detail: previous ? '修改本轮投票' : '提交投票' }
      )
      if (!result.ok) {
        return fail(res, 409, result.error, {
          offerVersion: currentRound(table).offerVersion ?? null,
          data: tableView(store.state, tableNo)
        })
      }
      const view = tableView(store.state, tableNo)
      view.myChoice = round.ballots[voterId]?.choice ?? null
      view.myChoiceRound = round.no
      view.myChoiceVersion = round.ballots[voterId]?.version ?? round.offerVersion
      view.myDevice = voterId
      ok(res, { data: view })
      return
    }

    /* ---------------- 银行家 ---------------- */
    if (req.method === 'GET' && p === '/api/banker/state') {
      const s = store.state
      const t = currentTable(s)
      const r = currentRound(t)
      ok(res, {
        serverTime: Date.now(),
        sessionId: s.id,
        sessionName: s.name,
        page: s.page,
        currentTableNo: s.currentTableNo,
        tableCount: s.config.tableCount,
        leaderPool: s.leaderPool,
        leaderPoolInitial: s.leaderPoolInitial,
        aiPerTable: s.config.aiPerTable,
        earlyOpenAfter: s.config.earlyOpenAfter ?? 5,
        firstOfferNeed: firstOfferNeed(s.config),
        offerLimit: s.config.offerLimit ?? 2,
        maxRevisionsPerOffer: s.config.maxRevisionsPerOffer ?? 1,
        aiRevealSec: s.config.aiRevealSec ?? 5,
        aiReturnSec: s.config.aiReturnSec ?? 8,
        quoteSec: s.config.quoteSec ?? 30,
        serverNow: Date.now(),
        table: {
          no: t.no,
          name: t.name,
          stage: t.stage,
          roundNo: t.roundNo,
          openedCount: openedCount(t),
          openTotal: openableTotal(s.config),
          /** v1.2.5：叫停后银行家端立即进入报价状态，员工端同步提示 */
          callStopped: !!t.callStop?.active,
          callStopAt: t.callStop?.at ?? 0,
          callStopDeadlineAt: t.callStop?.deadlineAt ?? 0,
          callStopPaused: !!t.callStop?.active && !!t.callStop?.paused,
          callStopCancelReason: t.callStop?.cancelReason ?? '',
          callStopConsumed: !!t.callStop?.consumed,
          tiers: tierStates(s.config, t),
          tierLeft: tierStates(s.config, t).filter((x) => !x.out).length,
          remainingCount: t.cases.filter((c) => c.status !== 'opened').length,
          remainingAmounts: t.cases
            .filter((c) => c.status !== 'opened')
            .map((c) => c.amount)
            .sort((a, b) => a - b),
          offer: r.offer,
          offerVersion: r.offerVersion,
          offerRevisions: r.offerRevisions ?? 0,
          offerSeq: t.offerSeq ?? 0,
          roundOfferCount: r.offerCount ?? 0,
          offerLimit: s.config.offerLimit ?? 2,
          offerLeft: Math.max(0, (s.config.offerLimit ?? 2) - (r.offerCount ?? 0)),
          maxRevisionsPerOffer: s.config.maxRevisionsPerOffer ?? 1,
          roundStatus: r.status,
          aiUsed: t.aiUsed,
          aiCount: t.aiCount,
          aiOfferVersion: t.aiOfferVersion ?? null,
          /** 银行家 AI 提示只在生成当轮显示；进入下一轮后不再下发过期分析 */
          aiHint:
            t.aiHint && (t.aiHint.roundNo ?? t.roundNo) === t.roundNo ? { ...t.aiHint } : null,
          aiHintCount: t.aiHintCount ?? 0,
          aiHintLeft: Math.max(0, 1 - (t.aiHintCount ?? 0)),
          maxAmount: tableMaxAmount(t, s.config),
          /** 结算结果：银行家端据此展示本桌赚钱/亏钱的循环动画，直到下一桌开始 */
          settle: t.settle ? { ...t.settle } : null
        },
        /** v1.3.0：银行家端不下发任何投票 / 人数 / 票数 / 比例字段 */
        history: t.rounds
          .filter((x) => x.offer != null)
          .map((x) => ({
            offer: x.offer,
            offerVersion: x.offerVersion,
            status: x.status
          }))
      })
      return
    }

    if (req.method === 'POST' && p === '/api/banker/offer') {
      // PRD v3.4：大屏不得代银行家报价
      if (fromScreen(req)) return fail(res, 403, '大屏无权限提交报价，请用银行家手机端')
      const body = await readBody(req)
      const table = tableByNo(body.tableNo ?? store.state.currentTableNo)
      if (!table) return fail(res, 404, '桌号不存在')
      if (table.no !== store.state.currentTableNo) return fail(res, 409, '当前不是本桌挑战')
      if (table.stage === 'settled') return fail(res, 409, '本桌已结算')
      if (!table.initialNo) return fail(res, 409, '尚未选择初始箱')
      const offerYuan = Number(body.offerYuan)
      if (!Number.isFinite(offerYuan) || offerYuan <= 0) return fail(res, 400, '报价必须是大于 0 的整数元')
      if (!Number.isInteger(offerYuan)) return fail(res, 400, '报价必须为整数元')
      if (offerYuan % 10 !== 0) return fail(res, 400, '报价必须是 10 的整数倍（元）')
      const maxYuan = tableMaxAmount(table) / 100
      if (offerYuan > maxYuan) return fail(res, 400, `报价不能超过本桌最高档 ¥${maxYuan}`)
      const round = currentRound(table)
      const result = store.commit(
        {
          type: 'banker_offer_submitted',
          tableNo: table.no,
          roundNo: table.roundNo,
          offer: Math.round(offerYuan * 100),
          offerVersion: body.offerVersion == null ? null : Number(body.offerVersion),
          asRevision: !!body.asRevision
        },
        {
          actor: 'banker',
          detail: `${body.asRevision ? '改价（重开投票）' : '提交报价'} ¥${offerYuan} · 第 ${(table.offerSeq ?? 0) + 1} 次报价`
        }
      )
      if (!result.ok) {
        const latest = currentRound(table)
        return fail(res, 409, result.error, {
          offerVersion: latest.offerVersion ?? null,
          data: tableView(store.state, table.no)
        })
      }
      ok(res, { data: tableView(store.state, table.no) })
      return
    }

    /* 银行家「我要报价」叫停（v1.2.5）：开箱阶段可点；限时内未报出价格会消耗 1 次本轮报价次数
       别名 /api/banker/request-offer 供 QA 验收脚本使用 */
    if (req.method === 'POST' && (p === '/api/banker/call-stop' || p === '/api/banker/request-offer')) {
      if (fromScreen(req)) return fail(res, 403, '大屏无权限叫停，请用银行家手机端')
      const body = await readBody(req)
      const table = tableByNo(body.tableNo ?? store.state.currentTableNo)
      if (!table) return fail(res, 404, '桌号不存在')
      if (table.no !== store.state.currentTableNo) return fail(res, 409, '当前不是本桌挑战')
      const opened = table.cases.filter((c) => c.status === 'opened').length
      const result = store.commit(
        { type: 'call_stop', tableNo: table.no, by: 'banker' },
        { actor: 'banker', detail: `银行家叫停开箱（已开 ${opened} 箱），准备报价` }
      )
      if (!result.ok) return fail(res, 409, result.error)
      ok(res, { data: tableView(store.state, table.no) })
      return
    }

    /* 银行家 AI 提示：每桌 1 次，服务端计数 + 写审计，1 秒后返回建议报价 */
    if (req.method === 'POST' && p === '/api/banker/hint') {
      if (fromScreen(req)) return fail(res, 403, '大屏无权限使用银行家 AI 提示')
      const body = await readBody(req)
      const table = tableByNo(body.tableNo ?? store.state.currentTableNo)
      if (!table) return fail(res, 404, '桌号不存在')
      if (table.no !== store.state.currentTableNo) return fail(res, 409, '当前不是本桌挑战')
      if (table.stage === 'settled') return fail(res, 409, '本桌已结算，AI 提示不可用')
      if (!table.initialNo) return fail(res, 409, '尚未选择初始箱，AI 提示暂不可用')
      if ((table.aiHintCount ?? 0) >= 1) return fail(res, 409, '本桌 AI 提示已用完')
      // 叫停报价限时期间点 AI：立即停止报价倒计时（不等 1 秒 AI 计算结束）
      if (table.stage === 'called' && table.callStop?.active) {
        store.commit(
          { type: 'call_stop_pause', tableNo: table.no, by: 'ai' },
          { actor: 'banker', detail: '使用 AI 提示，停止报价倒计时' }
        )
      }
      const hint = bankerHint(table)
      // AI「思考」1 秒再返回，冷却期间连点由服务端计数挡下
      await new Promise((resolve) => setTimeout(resolve, 1000))
      const result = store.commit(
        { type: 'banker_hint_used', tableNo: table.no, hint },
        {
          actor: 'banker',
          detail: `使用 AI 提示：建议 ¥${Math.round(hint.offer / 100)}（区间 ¥${Math.round(hint.low / 100)}–¥${Math.round(hint.high / 100)}）· 本桌剩余 0 次`
        }
      )
      if (!result.ok) return fail(res, 409, result.error)
      ok(res, {
        hint: {
          offer: hint.offer,
          offerYuan: Math.round(hint.offer / 100),
          low: hint.low,
          high: hint.high,
          lowYuan: Math.round(hint.low / 100),
          highYuan: Math.round(hint.high / 100),
          reason: hint.reason
        },
        left: Math.max(0, 1 - (table.aiHintCount ?? 0))
      })
      return
    }

    /* ---------------- 大屏直接操作（现场鼠标/触摸，后台按钮同样可用） ---------------- */
    if (req.method === 'POST' && p === '/api/screen/action') {
      const body = await readBody(req)
      const action = String(body.action ?? '')
      // 允许动作：开始某桌 / 返回待机选桌 / 选初始箱 / 开箱 / 使用 AI / 成交或不成交 / 决策页返回开箱 / 提前开自己的箱子
      const allowedScreenActions = [
        'start_table',
        'standby',
        'draw_amounts',
        'select',
        'open',
        'open_initial',
        'ai',
        'return_ai',
        'deal',
        'no_deal',
        'return_opening'
      ]
      if (!allowedScreenActions.includes(action)) {
        return fail(res, 403, '大屏只允许开始/切换桌、选箱、开箱、提前开箱、使用 AI、成交决策与返回开箱')
      }
      // 开始游戏与返回待机属于流程导航，不依赖大屏操作模式；其余操作仍需后台开启大屏操作模式
      const navAction = action === 'start_table' || action === 'standby' || action === 'return_ai'
      if (!navAction && !screenControlActive(store.state)) {
        return fail(res, 403, '大屏操作模式已关闭，请在后台重新开启，或用后台按钮操作')
      }
      const table = tableByNo(body.tableNo ?? store.state.currentTableNo)
      if (!table) return fail(res, 404, '桌号不存在')
      if (action !== 'start_table' && action !== 'standby' && table.no !== store.state.currentTableNo) {
        return fail(res, 409, '当前不是本桌挑战')
      }
      // 记录最近操作时间（不写事件、不写审计；大屏操作模式不再自动关闭）
      const touch = () => {
        store.state.screenControlAt = Date.now()
      }

      if (action === 'draw_amounts') {
        const result = store.commit(
          { type: 'table_amounts_drawn', tableNo: table.no },
          { actor: 'screen', detail: `大屏抽取员工 ${table.no} 桌金额档位` }
        )
        if (result.ok) touch()
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (action === 'select') {
        const caseNo = Number(body.caseNo)
        if (!Number.isInteger(caseNo)) return fail(res, 400, '请选择要作为初始箱的箱号')
        const result = store.commit(
          { type: 'initial_case_selected', tableNo: table.no, caseNo },
          { actor: 'screen', detail: `大屏选初始箱 #${caseNo}` }
        )
        if (result.ok) touch()
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (action === 'open') {
        const caseNo = Number(body.caseNo)
        if (!Number.isInteger(caseNo)) return fail(res, 400, '请选择要开的箱子')
        if (!table.initialNo) return fail(res, 409, '尚未选择初始箱')
        if (table.stage === 'called') return fail(res, 409, '银行家已叫停，等待报价，暂不能开箱')
        if (table.stage !== 'opening') {
          return fail(res, 409, '当前阶段不能开箱，请等报价与决策完成')
        }
        const target = table.cases.find((c) => c.no === caseNo)
        if (!target) return fail(res, 404, '箱子不存在')
        if (target.no === table.initialNo) return fail(res, 409, '初始箱不参与本轮开箱')
        const result = store.commit(
          { type: 'case_opened', tableNo: table.no, caseNo: target.no, amount: target.amount },
          { actor: 'screen', detail: `大屏开局 #${target.no}（¥${yuanText(target.amount)}）` }
        )
        if (result.ok) touch()
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (action === 'ai') {
        const result = await runAi(table.no, 'screen')
        if (result.ok) touch()
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (action === 'deal' || action === 'no_deal') {
        if (table.stage !== 'offered') {
          return fail(res, 409, '当前没有待决报价，暂不能选择成交或不成交')
        }
        const label = action === 'deal' ? '成交' : '不成交（继续开箱）'
        const result = store.commit(
          {
            type: 'representative_decision',
            tableNo: table.no,
            decision: action === 'deal' ? 'deal' : 'no_deal'
          },
          { actor: 'screen', detail: `大屏桌代表确认${label}` }
        )
        if (result.ok) touch()
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (action === 'start_table') {
        if (table.stage === 'settled') return fail(res, 409, '本桌已结算，不能重新开始')
        if (table.stage !== 'waiting') return fail(res, 409, '本桌已开始，请在后台重开本桌后再开始')
        const result = store.commit(
          { type: 'table_started', tableNo: table.no },
          { actor: 'screen', detail: `大屏开始员工 ${table.no} 桌` }
        )
        if (result.ok) touch()
        return result.ok ? ok(res, { tableNo: table.no }) : fail(res, 409, result.error)
      }

      if (action === 'standby') {
        if (table.stage !== 'settled') {
          return fail(res, 409, '当前桌尚未结束，不能返回待机选桌')
        }
        const result = store.commit(
          { type: 'show_page', page: 'standby' },
          { actor: 'screen', detail: '大屏返回待机页选择下一桌' }
        )
        if (result.ok) touch()
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (action === 'open_initial') {
        const result = store.commit(
          { type: 'initial_case_opened', tableNo: table.no },
          { actor: 'screen', detail: `大屏提前开启本桌初始箱 #${table.initialNo ?? '—'}，与银行家最后一次报价比较结算` }
        )
        if (result.ok) touch()
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (action === 'return_ai') {
        if (store.state.page !== 'ai') return fail(res, 409, '当前不在 AI 分析页')
        const result = store.commit(
          { type: 'ai_returned', page: store.state.aiReturnTo || 'offer' },
          { actor: 'screen', detail: '大屏点击立即返回报价页' }
        )
        if (result.ok) touch()
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (action === 'return_opening') {
        const s2 = store.state
        if (table.stage !== 'decided' || table.decision !== 'no_deal' || s2.page !== 'decision') {
          return fail(res, 409, '当前不在不成交决策展示页，无需返回开箱')
        }
        const result = store.commit(
          { type: 'round_continue', tableNo: table.no },
          { actor: 'screen', detail: '大屏点击立即返回开箱页' }
        )
        if (result.ok) {
          clearDecisionTimer()
          touch()
        }
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      return fail(res, 400, '不支持的大屏操作')
    }

    if (req.method === 'GET' && p === '/api/inspect/attendance') {
      const s = store.state
      ok(res, {
        serverTime: Date.now(),
        sessionId: s.id,
        currentTableNo: s.currentTableNo,
        tables: s.tables.map((t) => ({
          no: t.no,
          stage: t.stage,
          roundNo: t.roundNo,
          joined: Object.keys(t.devices ?? {}).length,
          voteBase: Object.keys(t.devices ?? {}).length,
          voted: Object.keys(currentRound(t).ballots ?? {}).length,
          roundStatus: currentRound(t).status
        }))
      })
      return
    }

    if (req.method === 'GET' && p === '/api/inspect/devices') {
      const tableNo = Number(url.searchParams.get('t') ?? url.searchParams.get('table') ?? store.state.currentTableNo)
      const table = tableByNo(tableNo)
      if (!table) return fail(res, 404, '桌号不存在')
      const devices = Object.entries(table.devices ?? {}).map(([id, v]) => ({
        deviceId: id,
        firstAt: v.firstAt ?? null,
        lastAt: v.lastAt ?? null
      }))
      ok(res, { tableNo, count: devices.length, devices })
      return
    }

    /* ---------------- 后台 ---------------- */
    if (p.startsWith('/api/admin/')) {
      // PRD v3.4：大屏只允许「选箱 / 开箱 / 使用 AI」，其余写接口对 screen 来源返回 403
      if (fromScreen(req) && req.method !== 'GET') {
        return fail(res, 403, '大屏无权限执行该操作，请用后台按钮')
      }
      const s = store.state

      if (req.method === 'GET' && p === '/api/admin/state') {
        const urls = baseUrls(req)
        ok(res, {
          serverTime: Date.now(),
          session: adminSession(s),
          // 审计只下发展示所需字段：历史事件里的内部配置（如旧 votersPerTable）不再外泄
          audit: store.readAudit(200).map(({ ts, actor, action, tableNo, detail }) => ({
            ts,
            actor,
            action,
            tableNo,
            detail
          })),
          events: store.events.length,
          clients: onlineCount(),
          urls: {
            local: urls.local,
            lan: urls.lan,
            public: urls.public,
            screen: `${urls.public}/`,
            join: `${urls.public}/join`,
            banker: `${urls.public}/banker`,
            admin: `${urls.public}/admin`,
            cards: `${urls.public}/cards`
          },
          cards: s.tables.map((t) => ({
            no: t.no,
            url: `${urls.public}/join?t=${t.no}`
          }))
        })
        return
      }

      if (req.method === 'POST' && p === '/api/admin/session') {
        const body = await readBody(req)
        const toCents = (v) => Math.round(Number(v) * 100)
        const amounts = Array.isArray(body.caseAmountsYuan) && body.caseAmountsYuan.length === 12
          ? body.caseAmountsYuan.map(toCents)
          : null
        if (body.caseAmountsYuan && !amounts) return fail(res, 400, '箱子金额必须是 12 个数字')
        const config = {
          tableCount: Number(body.tableCount ?? 6),
          rounds: Number(body.rounds ?? 9),
          openPerRound: Array.isArray(body.openPerRound) ? body.openPerRound.map(Number) : [3, 1, 1, 1, 1, 1, 1, 1, 1],
          leaderInitialPool: toCents(body.leaderInitialPool ?? 200),
          votersPerTable: Number(body.votersPerTable ?? 10),
          aiPerTable: Number(body.aiPerTable ?? 1),
          earlyOpenAfter: Number(body.earlyOpenAfter ?? 5),
          offerLimit: Number(body.offerLimit ?? 2),
          maxRevisionsPerOffer: Number(body.maxRevisionsPerOffer ?? 1),
          quoteSec: Number(body.quoteSec ?? 30),
          reopenPerVersion: Number(body.reopenPerVersion ?? 1),
          screenIdleMin: Number(body.screenIdleMin ?? 10),
          aiRevealSec: Number(body.aiRevealSec ?? 5),
          aiReturnSec: Number(body.aiReturnSec ?? 8),
          leaderPoolCap: body.leaderPoolCap == null || body.leaderPoolCap === '' ? null : toCents(body.leaderPoolCap),
          amountMode: body.amountMode === 'budget' ? 'budget' : 'fixed',
          totalBudget: Math.max(0, toCents(body.totalBudget ?? 0) || 0),
          caseAmounts: amounts
            ? amounts.map((a) => ({ amount: a }))
            : undefined
        }
        if (config.amountMode === 'budget' && !(config.totalBudget > 0)) {
          return fail(res, 400, '预算动态模式请填写大于 0 的整场总预算')
        }
        const session = store.reset(config, {
          actor: 'admin',
          seed: body.seed != null ? Number(body.seed) : Date.now(),
          name: body.name
        })
        broadcastSnapshot()
        return ok(res, { sessionId: session.id })
      }

      if (req.method === 'POST' && p === '/api/admin/page') {
        const body = await readBody(req)
        const result = store.commit({ type: 'show_page', page: body.page }, { actor: 'admin', detail: `切换大屏页面 ${body.page}` })
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      /* 大屏操作模式开关（PRD v3.4）：默认关闭，10 分钟无操作自动关闭 */
      if (req.method === 'POST' && p === '/api/admin/screen-mode') {
        const body = await readBody(req)
        const enabled = !!body.enabled
        const result = store.commit(
          { type: 'screen_control_set', enabled },
          {
            actor: 'admin',
            detail: enabled
              ? '开启大屏操作模式（仅选箱/开箱/使用 AI，保持开启直到后台手动关闭）'
              : '关闭大屏操作模式'
          }
        )
        if (!result.ok) return fail(res, 409, result.error)
        return ok(res, {
          enabled,
          expiresAt: store.state.screenControlExpiresAt ?? 0,
          idleMin: store.state.config.screenIdleMin ?? 10
        })
      }

      if (req.method === 'POST' && p === '/api/admin/table') {
        const body = await readBody(req)
        const tableNo = Number(body.tableNo)
        if (!tableByNo(tableNo)) return fail(res, 404, '桌号不存在')
        if (body.action === 'start') {
          const result = store.commit({ type: 'table_started', tableNo }, { actor: 'admin', detail: `开始员工 ${tableNo} 桌` })
          return result.ok ? ok(res) : fail(res, 409, result.error)
        }
        const result = store.commit({ type: 'table_changed', tableNo }, { actor: 'admin', detail: `切换到大屏待机 ${tableNo} 桌` })
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/draw-amounts') {
        const body = await readBody(req)
        const tableNo = Number(body.tableNo ?? s.currentTableNo)
        const table = tableByNo(tableNo)
        if (!table) return fail(res, 404, '桌号不存在')
        const result = store.commit(
          { type: 'table_amounts_drawn', tableNo },
          { actor: 'admin', detail: `后台为员工 ${tableNo} 桌抽取金额档位` }
        )
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/initial') {
        const body = await readBody(req)
        const tableNo = Number(body.tableNo ?? s.currentTableNo)
        const result = store.commit(
          { type: 'initial_case_selected', tableNo, caseNo: Number(body.caseNo) },
          { actor: 'admin', detail: `代桌代表选择初始箱 #${body.caseNo}` }
        )
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/open') {
        const body = await readBody(req)
        const tableNo = Number(body.tableNo ?? s.currentTableNo)
        const table = tableByNo(tableNo)
        const target = table?.cases.find((c) => c.no === Number(body.caseNo))
        if (!target) return fail(res, 404, '箱子不存在')
        const result = store.commit(
          { type: 'case_opened', tableNo, caseNo: target.no, amount: target.amount },
          { actor: 'admin', detail: `开局 #${target.no}（¥${yuanText(target.amount)}）` }
        )
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/devices/clear') {
        const body = await readBody(req)
        const tableNo = Number(body.tableNo ?? s.currentTableNo)
        if (!tableByNo(tableNo)) return fail(res, 404, '桌号不存在')
        const result = store.commit(
          { type: 'devices_cleared', tableNo },
          { actor: 'admin', detail: `清空员工 ${tableNo} 桌设备登记（人数重新计）` }
        )
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      /* 后台确认 / 忽略换桌申请；也支持直接指定某台设备转到指定桌 */
      if (req.method === 'POST' && p === '/api/admin/device/move') {
        const body = await readBody(req)
        const deviceId = String(body.deviceId ?? '').slice(0, 64)
        if (!deviceId) return fail(res, 400, '缺少设备标识')
        const pending = store.state.pendingMoves?.[deviceId] ?? null
        const owner = Number(store.state.deviceHome?.[deviceId] ?? 0)
        const fromTableNo = Number(body.fromTableNo ?? pending?.fromTableNo ?? owner)
        const toTableNo = Number(body.toTableNo ?? pending?.toTableNo ?? 0)
        const accept = body.accept !== false
        if (!tableByNo(fromTableNo)) return fail(res, 404, `原桌号不存在（设备当前未加入任何桌）`)
        if (accept && !tableByNo(toTableNo)) return fail(res, 404, '目标桌号不存在')
        const result = store.commit(
          { type: 'device_move_resolved', tableNo: fromTableNo, toTableNo, deviceId, accept, fromTableNo },
          {
            actor: 'admin',
            detail: accept
              ? `确认换桌：员工 ${fromTableNo} 桌 → 员工 ${toTableNo} 桌（设备 ${deviceId.slice(-6)}）`
              : `忽略换桌申请：员工 ${fromTableNo} 桌 → 员工 ${toTableNo} 桌（设备 ${deviceId.slice(-6)}）`
          }
        )
        if (!result.ok) return fail(res, 409, result.error)
        broadcastSnapshot()
        return ok(res)
      }

      if (req.method === 'POST' && p === '/api/admin/early-open') {        const body = await readBody(req)
        const tableNo = Number(body.tableNo ?? s.currentTableNo)
        const table = tableByNo(tableNo)
        if (!table) return fail(res, 404, '桌号不存在')
        const opened = table.cases.filter((c) => c.status === 'opened').length
        const abandon = table.stage === 'offered' || table.stage === 'called' ? '，放弃待决报价' : ''
        const result = store.commit(
          { type: 'initial_case_opened', tableNo },
          {
            actor: 'admin',
            detail: `提前开启本桌初始箱 #${table.initialNo ?? '—'}（累计已开 ${opened} 箱）${abandon}，按箱内金额直接结算`
          }
        )
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      /* 后台撤销银行家叫停（v1.2.5）：恢复开箱，撤销动作写审计
         别名 /api/admin/cancel-pause 供 QA 验收脚本使用 */
      if (
        req.method === 'POST' &&
        (p === '/api/admin/call-stop/cancel' || p === '/api/admin/cancel-pause')
      ) {
        const body = await readBody(req)
        const tableNo = Number(body.tableNo ?? s.currentTableNo)
        const table = tableByNo(tableNo)
        if (!table) return fail(res, 404, '桌号不存在')
        const result = store.commit(
          { type: 'call_stop_cancel', tableNo },
          { actor: 'admin', detail: '撤销银行家叫停，恢复员工开箱' }
        )
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/round/next') {
        const body = await readBody(req)
        const tableNo = Number(body.tableNo ?? s.currentTableNo)
        const table = tableByNo(tableNo)
        if (!table) return fail(res, 404, '桌号不存在')
        const result = store.commit(
          { type: 'round_continue', tableNo },
          { actor: 'admin', detail: '继续开箱（直接开下一箱）' }
        )
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/ai') {
        const body = await readBody(req)
        const result = await runAi(Number(body.tableNo ?? s.currentTableNo), 'admin')
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/ai/return') {
        // 手动立即返回主大屏：取消自动返回计时
        const result = store.commit(
          { type: 'ai_returned', page: store.state.aiReturnTo || 'offer' },
          { actor: 'admin', detail: 'AI 展示手动返回主大屏（取消自动计时）' }
        )
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/decision') {
        const body = await readBody(req)
        const tableNo = Number(body.tableNo ?? s.currentTableNo)
        const result = store.commit(
          { type: 'representative_decision', tableNo, decision: body.decision === 'no_deal' ? 'no_deal' : 'deal' },
          { actor: 'admin', detail: `代桌代表确认 ${body.decision === 'no_deal' ? '继续开箱' : '成交'}` }
        )
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/settle') {
        const body = await readBody(req)
        const tableNo = Number(body.tableNo ?? s.currentTableNo)
        const table = tableByNo(tableNo)
        if (!table) return fail(res, 404, '桌号不存在')
        if (!table.decision) return fail(res, 409, '请先确认桌代表决策')
        const offer = lastOffer(table) ?? 0
        const initial = table.cases.find((c) => c.no === table.initialNo)
        const caseAmount = initial?.amount ?? 0
        const calc = settle(table.decision, offer, caseAmount, s.leaderPool, s.config.leaderPoolCap, {
          // 不成交时与「提前开箱 / 11 箱自动终局」同一口径：最后报价高于初始箱的差额补充奖金池
          forfeit: table.decision !== 'deal' && offer > 0
        })
        const payload = {
          decision: table.decision,
          bankerOffer: offer,
          initialNo: table.initialNo ?? 0,
          caseAmount,
          poolBefore: s.leaderPool,
          ...calc
        }
        const result = store.commit({ type: 'settlement_completed', tableNo, settle: payload }, { actor: 'admin', detail: `结算员工 ${tableNo} 桌` })
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/vote/manual') {
        const body = await readBody(req)
        const tableNo = Number(body.tableNo ?? s.currentTableNo)
        const choice = body.choice === 'deal' ? 'deal' : 'no_deal'
        const result = store.commit(
          {
            type: 'vote_submitted',
            tableNo,
            choice,
            voterId: `manual-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
          },
          { actor: 'admin', detail: `人工录入投票：${choice === 'deal' ? '成交' : '继续开箱'}` }
        )
        return result.ok ? ok(res, { data: tableView(store.state, tableNo) }) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/vote/lock') {
        const body = await readBody(req)
        const result = store.commit(
          { type: 'vote_lock', tableNo: Number(body.tableNo ?? s.currentTableNo) },
          { actor: 'admin', detail: '手动锁定本次投票' }
        )
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/vote/reopen') {
        const body = await readBody(req)
        const tableNo = Number(body.tableNo ?? s.currentTableNo)
        const result = store.commit(
          { type: 'vote_reopen', tableNo },
          { actor: 'admin', detail: '按当前报价重新开放本次投票（旧票作废、比例清零）' }
        )
        if (!result.ok) return fail(res, 409, result.error)
        const r = currentRound(tableByNo(tableNo))
        return ok(res, { reopenLeft: Math.max(0, (s.config.reopenPerVersion ?? 1) - (r.reopenCount ?? 0)) })
      }

      if (req.method === 'POST' && p === '/api/admin/vote/clear') {
        const body = await readBody(req)
        const result = store.commit(
          { type: 'vote_clear', tableNo: Number(body.tableNo ?? s.currentTableNo) },
          { actor: 'admin', detail: '异常处理：清空本次投票' }
        )
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/table/reset') {
        const body = await readBody(req)
        const result = store.commit(
          { type: 'table_reset', tableNo: Number(body.tableNo ?? s.currentTableNo) },
          { actor: 'admin', detail: '异常处理：重开本桌' }
        )
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/offer') {
        const body = await readBody(req)
        const tableNo = Number(body.tableNo ?? s.currentTableNo)
        const table = tableByNo(tableNo)
        if (!table) return fail(res, 404, '桌号不存在')
        const offerYuan = Number(body.offerYuan)
        if (!Number.isInteger(offerYuan) || offerYuan <= 0) return fail(res, 400, '报价必须是正整数元')
        if (offerYuan % 10 !== 0) return fail(res, 400, '报价必须是 10 的整数倍（元）')
        const maxYuan = tableMaxAmount(table) / 100
        if (offerYuan > maxYuan) return fail(res, 400, `报价不能超过本桌最高档 ¥${maxYuan}`)
        const result = store.commit(
          {
            type: 'banker_offer_submitted',
            tableNo,
            roundNo: table.roundNo,
            offer: offerYuan * 100,
            offerVersion: body.offerVersion == null ? null : Number(body.offerVersion),
            asRevision: !!body.asRevision
          },
          {
            actor: 'admin',
            detail: `${body.asRevision ? '人工改价（重开投票）' : '人工报价'} ¥${offerYuan} · 第 ${(table.offerSeq ?? 0) + 1} 次报价`
          }
        )
        if (!result.ok) {
          return fail(res, 409, result.error, {
            offerVersion: currentRound(table).offerVersion ?? null,
            data: tableView(store.state, tableNo)
          })
        }
        return ok(res, { offerVersion: currentRound(table).offerVersion })
      }

      if (req.method === 'POST' && p === '/api/admin/pool') {
        const body = await readBody(req)
        const value = Math.round(Number(body.leaderPoolYuan) * 100)
        if (!Number.isFinite(value) || value < 0) return fail(res, 400, '奖金池必须是非负整数元')
        const result = store.commit({ type: 'manual_pool', leaderPool: value }, { actor: 'admin', detail: `人工修正奖金池为 ¥${body.leaderPoolYuan}` })
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/undo') {
        const result = store.undo('admin')
        return result.ok ? ok(res) : fail(res, 409, result.error)
      }

      if (req.method === 'POST' && p === '/api/admin/next-table') {
        const body = await readBody(req)
        const current = tableByNo(body.tableNo ?? s.currentTableNo)
        // 只挑「待开始」的桌：已开始但没打完的桌若被选中，commit 会失败，
        // 过去会吞掉失败照常返回 ok，导致提示切换成功但实际只是当前桌被改走
        const next = s.tables.find((t) => t.no !== current?.no && t.stage === 'waiting')
        if (!next) {
          const unfinished = s.tables.filter((t) => t.no !== current?.no && t.stage !== 'settled')
          if (unfinished.length) {
            return fail(
              res,
              409,
              `员工 ${unfinished.map((t) => t.no).join('、')} 桌已开始但未结算，请先打完或「重开本桌」`
            )
          }
          store.commit({ type: 'show_page', page: 'board' }, { actor: 'admin', detail: '全部桌已结算，切换总榜' })
          return ok(res, { done: true })
        }
        const result = store.commit(
          { type: 'table_started', tableNo: next.no },
          { actor: 'admin', detail: `进入员工 ${next.no} 桌` }
        )
        if (!result.ok) return fail(res, 409, result.error ?? '切换下一桌失败')
        return ok(res, { tableNo: next.no })
      }

      if (req.method === 'GET' && p === '/api/admin/export') {
        const kind = url.searchParams.get('kind') ?? 'settlement'
        const map = {
          settlement: ['结算表', exportSettlement()],
          votes: ['投票明细', exportVotes()],
          audit: ['操作日志', exportAudit()],
          signoff: ['领奖签收表', exportSignoff()]
        }
        const hit = map[kind]
        if (!hit) return fail(res, 404, '未知导出类型')
        store.audit({ actor: 'admin', action: 'export', detail: `导出${hit[0]}` })
        const filename = `${hit[0]}-${store.state.id}.csv`
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
          'Cache-Control': 'no-store'
        })
        res.end(hit[1])
        return
      }

      return fail(res, 404, '接口不存在')
    }

    /* ---------------- SSE ---------------- */
    if (req.method === 'GET' && p === '/events') {
      const roleRaw = url.searchParams.get('role')
      const role = roleRaw === 'staff' ? 'staff' : roleRaw === 'admin' ? 'admin' : roleRaw === 'banker' ? 'banker' : 'screen'
      const tableNo = Number(url.searchParams.get('table') ?? 0)
      if (role === 'staff' && !tableByNo(tableNo)) return fail(res, 404, '桌号不存在')
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      })
      res.write('retry: 1500\n\n')
      const client = { res, role, tableNo }
      sseClients.add(client)
      const initial =
        role === 'staff' ? staffPayload(tableNo) : role === 'banker' ? bankerSignal() : screenSnapshot()
      res.write(`data: ${JSON.stringify({ ...initial, serverTime: Date.now() })}\n\n`)
      // 每 15 秒发一条可见的 pong 数据，手机端据此判断连接是否还活着
      const ping = setInterval(() => {
        try {
          res.write(`data: ${JSON.stringify({ type: 'pong', serverTime: Date.now() })}\n\n`)
        } catch {
          /* 连接已断开，交给 close 事件清理 */
        }
      }, 15_000)
      req.on('close', () => {
        clearInterval(ping)
        sseClients.delete(client)
      })
      return
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not Found')
  } catch (err) {
    console.error('[http]', req.method, p, err)
    fail(res, 500, err.message ?? '服务器内部错误')
  }
})

/* -------------------------------- WebSocket ------------------------------- */

const wss = new WebSocketServer({ noServer: true })

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, `http://${req.headers.host ?? 'local'}`)
  if (url.pathname !== '/ws') {
    socket.destroy()
    return
  }
  const roleRaw = url.searchParams.get('role')
  const role = roleRaw === 'staff' ? 'staff' : roleRaw === 'admin' ? 'admin' : roleRaw === 'banker' ? 'banker' : 'screen'
  const tableNo = Number(url.searchParams.get('table') ?? 0)
  if (role === 'staff' && !tableByNo(tableNo)) {
    socket.destroy()
    return
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const client = { ws, role, tableNo }
    ws.isAlive = true
    wsClients.add(client)
    if (role === 'staff') send(ws, staffPayload(tableNo))
    else if (role === 'banker') send(ws, bankerSignal())
    else send(ws, screenSnapshot())
    ws.on('pong', () => {
      ws.isAlive = true
    })
    ws.on('message', (raw) => {
      ws.isAlive = true
      let msg = null
      try {
        msg = JSON.parse(String(raw))
      } catch {
        return
      }
      if (msg?.type === 'sync') {
        send(
          ws,
          role === 'staff' ? staffPayload(client.tableNo) : role === 'banker' ? bankerSignal() : screenSnapshot()
        )
      } else if (msg?.type === 'ping') {
        send(ws, { type: 'pong' })
      }
    })
    ws.on('close', () => wsClients.delete(client))
    ws.on('error', () => wsClients.delete(client))
  })
})

/** WebSocket 心跳：手机切网/锁屏后留下的半开连接会被及时清理，客户端随后自动重连拿快照 */
setInterval(() => {
  wsClients.forEach((client) => {
    const ws = client.ws
    if (!ws || ws.isAlive === false) {
      wsClients.delete(client)
      try {
        ws?.terminate()
      } catch {
        /* ignore */
      }
      return
    }
    ws.isAlive = false
    try {
      ws.ping()
    } catch {
      wsClients.delete(client)
      try {
        ws.terminate()
      } catch {
        /* ignore */
      }
    }
  })
}, 15_000)

/* -------------------------------- 定时校正 -------------------------------- */

/** 银行家报价限时：点「我要报价」后超过 quoteSec（默认 30 秒）未提交，自动恢复开箱 */
setInterval(() => {
  const s = store.state
  if (!s || !Array.isArray(s.tables)) return
  const now = Date.now()
  for (const t of s.tables) {
    if (t.stage === 'called' && t.callStop?.active && t.callStop.deadlineAt && now >= t.callStop.deadlineAt) {
      const sec = s.config?.quoteSec ?? 30
      store.commit(
        { type: 'call_stop_cancel', tableNo: t.no, reason: 'timeout' },
        { actor: 'auto', detail: `银行家 ${sec} 秒内未报出价格，自动恢复开箱并消耗 1 次本轮报价次数` }
      )
    }
  }
}, 400)

setInterval(() => {
  wsClients.forEach((client) => {
    if (client.role === 'staff') send(client.ws, staffPayload(client.tableNo))
    else if (client.role === 'banker') send(client.ws, bankerSignal())
    else send(client.ws, screenSnapshot())
  })
}, 30_000)

/* --------------------------------- 启动 ---------------------------------- */

const lanIp = Object.values(os.networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => i.address)[0]

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error('')
    console.error(`[启动失败] 端口 ${PORT} 已被占用。`)
    const hint = portOwnerHint(PORT)
    if (hint) console.error(`  ${hint}`)
    console.error('  请先关闭占用该端口的旧服务进程，再重新启动。本服务不会复用旧进程。')
    console.error('  如确需换端口：Windows 执行 set PORT=8788；Linux/macOS 执行 PORT=8788 node server/index.mjs')
    console.error('')
    process.exit(1)
  }
  console.error('[启动失败]', err)
  process.exit(1)
})

/** 进程退出前把待写入场次立即落盘，避免重启瞬间丢最后一步操作 */
let shuttingDown = false
function gracefulShutdown() {
  if (shuttingDown) return
  shuttingDown = true
  try {
    store.persistNow()
  } catch (err) {
    console.error('[退出] 场次落盘失败：', err.message)
  }
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 600).unref()
}
process.once('SIGTERM', gracefulShutdown)
process.once('SIGINT', gracefulShutdown)

server.listen(PORT, '0.0.0.0', () => {
  // 重启时若仍停在 AI 页，按持久化的 aiReturnAt 恢复自动返回计时
  scheduleAiReturn()
  // 重启时若仍停在决策页，按持久化的 decisionReturnAt 恢复自动结算/自动返回
  restoreDecisionTimer()
  const local = `http://localhost:${PORT}`
  const lanHost = process.env.LAN_HOST || (lanIp ? `${lanIp}:${PORT}` : `localhost:${PORT}`)
  const lan = `http://${lanHost}`
  let publicUrl = String(process.env.PUBLIC_BASE_URL ?? '').trim().replace(/\/+$/, '')
  if (!publicUrl) {
    try {
      const file = path.join(DATA, 'public-base.txt')
      if (fs.existsSync(file)) publicUrl = fs.readFileSync(file, 'utf8').trim().replace(/\/+$/, '')
    } catch {
      publicUrl = ''
    }
  }
  console.log('')
  console.log('  《一掷千金》现场服务已启动')
  console.log('  ─────────────────────────────────────────────')
  console.log(`  大屏        ${lan}/`)
  console.log(`  员工投票    ${lan}/join?t=1`)
  console.log(`  银行家      ${lan}/banker`)
  console.log(`  后台控制    ${lan}/admin`)
  console.log(`  桌卡打印    ${lan}/cards`)
  console.log('  ─────────────────────────────────────────────')
  console.log(`  本机        ${local}`)
  if (publicUrl) console.log(`  公网入口    ${publicUrl}（桌卡二维码使用该地址）`)
  else console.log('  公网入口    未配置（PUBLIC_BASE_URL 或公网隧道脚本，详见部署文档）')
  console.log(`  场次        ${store.state.id}（${store.state.config.tableCount} 桌 · 每桌 ${openableTotal(store.state.config)} 箱）`)
  console.log(`  版本        v${buildInfo().version} · ${buildInfo().buildTime || '未知构建时间'}`)
  console.log(`  运行目录    ${ROOT}`)
  console.log(`  启动目录    ${process.cwd()}`)
  console.log(`  进程        PID ${process.pid} · Node ${process.version}`)
  console.log(`  数据        ${DATA}${restored.restored ? '（已恢复上次场次）' : '（新场次）'}`)
  console.log('')
})
