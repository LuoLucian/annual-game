import { api, createRealtime, esc, fmtYuan, money, pct, startVersionWatch, toast } from '/common/live.js'

const $ = (id) => document.getElementById(id)

let S = null
let tab = 'console'
let realtime = null
let refreshTimer = null
let configFilledFor = ''

const STAGE_LABEL = {
  waiting: '等待开始',
  selecting: '选择初始箱',
  opening: '开箱中',
  called: '银行家已叫停',
  offered: '已报价',
  decided: '已确认决策',
  settled: '已结算'
}
const STATUS_LABEL = { pending: '未开放', open: '进行中', archived: '已归档', locked: '已锁定' }

function setConn(on) {
  $('conn').classList.toggle('off', !on)
  $('conn').querySelector('span').textContent = on ? '实时连接' : '同步中'
}

function showApp() {
  $('app').classList.remove('hidden')
}

async function load() {
  try {
    S = await api('/api/admin/state')
    showApp()
    ensureRealtime()
    renderAll()
  } catch (err) {
    toast(err.message || '读取状态失败', true)
  }
}

function scheduleLoad() {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(load, 320)
}

function ensureRealtime() {
  if (realtime) return
  realtime = createRealtime({
    role: 'admin',
    onMessage: () => scheduleLoad(),
    onStatus: setConn
  })
}

function currentTable() {
  return S?.session.tables.find((t) => t.no === S.session.currentTableNo) ?? S?.session.tables[0]
}

function currentRound(t = currentTable()) {
  return t.rounds.find((r) => r.no === t.roundNo) ?? t.rounds[t.rounds.length - 1]
}

/* --------------------------------- 渲染 --------------------------------- */

function renderAll() {
  const s = S.session
  $('sid').textContent = s.id
  $('pool').textContent = money(s.leaderPool)
  $('clients').textContent = String(S.clients ?? 0)
  $('sessionSub').textContent = `${s.name ?? '一掷千金'} · ${s.config.tableCount} 桌 · 每桌 11 箱 · ${S.events} 条事件`

  renderTableList()
  renderLinks()
  renderScreenMode()
  renderConsole()
  renderMovePanel()
  renderTableQr()
  renderConfigSummary()
  if (tab === 'votes') renderVotes()
  if (tab === 'cards') renderCards()
  if (tab === 'log') renderLog()
  if (tab === 'config' && configFilledFor !== s.id) fillConfigForm()
}

function renderTableList() {
  const s = S.session
  // 各桌已扫码人数：服务端 adminSession 的 joined 为准（含换桌后两端变化）
  const total = s.tables.reduce((sum, t) => sum + (t.joined ?? 0), 0)
  const cur = s.tables.find((t) => t.no === s.currentTableNo)
  const sum = $('joinSummary')
  if (sum) {
    sum.innerHTML = `全场 <b>${total}</b> 人 · 当前桌 <b>${cur?.joined ?? 0}</b> 人`
  }
  $('tableList').innerHTML = s.tables
    .map((t) => {
      const cls = t.no === s.currentTableNo ? 'now' : t.stage === 'settled' ? 'done' : ''
      const prize = t.settle ? money(t.settle.employeePrize) : ''
      return `<div class="item ${cls}" data-table="${t.no}">
        <span>员工 ${t.no} 桌</span>
        <span class="jn">已扫码 <b>${t.joined ?? 0}</b> 人</span>
        <span class="st">${STAGE_LABEL[t.stage] ?? t.stage}${prize ? ` · ${prize}` : ''}</span>
      </div>`
    })
    .join('')
}

function renderScreenMode() {
  const sc = S.session.screenControl ?? {}
  const on = !!sc.enabled
  const btn = $('screenModeBtn')
  btn.textContent = on ? '关闭大屏操作模式' : '开启大屏操作模式'
  btn.classList.toggle('gold', on)
  $('screenModeHint').textContent = on
    ? '已开启 · 仅选箱 / 开箱 / AI，均两次点击确认 · 保持开启直到手动关闭'
    : '当前关闭 · 大屏恢复系统光标，所有操作走后台按钮'
}

function renderLinks() {
  const u = S.urls
  $('links').innerHTML = `
    <a href="${esc(u.screen)}" target="_blank" rel="noopener">大屏 · ${esc(u.screen)}</a>
    <a href="${esc(u.join)}?t=${S.session.currentTableNo}" target="_blank" rel="noopener">员工端 · 当前桌</a>
    <a href="${esc(u.banker)}" target="_blank" rel="noopener">银行家端 · ${esc(u.banker)}</a>
    <a href="${esc(u.cards)}" target="_blank" rel="noopener">桌卡打印版</a>
    <span class="muted">场次 ${esc(S.session.id)}</span>`
}

function renderConsole() {
  const t = currentTable()
  if (!t) return
  const r = currentRound(t)
  $('tableTitle').textContent = `员工 ${t.no} 桌`
  $('stagePill').textContent = STAGE_LABEL[t.stage] ?? t.stage
  $('stagePill').className = `pill ${t.stage === 'settled' ? '' : t.stage === 'offered' ? 'live' : ''}`

  const openedTotal = t.openedCount ?? 0
  const openTotal = t.openTotal ?? 11
  const earlyNeed = S.session.config.earlyOpenAfter ?? 5
  const earlyReady = openedTotal >= earlyNeed && (t.stage === 'opening' || t.stage === 'offered' || t.stage === 'called')
  const hints = {
    waiting: '点击下方任意箱子即可代桌代表选择初始箱，或点击「开始本桌」。',
    selecting:
      S.session.config.amountMode === 'budget' && !t.amountsDrawn
        ? '预算动态模式：请先点击下方「抽取本桌金额」（大屏也可点击抽取），再选择初始箱。'
        : '等待桌代表选箱：点击任意箱子作为初始箱。',
    opening: `开箱中：已开 ${openedTotal} / ${openTotal} 箱。上一箱开完即可继续开下一箱；开满前 ${S.session.config.openPerRound?.[0] ?? 3} 箱后银行家可在手机端点「我要报价」叫停。`,
    called: `银行家已叫停（已开 ${openedTotal} / ${openTotal} 箱）：本桌开箱暂停，等待银行家提交报价；可在右侧「撤销叫停」恢复开箱。`,
    offered: r.status === 'open' ? `第 ${r.offerVersion} 次报价投票进行中：员工提交即锁定、不可改票；改价或重开会作废旧票并重新开放投票（本版本重开剩 ${r.reopenLeft ?? 0} 次）。` : '本次报价投票已锁定。',
    decided: `桌代表已确认${t.decision === 'no_deal' ? '继续开箱' : '成交'}，可确认结算。`,
    settled: t.settle?.earlyOpen
      ? `本桌已提前开箱（累计开满 ${earlyNeed} 箱），按箱内金额结算：员工奖金 ${t.settle ? money(t.settle.employeePrize) : '—'}；${
          t.settle?.poolDeltaSource === 'forfeited_offer'
            ? `待决报价作废，按「报价 − 箱内」补入银行家奖金池 ${t.settle ? money(t.settle.forfeitedDelta ?? 0) : '—'}`
            : '银行家奖金池不变'
        }。`
      : t.settle?.autoFinal
        ? `本桌 11 箱已全部开满自动终局，与银行家最后一次报价比较结算：员工奖金 ${t.settle ? money(t.settle.employeePrize) : '—'}。`
        : `本桌已结算：员工奖金 ${t.settle ? money(t.settle.employeePrize) : '—'}。`
  }
  $('tableHint').textContent = hints[t.stage] ?? ''

  $('caseGrid').innerHTML = t.cases
    .map((c) => {
      const cls = c.status === 'initial' ? 'initial' : c.status === 'opened' ? 'opened' : 'sealed'
      const tag = c.status === 'initial' ? '初始箱' : c.status === 'opened' ? '已开' : '未开'
      return `<div class="case-cell ${cls}" data-case="${c.no}" title="箱号 ${c.no} · ${tag}">
        <div class="no">#${String(c.no).padStart(2, '0')}</div>
        <div class="amt">${tag}</div>
      </div>`
    })
    .join('')

  const enabled = {
    start: t.stage === 'waiting',
    drawAmounts:
      S.session.config.amountMode === 'budget' &&
      !t.amountsDrawn &&
      (t.stage === 'selecting' || t.stage === 'waiting'),
    // v1.2.5：叫停后由后台撤销，恢复开箱
    cancelStop: t.stage === 'called',
    earlyOpen: earlyReady && !!t.initialNo,
    clearDevices: true,
    // AI 每桌 1 次，必须存在待决报价；改价不返还也不重算
    ai: t.aiCount < S.session.config.aiPerTable && !!r.offer && r.status === 'open' && t.stage !== 'settled',
    aiReturn: S.session.page === 'ai',
    deal: t.stage === 'offered',
    nodeal: t.stage === 'offered',
    settle: !!t.decision && t.stage !== 'settled',
    nextTable: t.stage === 'settled',
    resetTable: true
  }
  document.querySelectorAll('#actions [data-act]').forEach((btn) => {
    const key = btn.dataset.act
    if (key in enabled) btn.disabled = !enabled[key]
  })

  $('earlyHint').textContent =
    t.stage === 'settled'
      ? t.settle?.earlyOpen
        ? '本桌已提前开箱并按箱内金额结算。'
        : '本桌已结算。'
      : !t.initialNo
        ? '尚未选择初始箱，无法提前开箱。'
        : openedTotal < earlyNeed
          ? `累计已开 ${openedTotal} / ${earlyNeed} 箱，开满 ${earlyNeed} 箱后桌代表可随时开自己的箱结束本桌。`
          : t.stage !== 'opening' && t.stage !== 'offered' && t.stage !== 'called'
            ? `累计已开 ${openedTotal} 箱（已达阈值），但当前不在开箱或报价阶段，暂不可提前开箱。`
            : t.stage === 'offered' || t.stage === 'called'
              ? `累计已开 ${openedTotal} 箱，可提前开自己的箱：开启即视为放弃待决报价，并与银行家最后一次报价比较；最后报价高于箱内时按差额补入银行家奖金池。`
              : `累计已开 ${openedTotal} 箱，可提前开自己的箱：立即揭晓箱内金额，并与银行家最后一次报价比较；最后报价高于箱内时按差额补入银行家奖金池。`

  const total = r.votes.deal + r.votes.noDeal
  const dp = pct(r.votes.deal, total)
  const np = total ? 100 - dp : 0
  const ballots = Object.entries(r.ballots ?? {})
  const manualLocked = r.status !== 'open'
  $('votePanel').innerHTML = `
    <div class="vote-head">
      <span>${STATUS_LABEL[r.status] ?? r.status} · 已投 <b>${ballots.length}</b> / ${t.voteBase ?? 0} 人</span>
      <span class="muted">${r.offer != null ? `第 ${r.offerVersion} 次报价 ${money(r.offer)}` : '本次未报价'}${
        r.supersededCount ? ` · 改价作废旧票 ${r.supersededCount} 张` : ''
      }</span>
    </div>
    <div class="bar"><i class="deal" style="width:${dp}%"></i><i class="nodeal" style="width:${np}%"></i></div>
    <div class="bar-label"><span>成交 ${r.votes.deal} 票 · ${dp}%</span><span>继续开箱 ${r.votes.noDeal} 票 · ${np}%</span></div>
    <div class="ballot-list">
      ${
        ballots.length
          ? ballots
              .map(
                ([id, b]) =>
                  `<span class="ballot ${b.choice === 'deal' ? 'deal' : 'nodeal'}">${esc(String(id).slice(-4))} · ${
                    b.choice === 'deal' ? '成交' : '继续开箱'
                  }</span>`
              )
              .join('')
          : '<span class="muted">本次暂无投票</span>'
      }
    </div>
    <div class="row" style="margin-top:12px">
      <button class="btn sm" data-act="manualDeal" ${manualLocked ? 'disabled' : ''}>人工记 成交 +1</button>
      <button class="btn sm" data-act="manualNoDeal" ${manualLocked ? 'disabled' : ''}>人工记 继续开箱 +1</button>
      <button class="btn sm" data-act="lockVotes" ${r.status === 'open' ? '' : 'disabled'}>锁定投票</button>
    </div>
    <div class="row" style="margin-top:8px">
      <button class="btn sm" data-act="clearVotes" ${r.status === 'open' ? '' : 'disabled'}>清空本次投票</button>
      <button class="btn sm" data-act="reopen" ${r.status === 'locked' && (r.reopenLeft ?? 0) > 0 ? '' : 'disabled'}>重新开放本次投票（剩 ${r.reopenLeft ?? 0} 次）</button>
    </div>`
    + `<p class="muted" style="margin:10px 0 0">投票规则：员工点「提交」立即锁定、不可改票；重开按报价版本计数（每版本 ${S.session.config.reopenPerVersion ?? 1} 次），重开后旧票作废、比例清零。</p>`

  $('rounds').innerHTML =
    (t.rounds
      .map((x) => {
        const votes = x.votes.deal + x.votes.noDeal
        return `<div class="round-row">
          <span class="l">${x.offer != null ? `第 ${x.offerVersion} 次报价` : '未报价'} · ${STATUS_LABEL[x.status] ?? x.status}${
            x.offerRevisions ? ` · 改价 ${x.offerRevisions} 次` : ''
          }</span>
          <span class="r">${x.offer != null ? money(x.offer) : '未报价'}${votes ? ` · ${x.votes.deal}:${x.votes.noDeal}` : ''}</span>
        </div>`
      })
      .join('') || '<p class="muted">暂无报价记录</p>') +
    `<div class="round-row"><span class="l">本轮报价</span><span class="r">第 ${t.roundOfferCount ?? 0} / ${t.offerLimit ?? 2} 次（每轮最多 ${t.offerLimit ?? 2} 次，新轮次重新计数）</span></div>` +
    (r.offer != null
      ? `<button class="btn sm" data-act="confirmOffer" style="margin-top:10px;width:100%">确认报价并同步大屏</button>`
      : '') +
    (t.ai
      ? `<div class="ai-box">
          <div class="ai-head"><span>AI 分析 · 基于第 ${t.ai.offerVersion ?? '—'} 次报价 · 报价 ${t.ai.offer != null ? money(t.ai.offer) : '—'}</span><span>仅大屏展示</span></div>
          <div class="ai-stats">
            <span>P(&gt;B) ${Math.round((t.ai.pAbove ?? 0) * 100)}%</span>
            <span>P(=B) ${Math.round((t.ai.pEqual ?? 0) * 100)}%</span>
            <span>P(&lt;B) ${Math.round((t.ai.pBelow ?? 0) * 100)}%</span>
            <span>倾向 ${t.ai.recommendation === 'deal' ? '成交' : t.ai.recommendation === 'no_deal' ? '继续开箱' : '中性'} · 置信 ${t.ai.confidence ?? '—'}</span>
          </div>
          <div class="ai-reasons">后台仅同步概率与倾向，AI 结论与理由只在大屏展示。</div>
        </div>`
      : '') +
    `<div class="round-row"><span class="l">银行家 AI 提示</span><span class="r">${
      t.aiHint ? `已使用 · 剩余 ${t.aiHintLeft ?? 0} 次` : `未使用 · 剩余 ${t.aiHintLeft ?? 1} 次`
    }</span></div>` +
    (t.aiHint
      ? `<div class="ai-box">
          <div class="ai-head"><span>AI 提示 · 基于第 ${t.aiHint.offerVersion ?? '—'} 次报价 · 建议 ${money(t.aiHint.offer)}</span><span>仅银行家端</span></div>
          <div class="ai-stats">
            <span>建议 ${money(t.aiHint.offer)}</span>
            <span>区间 ${money(t.aiHint.low)} – ${money(t.aiHint.high)}</span>
          </div>
          <div class="ai-reasons">${esc(t.aiHint.reason ?? '')}</div>
        </div>`
      : '')

  $('auditTail').innerHTML =
    S.audit
      .slice(0, 10)
      .map(
        (a) =>
          `<div class="audit-item"><span class="t">${new Date(a.ts).toLocaleTimeString('zh-CN', { hour12: false })}</span><span><span class="a">${esc(
            a.action
          )}</span> ${esc(a.detail || '')}</span></div>`
      )
      .join('') || '<p class="muted">暂无操作</p>'
}

function renderConfigSummary() {
  const c = S.session.config
  const isBudget = c.amountMode === 'budget'
  const settled = (S.session.tables ?? []).filter((t) => t.stage === 'settled')
  const spent = settled.reduce((a, t) => a + (t.settle?.employeePrize ?? 0), 0)
  const budgetLeft = (c.totalBudget ?? 0) - spent
  const budgetRow = isBudget
    ? `<tr><th>金额模式</th><td>预算动态 · 每桌抽取</td><th>整场总预算（参考）</th><td>${money(c.totalBudget ?? 0)}</td></tr>
       <tr><th>已结算支出</th><td>${money(spent)}</td><th>剩余参考预算</th><td>${money(budgetLeft)}</td></tr>`
    : `<tr><th>金额模式</th><td>固定档位（原玩法）</td><th>每桌抽取</th><td>无需抽取</td></tr>`
  $('configSummary').innerHTML = `
    <div class="table-wrap"><table class="table">
      ${budgetRow}
      <tr><th>桌数</th><td>${c.tableCount}</td><th>开箱总数</th><td>11 箱（12 档扣除初始箱）</td></tr>
      <tr><th>开箱节奏</th><td>开局连开 3 箱，之后每开 1 箱</td><th>投票人数</th><td>不设上限 · 按实时扫码去重人数</td></tr>
      <tr><th>初始银行家奖金池</th><td>${money(c.leaderInitialPool)}</td><th>每桌 AI</th><td>${c.aiPerTable} 次</td></tr>
      <tr><th>每轮报价上限</th><td>${c.offerLimit ?? 2} 次</td><th>每次报价可改价</th><td>${c.maxRevisionsPerOffer ?? 1} 次</td></tr>
      <tr><th>同一报价重开投票</th><td>${c.reopenPerVersion ?? 1} 次 / 版本</td><th>大屏操作模式</th><td>默认开启，后台可手动关闭</td></tr>
      <tr><th>AI 分析时长</th><td>${c.aiRevealSec ?? 5} 秒后揭晓结论</td><th>AI 结论停留</th><td>${c.aiReturnSec ?? 8} 秒后自动回主大屏</td></tr>
      <tr><th>提前开箱阈值</th><td>累计开满 ${c.earlyOpenAfter ?? 5} 箱</td><td colspan="2"></td></tr>
      <tr><th>12 箱金额档位</th><td colspan="3">${c.caseAmounts.map((a) => fmtYuan(a.amount)).join(' / ')}<br /><span class="muted">档位集合，洗牌分配后不显示箱号对应金额</span></td></tr>
    </table></div>`
}

function fillConfigForm() {
  const c = S.session.config
  $('cfgTables').value = c.tableCount
  $('cfgAmountMode').value = c.amountMode === 'budget' ? 'budget' : 'fixed'
  $('cfgBudget').value = c.totalBudget ? c.totalBudget / 100 : ''
  $('cfgAi').value = c.aiPerTable
  $('cfgEarly').value = c.earlyOpenAfter ?? 5
  $('cfgOfferLimit').value = c.offerLimit ?? 2
  $('cfgMaxRev').value = c.maxRevisionsPerOffer ?? 1
  $('cfgReopen').value = c.reopenPerVersion ?? 1
  $('cfgAiReveal').value = c.aiRevealSec ?? 5
  $('cfgAiReturn').value = c.aiReturnSec ?? 8
  $('cfgPool').value = c.leaderInitialPool / 100
  $('cfgCap').value = c.leaderPoolCap == null ? '' : c.leaderPoolCap / 100
  $('cfgName').value = S.session.name ?? ''
  $('cfgAmounts').value = c.caseAmounts.map((a) => a.amount / 100).join(',')
  configFilledFor = S.session.id
}

function renderVotes() {
  const s = S.session
  const t = currentTable()
  const r = currentRound(t)
  const ballots = Object.entries(r.ballots ?? {})
  $('voteDetail').innerHTML = `
    <div class="vote-head">
      <span>员工 ${t.no} 桌 · ${STATUS_LABEL[r.status] ?? r.status} · 已投 <b>${ballots.length}</b> / ${t.voteBase ?? 0} 人</span>
      <span class="muted">${r.offer != null ? `第 ${r.offerVersion} 次报价 ${money(r.offer)}` : '本次未报价'}</span>
    </div>
    <div class="table-wrap"><table class="table">
      <thead><tr><th>员工标识</th><th>选择</th><th>时间</th></tr></thead>
      <tbody>
        ${
          ballots.length
            ? ballots
                .map(
                  ([id, b]) =>
                    `<tr><td>${esc(id)}</td><td>${b.choice === 'deal' ? '成交' : '继续开箱'}</td><td>${new Date(b.at).toLocaleTimeString(
                      'zh-CN',
                      { hour12: false }
                    )}</td></tr>`
                )
                .join('')
            : '<tr><td colspan="3" class="muted">本次暂无投票</td></tr>'
        }
      </tbody>
    </table></div>`

  $('voteAll').innerHTML = `
    <div class="table-wrap"><table class="table">
      <thead><tr><th>桌号</th><th>阶段</th><th>已开</th><th>成交</th><th>继续开箱</th><th>已投</th><th>报价</th></tr></thead>
      <tbody>
        ${s.tables
          .map((x) => {
            const rr = currentRound(x)
            const voted = Object.keys(rr.ballots ?? {}).length
            return `<tr>
              <td>员工 ${x.no} 桌</td>
              <td>${STAGE_LABEL[x.stage] ?? x.stage}</td>
              <td>${x.openedCount ?? 0} / ${x.openTotal ?? 11}</td>
              <td>${rr.votes.deal}</td>
              <td>${rr.votes.noDeal}</td>
              <td>${voted} / ${x.voteBase ?? 0}</td>
              <td>${rr.offer != null ? `${money(rr.offer)}（第 ${rr.offerVersion} 次）` : '—'}</td>
            </tr>`
          })
          .join('')}
      </tbody>
    </table></div>`
}

/**
 * 待确认换桌：员工误扫别桌二维码后，手机端会自动提交申请，这里确认后才真正转桌。
 * 确认时服务端把设备从原桌名单移到目标桌，人数分母与本次票数同步修正。
 */
function renderMovePanel() {
  const list = S.session.pendingMoves ?? []
  const card = $('moveCard')
  if (card) card.classList.toggle('has-move', list.length > 0)
  const clock = (ts) => (ts ? new Date(ts).toLocaleTimeString('zh-CN', { hour12: false }) : '—')
  $('movePanel').innerHTML = list.length
    ? list
        .map(
          (m) => `<div class="move-row">
            <div class="mv-main">
              <b>员工 ${m.fromTableNo} 桌 → 员工 ${m.toTableNo} 桌</b>
              <span>设备 ${esc(String(m.deviceId).slice(-8))} · ${clock(m.at)} 申请</span>
            </div>
            <div class="mv-btns">
              <button class="btn gold" type="button" data-move-ok="${esc(m.deviceId)}" data-to="${m.toTableNo}" data-from="${m.fromTableNo}">确认转入</button>
              <button class="btn" type="button" data-move-no="${esc(m.deviceId)}" data-to="${m.toTableNo}" data-from="${m.fromTableNo}">忽略</button>
            </div>
          </div>`
        )
        .join('')
    : '<p class="muted" style="margin:0">暂无待确认申请。员工误扫别桌二维码后重扫本桌码，这里会出现申请。</p>'
}

/** 本桌二维码：手机上可随时打开员工端 / 打印版 */
function renderTableQr() {
  const t = currentTable()
  if (!t) return
  const url = `${S.urls.join}?t=${t.no}`
  $('tableQr').innerHTML = `
    <div class="tqr">
      <img src="/api/qr?size=320&text=${encodeURIComponent(url)}" alt="员工 ${t.no} 桌二维码" loading="lazy" />
      <div class="tqr-side">
        <b>员工 ${t.no} 桌</b>
        <span class="muted">${esc(url)}</span>
        <a class="btn sm" href="${esc(url)}" target="_blank" rel="noopener">打开员工端</a>
        <a class="btn sm" href="/cards" target="_blank" rel="noopener">打印版桌卡</a>
      </div>
    </div>`
}

function renderCards() {
  const s = S.session
  $('cardsGrid').innerHTML = S.cards
    .map((c) => {
      const qr = `/api/qr?size=360&text=${encodeURIComponent(c.url)}`
      return `<div class="qr-card">
        <div class="t">员工 ${c.no} 桌</div>
        <img src="${qr}" alt="员工 ${c.no} 桌二维码" />
        <div class="u"><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.url)}</a></div>
      </div>`
    })
    .join('')
  $('cardsPrint').href = '/cards'
}

function renderLog() {
  $('auditFull').innerHTML = `
    <div class="table-wrap"><table class="table">
      <thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>桌号</th><th>说明</th></tr></thead>
      <tbody>
        ${S.audit
          .map(
            (a) => `<tr>
              <td>${new Date(a.ts).toLocaleString('zh-CN', { hour12: false })}</td>
              <td>${esc(a.actor ?? '')}</td>
              <td>${esc(a.action ?? '')}</td>
              <td>${a.tableNo ?? ''}</td>
              <td>${esc(a.detail ?? '')}</td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table></div>`
}

function updateExportLinks() {
  document.querySelectorAll('[data-export]').forEach((a) => {
    a.href = `/api/admin/export?kind=${a.dataset.export}`
  })
}

/* --------------------------------- 操作 --------------------------------- */

async function act(path, body, successMsg) {
  try {
    await api(path, body)
    if (successMsg) toast(successMsg)
    await load()
    return true
  } catch (err) {
    toast(err.message || '操作失败', true)
    return false
  }
}

function tableNo() {
  return currentTable()?.no ?? S.session.currentTableNo
}

const handlers = {
  async start() {
    const t = currentTable()
    if (t.stage === 'settled') return toast('本桌已结算', true)
    await act('/api/admin/table', { tableNo: t.no, action: 'start' }, `已开始员工 ${t.no} 桌`)
  },
  async drawAmounts() {
    const t = currentTable()
    if (S.session.config.amountMode !== 'budget' || t.amountsDrawn) return toast('当前无需抽取金额', true)
    await act('/api/admin/draw-amounts', { tableNo: t.no }, `已为员工 ${t.no} 桌抽取本桌金额档位`)
  },
  /** v1.2.5：撤销银行家叫停，恢复开箱（写审计） */
  async cancelStop() {
    const t = currentTable()
    if (t.stage !== 'called') return toast('当前没有待撤销的叫停', true)
    if (!confirm(`撤销员工 ${t.no} 桌的银行家叫停，恢复开箱？\n撤销动作会写入审计日志。`)) return
    await act('/api/admin/call-stop/cancel', { tableNo: t.no }, '已撤销叫停，恢复开箱')
  },
  async clearDevices() {
    const t = currentTable()
    const joined = t.joined ?? 0
    if (
      !confirm(
        `确认清空员工 ${t.no} 桌的设备登记？\n当前已登记 ${joined} 台。清空后人数从 0 重新计，已加入的手机重新扫码即可。\n（换手机、员工清了缓存、人数异常时使用）`
      )
    )
      return
    await act('/api/admin/devices/clear', { tableNo: t.no }, `已清空本桌设备登记（原 ${joined} 台）`)
  },

  /** 按桌查询本场已登记的设备识别码（只读，不含箱内金额） */
  async deviceCodes() {
    const input = prompt('查哪一桌的设备识别码？填桌号（1–12）：', String(tableNo()))
    if (input == null) return
    const n = Number(input)
    if (!Number.isInteger(n) || n < 1 || n > 12) return toast('桌号填 1 到 12 之间的数字', true)
    const box = $('deviceCodes')
    try {
      const res = await api(`/api/inspect/devices?t=${n}`)
      const list = res.devices ?? []
      if (!list.length) {
        box.innerHTML = `<b>员工 ${n} 桌</b> · 还没有设备登记`
      } else {
        const clock = (ts) =>
          ts ? new Date(ts).toLocaleTimeString('zh-CN', { hour12: false }) : '—'
        box.innerHTML =
          `<b>员工 ${n} 桌</b> · 已登记 ${res.count ?? list.length} 台（最近加入 ${clock(list[list.length - 1]?.lastAt)}）` +
          list
            .map(
              (d, i) =>
                `<div class="dc-row"><span class="dc-id">${i + 1}. ${esc(d.deviceId)}</span><span class="dc-time">${clock(
                  d.firstAt
                )} 加入</span></div>`
            )
            .join('')
      }
      toast(`员工 ${n} 桌已登记 ${res.count ?? list.length} 台设备`)
    } catch (err) {
      box.textContent = ''
      toast(err.message || '查询设备识别码失败', true)
    }
  },

  async earlyOpen() {
    const t = currentTable()
    const need = S.session.config.earlyOpenAfter ?? 5
    const opened = t.cases.filter((c) => c.status === 'opened').length
    if (t.stage !== 'opening' && t.stage !== 'offered' && t.stage !== 'called')
      return toast('只能在开箱、叫停或报价待决阶段提前开箱', true)
    if (opened < need) return toast(`累计已开 ${opened} 箱，开满 ${need} 箱后才能提前开箱`, true)
    if (!t.initialNo) return toast('尚未选择初始箱', true)
    const r = currentRound(t)
    const abandonTip = t.stage === 'offered' || t.stage === 'called' ? `\n\n注意：本桌第 ${r.offerVersion} 次报价 ${r.offer != null ? money(r.offer) : '—'} 将视为放弃。` : ''
    if (
      !confirm(
        `确认提前开启员工 ${t.no} 桌自己的箱子？\n开启后立即揭晓箱内金额并按该金额结算，不再接受银行家报价。${abandonTip}`
      )
    )
      return
    if (!confirm('再次确认：提前开箱后本桌直接结算，不计算员工差值；若结算瞬间有待决报价且报价高于箱内，该报价作废并按差额补入银行家奖金池；操作写入审计，可用「回退一步」纠正。确定继续？')) return
    await act('/api/admin/early-open', { tableNo: t.no }, '已提前开箱，本桌按箱内金额结算')
  },
  async ai() {
    const t = currentTable()
    const r = currentRound(t)
    if (!r.offer || r.status !== 'open') return toast('当前没有待决报价，暂不能使用 AI 分析', true)
    if (t.aiCount >= S.session.config.aiPerTable) return toast('本桌 AI 次数已用完', true)
    if (
      !confirm(
        `使用员工 ${t.no} 桌的 AI 分析机会？\n本次结论绑定第 ${r.offerVersion} 次报价（报价 ¥${fmtYuan(r.offer)}）。\n改价不会返还次数、也不会重算本次结论；结果只在大屏展示。`
      )
    )
      return
    await act('/api/admin/ai', { tableNo: t.no }, `AI 已开始分析，大屏 ${S.session.config.aiRevealSec ?? 5} 秒后揭晓结论`)
  },
  async aiReturn() {
    if (S.session.page !== 'ai') return toast('当前大屏不在 AI 页', true)
    await act('/api/admin/ai/return', {}, '已手动返回主大屏（自动返回计时已取消）')
  },
  async deal() {
    if (!confirm('代桌代表确认成交（接受报价）？确认后本次投票将锁定。')) return
    await act('/api/admin/decision', { tableNo: tableNo(), decision: 'deal' }, '已确认成交')
  },
  async nodeal() {
    if (!confirm('代桌代表确认继续开箱（拒绝报价）？确认后本次投票将锁定。')) return
    await act('/api/admin/decision', { tableNo: tableNo(), decision: 'no_deal' }, '已确认继续开箱')
  },
  async settle() {
    const t = currentTable()
    const r = currentRound(t)
    const offer = r.offer ?? 0
    const preview =
      t.decision === 'deal'
        ? `成交 · 接受报价 ¥${fmtYuan(offer)}\n员工奖金 = 报价 ¥${fmtYuan(offer)}；其余结算结果（含银行家奖金池变化）由服务端计算后揭晓。`
        : '继续开箱 · 拒绝报价\n员工奖金以初始箱为准；结算结果由服务端计算后揭晓。'
    if (!confirm(`确认结算员工 ${t.no} 桌？\n${preview}\n\n结算后可用「回退一步」纠正。`)) return
    await act('/api/admin/settle', { tableNo: t.no }, '已结算')
  },
  async nextTable() {
    await act('/api/admin/next-table', { tableNo: tableNo() }, '已切换下一桌')
  },
  async resetTable() {
    if (!confirm('重开本桌将清空本桌所有开箱、报价、投票与结算记录（写入日志）。确认继续？')) return
    await act('/api/admin/table/reset', { tableNo: tableNo() }, '本桌已重置')
  },
  async clearVotes() {
    if (!confirm('清空本次所有投票？该操作记录日志。')) return
    await act('/api/admin/vote/clear', { tableNo: tableNo() }, '本次投票已清空')
  },
  async manualDeal() {
    await act('/api/admin/vote/manual', { tableNo: tableNo(), choice: 'deal' }, '已人工录入 1 票 成交')
  },
  async manualNoDeal() {
    await act('/api/admin/vote/manual', { tableNo: tableNo(), choice: 'no_deal' }, '已人工录入 1 票 继续开箱')
  },
  async lockVotes() {
    if (!confirm('锁定本次投票？锁定后员工不能再投票，可用「重新开放」恢复。')) return
    await act('/api/admin/vote/lock', { tableNo: tableNo() }, '本次投票已锁定')
  },
  async manualOffer() {
    const t = currentTable()
    const r = currentRound(t)
    const pending = r.offer != null && r.status === 'open' && r.offerVersion != null
    if (pending && (S.session.config.maxRevisionsPerOffer ?? 1) <= 0) return toast('本场已关闭改价，无法修改待决报价', true)
    const input = prompt(
      `银行家手机故障时，可由后台代录员工 ${t.no} 桌报价（元）${pending ? `\n当前第 ${r.offerVersion} 次报价待决中，提交将作为改价并重开投票` : ''}：`,
      r.offer != null ? String(r.offer / 100) : ''
    )
    if (input == null) return
    const v = Number(input)
    if (!Number.isInteger(v) || v <= 0) return toast('请输入正整数金额', true)
    if (v % 10 !== 0) return toast('报价必须是 10 的整数倍（元）', true)
    await act(
      '/api/admin/offer',
      { tableNo: t.no, roundNo: r.no, offerYuan: v, asRevision: pending, offerVersion: r.offerVersion ?? null },
      pending ? '已代改价，旧票作废并重新开放投票' : `已代录报价 ¥${fmtYuan(v * 100)}，投票自动开放`
    )
  },
  async reopen() {
    const t = currentTable()
    const r = currentRound(t)
    if (!r.offer) return toast('本次尚未报价', true)
    const left = Math.max(0, (S.session.config.reopenPerVersion ?? 1) - (r.reopenCount ?? 0))
    if (left <= 0) return toast('本报价版本的重开次数已用完，如需重投请银行家改价', true)
    if (!confirm(`按当前报价重新开放本次投票？\n旧票作废、比例清零，本报价版本还可重开 ${left} 次。`)) return
    await act('/api/admin/vote/reopen', { tableNo: t.no }, '已重新开放本次投票（旧票作废、比例清零）')
  },
  async screenMode() {
    const on = !!S.session.screenControl?.enabled
    if (!on && !confirm('开启大屏操作模式？\n只允许「选箱 / 开箱 / 使用 AI」，均需两次点击确认；保持开启直到后台手动关闭，报价、决策、结算等仍需后台操作。')) return
    await act('/api/admin/screen-mode', { enabled: !on }, on ? '已关闭大屏操作模式' : '已开启大屏操作模式')
  },
  async undo() {
    if (!confirm('回退最后一步操作？用于现场纠错，会写入日志。')) return
    await act('/api/admin/undo', {}, '已回退一步')
  },
  async pool() {
    const cur = S.session.leaderPool / 100
    const input = prompt(`当前银行家奖金池 ¥${fmtYuan(S.session.leaderPool)}，请输入修正后的金额（元）：`, String(cur))
    if (input == null) return
    const v = Number(input)
    if (!Number.isInteger(v) || v < 0) return toast('请输入非负整数金额', true)
    await act('/api/admin/pool', { leaderPoolYuan: v }, `银行家奖金池已修正为 ¥${fmtYuan(v * 100)}`)
  },
  async offer() {
    const t = currentTable()
    const r = currentRound(t)
    const pending = r.offer != null && r.status === 'open' && r.offerVersion != null
    if (pending && (S.session.config.maxRevisionsPerOffer ?? 1) <= 0) return toast('本场已关闭改价，无法修改待决报价', true)
    const cur = r.offer != null ? r.offer / 100 : ''
    const input = prompt(
      `修正员工 ${t.no} 桌报价（元）${pending ? `\n当前第 ${r.offerVersion} 次报价待决中，提交将作为改价并重开投票` : ''}：`,
      String(cur)
    )
    if (input == null) return
    const v = Number(input)
    if (!Number.isInteger(v) || v <= 0) return toast('请输入正整数金额', true)
    if (v % 10 !== 0) return toast('报价必须是 10 的整数倍（元）', true)
    await act(
      '/api/admin/offer',
      { tableNo: t.no, roundNo: r.no, offerYuan: v, asRevision: pending, offerVersion: r.offerVersion ?? null },
      pending ? '报价已修正，旧票作废并重新开放投票' : '报价已修正'
    )
  },
  async board() {
    await act('/api/admin/page', { page: 'board' }, '大屏已切到总榜')
  },
  async confirmOffer() {
    const t = currentTable()
    const r = currentRound(t)
    if (r.offer == null) return toast('本次尚未报价', true)
    if (t.stage === 'settled') return toast('本桌已结算', true)
    if (S.session.page === 'ai') return toast('AI 分析展示中，请稍后再同步大屏', true)
    await act('/api/admin/page', { page: 'offer' }, `已确认报价 ¥${fmtYuan(r.offer)} 并同步大屏`)
  }
}

/* --------------------------------- 事件绑定 -------------------------------- */

$('tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-tab]')
  if (!btn) return
  tab = btn.dataset.tab
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b === btn))
  document.querySelectorAll('.tab').forEach((el) => el.classList.toggle('hidden', el.id !== `tab-${tab}`))
  if (tab === 'config' && configFilledFor !== S?.session.id) fillConfigForm()
  renderAll()
  if (tab === 'export') updateExportLinks()
})

$('app').addEventListener('click', (e) => {
  const caseEl = e.target.closest('[data-case]')
  if (caseEl) return pickCase(Number(caseEl.dataset.case))
  const tableEl = e.target.closest('[data-table]')
  if (tableEl) {
    const no = Number(tableEl.dataset.table)
    if (no === S.session.currentTableNo) return
    act('/api/admin/table', { tableNo: no, action: 'change' }, `已切到员工 ${no} 桌`)
    return
  }
  const moveOk = e.target.closest('[data-move-ok]')
  if (moveOk) {
    const id = moveOk.dataset.moveOk
    const from = moveOk.dataset.from
    const to = moveOk.dataset.to
    if (
      !confirm(
        `确认把这台手机从员工 ${from} 桌转到员工 ${to} 桌？\n员工 ${from} 桌人数 -1（本轮已投的旧票作废），员工 ${to} 桌人数 +1。`
      )
    )
      return
    act('/api/admin/device/move', { deviceId: id, fromTableNo: Number(from), toTableNo: Number(to), accept: true }, `已转入员工 ${to} 桌`)
    return
  }
  const moveNo = e.target.closest('[data-move-no]')
  if (moveNo) {
    const id = moveNo.dataset.moveNo
    if (!confirm('忽略这条换桌申请？手机端会停在申请页，可重新扫码再申请。')) return
    act('/api/admin/device/move', { deviceId: id, accept: false }, '已忽略换桌申请')
    return
  }
  const btn = e.target.closest('[data-act]')
  if (btn && !btn.disabled && handlers[btn.dataset.act]) handlers[btn.dataset.act]()
})

async function pickCase(no) {
  const t = currentTable()
  const c = t.cases.find((x) => x.no === no)
  if (!c) return
  if (t.stage === 'settled') return toast('本桌已结算，如需重来请先「重开本桌」', true)
  if (t.stage === 'decided') return toast('桌代表已确认决策，请直接结算或回退', true)
  if (!t.initialNo) {
    if (!confirm(`确认将 #${String(no).padStart(2, '0')} 作为员工 ${t.no} 桌的初始箱？`)) return
    await act('/api/admin/initial', { tableNo: t.no, caseNo: no }, `初始箱已锁定 #${no}`)
    return
  }
  if (c.no === t.initialNo) return toast('初始箱需在结算时揭晓，不能提前开启', true)
  if (c.status !== 'sealed') return toast('该箱已开启', true)
  if (t.stage === 'called') return toast('银行家已叫停，等待报价，暂不能开箱', true)
  if (t.stage !== 'opening') return toast('当前阶段不能开箱，请等报价与决策完成', true)
  await act('/api/admin/open', { tableNo: t.no, caseNo: no }, `已开启 #${String(no).padStart(2, '0')}`)
}

$('configForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  const amounts = $('cfgAmounts').value.split(/[,，\s]+/).filter(Boolean).map(Number)
  if (amounts.length !== 12 || amounts.some((n) => !Number.isFinite(n) || n <= 0)) {
    return toast('请填写 12 个大于 0 的箱子金额', true)
  }
  const amountMode = $('cfgAmountMode').value === 'budget' ? 'budget' : 'fixed'
  const totalBudget = Number($('cfgBudget').value || 0)
  if (amountMode === 'budget' && !(totalBudget > 0)) {
    return toast('预算动态模式请填写大于 0 的参考总预算', true)
  }
  const payload = {
    tableCount: Number($('cfgTables').value),
    amountMode,
    totalBudget,
    caseAmountsYuan: amounts,
    leaderInitialPool: Number($('cfgPool').value),
    aiPerTable: Number($('cfgAi').value),
    earlyOpenAfter: Number($('cfgEarly').value),
    offerLimit: Number($('cfgOfferLimit').value),
    maxRevisionsPerOffer: Number($('cfgMaxRev').value),
    reopenPerVersion: Number($('cfgReopen').value),
    aiRevealSec: Number($('cfgAiReveal').value),
    aiReturnSec: Number($('cfgAiReturn').value),
    leaderPoolCap: $('cfgCap').value === '' ? null : Number($('cfgCap').value),
    name: $('cfgName').value.trim() || undefined
  }
  if (!confirm('保存配置会新建场次并清空当前所有进度（桌码也会更新）。确认继续？')) return
  const okDone = await act('/api/admin/session', payload, '新场次已创建，请重新打印桌卡')
  if (okDone) {
    configFilledFor = ''
    fillConfigForm()
  }
})

$('cardsRefresh').addEventListener('click', () => {
  renderCards()
  toast('二维码已刷新')
})

document.querySelectorAll('[data-export]').forEach((a) => {
  a.addEventListener('click', () => setTimeout(updateExportLinks, 500))
})

setInterval(() => {
  if (!document.hidden) load()
}, 4000)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) load()
})

startVersionWatch()
load()
updateExportLinks()
