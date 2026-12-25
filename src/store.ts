import { computed, reactive, ref } from 'vue'
import type { PageId, SessionState } from './core/types'
import { buildScenario } from './core/scenario'
import { createSession, currentTable, totalPrize } from './core/match'
import { Director } from './core/director'
import { PAGE_ORDER, readParams, replaceUrl } from './core/url'
import { audio } from './core/audio'
import { RemoteSource } from './core/remote'

/** URL 参数是唯一的外部输入：桌数 / 页面 / 演示速度 / 实时后端地址 */
export const params = readParams()
const configPatch = { tableCount: params.tables, rounds: params.rounds }

/** 实时模式：数据全部来自后端事件；演示模式：本地导演脚本驱动 */
export const live = params.live

const initial = params.live
  ? createSession(configPatch, params.seed)
  : buildScenario(configPatch, params.page, params.seed)
if (params.live) initial.online = false

export const session = reactive<SessionState>(initial)
export const now = ref(Date.now())
export const auto = ref(params.auto)
export const uiVisible = ref(params.uiExplicit ? params.ui : !params.live)
/** 手工切页 / 重建场景时自增，用于强制重播入场动效 */
export const renderTick = ref(0)

/** 音效默认开启；只有现场手动关过（localStorage = '0'）才保持关闭 */
const SOUND_KEY = 'dond.sound'
let savedSound = '1'
try {
  savedSound = typeof localStorage !== 'undefined' ? localStorage.getItem(SOUND_KEY) ?? '1' : '1'
} catch {
  savedSound = '1'
}
export const soundOn = ref(savedSound !== '0')
/** AI 结论锁定：首帧只展示计算过程，至少 aiRevealSec 秒（默认 5）后才允许出现结论 */
export const aiRevealed = computed(() => now.value >= session.aiRevealAt)
export const table = computed(() => currentTable(session))
export const prizeTotal = computed(() => totalPrize(session))
export const settledCount = computed(() => session.tables.filter((t) => t.stage === 'settled').length)

let director: Director | null = null
let remote: RemoteSource | null = null

function startDirector(delay = 1200) {
  director?.stop()
  director = new Director(session, () => {}, {
    speed: params.speed,
    aiEnabled: params.ai,
    loop: params.loop,
    seed: params.seed
  })
  director.start(delay)
}

export function initScreen() {
  window.setInterval(() => {
    now.value = Date.now()
  }, 200)

  // 音效默认开启：浏览器要求用户手势后才允许出声，因此先建好 AudioContext，
  // 任一次点击 / 触摸 / 按键都会自动 resume（见 core/audio.ts 的自动解锁）
  if (soundOn.value) void audio.enable().catch(() => {})
  const resume = () => {
    if (soundOn.value) void audio.enable().catch(() => {})
  }
  window.addEventListener('pointerdown', resume, { passive: true })
  window.addEventListener('keydown', resume)

  if (params.ws) {
    // 接入真实后端：停用演示导演，事件全部来自服务端
    auto.value = false
    remote = new RemoteSource(params.ws, session, (online) => {
      session.online = online
    })
    remote.start()
  } else if (auto.value) {
    // 开场先让待机页停留约 4 秒，主持人与观众看清活动信息
    startDirector(4200)
  }
}

export function toggleAuto() {
  if (params.ws) return
  auto.value = !auto.value
  if (auto.value) {
    if (session.page === 'board' && session.tables.every((t) => t.stage === 'settled')) {
      rebuild('standby')
    }
    startDirector(600)
  } else {
    director?.stop()
  }
}

export function rebuild(page: PageId, tables = params.tables) {
  if (live) return
  director?.stop()
  auto.value = false
  Object.assign(session, buildScenario({ tableCount: tables, rounds: params.rounds }, page, params.seed))
  renderTick.value += 1
  replaceUrl({ page, auto: '0' })
}

export function jumpPage(page: PageId) {
  if (live) return
  rebuild(page)
}

export function stepPage(dir: 1 | -1) {
  if (live) return
  const idx = PAGE_ORDER.indexOf(session.page)
  const next = PAGE_ORDER[(idx + dir + PAGE_ORDER.length) % PAGE_ORDER.length]
  jumpPage(next)
}

export function setTableCount(n: number) {
  if (live) return
  replaceUrl({ tables: n, page: session.page })
  location.reload()
}

export async function toggleSound() {
  if (soundOn.value) {
    audio.disable()
    soundOn.value = false
    try {
      localStorage.setItem(SOUND_KEY, '0')
    } catch {
      /* ignore */
    }
    return
  }
  const ok = await audio.enable()
  soundOn.value = true
  try {
    localStorage.setItem(SOUND_KEY, '1')
  } catch {
    /* ignore */
  }
  if (ok) audio.play('coin', { tier: 'mid' })
}

/** 只是在第一次点击时解锁出声（不改变开关状态），供大屏角落提示按钮使用 */
export async function unlockSound() {
  if (!soundOn.value) {
    soundOn.value = true
    try {
      localStorage.setItem(SOUND_KEY, '1')
    } catch {
      /* ignore */
    }
  }
  const ok = await audio.enable()
  if (ok) audio.play('click')
  return ok
}

export function setUiVisible(v: boolean) {
  uiVisible.value = v
}
