import type { PageId } from './types'
import { DEFAULT_CONFIG } from './config'

const PAGES: PageId[] = ['standby', 'select', 'opening', 'offer', 'ai', 'decision', 'settle', 'board']

export interface ScreenParams {
  page: PageId
  tables: number
  rounds: number
  auto: boolean
  loop: boolean
  speed: number
  seed: number
  ui: boolean
  /** 是否显式指定了 ui 参数 */
  uiExplicit: boolean
  ai: boolean
  /** 实时数据源地址；null 表示不接后端（演示模式） */
  ws: string | null
  /** 是否实时模式（后端驱动） */
  live: boolean
  /** 是否强制演示模式（?demo=1） */
  demo: boolean
}

function num(raw: string | null, fallback: number): number {
  if (raw == null || raw.trim() === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}

function defaultWsUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${location.host}/ws`
}

export function readParams(search = location.search, hash = location.hash): ScreenParams {
  const q = new URLSearchParams(search)
  const pageRaw = (q.get('page') ?? hash.replace('#', '')) as PageId
  const page = PAGES.includes(pageRaw) ? pageRaw : 'standby'
  const hasPage = q.has('page') || PAGES.includes(hash.replace('#', '') as PageId)

  // 构建标记：npm run build:screen 会注入 VITE_LIVE=1，现场服务下默认接后端；
  // 开发/离线单文件默认演示，?demo=1 / ?live=1 可强制切换。
  const liveBuild = import.meta.env.VITE_LIVE === '1'
  const wsParam = q.get('ws') || (import.meta.env.VITE_WS_URL as string | undefined) || null
  const demo = q.get('demo') === '1' || (!wsParam && !liveBuild && q.get('live') !== '1' && location.protocol === 'file:')
  const live = !demo && (q.get('live') === '1' || !!wsParam || liveBuild)

  return {
    page,
    tables: Math.min(12, Math.max(1, Math.round(num(q.get('tables'), DEFAULT_CONFIG.tableCount)))),
    rounds: Math.min(6, Math.max(1, Math.round(num(q.get('rounds'), DEFAULT_CONFIG.rounds)))),
    // 指定页面时默认静态（便于评审截图）；未指定页面时默认自动演示完整流程
    auto: live ? false : q.has('auto') ? q.get('auto') !== '0' : !hasPage,
    loop: q.get('loop') !== '0',
    speed: Math.min(4, Math.max(0.25, num(q.get('speed'), 1))),
    seed: Math.round(num(q.get('seed'), 20260101)),
    ui: q.get('ui') !== '0',
    uiExplicit: q.has('ui'),
    ai: q.get('ai') !== '0',
    ws: live ? wsParam ?? defaultWsUrl() : null,
    live,
    demo
  }
}

export const PAGE_ORDER: PageId[] = PAGES

export const PAGE_LABEL: Record<PageId, string> = {
  standby: '待机',
  select: '选箱',
  opening: '开箱',
  offer: '报价投票',
  ai: 'AI 分析',
  decision: '决策揭晓',
  settle: '结算',
  board: '总榜'
}

export function replaceUrl(params: Record<string, string | number | null>) {
  const url = new URL(location.href)
  Object.entries(params).forEach(([k, v]) => {
    if (v == null) url.searchParams.delete(k)
    else url.searchParams.set(k, String(v))
  })
  history.replaceState(null, '', url.toString())
}
