<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch, type Component } from 'vue'
import {
  auto,
  initScreen,
  jumpPage,
  live,
  params,
  renderTick,
  session,
  setTableCount,
  setUiVisible,
  soundOn,
  stepPage,
  toggleAuto,
  toggleSound,
  uiVisible
} from './store'
import { PAGE_LABEL, PAGE_ORDER } from './core/url'
import { SFX_NOTE } from './core/audio'
import { BUILD_TAG, BUILD_TIME, BUILD_VERSION } from './core/build'
import { confirmRequest, screenControlOn, screenNotice } from './core/actions'
import HudBar from './components/HudBar.vue'
import AmountRail from './components/AmountRail.vue'
import StatusBar from './components/StatusBar.vue'
import ScreenCursor from './components/ScreenCursor.vue'
import ActionConfirm from './components/ActionConfirm.vue'
import StandbyScene from './scenes/StandbyScene.vue'
import SelectScene from './scenes/SelectScene.vue'
import OpeningScene from './scenes/OpeningScene.vue'
import OfferScene from './scenes/OfferScene.vue'
import AiScene from './scenes/AiScene.vue'
import DecisionScene from './scenes/DecisionScene.vue'
import SettleScene from './scenes/SettleScene.vue'
import BoardScene from './scenes/BoardScene.vue'

const sceneMap: Record<string, Component> = {
  standby: StandbyScene,
  select: SelectScene,
  opening: OpeningScene,
  offer: OfferScene,
  ai: AiScene,
  decision: DecisionScene,
  settle: SettleScene,
  board: BoardScene
}

const currentTable = computed(
  () => session.tables.find((t) => t.no === session.currentTableNo) ?? session.tables[0]
)
const currentScene = computed(() => {
  // 兜底：服务端已结算但页面仍停在开箱页（事件漏收/本地状态落后）时强制切结算页，
  // 避免大屏卡在开箱动画里、无法开始下一桌
  const t = currentTable.value
  if (session.page === 'opening' && t && (t.stage === 'settled' || !!t.settle)) return SettleScene
  return sceneMap[session.page] ?? StandbyScene
})
const sceneKey = computed(() => `${session.page}-${renderTick.value}-${session.tables.length}`)
const stageEl = ref<HTMLElement | null>(null)
const barOpen = ref(false)
const tables = ref(params.tables)

/** 阶段推进过渡画面：大屏每次切换阶段时掠过一层金红光幕与阶段题字，避免画面生硬跳变 */
const PAGE_TRANSITION: Record<string, { cn: string; en: string }> = {
  standby: { cn: '待 机', en: 'Standby' },
  select: { cn: '选 择 初 始 箱', en: 'Pick Your Case' },
  opening: { cn: '开 启 箱 子', en: 'Opening Round' },
  offer: { cn: '银 行 家 已 报 价', en: 'Offer Made' },
  ai: { cn: 'A I 分 析', en: 'AI Analysis' },
  decision: { cn: '桌 代 表 决 策', en: 'Final Decision' },
  settle: { cn: '本 桌 结 算', en: 'Settlement' },
  board: { cn: '全 场 总 榜', en: 'Final Board' }
}
const curtain = ref<{ show: boolean; key: number; cn: string; en: string }>({
  show: false,
  key: 0,
  cn: '',
  en: ''
})
let curtainTimer: ReturnType<typeof setTimeout> | null = null
watch(
  () => session.page,
  (next, prev) => {
    if (!prev || next === prev) return
    // 预算模式进入选箱页时先展示本桌金额抽取提示，避免与阶段横栏提示重叠
    if (next === 'select' && session.config.amountMode === 'budget') {
      const t = session.tables.find((x) => x.no === session.currentTableNo) ?? session.tables[0]
      if (t && !t.amountsDrawn) {
        if (curtainTimer) clearTimeout(curtainTimer)
        curtain.value = { ...curtain.value, show: false }
        return
      }
    }
    const meta = PAGE_TRANSITION[next] ?? { cn: PAGE_LABEL[next] ?? '', en: '' }
    if (curtainTimer) clearTimeout(curtainTimer)
    curtain.value = { show: true, key: curtain.value.key + 1, cn: meta.cn, en: meta.en }
    curtainTimer = setTimeout(() => {
      curtain.value = { ...curtain.value, show: false }
      curtainTimer = null
    }, 1800)
  }
)

/** ?debug=1：显示视口与舞台实际尺寸，现场核对缩放是否生效 */
const debugOn = new URLSearchParams(typeof location === 'undefined' ? '' : location.search).get('debug') === '1'
const dbgText = ref('')
let dbgTimer: ReturnType<typeof setInterval> | null = null

/** 版本检测：启动时与每 60 秒比对 /api/version，发现新构建在角落提示刷新 */
const newVersion = ref(false)
let versionTimer: ReturnType<typeof setInterval> | null = null
/** Render 免费实例 15 分钟无请求会休眠重启；大屏保持打开时定时心跳，确保整场数据不因休眠丢失 */
let keepAliveTimer: ReturnType<typeof setInterval> | null = null
function keepAlive() {
  if (typeof location === 'undefined' || location.protocol === 'file:') return
  fetch(`/api/health?keepalive=${Date.now()}`, { cache: 'no-store' }).catch(() => {})
}

async function checkVersion() {
  if (typeof location === 'undefined' || location.protocol === 'file:') return
  try {
    const res = await fetch(`/api/version?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return
    const info = (await res.json()) as { version?: string; buildTime?: string }
    if (info.version !== BUILD_VERSION || (BUILD_TIME && info.buildTime !== BUILD_TIME)) newVersion.value = true
  } catch {
    /* 服务重启或离线时忽略，下一轮再试 */
  }
}

function reloadPage() {
  location.reload()
}

interface StageInfo {
  vw?: number
  vh?: number
  iw?: number
  ih?: number
  dpr?: number
  scale?: number
}

/** 缩放只由 index.html 的 __stageFit 计算；这里最多用 rAF 合并一次调用，绝不回写 DOM */
let fitRaf = 0
function scheduleFit() {
  if (fitRaf) return
  const raf =
    window.requestAnimationFrame ??
    ((fn: FrameRequestCallback) => window.setTimeout(() => fn(performance.now()), 16))
  fitRaf = raf(() => {
    fitRaf = 0
    const run = (window as unknown as { __stageFit?: () => void }).__stageFit
    if (typeof run === 'function') run()
    updateDebug()
  })
}
/** 仅刷新 ?debug=1 面板，不触发重算，避免 fit ↔ stagefit 递归 */
function onStageFit() {
  updateDebug()
}

function updateDebug() {
  if (!debugOn) return
  const info = ((window as unknown as { __stageInfo?: StageInfo }).__stageInfo ?? {}) as StageInfo
  const rect = stageEl.value?.getBoundingClientRect()
  const vw = info.vw ?? 0
  const vh = info.vh ?? 0
  const offX = rect && vw ? Math.round(rect.left - (vw - rect.width) / 2) : 0
  const offY = rect && vh ? Math.round(rect.top - (vh - rect.height) / 2) : 0
  dbgText.value = [
    `viewport  ${Math.round(vw)} × ${Math.round(vh)}   inner ${info.iw ?? 0} × ${info.ih ?? 0}   dpr ${info.dpr ?? 1}`,
    `stage     ${rect ? `${Math.round(rect.width)} × ${Math.round(rect.height)} @ (${Math.round(rect.left)}, ${Math.round(rect.top)})` : '—'}`,
    `scale     ${Number(info.scale ?? 0).toFixed(4)}`,
    `居中偏差  ${offX} px / ${offY} px（0 为完全居中）`,
    `build     ${BUILD_TAG}`
  ].join('\n')
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
    e.preventDefault()
    stepPage(1)
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
    e.preventDefault()
    stepPage(-1)
  } else if (/^[1-8]$/.test(e.key)) {
    jumpPage(PAGE_ORDER[Number(e.key) - 1])
  } else if (e.key === 'h' || e.key === 'H') {
    barOpen.value = !barOpen.value
    setUiVisible(true)
  } else if (e.key === 'm' || e.key === 'M') {
    void toggleSound()
  } else if (e.key === ' ') {
    e.preventDefault()
    toggleAuto()
  }
}

onMounted(() => {
  scheduleFit()
  window.addEventListener('resize', scheduleFit)
  window.addEventListener('orientationchange', scheduleFit)
  window.addEventListener('stagefit', onStageFit)
  document.addEventListener('fullscreenchange', scheduleFit)
  document.addEventListener('visibilitychange', checkVersion)
  window.addEventListener('keydown', onKey)
  initScreen()
  void checkVersion()
  versionTimer = setInterval(() => void checkVersion(), 60_000)
  keepAlive()
  keepAliveTimer = setInterval(keepAlive, 240_000)
  if (debugOn) dbgTimer = setInterval(updateDebug, 700)
})

onUnmounted(() => {
  window.removeEventListener('resize', scheduleFit)
  window.removeEventListener('orientationchange', scheduleFit)
  window.removeEventListener('stagefit', onStageFit)
  document.removeEventListener('fullscreenchange', scheduleFit)
  document.removeEventListener('visibilitychange', checkVersion)
  window.removeEventListener('keydown', onKey)
  if (versionTimer) clearInterval(versionTimer)
  if (curtainTimer) clearTimeout(curtainTimer)
  if (keepAliveTimer) clearInterval(keepAliveTimer)
  if (debugOn && dbgTimer) clearInterval(dbgTimer)
})

function onTableCount(e: Event) {
  const v = Number((e.target as HTMLSelectElement).value)
  tables.value = v
  setTableCount(v)
}
</script>

<template>
  <div ref="stageEl" class="stage">
    <div class="bg"></div>
    <div class="frame"><i></i><i></i><i></i><i></i></div>

    <HudBar />
    <AmountRail />

    <main class="viewport" :data-page="session.page">
      <component :is="currentScene" :key="sceneKey" />
    </main>

    <Transition name="curtain-fade">
      <div v-if="curtain.show" :key="curtain.key" class="phase-curtain" aria-hidden="true">
        <div class="pc-sweep"></div>
        <div class="pc-inner">
          <i class="pc-line l"></i>
          <span class="pc-title">{{ curtain.cn }}</span>
          <span class="pc-en">{{ curtain.en }}</span>
          <i class="pc-line r"></i>
        </div>
      </div>
    </Transition>

    <StatusBar />
  </div>

  <div v-if="debugOn" class="dbg">{{ dbgText }}</div>

  <div v-if="screenNotice" class="screen-toast">{{ screenNotice }}</div>

  <!-- 大屏操作模式：自定义光标与二次确认层都挂在舞台外，缩放后仍是屏幕像素尺寸 -->
  <ScreenCursor v-if="screenControlOn" />
  <ActionConfirm v-if="confirmRequest" />

  <button v-if="newVersion" id="versionToast" class="version-toast" type="button" @click="reloadPage">
    检测到新版本，点击刷新
  </button>

  <div v-if="uiVisible && !live" class="proto-bar" :class="{ show: barOpen }">
    <button v-if="!barOpen" class="peek" @click="barOpen = true">⚙ 演示控制</button>
    <template v-else>
      <div class="grp">
        <button
          v-for="(p, i) in PAGE_ORDER"
          :key="p"
          :class="{ on: session.page === p }"
          @click="jumpPage(p)"
        >
          {{ i + 1 }} {{ PAGE_LABEL[p] }}
        </button>
      </div>
      <div class="sep"></div>
      <button @click="stepPage(-1)">← 上一页</button>
      <button @click="stepPage(1)">下一页 →</button>
      <div class="sep"></div>
      <button :class="{ on: auto }" @click="toggleAuto">
        {{ live ? '实时数据' : auto ? '⏸ 暂停演示' : '▶ 自动演示' }}
      </button>
      <button :class="{ on: soundOn }" @click="toggleSound">音效：{{ soundOn ? '开' : '关' }}</button>
      <div class="sep"></div>
      <select :value="tables" @change="onTableCount" title="桌数 1–12">
        <option v-for="n in 12" :key="n" :value="n">{{ n }} 桌</option>
      </select>
      <span class="note">{{ SFX_NOTE }}</span>
      <span class="tip">← → 切页 · 1–8 直达 · 空格 演示 · H 收起 · M 音效</span>
      <button @click="barOpen = false">收起</button>
    </template>
  </div>
</template>
