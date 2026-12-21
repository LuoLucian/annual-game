<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { session } from '../store'
import { fmtAmount, pad2 } from '../core/money'
import { requestScreenAction, screenAction, screenBusy, screenControlOn } from '../core/actions'
import { railRevealHold } from '../core/drawFx'
import CaseBox from '../components/CaseBox.vue'

type DrawPhase = 'idle' | 'rolling' | 'locking' | 'flying' | 'done'

const t = computed(
  () => session.tables.find((x) => x.no === session.currentTableNo) ?? session.tables[0]
)
const initial = computed(() => t.value.cases.find((c) => c.status === 'initial'))
const isBudget = computed(() => session.config.amountMode === 'budget')
const drawn = computed(() => !isBudget.value || !!t.value.amountsDrawn)
const amounts = computed(() => {
  if (isBudget.value) return (t.value.amounts ?? []).slice().sort((a, b) => a - b)
  return session.config.caseAmounts.map((a) => a.amount)
})

/* 大屏抽取动画：12 个金额滚动 → 逐个锁定 → 缩小飞入右侧十二档奖池 */
const drawing = ref(false)
const drawPhase = ref<DrawPhase>('idle')
const rollValues = ref<number[]>([])
const lockedCount = ref(0)
const justDrawn = ref(false)
const rollGridEl = ref<HTMLElement | null>(null)

let rollTimer: ReturnType<typeof setInterval> | null = null
let justDrawnTimer: ReturnType<typeof setTimeout> | null = null
let rollTarget: number[] | null = null
let animating = false

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const drawStageTitle = computed(() => {
  if (drawPhase.value === 'locking') return '本桌 12 档奖金揭晓'
  if (drawPhase.value === 'flying') return '正在写入本桌奖池'
  return '正在抽取本桌 12 档奖金'
})
const drawStageTip = computed(() => {
  if (drawPhase.value === 'locking') return '金额逐个锁定中…'
  if (drawPhase.value === 'flying') return '即将落入大屏十二档奖池…'
  return '12 个金额随机滚动中…'
})

/** 大屏点选初始箱：第一次点击弹确认，第二次点击确认后才提交（预算模式需先完成本桌金额抽取） */
const canPick = computed(
  () =>
    screenControlOn.value &&
    drawn.value &&
    !drawing.value &&
    !initial.value &&
    t.value.stage === 'selecting'
)
const canDraw = computed(
  () =>
    isBudget.value &&
    !drawn.value &&
    !drawing.value &&
    t.value.stage === 'selecting' &&
    screenControlOn.value &&
    !screenBusy.value
)

function pick(c: { no: number; status: string }) {
  if (!canPick.value || c.status === 'opened') return
  requestScreenAction('select', { caseNo: c.no })
}

/** 滚动中的随机金额：未拿到结果时按基础档位随机缩放；拿到结果后围绕最终值抖动 */
function jitterAmounts(target?: number[] | null): number[] {
  if (!target) {
    const base = session.config.caseAmounts.map((a) => a.amount)
    const scale = 0.45 + Math.random() * 1.5
    return base.map((v) =>
      Math.max(500, Math.round((v * scale * (0.55 + Math.random() * 0.9)) / 500) * 500)
    )
  }
  return target.map((v) =>
    Math.max(500, Math.round((v * (0.52 + Math.random() * 0.92)) / 500) * 500)
  )
}

function stopRollTimer() {
  if (rollTimer) clearInterval(rollTimer)
  rollTimer = null
}

function startRolling() {
  stopRollTimer()
  railRevealHold.value = true
  drawing.value = true
  drawPhase.value = 'rolling'
  rollTarget = null
  lockedCount.value = 0
  justDrawn.value = false
  rollValues.value = jitterAmounts(null)
  rollTimer = setInterval(() => {
    rollValues.value = jitterAmounts(rollTarget)
  }, 70)
}

function abortDraw() {
  stopRollTimer()
  railRevealHold.value = false
  drawing.value = false
  drawPhase.value = 'idle'
  rollTarget = null
  lockedCount.value = 0
}

async function waitForTargets(timeoutMs = 2200): Promise<number[] | null> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const arr = t.value.amounts
    if (Array.isArray(arr) && arr.length >= 12) {
      rollTarget = arr.slice().sort((a, b) => a - b)
      return rollTarget
    }
    await sleep(40)
  }
  return null
}

async function flyToPanel(count: number) {
  await nextTick()
  const cells = Array.from(rollGridEl.value?.querySelectorAll<HTMLElement>('.dr-cell') ?? [])
  // 飞入大屏顶部「剩余金额」轨道（替换上面的 12 个金额）
  const targets = Array.from(
    document.querySelectorAll<HTMLElement>('.tier-rail .tier-chip')
  )
  if (!cells.length || cells.length !== count || targets.length !== count) {
    await sleep(320)
    return
  }
  drawPhase.value = 'flying'
  let maxDur = 0
  cells.forEach((el, i) => {
    const target = targets[i]
    if (!target) return
    const r = el.getBoundingClientRect()
    const tr = target.getBoundingClientRect()
    if (!r.width || !tr.width) return
    const dx = tr.left + tr.width / 2 - (r.left + r.width / 2)
    const dy = tr.top + tr.height / 2 - (r.top + r.height / 2)
    const scale = Math.max(0.22, Math.min(0.62, tr.height / r.height))
    const delay = i * 22
    maxDur = Math.max(maxDur, delay + 560)
    el.animate(
      [
        { transform: 'translate(0, 0) scale(1)', opacity: 1, filter: 'blur(0)' },
        { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.2, filter: 'blur(1px)' }
      ],
      { duration: 560, delay, easing: 'cubic-bezier(.22,.85,.3,1)', fill: 'forwards' }
    )
  })
  await sleep(maxDur + 70)
}

async function runDrawReveal(startedAt: number) {
  try {
    const target = await waitForTargets(2200)
    if (!target) {
      abortDraw()
      return
    }
    const elapsed = Date.now() - startedAt
    if (elapsed < 1250) await sleep(1250 - elapsed)

    // 逐个锁定 12 个金额
    stopRollTimer()
    drawPhase.value = 'locking'
    for (let i = 0; i < target.length; i++) {
      lockedCount.value = i + 1
      rollValues.value = rollValues.value.map((v, idx) =>
        idx <= i
          ? target[idx]
          : Math.max(500, Math.round((target[idx] * (0.5 + Math.random() * 0.9)) / 500) * 500)
      )
      await sleep(72)
    }
    rollValues.value = target.slice()
    lockedCount.value = target.length
    await sleep(340)

    // 缩小飞入大屏顶部「剩余金额」轨道的每个金额格，落定后替换上方金额
    await flyToPanel(target.length)
    railRevealHold.value = false
    drawing.value = false
    drawPhase.value = 'done'
    justDrawn.value = true
    if (justDrawnTimer) clearTimeout(justDrawnTimer)
    justDrawnTimer = setTimeout(() => {
      justDrawn.value = false
    }, 1300)
  } finally {
    stopRollTimer()
    railRevealHold.value = false
    animating = false
  }
}

async function drawAmounts() {
  if (!canDraw.value || animating) return
  animating = true
  startRolling()
  const startedAt = Date.now()
  const ok = await screenAction('draw_amounts')
  if (!ok) {
    abortDraw()
    animating = false
    return
  }
  await runDrawReveal(startedAt)
}

/** 后台兜底点击抽取时，大屏同样播放抽取动画 */
watch(drawn, (now, prev) => {
  if (isBudget.value && now && !prev && !animating) {
    animating = true
    startRolling()
    void runDrawReveal(Date.now())
  }
})

onUnmounted(() => {
  stopRollTimer()
  railRevealHold.value = false
  if (justDrawnTimer) clearTimeout(justDrawnTimer)
})
</script>

<template>
  <section class="scene active">
    <div class="scene-head">
      <div class="scene-title">
        <span class="cn">选择初始箱</span><span class="en">Pick Your Case</span>
      </div>
      <div class="scene-note">
        <template v-if="isBudget && !drawn">预算动态档位 · 每桌初始化抽取一次</template>
        <template v-else-if="canPick">点箱子后需再确认一次 · 后台按钮同样可用</template>
        <template v-else>选中后由后台代确认锁定 · 金额结算时揭晓</template>
      </div>
    </div>

    <div
      class="select-grid"
      :class="{
        'draw-locked': isBudget && (!drawn || drawing),
        'just-drawn': justDrawn
      }"
    >
      <div v-if="isBudget && !drawn && !drawing" class="draw-gate">
        <div class="dg-kicker">预 算 动 态 档 位 · 每桌仅 1 次</div>
        <div class="dg-title">抽取本桌 12 档奖金</div>
        <p class="dg-desc">
          奖励档位随机抽取：十位取整到 10、百位及以上取整到 100，12 档互不重复；<br />
          顶奖 ¥2,000–¥4,000 随机，已兑付多则大奖概率下调，已兑付少则上调。
        </p>
        <button
          class="dg-btn"
          type="button"
          data-screen-hit="1"
          :disabled="!canDraw"
          @click="drawAmounts"
        >
          <span class="dg-spark">✦</span>
          点击抽取本桌金额
          <span class="dg-spark">✦</span>
        </button>
        <p v-if="!screenControlOn" class="dg-tip">大屏操作模式已关闭，请在后台点击「抽取本桌金额」</p>
      </div>

      <!-- 抽取动画：12 个金额随机滚动 → 逐个锁定 → 缩小飞入右侧奖池 -->
      <div v-else-if="drawing" class="draw-stage" :class="'phase-' + drawPhase">
        <div class="ds-kicker">预算动态档位 · 员工 {{ t.no }} 桌</div>
        <div class="ds-title">{{ drawStageTitle }}</div>
        <div ref="rollGridEl" class="dr-grid">
          <div
            v-for="(v, i) in rollValues"
            :key="i"
            class="dr-cell"
            :class="{ locked: i < lockedCount, active: i === lockedCount }"
          >
            <span class="dr-cur">¥</span>
            <span class="dr-num">{{ fmtAmount(v) }}</span>
          </div>
        </div>
        <p class="ds-tip">{{ drawStageTip }}</p>
      </div>

      <div class="case-grid">
        <CaseBox
          v-for="c in t.cases"
          :key="c.no"
          :item="c"
          mode="select"
          :selected-at="c.status === 'initial' ? t.initialSelectedAt ?? 0 : 0"
          :initial-no="t.initialNo"
          :actionable="canPick && c.status === 'sealed'"
          @click="pick(c)"
        />
      </div>

      <aside class="side-panel">
        <div class="info-card">
          <div class="k">当 前 挑 战</div>
          <div class="v">员工 {{ t.no }} 桌 · 桌代表</div>
          <p class="hint" style="margin-top: 8px">
            桌代表无独立设备：可由大屏点选或后台代选，两种方式都会记录日志。
          </p>
        </div>
        <div class="info-card">
          <div class="k">初 始 箱</div>
          <div class="v money gold" style="font-size: 44px">
            {{ initial ? '#' + pad2(initial.no) : '待选择' }}
          </div>
          <p class="hint" style="margin-top: 6px">
            金额保密至结算环节；未选中箱子保持背面状态。
          </p>
        </div>
        <div class="info-card" style="flex: 1">
          <div class="k">十 二 档 奖 池</div>
          <div v-if="isBudget && !drawn" class="value-list pending">
            <span class="pending-pill">等待本桌抽取金额</span>
          </div>
          <div v-else class="value-list" :class="{ 'just-drawn': justDrawn }">
            <span
              v-for="(a, i) in amounts"
              :key="a + '-' + i"
              :class="{ max: i === amounts.length - 1, used: t.cases.find((c) => c.amount === a && c.status === 'opened') }"
              :style="justDrawn ? { animationDelay: i * 32 + 'ms' } : undefined"
            >
              {{ fmtAmount(a) }}
            </span>
          </div>
          <div v-if="!isBudget" class="tier-legend">
            <span class="t1"><i></i>保底 10–20</span>
            <span class="t2"><i></i>低奖 50–300</span>
            <span class="t3"><i></i>中奖 500–800</span>
            <span class="t4"><i></i>高奖 1,200–2,500</span>
            <span class="t5"><i></i>终极大奖 3,000</span>
          </div>
          <p v-else class="hint" style="margin-top: 12px">
            预算动态模式：按固定玩法比例随机生成并按位数取整（十位取整到 10，百位及以上取整到 100），顶奖 ¥2,000–¥4,000 随机；已兑付多则大奖概率下调，已兑付少则上调。
          </p>
          <p class="hint" style="margin-top: 14px">
            箱内金额归整桌所有，由整桌员工共同分配；每桌仅 1 次银行家 AI 提示，仅银行家本机可见。
          </p>
        </div>
      </aside>
    </div>
  </section>
</template>
