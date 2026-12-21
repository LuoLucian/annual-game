<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { session } from '../store'
import { fmtAmount, pad2 } from '../core/money'
import { currentRound, openedThisRound, remainingCases } from '../core/match'
import { earlyOpenReady, openedCount } from '../core/tiers'
import { requestScreenAction, screenControlOn } from '../core/actions'
import CaseBox from '../components/CaseBox.vue'
import { audio } from '../core/audio'
import chestClosedSrc from '../assets/chest/chest-a.svg'

const t = computed(
  () => session.tables.find((x) => x.no === session.currentTableNo) ?? session.tables[0]
)
const round = computed(() => currentRound(t.value))
const roundOpened = computed(() => openedThisRound(t.value))
const remaining = computed(() => remainingCases(t.value))
const done = computed(() => round.value.openedNos.length >= round.value.targetCount)
const need = computed(() => session.config.earlyOpenAfter ?? 5)
const opened = computed(() => openedCount(t.value))
const canEarly = computed(() => earlyOpenReady(session, t.value))
/** 已结算后强制切回开箱页：改为结算态，避免残留开箱文案 */
const settled = computed(() => !!t.value.settle || t.value.stage === 'settled')
const openedAll = computed(() => t.value.cases.filter((c) => c.status === 'opened'))
const logCases = computed(() => (settled.value ? openedAll.value : roundOpened.value))

const timers: ReturnType<typeof setTimeout>[] = []
const reduceMotion =
  typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false

/** 开箱前选中过渡：先 selected，再 opening，最后 opened */
const SELECT_PREROLL_MS = 180
const OPENING_MS = 1200
const phases = ref<Record<number, 'selected' | 'opening'>>({})

function phase(id: number) {
  return phases.value[id] ?? null
}

function playOpen(no: number) {
  const item = t.value.cases.find((c) => c.no === no)
  // 与开箱状态同帧置位 selected，首帧不会渲染出 opened 外观
  phases.value = { ...phases.value, [no]: 'selected' }
  timers.push(
    setTimeout(() => {
      phases.value = { ...phases.value, [no]: 'opening' }
      audio.play('open')
      timers.push(
        setTimeout(() => {
          audio.play('coin', { tier: item?.tier })
        }, 700)
      )
      timers.push(
        setTimeout(() => {
          const next = { ...phases.value }
          delete next[no]
          phases.value = next
        }, OPENING_MS)
      )
    }, SELECT_PREROLL_MS)
  )
}

onUnmounted(() => timers.forEach(clearTimeout))

/** 大屏点击开箱：第一次点击弹确认层（写明不可撤销），第二次点击确认后提交 */
const canOpen = computed(
  () => screenControlOn.value && !settled.value && t.value.stage !== 'settled' && !done.value
)

function openCase(c: { no: number; status: string }) {
  if (!canOpen.value) return
  if (c.status !== 'sealed' || c.no === t.value.initialNo) return
  requestScreenAction('open', { caseNo: c.no })
}

// 新开箱：只对这一只做过渡，禁止并发
const known = ref(t.value.cases.filter((c) => c.status === 'opened').map((c) => c.no))
watch(
  () => t.value.cases.filter((c) => c.status === 'opened').map((c) => c.no),
  (list) => {
    const fresh = list.filter((no) => !known.value.includes(no))
    known.value = list
    // 降低动效：不播过渡，data-state 直接切到已开
    if (reduceMotion) return
    fresh.forEach((no) => playOpen(no))
  }
)
</script>

<template>
  <section class="scene active">
    <div class="scene-head">
      <div class="scene-title">
        <span class="cn">{{ settled ? '本桌结算' : '开启箱子' }}</span><span class="en">{{ settled ? 'Settlement' : 'Opening Round' }}</span>
      </div>
      <div class="scene-note">
        <template v-if="settled">
          <span class="round-chip">本桌已结算</span>
          &nbsp; 初始箱 #{{ pad2(t.initialNo ?? 0) }} 已揭晓 · 员工已选 · 未开 {{ remaining.length }} 箱
        </template>
        <template v-else>
          <span class="round-chip">第 <b>{{ t.roundNo }}</b> 批 / 共 {{ session.config.rounds }} 批</span>
          &nbsp; 本批已开
          <b style="color: var(--gold-200)">{{ round.openedNos.length }} / {{ round.targetCount }}</b>
          · 剩余 {{ remaining.length }} 箱
          <template v-if="canOpen">&nbsp; · 点箱子后需再确认一次</template>
        </template>
      </div>
    </div>

    <div class="open-layout">
      <div class="open-main">
        <div class="initial-strip">
          <div class="mini-case">
            <img class="mini-chest" :src="chestClosedSrc" alt="" />
            <span class="mini-case-no">{{ pad2(t.initialNo ?? 0) }}</span>
          </div>
          <div class="txt">
            <div class="k">初 始 箱 · {{ settled ? '已 揭 晓' : '已 锁 定' }}</div>
            <div class="v"><b>#{{ pad2(t.initialNo ?? 0) }}</b>{{ settled ? `¥${fmtAmount(t.settle?.caseAmount ?? 0)} · 员工已选` : '金额保密 · 结算时揭晓' }}</div>
          </div>
          <div class="lock">
            <b>{{ settled ? '本桌已结算' : '不参与本轮开箱' }}</b>
            {{ settled ? '初始箱金额已公开' : '无论成交还是继续开箱，结算时公开' }}
          </div>
        </div>

        <div class="open-grid">
          <CaseBox
            v-for="c in t.cases"
            :key="c.no"
            :item="c"
            mode="open"
            :selecting="phase(c.no) === 'selected'"
            :flipping="phase(c.no) === 'opening'"
            :selected-at="c.status === 'initial' ? t.initialSelectedAt ?? 0 : 0"
            :initial-no="t.initialNo"
            :actionable="canOpen && c.status === 'sealed' && c.no !== t.initialNo"
            @click="openCase(c)"
          />
        </div>
      </div>

      <aside class="rail">
        <div class="rail-card">
          <div class="k">{{ settled ? '本 桌 已 开' : '本 批 进 度' }}</div>
          <div class="big">{{ settled ? openedAll.length : round.openedNos.length }} <em>/ {{ settled ? t.cases.length : round.targetCount }} 箱</em></div>
          <div v-if="!settled" class="prog-dots">
            <i
              v-for="i in Math.max(1, round.targetCount)"
              :key="i"
              :class="{ on: i <= round.openedNos.length }"
            ></i>
          </div>
        </div>
        <div class="rail-card">
          <div class="k">剩 余 箱 子</div>
          <div class="big">{{ remaining.length }} <em>{{ settled ? '箱（未开）' : '箱（含初始箱）' }}</em></div>
        </div>
        <div class="rail-card">
          <div class="k">{{ settled ? '本 桌 已 开' : '本 批 已 开' }}</div>
          <div class="open-log">
            <div
              v-for="c in logCases"
              :key="c.no"
              class="row"
              :class="c.tier === 'floor' || c.tier === 'low' ? 'low' : 'high'"
            >
              <span class="c"><b>#{{ pad2(c.no) }}</b>{{ c.tier === 'high' || c.tier === 'max' ? '高奖' : c.tier === 'mid' ? '中奖' : c.tier === 'low' ? '低奖' : '保底' }}</span>
              <span class="a">¥{{ fmtAmount(c.amount) }}</span>
            </div>
            <div v-if="!logCases.length" class="hint" style="font-size: 15px; color: var(--ink-3)">
              {{ settled ? '本桌暂无已开箱子' : '等待后台开启本批第一个箱子' }}
            </div>
          </div>
          <p
            class="hint"
            style="font-size: 14px; color: var(--ink-3); line-height: 1.7; margin-top: 12px"
          >
            {{ settled ? '本桌已结算，不再接受报价与开箱。' : done ? `本批开箱完成，银行家可随时提交报价（本桌还剩 ${Math.max(0, (session.config.offerLimit ?? 3) - (t.offerSeq ?? 0))} 次报价机会）。` : '报价与开箱已解耦：银行家随时可报价，开箱可继续进行。' }}
          </p>
        </div>
        <div class="rail-card" style="flex: 1">
          <div class="k">{{ settled ? '累 计 已 开' : `提 前 开 箱 · ${canEarly ? '已 解 锁' : '未 解 锁'}` }}</div>
          <div class="big">
            {{ settled ? openedAll.length : opened }} <em>/ {{ settled ? t.cases.length : need }} 箱</em>
          </div>
          <div v-if="!settled" class="prog-dots">
            <i v-for="i in Math.max(1, need)" :key="i" :class="{ on: i <= opened }"></i>
          </div>
          <p
            v-if="settled"
            class="hint"
            style="font-size: 14px; color: var(--gold-200); line-height: 1.7; margin-top: 12px"
          >
            初始箱 #{{ pad2(t.initialNo ?? 0) }} 已揭晓 ¥{{ fmtAmount(t.settle?.caseAmount ?? 0) }} · 员工已选
          </p>
          <template v-else>
            <p
              class="hint"
              :style="{ fontSize: '14px', lineHeight: 1.7, marginTop: '12px', color: canEarly ? 'var(--gold-200)' : 'var(--ink-3)' }"
            >
              <template v-if="canEarly">累计开满 {{ need }} 箱，桌代表可随时开自己的箱结束本桌。</template>
              <template v-else>累计开满 {{ need }} 箱后可提前开自己的箱，还差 {{ need - opened }} 箱。</template>
            </p>
            <p class="hint" style="font-size: 13px; color: var(--ink-4); line-height: 1.7; margin-top: 8px">
              提前开箱按箱内金额结算，不计算员工差值；若此时报价高于箱内，报价作废并按差额补入银行家奖金池。
            </p>
          </template>
        </div>
      </aside>
    </div>
  </section>
</template>
