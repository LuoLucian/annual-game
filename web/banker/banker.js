/**
 * 银行家端 · A 稿（宫墙朱金）v1.3.0
 * 只展示：阶段与是否轮到报价、剩余金额 12 档、AI 提示、报价与改价。
 * 不展示、也不接收任何投票人数 / 票数 / 比例字段。
 */
import { api, createRealtime, fmtYuan, signed, startVersionWatch } from '/common/live.js'
import { play as sfxPlay } from '/common/sfx.js'

const $ = (id) => document.getElementById(id)
const appEl = $('app')
const toastEl = $('toast')

let S = null
let state = 'waiting'
let editing = false
let submitting = false
let draft = null
let hintLoading = false
let timer = null
let toastTimer = null
let quoteDeadlineAt = 0 // 本地毫秒时间戳：本轮叫停后的报价截止时刻
let quoteSec = 30
let replaceOnNext = false // 改价时首次按数字键直接替换旧金额，而不是追加
let lastStage = ''
let clockExpiredNotified = false

function flash(msg, isError = false, ms = 2200) {
  if (isError) sfxPlay('warn')
  toastEl.textContent = msg
  toastEl.classList.toggle('err', isError)
  toastEl.classList.add('on')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => toastEl.classList.remove('on'), ms)
}

function setConn(on) {
  $('conn').classList.toggle('off', !on)
  $('conn').title = on ? '实时连接' : '同步中'
}

async function load() {
  try {
    S = await api('/api/banker/state')
    syncQuoteDeadline()
    // 每次进入叫停报价阶段，报价输入初始化为 0，方便直接重新输入
    if (S.table.stage === 'called' && lastStage !== 'called') {
      draft = 0
      editing = false
      replaceOnNext = false
    }
    // 叫停后超时/被取消，服务端会自动恢复开箱，这里给银行家明确提示
    if (lastStage === 'called' && S.table.stage === 'opening' && !S.table.callStopped) {
      if (S.table.callStopCancelReason === 'timeout') {
        const left = S.table.offerLeft ?? 0
        flash(
          left > 0
            ? `报价超时，已消耗 1 次本轮报价次数（本轮剩 ${left} 次），可重新叫停报价`
            : '报价超时，已消耗 1 次本轮报价次数，本轮次数已用完，开下一个箱子后可再报价',
          true,
          3600
        )
      } else {
        flash('叫停已取消，已恢复开箱，可重新叫停报价', true, 3000)
      }
    }
    lastStage = S.table.stage
    render()
  } catch {
    setConn(false)
  }
}
function scheduleLoad() {
  clearTimeout(timer)
  timer = setTimeout(load, 300)
}

/* ------------------------------- 状态机 ------------------------------- */

/** 银行家最早可叫停/报价前必须开满的箱数（默认前 3 箱） */
function firstNeed() {
  return S?.firstOfferNeed ?? 3
}

function computeState(t) {
  if (t.stage === 'settled' || t.stage === 'decided') return 'waiting'
  if (t.stage === 'offered') {
    // 报价待决期间（含投票已锁定、桌代表尚未决策）允许银行家改价 1 次
    if (editing && canRevise(t)) return 'open'
    return 'submitted'
  }
  if (t.stage === 'called') return t.offerLeft > 0 ? 'open' : 'waiting'
  if (t.stage === 'opening') {
    if ((t.openedCount ?? 0) < firstNeed()) return 'waiting'
    return t.offerLeft > 0 ? 'open' : 'waiting'
  }
  return 'waiting'
}

/** 叫停报价期间使用 AI 提示后，服务端会停止报价倒计时（不再超时） */
function quotePaused() {
  const t = S?.table
  if (!t || t.stage !== 'called') return false
  return !!t.callStopPaused || hintLoading
}

function quoteRemainMs() {
  const t = S?.table
  if (!t || t.stage !== 'called' || quotePaused() || !quoteDeadlineAt) return 0
  return Math.max(0, quoteDeadlineAt - Date.now())
}

/** 用服务端截止时间换算本地截止时刻，避免手机时钟偏差 */
function syncQuoteDeadline() {
  const t = S?.table
  if (!t || t.stage !== 'called' || t.callStopPaused || !t.callStopDeadlineAt) {
    quoteDeadlineAt = 0
    clockExpiredNotified = false
    return
  }
  quoteSec = Number(S.quoteSec ?? 30) || 30
  const nowServer = Number(S.serverNow ?? Date.now())
  quoteDeadlineAt = Date.now() + Math.max(0, Number(t.callStopDeadlineAt) - nowServer)
  clockExpiredNotified = false
}

function canRevise(t) {
  const max = t.maxRevisionsPerOffer ?? 1
  return max > 0 && (t.offerRevisions ?? 0) < max
}

function maxYuan() {
  return Math.max(1, Math.round((S?.table.maxAmount ?? 300000) / 100))
}
function clampYuan(v) {
  const n = Math.round(Number(v) || 0)
  return Math.min(maxYuan(), Math.max(0, Math.round(n / 10) * 10))
}
function stageCalled(t) {
  return t.stage === 'called'
}

function whatFor(t) {
  if (state === 'open') {
    if (stageCalled(t)) {
      if (quotePaused()) {
        return {
          badge: '计时已停',
          turn: hintLoading ? 'AI 正在计算，报价倒计时已停止…' : '已使用 AI 提示，倒计时已停止，请参考区间后报价'
        }
      }
      if (quoteRemainMs() <= 0) return { badge: '已超时', turn: '报价超时，正在恢复开箱…' }
      return { badge: '报价中', turn: `已叫停开箱，请在 ${quoteSec} 秒内报出价格` }
    }
    if (editing) return { badge: '可改价', turn: `修改本次报价（最多可改 ${t.maxRevisionsPerOffer ?? 1} 次）` }
    return { badge: '待报价', turn: '轮到你报价' }
  }
  if (state === 'submitted') {
    return {
      badge: '已报价',
      turn: canRevise(t) ? '报价已提交，可修改 1 次报价' : '报价已提交，等待本轮结束'
    }
  }
  if (t.stage === 'settled') return { badge: '已结算', turn: '本桌已结算' }
  if (t.stage === 'decided') return { badge: '已锁定', turn: '桌代表已确认，等待结算' }
  if (t.stage === 'offered') return { badge: '已锁定', turn: '本次报价已锁定' }
  if (t.stage === 'waiting' || t.stage === 'selecting') {
    return { badge: '等待中', turn: `等待员工 ${t.no} 桌开始并选定初始箱` }
  }
  if (t.stage === 'opening' && (t.openedCount ?? 0) < firstNeed()) {
    const need = firstNeed()
    return {
      badge: '开箱中',
      turn: `开满前 ${need} 箱后可叫停报价（已开 ${t.openedCount ?? 0} / ${need}）`
    }
  }
  if ((t.offerLeft ?? 0) <= 0) {
    return { badge: '等待中', turn: `本轮 ${t.offerLimit ?? 2} 次报价已用完，开下一个箱子后可重新报价` }
  }
  return { badge: '开箱中', turn: '银行家可点「我要报价」叫停开箱' }
}

/* --------------------------- 本桌结算盈亏循环动画 --------------------------- */

let settleSig = ''

/** 结算页：按奖金池实际变化量（bankerDelta）判断本桌赚钱/亏钱，循环动画直到下一桌开始 */
function bankerSettleHtml(t) {
  const s = t.settle
  const delta = s.bankerDelta ?? s.poolDelta ?? 0
  const dir = delta > 0 ? 'gain' : delta < 0 ? 'loss' : 'even'
  const early = !!s.earlyOpen
  const autoFinal = !!s.autoFinal
  const isDeal = s.decision === 'deal' && !early && !autoFinal
  const decisionText = isDeal ? '成交' : early ? '提前开箱' : autoFinal ? '11 箱开完 · 自动结算' : '未成交'
  const title = dir === 'gain' ? '本桌赚钱' : dir === 'loss' ? '本桌亏钱' : '本桌持平'
  const verdict = dir === 'gain' ? '奖金池增加' : dir === 'loss' ? '奖金池减少' : '奖金池不变'
  let reason = '本桌未改变银行家奖金池'
  if (s.poolDeltaSource === 'deal_diff') {
    reason = `成交差价：初始箱 ¥${fmtYuan(s.caseAmount)} − ${isDeal ? '成交价' : '报价'} ¥${fmtYuan(s.bankerOffer)}`
  } else if (s.poolDeltaSource === 'forfeited_offer') {
    reason = `最后报价 ¥${fmtYuan(s.bankerOffer)} 高于初始箱 ¥${fmtYuan(s.caseAmount)}，差额计入奖金池`
  }
  const clampNote = s.clamp === 'bottom' ? '（奖金池已触底）' : s.clamp === 'top' ? '（奖金池已封顶）' : ''
  // 缓慢漂浮的柔光粒子（赚钱向上、亏钱向下），替代旧版满屏 ¥ 雨
  const particles = Array.from({ length: 9 }, (_, i) => {
    const left = Math.round((i * 11.3 + (i % 3) * 4.7 + 5) % 90)
    const delay = ((i * 0.53) % 4.2).toFixed(2)
    const dur = (4.6 + (i % 4) * 0.85).toFixed(2)
    const sz = (4 + (i % 3) * 2).toFixed(0)
    return `<i class="bks-p" style="left:${left}%;width:${sz}px;height:${sz}px;animation-delay:-${delay}s;animation-duration:${dur}s"></i>`
  }).join('')
  const arrow =
    dir === 'gain'
      ? '<path d="M5 16l5-5 3.6 3.6L19 9"/><path d="M14 9h5v5"/>'
      : dir === 'loss'
        ? '<path d="M5 8l5 5 3.6-3.6L19 15"/><path d="M14 15h5v-5"/>'
        : '<path d="M6 9.5h12M6 14.5h12"/>'
  const chart =
    dir === 'loss'
      ? { line: 'M0 14 C26 16 40 19 64 22 S106 28 132 37 S176 43 202 50 L240 56', area: 'M0 14 C26 16 40 19 64 22 S106 28 132 37 S176 43 202 50 L240 56 L240 64 L0 64 Z' }
      : dir === 'gain'
        ? { line: 'M0 50 C26 48 40 45 64 42 S106 36 132 27 S176 24 202 15 L240 8', area: 'M0 50 C26 48 40 45 64 42 S106 36 132 27 S176 24 202 15 L240 8 L240 64 L0 64 Z' }
        : { line: 'M0 33 C40 29 80 37 120 32 S200 29 240 32', area: 'M0 33 C40 29 80 37 120 32 S200 29 240 32 L240 64 L0 64 Z' }
  return `
    <div class="bks ${dir}">
      <div class="bks-aurora" aria-hidden="true"></div>
      <div class="bks-particles" aria-hidden="true">${particles}</div>
      <div class="bks-body">
        <p class="bks-kicker">员工 ${String(t.no).padStart(2, '0')} 桌 · 本桌结算</p>
        <div class="bks-emblem" aria-hidden="true">
          <span class="bks-emblem-ring"></span>
          <span class="bks-emblem-core"><svg viewBox="0 0 24 24">${arrow}</svg></span>
        </div>
        <p class="bks-title">${title}</p>
        <div class="bks-delta">${delta === 0 ? '±¥0' : signed(delta)}</div>
        <p class="bks-verdict">${verdict}</p>
        <div class="bks-chart ${dir}" aria-hidden="true">
          <svg viewBox="0 0 240 64" preserveAspectRatio="none">
            <path class="bks-area" d="${chart.area}"/>
            <path class="bks-line" d="${chart.line}" pathLength="100"/>
          </svg>
          <span class="bks-dot"></span>
        </div>
        <p class="bks-pool">奖金池 ¥${fmtYuan(s.poolBefore)} <span>→</span> <b>¥${fmtYuan(s.poolAfter ?? s.poolBefore)}</b></p>
        <ul class="bks-rows">
          <li><span>结算方式</span><b>${decisionText}</b></li>
          <li><span>员工本桌获得</span><b>¥${fmtYuan(s.employeePrize)}</b></li>
          <li><span>银行家报价</span><b>${(s.bankerOffer ?? 0) > 0 ? `¥${fmtYuan(s.bankerOffer)}` : '—'}</b></li>
          <li><span>初始箱金额</span><b>¥${fmtYuan(s.caseAmount)}</b></li>
        </ul>
        <p class="bks-reason">${reason}${clampNote}</p>
        <p class="bks-hint"><i></i>结算动画循环播放 · 下一桌开始自动收起</p>
      </div>
    </div>`
}

function renderBankerSettle(t) {
  const box = $('bankSettle')
  if (!box) return
  const s = t && t.stage === 'settled' ? t.settle : null
  if (!s) {
    box.hidden = true
    if (settleSig) {
      box.innerHTML = ''
      settleSig = ''
    }
    return
  }
  const delta = s.bankerDelta ?? s.poolDelta ?? 0
  const sig = [
    t.no,
    s.settledAt ?? 0,
    delta,
    s.employeePrize ?? 0,
    s.caseAmount ?? 0,
    s.bankerOffer ?? 0,
    s.poolBefore ?? 0,
    s.poolAfter ?? 0,
    s.decision ?? '',
    s.poolDeltaSource ?? ''
  ].join('|')
  if (sig === settleSig && !box.hidden) return
  settleSig = sig
  box.innerHTML = bankerSettleHtml(t)
  box.hidden = false
  const d = s.bankerDelta ?? s.poolDelta ?? 0
  sfxPlay(d > 0 ? 'gain' : d < 0 ? 'loss' : 'even')
}

/* ------------------------------- 渲染 ------------------------------- */

function currentYuan(t) {
  // v1.3.2：显示与提交共用同一取值。draft===null 表示尚未输入；
  // draft===0 表示用户主动清空，不能再回退到 AI 建议值。
  if (draft !== null) return draft
  if (editing || state === 'open') {
    if (t.offer != null) return Math.round(t.offer / 100)
    if (t.aiHint?.offer) return clampYuan(t.aiHint.offer / 100)
    return 0
  }
  return t.offer != null ? Math.round(t.offer / 100) : 0
}

function render() {
  if (!S) return
  const t = S.table
  if (editing && !(t.stage === 'offered' && canRevise(t))) editing = false
  state = computeState(t)
  const called = t.stage === 'called'
  const paused = called && quotePaused()
  const calledExpired = called && !paused && quoteRemainMs() <= 0
  appEl.dataset.state = state === 'open' ? 'open' : state === 'submitted' ? 'submitted' : 'waiting'
  appEl.dataset.called = called ? '1' : '0'
  appEl.dataset.hint = t.aiHint ? '1' : '0'
  appEl.dataset.settled = t.stage === 'settled' && t.settle ? '1' : '0'
  document.body.dataset.state = appEl.dataset.state

  $('tableLine').textContent = `员工 ${String(t.no).padStart(2, '0')} 桌`

  const w = whatFor(t)
  $('badge').textContent = w.badge
  $('turn').textContent = w.turn

  // 12 档：已开置灰划线，未开高亮（只给金额，不给箱号）
  const tiers = (t.tiers ?? []).slice().sort((a, b) => a.amount - b.amount)
  const outCount = tiers.filter((x) => x.out).length
  $('tierCount').textContent = `${outCount} / ${tiers.length} 档已开`
  $('tierGrid').innerHTML = tiers
    .map((x) => `<div class="cell ${x.out ? 'off' : ''}">${fmtYuan(x.amount)}</div>`)
    .join('')

  // 报价数字
  const value = currentYuan(t)
  $('qval').textContent = value > 0 ? fmtYuan(value * 100) : '0'
  $('qtag').textContent = called
    ? paused
      ? 'AI 延时'
      : calledExpired
        ? '已超时'
        : '报价中'
    : state === 'submitted'
      ? '已提交'
      : state === 'open'
        ? editing
          ? '改价'
          : '草稿'
        : '已锁定'

  renderAI(t)
  renderHintOut(t)

  // 键盘仅在 open 可点；叫停报价超过限时后锁定输入，等服务端自动恢复开箱
  $('pad').querySelectorAll('.key').forEach((b) => {
    b.disabled = state !== 'open' || submitting || calledExpired
  })

  // 顶部叫停按钮：开箱阶段用于打断大屏开箱；叫停后隐藏，不占用下方报价区
  const callMode = state === 'open' && t.stage === 'opening' && !stageCalled(t) && !editing
  const callBtn = $('callStopBtn')
  callBtn.hidden = !callMode
  if (callMode) {
    callBtn.disabled = submitting || (t.offerLeft ?? 0) <= 0
    $('callStopMain').textContent = submitting ? '正在叫停…' : '我要报价'
  }

  // 底部提交按钮：仅在叫停后的报价/改价阶段显示
  const submit = $('submit')
  const qfoot = $('qfoot')
  submit.hidden = state !== 'open' || callMode
  qfoot.hidden = state !== 'submitted'
  if (state === 'open' && !callMode) {
    submit.textContent = submitting ? '提交中…' : editing ? '保存报价' : '提交报价'
    submit.disabled = submitting || calledExpired || value <= 0
  }
  if (state === 'submitted') {
    const canMod = canRevise(t)
    const usedRev = t.offerRevisions ?? 0
    $('qstatus').textContent =
      usedRev > 0
        ? '已改价 · 等待本轮结束'
        : canMod
          ? '已提交 · 可修改 1 次报价'
          : '已提交 · 等待本轮结束'
    const mod = $('modify')
    mod.hidden = !canMod
    mod.disabled = !canMod
    const leftRev = Math.max(0, (t.maxRevisionsPerOffer ?? 1) - usedRev)
    mod.innerHTML = `修改报价（剩 ${leftRev} 次）<span>↗</span>`
  }

  renderClock()
  renderBankerSettle(t)
  renderSheet(t)
}

/** 报价倒计时：仅在叫停阶段显示；剩余 ≤5 秒变红提醒，归零后禁用提交 */
function renderClock() {
  const el = $('quoteClock')
  if (!el) return
  const t = S?.table
  const active = !!t && t.stage === 'called'
  el.hidden = !active
  if (!active) {
    el.classList.remove('urgent', 'expired', 'paused')
    clockExpiredNotified = false
    return
  }
  const paused = quotePaused()
  el.classList.toggle('paused', paused)
  el.classList.remove('urgent', 'expired')
  if (paused) {
    $('qcSec').textContent = '暂停'
    $('qcUnit').textContent = ''
    $('qcHint').textContent = hintLoading ? 'AI 计算中 · 倒计时已停止' : `使用 AI · 已停止 ${quoteSec} 秒倒计时`
    $('qcBar').style.width = '100%'
    return
  }
  const ms = quoteRemainMs()
  const sec = Math.max(0, Math.ceil(ms / 1000))
  $('qcSec').textContent = String(sec).padStart(2, '0')
  $('qcUnit').textContent = '秒'
  $('qcHint').textContent = '超时自动恢复开箱'
  const total = Math.max(1, quoteSec * 1000)
  $('qcBar').style.width = `${Math.max(0, Math.min(100, (ms / total) * 100))}%`
  el.classList.toggle('urgent', sec <= 5 && ms > 0)
  el.classList.toggle('expired', ms <= 0)
  if (ms <= 0 && !clockExpiredNotified) {
    clockExpiredNotified = true
    if (state === 'open') render()
  }
}

function renderAI(t) {
  const used = (t.aiHintLeft ?? 0) <= 0
  const locked = state !== 'open'
  const ai = $('ai')
  const hasHint = !!t.aiHint
  ai.hidden = hasHint
  const kind = used ? 'used' : locked ? 'locked' : 'ready'
  ai.dataset.ai = kind
  ai.classList.toggle('is-off', kind !== 'ready')
  ai.disabled = kind !== 'ready' || hintLoading
  $('aiMain').textContent = hintLoading
    ? 'AI 正在计算…'
    : used
      ? 'AI 提示已用完'
      : locked
        ? 'AI 提示已锁定'
        : 'AI 提示 · 本桌 1 次'
  $('aiMeta').textContent = hintLoading ? '正在结合开出概率计算' : used ? '已使用' : locked ? '本轮已锁定' : '仅本机可见'
}

function renderHintOut(t) {
  const hint = t.aiHint
  const box = $('hintOut')
  if (!box) return
  if (!hint) {
    box.hidden = true
    box.innerHTML = ''
    return
  }
  box.hidden = false
  box.title = hint.reason || ''
  box.innerHTML = `
    <div class="air-main">
      <span class="air-k">AI 建议报价</span>
      <b class="air-offer">¥${fmtYuan(hint.offer)}</b>
    </div>
    <div class="air-range">
      <span class="air-k">参考区间</span>
      <b>¥${fmtYuan(hint.low)} – ¥${fmtYuan(hint.high)}</b>
    </div>
    ${hint.reason ? `<p class="air-reason">${hint.reason}</p>` : ''}`
}

function renderSheet(t) {
  const earlyNeed = t.earlyOpenAfter ?? S.earlyOpenAfter ?? 5
  const hint = t.aiHint
  $('sheetRules').innerHTML = `
    <li><b>AI 提示</b>每桌 1 次，结合剩余均值、初始箱开出概率与预估接受率给出建议报价、参考区间和文字理由；叫停计时期间使用 AI 会停止 ${S.quoteSec ?? 30} 秒倒计时，结果仅在本机展示。</li>
    <li>每轮最多报价 <b>${t.offerLimit ?? S.offerLimit ?? 2}</b> 次（本轮已用 ${t.roundOfferCount ?? 0} 次、剩 ${t.offerLeft ?? 0} 次，含改价）；桌代表拒绝成交后未开新箱前不会刷新次数，<b>开下一个箱子后</b>重新获得完整 ${t.offerLimit ?? 2} 次。</li>
    <li>本次报价待决时可改价 <b>${t.maxRevisionsPerOffer ?? 1}</b> 次。</li>
    <li>开满前 <b>${firstNeed()}</b> 箱后可点「我要报价」叫停开箱；叫停后须在 <b>${S.quoteSec ?? 30} 秒</b>内报出价格，超时会自动恢复开箱，并消耗 <b>1 次</b>本轮报价次数。</li>
    <li>每轮共 <b>${t.offerLimit ?? 2}</b> 次报价次数，正式提交或改价各消耗 1 次；提交后在桌代表确认前可修改报价 <b>${t.maxRevisionsPerOffer ?? 1}</b> 次。</li>
    <li>报价须为 10 元整数倍且不超过最高档；桌代表确认后本次报价锁定，不能再改。</li>
    <li>累计开满 <b>${earlyNeed}</b> 箱后，桌代表可提前开箱直接结算。</li>`
  const reco = hint
    ? `<div class="ai-reco"><div class="ar-h">AI 建议报价 <b>¥${fmtYuan(hint.offer)}</b></div><div class="ar-s">参考区间 ¥${fmtYuan(hint.low)} – ¥${fmtYuan(hint.high)}</div>${hint.reason ? `<p>${hint.reason}</p>` : ''}</div>`
    : ''
  const history = (S.history ?? []).slice().reverse()
  $('sheetHistory').innerHTML =
    reco +
    (history.length
      ? history
          .map(
            (h) => `<div class="h-row">
            <span>${h.offerVersion ? `第 ${h.offerVersion} 次报价` : '报价'}</span>
            <b>¥${fmtYuan(h.offer)}</b>
          </div>`
          )
          .join('')
      : '<p class="h-empty">暂无报价记录</p>')
}

/* ------------------------------- 交互 ------------------------------- */

function setDraftFromPad(key) {
  if (!S || state !== 'open') return
  if (key === 'clear') {
    draft = 0
    replaceOnNext = false
  } else {
    if (replaceOnNext) {
      draft = 0
      replaceOnNext = false
    }
    const base = draft === null ? 0 : draft
    const next = `${base > 0 ? base : ''}${key}`.slice(0, 7)
    draft = Math.min(maxYuan(), Number(next) || 0)
  }
  sfxPlay('tick')
  render()
}

$('pad').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-key]')
  if (!btn || btn.disabled) return
  setDraftFromPad(btn.dataset.key)
})

$('submit').addEventListener('click', () => {
  if (!S || submitting) return
  const t = S.table
  if (state !== 'open') return
  if (t.stage === 'called' && !quotePaused() && quoteRemainMs() <= 0) {
    return flash('报价超时，正在恢复开箱，请稍后重新叫停报价', true)
  }
  const callMode = t.stage === 'opening' && !stageCalled(t) && !editing
  if (callMode) {
    if ((t.offerLeft ?? 0) <= 0) return flash('本轮报价次数已用完，开下一个箱子后可重新报价', true)
    return callStop()
  }
  submitOffer()
})

$('modify').addEventListener('click', () => {
  if (!S || state !== 'submitted') return
  if (!canRevise(S.table)) return
  sfxPlay('tap')
  editing = true
  draft = S.table.offer != null ? Math.round(S.table.offer / 100) : 0
  replaceOnNext = true
  render()
})

$('callStopBtn').addEventListener('click', () => {
  if (!S || submitting || state !== 'open') return
  callStop()
})

$('ai').addEventListener('click', () => {
  sfxPlay('tap')
  useHint()
})
$('btnRules').addEventListener('click', () => {
  sfxPlay('tap')
  openSheet(true)
})
$('btnCloseSheet').addEventListener('click', () => openSheet(false))
$('sheetMask').addEventListener('click', () => openSheet(false))

function openSheet(on) {
  $('sheet').classList.toggle('on', on)
  $('sheetMask').classList.toggle('on', on)
}

/* ------------------------------ 叫停 / 报价 ------------------------------ */

let stopLoading = false

async function callStop() {
  if (!S || stopLoading) return
  const t = S.table
  if (t.stage === 'called') return flash('已叫停，请直接填写并提交报价', true)
  if (t.stage !== 'opening') return flash('只有开箱阶段可以叫停', true)
  if ((t.openedCount ?? 0) < firstNeed()) {
    return flash(`需先开满前 ${firstNeed()} 个箱子才能叫停报价（已开 ${t.openedCount ?? 0} 箱）`, true)
  }
  if ((t.offerLeft ?? 0) <= 0) return flash('本轮报价次数已用完，开下一个箱子后可重新报价', true)
  stopLoading = true
  submitting = true
  draft = 0
  editing = false
  replaceOnNext = false
  sfxPlay('call')
  render()
  try {
    await api('/api/banker/request-offer', { tableNo: S.currentTableNo })
    if (navigator.vibrate) navigator.vibrate([15, 30, 15])
    flash(`已叫停开箱，请在 ${S.quoteSec ?? 30} 秒内报出价格`, false, 2600)
    draft = 0
    editing = false
    replaceOnNext = false
    await load()
  } catch (err) {
    flash(err.message || '叫停没成功，请再试一次', true)
    await load()
  } finally {
    stopLoading = false
    submitting = false
    if (S) render()
  }
}

async function submitOffer() {
  if (!S || submitting) return
  const t = S.table
  if (t.stage === 'called' && !quotePaused() && quoteRemainMs() <= 0) {
    return flash('报价超时，正在恢复开箱，请稍后重新叫停报价', true)
  }
  // v1.3.2：与界面显示共用 currentYuan，避免「显示 540、提交为空」
  const v = clampYuan(currentYuan(t))
  if (v <= 0) return flash('请先填写报价金额', true)
  submitting = true
  const wasEditing = editing
  render()
  try {
    const body = { tableNo: S.currentTableNo, offerYuan: v }
    if (state === 'open' && wasEditing) {
      body.offerVersion = t.offerVersion
      body.asRevision = true
    }
    await api('/api/banker/offer', body)
    editing = false
    replaceOnNext = false
    draft = null
    sfxPlay('cash')
    if (navigator.vibrate) navigator.vibrate([20, 40, 20])
    flash(wasEditing ? '已改价，请等待桌代表确认' : '报价已提交，等待桌代表确认')
    await load()
  } catch (err) {
    flash(err.message || '报价提交失败', true)
    await load()
  } finally {
    submitting = false
    if (S) render()
  }
}

/* ------------------------------ AI 提示 ------------------------------ */

async function useHint() {
  if (!S || hintLoading) return
  if ((S.table.aiHintLeft ?? 0) <= 0) return flash('本桌 AI 提示已用完', true)
  if (state !== 'open') return flash('本次报价已锁定，AI 提示暂不可用', true)
  hintLoading = true
  sfxPlay('ai')
  render()
  try {
    const res = await api('/api/banker/hint', { tableNo: S.currentTableNo })
    // v1.3.1：回填使用接口原值，只校验 10 元整数倍与上限，不做二次取整
    const rawYuan = Math.round(Number(res.hint.offer) / 100)
    draft = rawYuan % 10 === 0 && rawYuan <= maxYuan() ? rawYuan : clampYuan(rawYuan)
    replaceOnNext = false
    flash(`AI 建议 ¥${fmtYuan(res.hint.offer)} · 区间 ¥${fmtYuan(res.hint.low)}–¥${fmtYuan(res.hint.high)}`, false, 5000)
    await load()
  } catch (err) {
    flash(err.message || 'AI 提示没拿到，请再试一次', true)
    await load()
  } finally {
    hintLoading = false
    if (S) render()
  }
}

/* ------------------------------- 启动 ------------------------------- */

createRealtime({
  role: 'banker',
  onMessage: () => scheduleLoad(),
  onStatus: (on) => setConn(on)
})

setInterval(() => {
  if (!document.hidden) load()
}, 4000)
setInterval(() => {
  if (!document.hidden) renderClock()
}, 200)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) load()
})

startVersionWatch()
load()
