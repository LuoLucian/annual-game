import { api, createRealtime, esc, fmtYuan, money, pct, signed, startVersionWatch, toast } from '/common/live.js'

/* 桌卡只带桌号（/join?t=3）；场次由服务端自动绑定当前场次，旧卡换场次后可继续用 */
const q = new URLSearchParams(location.search)
const tableNo = Number(q.get('t') ?? q.get('table'))
const sessionParam = q.get('session') || ''

const viewEl = document.getElementById('view')
const hdNoEl = document.getElementById('hdNo')
const hdNameEl = document.getElementById('hdName')
const hdProgEl = document.getElementById('hdProg')
const connEl = document.getElementById('conn')
const offlineEl = document.getElementById('offline')

let view = null
let myChoice = null
let myRound = null
/** 本地已投票对应的报价版本（改价后用于判断旧票作废） */
let myVersion = null
/** 本地已投票对应的重开轮次（后台重开后用于自动解锁） */
let myEpoch = 0
/** 先选后提交，提交立即生效并锁定 */
let picked = null
let pending = false
let fatal = ''
let online = true
let loaded = false
let sessionSeen = ''

/* ------------------------------ 设备身份（deviceId） ------------------------------
 * 同一台手机同一个浏览器里固定一个 deviceId：
 * 退出再进、刷新、关掉浏览器重进都还是同一个人，不重复计数、不换人。
 * 清缓存 / 换手机时，可让工作人员用 ?device=旧设备码 找回原身份。
 */
const DEVICE_KEY = 'dond.device.id'
const LEGACY_KEY = 'dond.voter.id'

function readLS(key) {
  try {
    return localStorage.getItem(key) || ''
  } catch {
    return ''
  }
}
function readCookie(name) {
  const hit = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))
  return hit ? decodeURIComponent(hit[1]) : ''
}
function writeLS(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* 隐私模式等场景忽略 */
  }
}

let deviceId = (q.get('device') || '').trim() || readLS(DEVICE_KEY) || readLS(LEGACY_KEY) || readCookie('dond_device')
if (!deviceId) {
  const rand = crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '')
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
  deviceId = `d-${rand.slice(0, 20)}`
}
writeLS(DEVICE_KEY, deviceId)
writeLS(LEGACY_KEY, deviceId)
// 双保险：localStorage 被清时还能从 cookie 找回同一身份
document.cookie = `dond_device=${encodeURIComponent(deviceId)}; path=/; max-age=31536000; SameSite=Lax`
const voterId = deviceId

const choiceKey = `dond.choice.${tableNo}.${deviceId}`
function loadChoice() {
  try {
    const raw = JSON.parse(localStorage.getItem(choiceKey) || 'null')
    if (raw && raw.round) {
      myChoice = raw.choice
      myRound = raw.round
      myVersion = raw.version ?? null
      myEpoch = raw.epoch ?? 0
    }
  } catch {
    /* ignore */
  }
}
function saveChoice() {
  try {
    if (myChoice && myRound) localStorage.setItem(choiceKey, JSON.stringify({ choice: myChoice, round: myRound, version: myVersion, epoch: myEpoch }))
    else localStorage.removeItem(choiceKey)
  } catch {
    /* ignore */
  }
}
loadChoice()

/* 网络抖动时暂存最后一次投票，恢复后自动补交 */
let pendingVote = null
let flushing = false
const pendingKey = `dond.pending.${tableNo}.${deviceId}`
try {
  const raw = JSON.parse(localStorage.getItem(pendingKey) || 'null')
  if (raw && raw.choice && raw.round) pendingVote = raw
} catch {
  /* ignore */
}
function savePending() {
  try {
    if (pendingVote) localStorage.setItem(pendingKey, JSON.stringify(pendingVote))
    else localStorage.removeItem(pendingKey)
  } catch {
    /* ignore */
  }
}
async function flushPending() {
  if (!pendingVote || flushing || !view) return
  const t = view.table
  if (pendingVote.round !== t.roundNo || t.roundStatus !== 'open' || t.stage !== 'offered') return
  // 报价已改版：旧版本的待补交投票直接作废
  if (pendingVote.version != null && t.offerVersion != null && pendingVote.version !== t.offerVersion) {
    pendingVote = null
    savePending()
    toast('报价已更新，请重新投票', true)
    render()
    return
  }
  flushing = true
  const choice = pendingVote.choice
  const version = pendingVote.version ?? t.offerVersion ?? null
  try {
    const res = await api('/api/join/vote', { deviceId, tableNo, choice, offerVersion: version })
    pendingVote = null
    savePending()
    myChoice = choice
    myRound = t.roundNo
    myVersion = version
    myEpoch = res.data?.table?.revoteEpoch ?? myEpoch
    saveChoice()
    toast('网络好了，刚才的选择已经替你交上去了')
    apply(res.data)
  } catch (err) {
    if (!err.status || err.status >= 500) {
      // 服务还没恢复（断网或 5xx）：保留本地待补交，下一轮继续试
      return
    }
    pendingVote = null
    savePending()
    toast(err.message || '补交没成功，请重新选一次', true)
    render()
  } finally {
    flushing = false
  }
}

function setConn() {
  connEl.classList.toggle('off', !online)
  connEl.title = online ? '已连上现场' : '正在重连'
  offlineEl.classList.toggle('hidden', online || !loaded)
}

function apply(data) {
  if (!data) return
  if (data.sessionId && sessionSeen && data.sessionId !== sessionSeen) {
    // 换场次（重新开局）：身份不变，只清掉上一场的本轮选择
    myChoice = null
    myRound = null
    pendingVote = null
    saveChoice()
    savePending()
    toast('活动已重新开始，已自动切换到新场次')
  }
  if (data.sessionId) {
    sessionSeen = data.sessionId
    writeLS('dond.session', data.sessionId)
  }
  view = data
  loaded = true
  const version = data.table.offerVersion ?? null
  if (myRound != null && myRound !== data.table.roundNo) {
    myChoice = null
    myRound = null
    myVersion = null
    myEpoch = 0
    saveChoice()
  }
  const epoch = data.table.revoteEpoch ?? 0
  if (myChoice && myRound === data.table.roundNo && epoch !== myEpoch) {
    // 后台「重新开放投票」：重开轮次变了，旧票作废，本机立即解锁（实时广播也能触发）
    myChoice = null
    myRound = null
    myVersion = null
    saveChoice()
    toast('后台已重新开放投票，请重新选择', true)
  } else if (data.myChoice && data.myChoiceRound === data.table.roundNo) {
    myChoice = data.myChoice
    myRound = data.table.roundNo
    myVersion = data.myChoiceVersion ?? version
    myEpoch = epoch
    saveChoice()
  } else if (data.myChoice === null && myChoice && myRound === data.table.roundNo) {
    // 后台「重新开放投票」：服务端已把旧票作废，本机解锁重新选择
    myChoice = null
    myRound = null
    myVersion = null
    saveChoice()
    toast('后台已重新开放投票，请重新选择', true)
  } else if (myRound === data.table.roundNo && myChoice) {
    // 银行家改价后旧票作废：本机已投的版本和服务端最新版本不一致，复位并提示重新投票
    const stale = myVersion != null && version != null && myVersion !== version
    if (stale) {
      myChoice = null
      myRound = null
      myVersion = null
      saveChoice()
      toast('报价已更新，请重新投票', true)
    }
    // 同版本下实时广播不带本机投票字段：保留本地已确认状态，避免刚提交就被解锁
  }
  // 批次或报价版本变化时，清掉未提交的本地选择
  if (picked && (picked.round !== data.table.roundNo || picked.version !== version)) {
    picked = null
  }
  if (myChoice) {
    picked = null
  }
  render()
  flushPending()
}

async function refresh() {
  if (!tableNo) return
  try {
    const res = await api(`/api/join/state?t=${tableNo}&device=${encodeURIComponent(deviceId)}`)
    online = true
    setConn()
    apply(res.data)
  } catch (err) {
    if (err.status === 409) {
      fatal = err.message
      render()
    } else if (err.status === 404) {
      fatal = '这个桌号没找到，请看看桌卡上的数字'
      render()
    }
  }
}

async function vote(choice) {
  if (pending || !view) return
  const round = view.table.roundNo
  const offerVersion = view.table.offerVersion ?? null
  if (view.table.roundStatus !== 'open' || view.table.stage !== 'offered') return
  pending = true
  render()
  try {
    const res = await api('/api/join/vote', { deviceId, tableNo, choice, offerVersion })
    myChoice = choice
    myRound = round
    myVersion = offerVersion
    myEpoch = res.data?.table?.revoteEpoch ?? myEpoch
    picked = null
    saveChoice()
    pendingVote = null
    savePending()
    if (navigator.vibrate) navigator.vibrate(25)
    toast(choice === 'deal' ? '已确认：接受这个价，这次报价内不能再改' : '已确认：不要，继续开箱，这次报价内不能再改')
    apply(res.data)
  } catch (err) {
    if (!err.status || err.status >= 500) {
      // 断网或服务端 5xx：都当作「暂时交不上」，先存本地，恢复后自动补交
      pendingVote = { choice, round, version: offerVersion }
      savePending()
      toast(
        err.status ? '现场服务暂时没响应，先把你的选择记下了，恢复后自动交' : '网络不太稳，先把你的选择记下了，网好了自动交',
        true
      )
    } else if (err.status === 409 && /已确认/.test(err.message || '')) {
      // 同一报价版本已确认过：锁定，需银行家改价或重新开放投票
      if (err.data?.data) apply(err.data.data)
      else await refresh()
      toast(err.message || '已确认，不能修改', true)
    } else if (err.status === 409 && err.data?.offerVersion != null) {
      // 报价已被改价：旧版本票作废，复位并自动刷新到最新报价
      myChoice = null
      myRound = null
      myVersion = null
      picked = null
      saveChoice()
      pendingVote = null
      savePending()
      if (err.data.data) apply(err.data.data)
      else await refresh()
      toast('报价已更新，请重新投票', true)
    } else if (/刷新/.test(err.message || '')) {
      await refresh()
      toast('已重新连上，请再选一次', true)
    } else {
      toast(err.message || '没交上去，请再点一次', true)
    }
  } finally {
    pending = false
    render()
  }
}

/* ---------------------------------- 渲染 ---------------------------------- */

function tiersCard() {
  const tiers = (view?.table?.tiers ?? []).slice().sort((a, b) => a.amount - b.amount)
  if (!tiers.length) return ''
  const alive = tiers.filter((t) => !t.out)
  return `
    <section class="amts">
      <div class="sec-head amts-head">
        <div class="amts-title">
          <span class="eyebrow">剩余金额</span>
          <span class="amts-sub">${alive.length} / ${tiers.length} 档未开出</span>
        </div>
      </div>
      <div class="grid">
        ${tiers
          .map((t) => {
            const cls = t.out ? 'off' : `live${t.amount >= 300000 ? ' top' : t.amount >= 120000 ? ' high' : ''}`
            return `<div class="cell ${cls}">${fmtYuan(t.amount)}</div>`
          })
          .join('')}
      </div>
    </section>`
}

function waitingView(reason, desc) {
  const current = view?.currentTableNo
  const t = view?.table
  return `
    <div class="spacer"></div>
    <section class="hero">
      <svg class="emblem" viewBox="0 0 40 40" fill="none" stroke="currentColor" aria-hidden="true">
        <rect x="1" y="1" width="38" height="38" stroke-width="1"/>
        <rect x="6" y="6" width="28" height="28" stroke-width=".8" opacity=".65"/>
        <path d="M20 6v28M6 20h28" stroke-width=".8" opacity=".5"/>
        <path d="M20 13.5l6.5 6.5-6.5 6.5-6.5-6.5z" stroke-width="1"/>
      </svg>
      <p class="eyebrow">${esc(reason)}</p>
      <p class="offer"><span>${tableNo ? String(tableNo).padStart(2, '0') : '—'}</span><span class="slash">桌</span></p>
      <p class="meta">${desc}</p>
    </section>
    <div class="spacer"></div>
    <section class="vote">
      <div class="sec-head">
        <span class="eyebrow">现在进度</span>
        <span class="badge">${esc(reason)}</span>
      </div>
      <div class="kv"><span>现在轮到</span><b>${current ? `员工 ${current} 桌` : '还没开始'}</b></div>
      ${t ? `<div class="kv"><span>本桌已加入</span><b>${t.joined ?? t.voteBase ?? 0} 人</b></div>` : ''}
    </section>
    <div class="spacer-s"></div>
    ${tiersCard()}`
}

function p2(n) {
  return String(n ?? 0).padStart(2, '0')
}

/** 员工端顶部：只展示本桌选中的初始箱 */
function chestShelf() {
  const t = view?.table
  if (!t || !t.initialNo) return ''
  return `
    <section class="chest-shelf initial-only" aria-label="本桌初始箱">
      <div class="cs-initial">
        <img class="cs-chest" src="/join/assets/chest/chest-a-64.png" alt="初始箱" />
        <div class="cs-info">
          <span class="cs-label">本桌初始箱</span>
          <span class="cs-no">#${p2(t.initialNo)}</span>
        </div>
        <span class="cs-lock">金额保密 · 结算揭晓</span>
      </div>
    </section>`
}

function openingView() {
  const t = view.table
  const done = t.openedCount ?? 0
  const total = t.openTotal ?? 11
  const firstNeed = view.config?.openPerRound?.[0] ?? 3
  const steps = Array.from({ length: total }, (_, i) => `<i class="${i < done ? 'on' : i === done ? 'now' : ''}"></i>`).join('')
  return `
    ${chestShelf()}
    <div class="spacer"></div>
    <section class="hero">
      <p class="eyebrow">正在开箱</p>
      <p class="offer"><span>${done}</span><span class="slash">/ ${total} 箱</span></p>
      <p class="meta"><span>桌上还剩 <b>${t.remainingCount}</b> 个箱子</span><i></i><span>初始宝箱 <b>#${p2(t.initialNo)}</b></span></p>
    </section>
    <div class="spacer"></div>
    <section class="vote">
      <div class="sec-head">
        <span class="eyebrow">现场进度</span>
        <span class="badge">正在开箱</span>
      </div>
      <p class="status-copy">上一箱开完就接着开下一箱；开满前 <b>${firstNeed}</b> 箱后银行家可以叫停报价，叫停后这里会提示准备投票。</p>
      <div class="steps">${steps}</div>
    </section>
    <div class="spacer-s"></div>
    ${tiersCard()}`
}

/** v1.2.5：银行家「我要报价」叫停，开箱暂停、等待报价 */
function calledView() {
  const t = view.table
  const done = t.openedCount ?? 0
  const total = t.openTotal ?? 11
  return `
    ${chestShelf()}
    <div class="spacer"></div>
    <section class="hero">
      <p class="eyebrow">银行家叫停</p>
      <p class="offer"><span>${done}</span><span class="slash">/ ${total} 箱</span></p>
      <p class="meta"><span>开箱已暂停</span><i></i><span>桌上还剩 <b>${t.remainingCount}</b> 个箱子</span></p>
    </section>
    <div class="spacer"></div>
    <section class="vote">
      <div class="sec-head">
        <span class="eyebrow">下一步</span>
        <span class="badge">准备报价</span>
      </div>
      <p class="status-copy"><b>银行家叫停，准备报价。</b>报价一出，这里会自动变成「接受这个价 / 不要，继续开」两个按钮。</p>
    </section>
    <div class="spacer-s"></div>
    ${tiersCard()}`
}

function voteView() {
  const t = view.table
  const total = t.votes.deal + t.votes.noDeal
  const dp = pct(t.votes.deal, total)
  const canVote = t.roundStatus === 'open' && t.stage === 'offered'
  const locked = !!myChoice && myVersion === (t.offerVersion ?? null)
  const pick = picked && picked.round === t.roundNo && picked.version === (t.offerVersion ?? null) ? picked.choice : null
  const active = locked ? myChoice : pick
  const pickLabel = (c) => (c === 'deal' ? '接受这个价' : '不要，继续开')
  const base = t.voteBase ?? t.joined ?? 0
  return `
    ${chestShelf()}
    <div class="spacer"></div>
    <section class="hero">
      <svg class="emblem" viewBox="0 0 40 40" fill="none" stroke="currentColor" aria-hidden="true">
        <rect x="1" y="1" width="38" height="38" stroke-width="1"/>
        <rect x="6" y="6" width="28" height="28" stroke-width=".8" opacity=".65"/>
        <path d="M20 6v28M6 20h28" stroke-width=".8" opacity=".5"/>
        <path d="M20 13.5l6.5 6.5-6.5 6.5-6.5-6.5z" stroke-width="1"/>
      </svg>
      <p class="eyebrow">银行家报价${t.roundOfferCount ? ` · 本轮第 ${t.roundOfferCount} 次` : ''}</p>
      <p class="offer"><span class="cur">¥</span><span>${fmtYuan(t.offer ?? 0)}</span></p>
      <p class="meta"><span>剩余 <b>${t.remainingCount}</b> 箱</span><i></i><span>本桌 <b>${base}</b> 人</span></p>
    </section>
    <div class="spacer"></div>
    <section class="vote">
      <div class="sec-head">
        <span class="eyebrow">全桌投票</span>
        <span class="badge">${locked ? '已确认' : canVote ? '待投票' : '已截止'}</span>
      </div>
      <div class="btns">
        <button class="v deal ${active === 'deal' ? 'sel' : ''}" data-choice="deal" ${canVote && !pending && !locked ? '' : 'disabled'}>
          <span class="k">DEAL</span><span class="z">接受报价</span>
        </button>
        <button class="v ${active === 'no_deal' ? 'sel' : ''}" data-opt="nodeal" data-choice="no_deal" ${canVote && !pending && !locked ? '' : 'disabled'}>
          <span class="k">NO DEAL</span><span class="z">继续开箱</span>
        </button>
      </div>
      <div class="tally">
        <div class="bar"><i style="width:${dp}%"></i></div>
        <span class="tally-t">已投 ${total} / ${base}</span>
      </div>
      <p class="note">${locked ? '已确认，这次报价内不能再改。' : canVote ? '选好后点「提交」立即锁定，这次报价内不能再改。' : '桌代表已经定了，这次报价不能再改。'}</p>
      <p class="result">DEAL <b>${t.votes.deal}</b> 票 · NO DEAL <b>${t.votes.noDeal}</b> 票</p>
      <button class="submit vote-submit" data-submit ${canVote && !pending && pick && !locked ? '' : 'disabled'}>
        ${locked ? '已确认，不能修改' : pick ? `提交：${pickLabel(pick)}` : '先选一个再提交'}
      </button>
    </section>
    <div class="spacer-s"></div>
    ${tiersCard()}`
}

function resultView() {
  const t = view.table
  const s = t.settle
  if (!s) return waitingView('本桌结束了', '正在算最后的金额，稍等一下…')
  const early = !!s.earlyOpen
  const autoFinal = !!s.autoFinal
  const isDeal = s.decision === 'deal' && !early && !autoFinal
  const diff = s.employeeDiff ?? 0
  const lastOffer = s.bankerOffer ?? 0
  const vsLastOffer = !isDeal && lastOffer > 0
  const splitNote = '成交金额归整桌所有，由本桌全体员工共同分配。'
  const vsNote = vsLastOffer
    ? s.caseAmount > lastOffer
      ? `开箱金额比银行家最后一次报价高 ${money(s.caseAmount - lastOffer)}。`
      : s.caseAmount < lastOffer
        ? `开箱金额比银行家最后一次报价低 ${money(lastOffer - s.caseAmount)}，差额计入银行家奖金池。`
        : '开箱金额与银行家最后一次报价持平。'
    : ''
  const note = isDeal
    ? diff > 0
      ? `${splitNote}成交价比初始箱多 ${money(diff)}。`
      : diff < 0
        ? `${splitNote}成交价比初始箱少 ${money(-diff)}。`
        : `${splitNote}成交价与初始箱金额持平。`
    : early
      ? `提前开启自己的初始箱，箱内金额作为本桌奖金，由整桌员工共同分配。${vsNote}`
      : autoFinal
        ? `箱子全部开完自动结束，箱内金额作为本桌奖金，由整桌员工共同分配。${vsNote}`
        : '初始箱金额作为本桌奖金，由整桌员工共同分配。'
  return `
    <div class="spacer"></div>
    <section class="hero emp-result-hero">
      <p class="eyebrow">本桌拿到的奖金</p>
      <p class="offer"><span class="cur">¥</span><span>${fmtYuan(s.employeePrize)}</span></p>
      <p class="meta"><span class="res-tag ${early || autoFinal || s.decision === 'deal' ? '' : 'nodeal'}">${
        early ? '提前开箱' : autoFinal ? '全部开完' : s.decision === 'deal' ? '成交' : '继续开箱'
      }</span><i></i><span>整桌员工共同分配</span></p>
    </section>
    <div class="spacer"></div>
    <section class="vote emp-result-card">
      ${
        isDeal
          ? `<div class="emp-compare">
              <div class="ec-item offer"><span>成交金额</span><b>${money(s.bankerOffer)}</b></div>
              <div class="ec-item case"><span>初始箱金额（未领取）</span><b>${money(s.caseAmount)}</b></div>
            </div>`
          : vsLastOffer
            ? `<div class="emp-compare">
                <div class="ec-item offer"><span>银行家最后一次报价</span><b>${money(lastOffer)}</b></div>
                <div class="ec-item case"><span>初始箱金额</span><b>${money(s.caseAmount)}</b></div>
              </div>`
            : `<div class="emp-compare single"><div class="ec-item case"><span>初始箱金额</span><b>${money(s.caseAmount)}</b></div></div>`
      }
      <p class="status-copy">${note}</p>
    </section>
    <div class="spacer-s"></div>`
}

function manualEntry() {
  let lastSession = sessionParam
  if (!lastSession) {
    try {
      lastSession = localStorage.getItem('dond.session') || ''
    } catch {
      lastSession = ''
    }
  }
  return `<section class="vote">
    <div class="sec-head">
      <span class="eyebrow">手动进入</span>
      <span class="badge">备用</span>
    </div>
    <form id="manualForm">
      <label class="eyebrow" for="manualTable">你们是几号桌</label>
      <input class="input" id="manualTable" inputmode="numeric" placeholder="填桌卡上的数字，比如 3" value="${tableNo || ''}" />
      <label class="eyebrow" for="manualSession" style="display:block;margin-top:8px">活动编号（不用填）</label>
      <input class="input" id="manualSession" autocomplete="off" placeholder="扫码进不来时再用" value="${esc(lastSession)}" />
      <button class="mini-btn gold" type="submit" style="width:100%;margin-top:10px">进入本桌</button>
    </form>
    <p class="note" style="margin-top:8px">一般扫码就能进，这里只是备用。本机识别码 ${esc(deviceId)}</p>
  </section>`
}

/* 结算爆金币特效：按奖金金额分档，金额越大金币越多、爆发越大 */
let fxRaf = 0
let fxKey = ''
function drawCoin(ctx, x, y, size, rot, alpha) {
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(x, y)
  ctx.rotate(rot * 0.22)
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
function playCoinFx(amountCents) {
  const settledAt = view?.table?.settle?.settledAt ?? ''
  const key = `${view?.sessionId ?? ''}:${tableNo}:${settledAt}`
  if (!settledAt || key === fxKey) return
  fxKey = key
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  let canvas = document.getElementById('coinFx')
  if (!canvas) {
    canvas = document.createElement('canvas')
    canvas.id = 'coinFx'
    canvas.setAttribute('aria-hidden', 'true')
    document.body.appendChild(canvas)
  }
  const rect = canvas.getBoundingClientRect()
  const W = Math.max(1, rect.width || Math.min(window.innerWidth, 460))
  const H = Math.max(1, rect.height || window.innerHeight)
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  canvas.width = Math.round(W * dpr)
  canvas.height = Math.round(H * dpr)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

  const yuan = Math.max(0, Math.round((amountCents || 0) / 100))
  let count = 6
  let sparkCount = 3
  let sizeBase = 10
  let power = 1
  if (yuan >= 50) { count = 12; sparkCount = 7; sizeBase = 11 }
  if (yuan >= 100) { count = 18; sparkCount = 11; sizeBase = 12 }
  if (yuan >= 300) { count = 28; sparkCount = 16; sizeBase = 14; power = 1.1 }
  if (yuan >= 500) { count = 40; sparkCount = 22; sizeBase = 15; power = 1.18 }
  if (yuan >= 1000) { count = 56; sparkCount = 30; sizeBase = 17; power = 1.28 }
  if (yuan >= 2000) { count = 76; sparkCount = 40; sizeBase = 19; power = 1.38 }
  if (yuan >= 3000) { count = 98; sparkCount = 52; sizeBase = 21; power = 1.48 }
  if (yuan <= 0) count = 0

  const cx = W / 2
  const cy = H * 0.36
  const coins = []
  const sparks = []
  for (let i = 0; i < count; i++) {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.65
    const sp = (4.8 + Math.random() * 6.6) * power
    coins.push({
      x: cx + (Math.random() - 0.5) * Math.min(150, W * 0.36),
      y: cy + (Math.random() - 0.5) * 22,
      vx: Math.cos(ang) * sp,
      vy: Math.sin(ang) * sp - 1.3,
      g: 0.19 + Math.random() * 0.06,
      size: sizeBase * (0.72 + Math.random() * 0.64),
      rot: Math.random() * 6.28,
      vr: (Math.random() - 0.5) * 0.27,
      delay: Math.random() * 430,
      life: 1500 + Math.random() * 1100,
      born: 0,
      alpha: 1
    })
  }
  for (let i = 0; i < sparkCount; i++) {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.4
    const sp = (2.4 + Math.random() * 4.6) * power
    sparks.push({
      x: cx + (Math.random() - 0.5) * Math.min(180, W * 0.45),
      y: cy + (Math.random() - 0.5) * 30,
      vx: Math.cos(ang) * sp,
      vy: Math.sin(ang) * sp,
      r: 1.4 + Math.random() * 2.2,
      delay: Math.random() * 360,
      life: 700 + Math.random() * 650,
      born: 0,
      color: Math.random() > 0.35 ? '#ffe6a3' : '#fff7e0'
    })
  }
  cancelAnimationFrame(fxRaf)
  const start = performance.now()
  let last = start
  function frame(now) {
    const dtMs = Math.min(46, now - last)
    last = now
    const dt = dtMs / 16.67
    const elapsed = now - start
    ctx.clearRect(0, 0, W, H)
    let alive = false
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
      p.alpha = Math.max(0, Math.min(1, (p.life - active) / 380))
      drawCoin(ctx, p.x, p.y, p.size, p.rot, p.alpha)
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
      ctx.shadowColor = 'rgba(255, 220, 130, 0.9)'
      ctx.shadowBlur = 8
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.r * (0.45 + a * 0.75), 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
    if (alive && elapsed < 4300) {
      fxRaf = requestAnimationFrame(frame)
    } else {
      fxRaf = 0
      ctx.clearRect(0, 0, W, H)
    }
  }
  fxRaf = requestAnimationFrame(frame)
}

/** 点击结算奖金区域可再看一次爆金币 */
function replayCoinFx() {
  const s = view?.table?.settle
  if (!s) return
  fxKey = ''
  playCoinFx(s.employeePrize ?? 0)
}

function render() {
  const t = view?.table
  hdNoEl.textContent = tableNo ? String(tableNo).padStart(2, '0') : '—'
  hdNameEl.textContent = '员工桌'
  hdProgEl.textContent = t ? `已开 ${t.openedCount ?? 0} / ${t.openTotal ?? 11} 箱` : '连接中'
  document.body.dataset.state = 'unvoted'
  document.body.dataset.view = ''

  if (fatal) {
    viewEl.innerHTML = `
      <div class="spacer"></div>
      <section class="hero">
        <p class="eyebrow">无法进入</p>
        <p class="offer"><span>!</span></p>
        <p class="meta">${esc(fatal)}</p>
      </section>
      <div class="spacer"></div>
      ${manualEntry()}
      <div class="spacer-s"></div>`
    return
  }
  if (!tableNo) {
    viewEl.innerHTML = `
      <div class="spacer"></div>
      <section class="hero">
        <p class="eyebrow">请扫桌上的二维码</p>
        <p class="offer"><span>?</span></p>
        <p class="meta">扫完会自动认出你们是哪一桌，不用输任何东西</p>
      </section>
      <div class="spacer"></div>
      ${manualEntry()}
      <div class="spacer-s"></div>`
    return
  }

  if (!view) {
    viewEl.innerHTML = `
      <div class="spacer"></div>
      <section class="hero">
        <p class="eyebrow">正在连现场</p>
        <p class="offer"><span>${String(tableNo).padStart(2, '0')}</span><span class="slash">桌</span></p>
        <p class="meta">马上就好，别关掉页面</p>
      </section>
      <div class="spacer"></div>`
    return
  }

  if (t.stage === 'settled') {
    document.body.dataset.state = 'locked'
    document.body.dataset.view = 'result'
    viewEl.innerHTML = resultView()
    playCoinFx(t.settle?.employeePrize ?? 0)
    return
  }

  if (t.no !== view.currentTableNo) {
    const reason = view.currentTableNo ? `现在轮到员工 ${view.currentTableNo} 桌` : '还没开始'
    viewEl.innerHTML = waitingView('还没轮到你们', `${esc(reason)}。轮到时这页会自动变，不用刷新，也别关掉。`)
    return
  }

  if (t.stage === 'waiting') {
    viewEl.innerHTML = waitingView('马上就到你们', '主持人正在准备这一桌，页面会自动更新。')
    return
  }

  if (t.stage === 'selecting') {
    viewEl.innerHTML = waitingView('桌代表先挑一个箱子', '桌代表在台上说一个箱号，工作人员会帮忙确认。选完就开始开箱。')
    return
  }

  if (t.stage === 'opening') {
    document.body.dataset.view = 'opening'
    viewEl.innerHTML = openingView()
    return
  }

  if (t.stage === 'called') {
    document.body.dataset.view = 'called'
    viewEl.innerHTML = calledView()
    return
  }

  if (t.stage === 'offered' || t.stage === 'decided') {
    const locked = !!myChoice && myVersion === (t.offerVersion ?? null)
    const pick = picked && picked.round === t.roundNo && picked.version === (t.offerVersion ?? null) ? picked.choice : null
    document.body.dataset.state = locked ? 'locked' : pick ? 'voted' : 'unvoted'
    document.body.dataset.view = 'vote'
    viewEl.innerHTML = voteView()
    return
  }

  viewEl.innerHTML = waitingView('稍等一下', '现场正在操作，这里马上会更新。')
}

viewEl.addEventListener('click', (e) => {
  if (e.target.closest('.emp-result-hero')) {
    replayCoinFx()
    return
  }
  if (e.target.closest('[data-submit]')) {
    if (myChoice) return toast('已确认，这次报价内不能再改', true)
    if (!picked) return
    vote(picked.choice)
    return
  }
  const btn = e.target.closest('[data-choice]')
  if (btn) {
    if (pending || !view) return
    if (view.table.roundStatus !== 'open' || view.table.stage !== 'offered') return
    if (myChoice) return toast('已确认，这次报价内不能再改', true)
    picked = { choice: btn.dataset.choice, round: view.table.roundNo, version: view.table.offerVersion ?? null }
    render()
  }
})

viewEl.addEventListener('submit', (e) => {
  if (e.target.id !== 'manualForm') return
  e.preventDefault()
  const n = Number(document.getElementById('manualTable')?.value)
  if (!Number.isInteger(n) || n < 1 || n > 12) return toast('桌号填 1 到 12 之间的数字', true)
  location.href = `/join?t=${n}`
})

/* ------------------------- 底部「本机识别码」入口 -------------------------
 * 换手机 / 清了缓存 / 没投上票时，把识别码给工作人员即可找回本机身份。
 */
const deviceSheet = document.getElementById('deviceSheet')
const deviceCodeEl = document.getElementById('deviceCode')
document.getElementById('deviceEntry')?.addEventListener('click', () => {
  if (deviceCodeEl) deviceCodeEl.textContent = deviceId
  deviceSheet?.classList.remove('hidden')
})
document.getElementById('deviceClose')?.addEventListener('click', () => deviceSheet?.classList.add('hidden'))
deviceSheet?.addEventListener('click', (e) => {
  if (e.target === deviceSheet) deviceSheet.classList.add('hidden')
})
document.getElementById('deviceCopy')?.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(deviceId)
    toast('识别码已复制')
  } catch {
    // 局域网 http 下没有剪贴板权限：选中文本，提示长按复制
    if (deviceCodeEl) {
      const range = document.createRange()
      range.selectNodeContents(deviceCodeEl)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
    }
    toast('请长按上面的识别码复制', true)
  }
})

if (tableNo) {
  refresh()
  createRealtime({
    role: 'staff',
    tableNo,
    onMessage(msg) {
      if (msg.type === 'table_state') apply(msg.state)
    },
    onStatus(on) {
      online = on
      setConn()
      if (on) refresh()
    }
  })
  setInterval(() => {
    if (!online) refresh()
    else flushPending()
  }, 5000)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh()
  })
}

startVersionWatch()
setConn()
render()
