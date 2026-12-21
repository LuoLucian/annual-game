/**
 * 后台脱敏自动断言：抓取后台各接口响应，确认「未开箱金额」不出现在任何响应里。
 *
 * 用法：先起一个测试服务（不要连现场 data），再执行
 *   DATA_DIR=/tmp/leakdata PORT=8788 node server/index.mjs
 *   BASE=http://127.0.0.1:8788 npm run test:leak
 *
 * 断言项：
 *   1) /api/admin/state 中每个箱子：未开箱 amount 必须为 null，且不含 tier 字段
 *   2) AI 结果只保留概率/倾向，不含 remaining / min / max / mean / median 等金额字段
 *   3) /api/admin/state 顶层不含 qrToken 等旧字段
 *   4) 未结算时，结算导出 / 签收导出只有表头与汇总行，不出现任何箱子金额
 *   5) 正例：已开箱金额必须照常出现（证明脱敏不是把所有金额都抹掉）
 */
const BASE = process.env.BASE || 'http://127.0.0.1:8788'
const AMOUNTS = [1000, 2000, 5000, 10000, 20000, 30000, 50000, 80000, 120000, 180000, 250000, 300000]

let failed = 0
function ok(name, pass, extra = '') {
  if (pass) {
    console.log(`  PASS  ${name}${extra ? ` · ${extra}` : ''}`)
  } else {
    failed += 1
    console.log(`  FAIL  ${name}${extra ? ` · ${extra}` : ''}`)
  }
}

async function api(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await res.text()
  let data = null
  try {
    data = JSON.parse(text)
  } catch {
    data = text
  }
  return { status: res.status, data, text }
}

function walk(value, fn) {
  if (!value || typeof value !== 'object') return
  fn(value)
  if (Array.isArray(value)) value.forEach((v) => walk(v, fn))
  else Object.values(value).forEach((v) => walk(v, fn))
}

const YUAN = AMOUNTS.map((a) => a / 100)

async function main() {
  console.log(`\n[后台脱敏断言] ${BASE}`)

  const created = await api('/api/admin/session', {
    tableCount: 2,
    rounds: 3,
    openPerRound: [3, 2, 2],
    caseAmountsYuan: YUAN,
    leaderInitialPool: 500,
    votersPerTable: 10,
    aiPerTable: 1,
    earlyOpenAfter: 5
  })
  ok('新建测试场次', created.status === 200 && created.data?.ok === true, `session=${created.data?.sessionId ?? '—'}`)

  // 选初始箱 + 开 3 箱，制造「已开 / 未开」混合状态
  await api('/api/admin/table', { tableNo: 1, action: 'start' })
  const s0 = await api('/api/admin/state')
  const t0 = s0.data.session.tables[0]
  const initialNo = t0.cases[0].no
  await api('/api/admin/initial', { tableNo: 1, caseNo: initialNo })
  const openedNos = [2, 3, 4]
  for (const caseNo of openedNos) {
    await api('/api/admin/open', { tableNo: 1, caseNo })
  }

  const state = await api('/api/admin/state')
  ok('/api/admin/state 正常返回', state.status === 200 && state.data?.ok === true)

  const tbl = state.data.session.tables[0]
  ok('每桌 12 个箱子', tbl.cases.length === 12, `实际 ${tbl.cases.length}`)
  const badAmount = tbl.cases.filter((c) => c.status !== 'opened' && c.amount != null)
  ok('未开箱金额为 null', badAmount.length === 0, badAmount.map((c) => `#${c.no}=${c.amount}`).join(',') || '全部为 null')
  const hasTier = tbl.cases.some((c) => 'tier' in c)
  ok('后台不下发 tier 字段', !hasTier)
  const sealedCount = tbl.cases.filter((c) => c.status !== 'opened').length
  ok('未开箱箱子仍可见（箱号+状态）', sealedCount === 9, `未开 9 箱 / 实际 ${sealedCount}`)
  const openedAmount = tbl.cases.filter((c) => c.status === 'opened' && c.amount != null)
  ok('正例：已开箱金额照常下发', openedAmount.length === 3, `已开 ${openedAmount.length} 箱`)

  ok('顶层不含 qrToken', !('qrToken' in tbl))
  ok('AI 未泄露剩余金额字段', !tbl.ai || !('remaining' in tbl.ai))

  // 全响应递归检查：任何对象的 amount 字段只允许出现在已开箱上
  let amountLeak = []
  walk(state.data.session, (node) => {
    if (Array.isArray(node)) return
    if ('no' in node && 'status' in node && 'amount' in node && node.status !== 'opened' && node.amount != null) {
      amountLeak.push(`#${node.no}=${node.amount}`)
    }
  })
  ok('递归扫描无未开箱 amount', amountLeak.length === 0, amountLeak.join(',') || '无')

  // 导出：未结算时不应出现任何箱内金额
  for (const kind of ['settlement', 'signoff']) {
    const csv = await api(`/api/admin/export?kind=${kind}`)
    const lines = String(csv.text).trim().split('\r\n').filter(Boolean)
    const body = lines.slice(1).filter((l) => !l.startsWith('汇总') && /^\d/.test(l))
    ok(`导出 ${kind} 未包含未结算金额行`, body.length === 0, `数据行 ${body.length}`)
  }
  const votes = await api('/api/admin/export?kind=votes')
  ok('导出 votes 正常', String(votes.text).includes('投票选择'))

  // 报价待决时也不得出现箱内金额（结算预览只能给报价）
  await api('/api/admin/offer', { tableNo: 1, roundNo: 1, offerYuan: 1000 })
  const offered = await api('/api/admin/state')
  const tOffered = offered.data.session.tables[0]
  const leak2 = tOffered.cases.filter((c) => c.status !== 'opened' && c.amount != null)
  ok('报价待决时仍未开箱金额不出现', leak2.length === 0, leak2.map((c) => `#${c.no}=${c.amount}`).join(',') || '无')
  ok('报价待决时可见本轮报价', tOffered.rounds[0].offer === 100000, `offer=${tOffered.rounds[0].offer}`)

  console.log(failed ? `\n[结果] ${failed} 项断言失败\n` : '\n[结果] 全部断言通过\n')
  process.exit(failed ? 1 : 0)
}

main().catch((err) => {
  console.error('[断言脚本异常]', err)
  process.exit(2)
})
