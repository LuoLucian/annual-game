import { computed, ref, watch } from 'vue'
import { params, session } from '../store'
import { audio } from './audio'

/**
 * 大屏直接操作（PRD v3.4）：
 * - 允许「选初始箱 / 开箱 / 使用 AI / 成交 / 不成交 / 决策结果页立即返回开箱」，且必须由后台开启「大屏操作模式」；
 * - 默认关闭，10 分钟无操作由服务端自动关闭，关闭后恢复系统光标与后台按钮流程；
 * - 每个动作两次点击确认：第一次点目标弹出确认条，第二次点「确认」才真正提交；
 * - 大屏发出的请求带 X-Screen-Source，报价 / 结算等后台写接口对 screen 返回 403。
 */
export const screenActionsEnabled = !!params.ws
export const screenBusy = ref(false)
export const screenNotice = ref('')

/** 大屏操作模式当前是否生效（后台开关 + 实时后端） */
export const screenControlOn = computed(
  () => screenActionsEnabled && !!session.screenControl?.enabled
)

export type ScreenActionKind =
  | 'draw_amounts'
  | 'select'
  | 'open'
  | 'ai'
  | 'return_ai'
  | 'deal'
  | 'no_deal'
  | 'return_opening'
  | 'start_table'
  | 'open_initial'
  | 'standby'

export interface ScreenRequest {
  kind: ScreenActionKind
  caseNo?: number
  tableNo?: number
}

/** 待确认的动作：null 表示没有弹层 */
export const confirmRequest = ref<ScreenRequest | null>(null)

/** 后台关闭操作模式（或超时自动关闭）时，立即撤掉待确认弹层与光标 */
watch(screenControlOn, (on) => {
  if (!on) confirmRequest.value = null
})

const inflight = new Set<string>()
const syncBusy = () => {
  screenBusy.value = inflight.size > 0
}

let noticeTimer: ReturnType<typeof setTimeout> | null = null
let lastKey = ''
let lastAt = 0

export function notifyScreen(msg: string) {
  screenNotice.value = msg
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (screenNotice.value = ''), 2600)
}

/** 第一次点击：登记待确认动作，由确认条做第二次点击 */
export function requestScreenAction(
  kind: ScreenActionKind,
  payload: { caseNo?: number; tableNo?: number } = {}
): boolean {
  if (!screenControlOn.value) {
    notifyScreen('大屏操作模式未开启，请让后台打开或使用后台按钮')
    audio.play('warn')
    return false
  }
  confirmRequest.value = { kind, caseNo: payload.caseNo, tableNo: payload.tableNo }
  audio.play('click')
  return true
}

export function cancelScreenAction() {
  if (confirmRequest.value) audio.play('click')
  confirmRequest.value = null
}

/** 第二次点击：真正提交 */
export function confirmScreenAction() {
  const req = confirmRequest.value
  if (!req) return
  confirmRequest.value = null
  const payload: { caseNo?: number; tableNo?: number } = {}
  if (req.caseNo != null) payload.caseNo = req.caseNo
  if (req.tableNo != null) payload.tableNo = req.tableNo
  void screenAction(req.kind, payload)
}

function actionUrl(): string | null {
  if (!params.ws) return null
  try {
    const u = new URL(params.ws, location.href)
    const httpProto = u.protocol === 'wss:' || u.protocol === 'https:' ? 'https:' : 'http:'
    return `${httpProto}//${u.host}/api/screen/action`
  } catch {
    return null
  }
}

export async function screenAction(
  action: ScreenActionKind,
  payload: { caseNo?: number; tableNo?: number } = {}
) {
  if (!screenActionsEnabled) return
  const url = actionUrl()
  if (!url) return
  const key = `${action}:${payload.tableNo ?? session.currentTableNo}:${payload.caseNo ?? ''}`
  // 同一动作的同一目标在请求未回前忽略重复点击
  if (inflight.has(key)) return
  if (key === lastKey && Date.now() - lastAt < 500) return
  lastKey = key
  lastAt = Date.now()
  inflight.add(key)
  syncBusy()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 6000)
  let success = false
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Screen-Source': 'screen' },
      body: JSON.stringify({ action, tableNo: session.currentTableNo, ...payload }),
      signal: ctrl.signal
    })
    const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
    if (!res.ok || !data?.ok) {
      notifyScreen(data?.error ?? '操作没成功，请用后台按钮兜底')
      audio.play('warn')
    } else success = true
  } catch {
    notifyScreen('现场服务没响应，请用后台按钮兜底')
    audio.play('warn')
  } finally {
    clearTimeout(timer)
    inflight.delete(key)
    syncBusy()
  }
  return success
}
