<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { session, table } from '../store'
import { screenAction, screenBusy } from '../core/actions'
import { fmtAmount, fmtSignedMoney, pad2 } from '../core/money'
import { audio } from '../core/audio'
import CoinBurst from '../components/CoinBurst.vue'
import chestClosedSrc from '../assets/chest/chest-a.svg'
import chestOpenSrc from '../assets/chest/chest-a-open.svg'

const t = computed(() => table.value)
const st = computed(() => t.value.settle)
const isDeal = computed(() => st.value?.decision === 'deal')
const early = computed(() => !!st.value?.earlyOpen)
const autoFinal = computed(() => !!st.value?.autoFinal)
const hasOffer = computed(() => (st.value?.bankerOffer ?? 0) > 0)
/** 不成交打开初始箱且存在银行家报价时，与成交使用同一套双卡对比结算布局 */
const useFaceoff = computed(() => isDeal.value || (early.value && hasOffer.value))
const diff = computed(() => st.value?.employeeDiff ?? 0)
/** 双卡对比差值：始终为「本桌获得 − 未获得」 */
const faceDiff = computed(() =>
  isDeal.value ? diff.value : (st.value?.caseAmount ?? 0) - (st.value?.bankerOffer ?? 0)
)
const faceClass = computed(() => (faceDiff.value > 0 ? 'pos' : faceDiff.value < 0 ? 'neg' : 'zero'))
const faceSummary = computed(() => {
  const d = faceDiff.value
  if (isDeal.value) return diffSummary.value
  if (d > 0) return `初始箱金额比银行家报价高 ¥${fmtAmount(d)} · 本桌按初始箱金额拿奖金`
  if (d < 0) return `初始箱金额比银行家报价低 ¥${fmtAmount(-d)} · 差额计入银行家奖金池`
  return '初始箱金额与银行家报价持平 · 本桌按初始箱金额拿奖金'
})
const nextTable = computed(() => session.tables.find((x) => x.no === t.value.no + 1))
/** 下一桌待开始的员工桌：本桌结算后一键开启 */
const nextWaiting = computed(
  () => session.tables.find((x) => x.no !== t.value.no && x.stage === 'waiting') ?? null
)
function startNextTable() {
  if (!nextWaiting.value || screenBusy.value) return
  audio.play('next')
  void screenAction('start_table', { tableNo: nextWaiting.value.no })
}
function backStandby() {
  if (screenBusy.value) return
  audio.play('click')
  void screenAction('standby')
}
const prizeTotal = computed(() =>
  session.tables.reduce((sum, x) => sum + (x.settle?.employeePrize ?? 0), 0)
)
const modeClass = computed(() =>
  isDeal.value ? 'deal' : early.value || autoFinal.value ? 'early' : 'nodeal'
)
const modeLabel = computed(() =>
  early.value
    ? hasOffer.value
      ? '不成交 · 已打开初始箱'
      : '已提前开箱'
    : autoFinal.value
      ? '11 箱开满 · 自动终局'
      : isDeal.value
        ? '已成交'
        : '继续开箱'
)
const diffSummary = computed(() => {
  const d = diff.value
  if (d > 0) return `成交价比初始箱高 ¥${fmtAmount(d)} · 整桌相对多拿`
  if (d < 0) return `成交价比初始箱低 ¥${fmtAmount(-d)} · 整桌相对少拿`
  return '成交价与初始箱持平'
})
/** 银行家端信息：奖金池变化与来源 */
const poolDelta = computed(() => st.value?.bankerDelta ?? st.value?.poolDelta ?? 0)
const poolDeltaClass = computed(() =>
  poolDelta.value > 0 ? 'pos' : poolDelta.value < 0 ? 'neg' : ''
)
const bankerNote = computed(() => {
  const s = st.value
  if (!s) return ''
  if (s.poolDeltaSource === 'deal_diff') {
    const raw = s.poolDeltaRaw ?? 0
    if (raw >= 0) return `成交差价：初始箱比成交价高 ¥${fmtAmount(raw)}，补入银行家奖金池`
    return `成交差价：成交价高于初始箱 ¥${fmtAmount(-raw)}，由银行家奖金池补足${s.clamp === 'bottom' ? '（已触底）' : ''}`
  }
  if (s.poolDeltaSource === 'forfeited_offer') {
    return `最后报价高于初始箱 ¥${fmtAmount(s.forfeitedDelta ?? s.poolDeltaRaw ?? 0)}，差额计入银行家奖金池`
  }
  return '本桌未改变银行家奖金池'
})

/** 结算入场：先播放开启初始箱动画，再揭晓金额并切入对比/奖金画面 */
const reduceMotion =
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
const introPhase = ref<'charge' | 'open' | 'done'>(reduceMotion ? 'done' : 'charge')
/** 对比揭晓：双卡先以各自初始颜色出现，稍后获得方高亮、未获得方暗化 */
const resolved = ref(false)
let introOpenTimer: ReturnType<typeof setTimeout> | null = null
let introDoneTimer: ReturnType<typeof setTimeout> | null = null
let resolveTimer: ReturnType<typeof setTimeout> | null = null
function clearIntroTimers() {
  if (introOpenTimer) clearTimeout(introOpenTimer)
  if (introDoneTimer) clearTimeout(introDoneTimer)
  introOpenTimer = null
  introDoneTimer = null
}
watch(
  introPhase,
  (phase) => {
    if (resolveTimer) {
      clearTimeout(resolveTimer)
      resolveTimer = null
    }
    if (phase === 'done') {
      resolveTimer = setTimeout(() => {
        resolveTimer = null
        resolved.value = true
      }, 650)
    } else {
      resolved.value = false
    }
  },
  { immediate: true }
)
function skipIntro() {
  clearIntroTimers()
  audio.play('click')
  introPhase.value = 'done'
}
onMounted(() => {
  audio.play('settle')
  if (introPhase.value === 'done') return
  introOpenTimer = setTimeout(() => {
    if (introPhase.value === 'charge') {
      introPhase.value = 'open'
      audio.play('chest')
    }
  }, 1150)
  introDoneTimer = setTimeout(() => {
    introOpenTimer = null
    introDoneTimer = null
    introPhase.value = 'done'
  }, 3650)
})
onUnmounted(() => {
  clearIntroTimers()
  if (resolveTimer) clearTimeout(resolveTimer)
})
</script>

<template>
  <section class="scene active">
    <!-- 开初始箱瞬间按箱内金额播放分档爆金币；进入结算后再按本桌最终获得金额播放 -->
    <CoinBurst
      v-if="st && introPhase === 'open'"
      :key="'case-' + (st.settledAt ?? 0) + '-' + (st.caseAmount ?? 0)"
      :amount-cents="st.caseAmount ?? 0"
      mode="chest"
    />
    <CoinBurst
      v-else-if="st && introPhase === 'done'"
      :key="'award-' + (st.settledAt ?? 0) + '-' + (st.employeePrize ?? 0)"
      :amount-cents="st.employeePrize ?? 0"
      mode="award"
    />

    <!-- 结算开场：先开启初始箱、揭晓金额，再进入成交对比/奖金画面 -->
    <Transition name="si-fade">
      <div v-if="st && introPhase !== 'done'" class="settle-intro" :class="introPhase">
        <div class="si-bg"></div>
        <div class="si-top">
          <span class="si-kicker">员工 {{ t.no }} 桌 · 初始箱 #{{ pad2(st.initialNo ?? 0) }}</span>
          <div class="si-title">{{ introPhase === 'charge' ? '开 启 初 始 箱' : '初 始 箱 揭 晓' }}</div>
        </div>
        <div class="si-stage">
          <div class="si-rays"></div>
          <div class="si-glow"></div>
          <div class="si-beam"></div>
          <img class="si-chest closed" :src="chestClosedSrc" alt="初始箱" />
          <img class="si-chest opened" :src="chestOpenSrc" alt="初始箱已开启" />
          <div class="si-amount"><span class="cur">¥</span>{{ fmtAmount(st.caseAmount) }}</div>
        </div>
        <div class="si-sub">
          {{ introPhase === 'charge' ? '正在开启本桌所选初始箱…' : useFaceoff ? '初始箱金额已揭晓 · 即将进入对比' : '初始箱金额已揭晓 · 即将公布本桌奖金' }}
        </div>
        <button class="si-skip" type="button" data-screen-hit="1" @click="skipIntro">跳过动画</button>
      </div>
    </Transition>

    <div class="scene-head">
      <div class="scene-title"><span class="cn">本桌结算</span><span class="en">Settlement</span></div>
      <div class="scene-note">
        员工 {{ t.no }} 桌 · <b style="color: var(--gold-200)">{{ modeLabel }}</b>
      </div>
    </div>

    <div v-if="st && introPhase === 'done'" class="settle-layout settle-simple settle-reveal">
      <!-- 最醒目地标明本桌最终拿到的金额及来源 -->
      <div class="settle-award" :class="isDeal ? 'src-offer' : 'src-case'">
        <span class="sa-k">本桌最终获得</span>
        <span class="sa-src">{{ isDeal ? '来自银行家成交报价' : '来自初始箱金额' }}</span>
        <b>¥{{ fmtAmount(st.employeePrize) }}</b>
      </div>

      <!-- 成交 / 不成交打开初始箱：同一套双卡对比布局，只是获得方不同 -->
      <div v-if="useFaceoff" class="settle-faceoff">
        <div class="so-card offer" :class="resolved ? (isDeal ? 'won' : 'lost') : ''">
          <div class="so-top">
            <span class="so-k">{{ isDeal ? '本桌获得 · 成交金额' : '银行家报价' }}</span>
            <span class="so-badge" :class="{ win: resolved && isDeal }">{{ isDeal ? '✓ 银行家报价' : '✕ 未获得 · 未领取' }}</span>
          </div>
          <div class="so-v"><span class="cur">¥</span>{{ fmtAmount(st.bankerOffer) }}</div>
          <div class="so-sub">
            <template v-if="isDeal">本桌选择成交，按银行家报价发放奖金；成交金额归整桌所有，由本桌全体员工共同分配</template>
            <template v-else>本桌选择不成交并打开初始箱，银行家报价仅用于对照，不作为奖金发放</template>
          </div>
        </div>

        <div class="so-mid">
          <span class="so-vs">VS</span>
          <div class="so-diff-box" :class="faceClass">
            <span>{{ isDeal ? '成交 − 初始箱' : '初始箱 − 银行家报价' }}</span>
            <b>{{ fmtSignedMoney(faceDiff) }}</b>
          </div>
          <span class="so-diff-note" :class="faceClass">{{ faceSummary }}</span>
        </div>

        <div class="so-card src-case" :class="resolved ? (isDeal ? 'lost' : 'won') : ''">
          <div class="so-top">
            <span class="so-k">{{ isDeal ? '初始箱金额' : '本桌获得 · 初始箱金额' }}</span>
            <span class="so-badge" :class="{ win: resolved && !isDeal }">{{ isDeal ? '✕ 未获得 · 未领取' : '✓ 初始箱金额' }}</span>
          </div>
          <div class="so-v"><span class="cur">¥</span>{{ fmtAmount(st.caseAmount) }}</div>
          <div class="so-sub">
            <template v-if="isDeal">#{{ pad2(st.initialNo) }} 初始箱里装的钱；本桌选择成交后仅用于对照，不作为奖金发放</template>
            <template v-else>#{{ pad2(st.initialNo) }} 初始箱里装的钱；本桌选择不成交并打开初始箱，按箱内金额发放奖金，由整桌员工共同分配</template>
          </div>
        </div>
      </div>

      <!-- 无报价时提前开箱 / 自动终局 / 继续开箱：单张大金额卡，清晰直接 -->
      <div v-else class="settle-single won" :class="modeClass">
        <div class="ss-tag">
          {{ early ? '✓ 提前开箱' : autoFinal ? '✓ 11 箱开满 · 自动终局' : '✕ 继续开箱' }}
        </div>
        <div class="ss-win">✓ 本 桌 获 得  ·  初 始 箱 金 额</div>
        <div class="ss-k">员 工 桌 奖 金</div>
        <div class="ss-v"><span class="cur">¥</span>{{ fmtAmount(st.employeePrize) }}</div>
        <div class="ss-sub">
          <template v-if="early">
            累计开满 {{ session.config.earlyOpenAfter ?? 5 }} 箱后提前开启初始箱 #{{ pad2(st.initialNo) }} · 箱内金额作为本桌奖金，由整桌员工共同分配
          </template>
          <template v-else-if="autoFinal">
            11 箱全部开满 · 初始箱 #{{ pad2(st.initialNo) }} 金额 ¥{{ fmtAmount(st.caseAmount) }} 作为本桌奖金，由整桌员工共同分配
          </template>
          <template v-else>
            桌代表选择继续开箱 · 初始箱 #{{ pad2(st.initialNo) }} 金额 ¥{{ fmtAmount(st.caseAmount) }} 作为本桌奖金，由整桌员工共同分配
          </template>
        </div>
      </div>

      <!-- 未成交继续开箱（非提前开箱）：与银行家最后一次报价比较 -->
      <div v-if="!isDeal && !early && hasOffer" class="settle-lastoffer">
        <div class="slo-pair">
          <div class="slo-item offer lost">
            <span>银行家最后一次报价（未获得）</span><b>¥{{ fmtAmount(st.bankerOffer) }}</b>
          </div>
          <span class="slo-vs">VS</span>
          <div class="slo-item src-case won">
            <span>初始箱金额（本桌获得）</span><b>¥{{ fmtAmount(st.caseAmount) }}</b>
          </div>
        </div>
        <div class="slo-note" :class="st.caseAmount >= st.bankerOffer ? 'pos' : 'neg'">
          <template v-if="st.caseAmount > st.bankerOffer">
            开箱金额高于最后报价 ¥{{ fmtAmount(st.caseAmount - st.bankerOffer) }} · 本桌按初始箱金额拿奖金
          </template>
          <template v-else-if="st.caseAmount === st.bankerOffer">
            开箱金额与最后报价持平 · 本桌按初始箱金额拿奖金
          </template>
          <template v-else>
            开箱金额低于最后报价 ¥{{ fmtAmount(st.bankerOffer - st.caseAmount) }} · 差额计入银行家奖金池
          </template>
        </div>
      </div>

      <!-- 银行家端结算信息 -->
      <div class="settle-bankline">
        <div class="sb-item">
          <span>银行家奖金池</span><b>¥{{ fmtAmount(st.poolAfter ?? 0) }}</b>
        </div>
        <div class="sb-item">
          <span>本桌变化</span><b :class="poolDeltaClass">{{ fmtSignedMoney(poolDelta) }}</b>
        </div>
        <div v-if="(st.bankerOffer ?? 0) > 0" class="sb-item">
          <span>银行家报价</span><b>¥{{ fmtAmount(st.bankerOffer) }}</b>
        </div>
        <div class="sb-note">{{ bankerNote }}</div>
      </div>

      <div class="next-hint">
        <span class="dot"></span>
        <template v-if="nextTable">
          下一桌：<b>员工 {{ nextTable.no }} 桌</b> · 请桌代表准备上台
        </template>
        <template v-else>最后一桌已完成 · 即将进入全场总榜</template>
        ｜ 全场累计员工奖金 <b>¥{{ fmtAmount(prizeTotal) }}</b>
      </div>

      <div class="settle-actions">
        <button
          v-if="nextWaiting"
          class="btn-start-next"
          type="button"
          data-screen-hit="1"
          :disabled="screenBusy"
          @click="startNextTable"
        >
          <span class="play">▶</span> 开始下一桌 <small>员工 {{ nextWaiting.no }} 桌</small>
        </button>
        <button
          class="btn-back-standby"
          type="button"
          data-screen-hit="1"
          :disabled="screenBusy"
          @click="backStandby"
        >
          返回待机页选桌
        </button>
        <span class="settle-actions-hint">本桌数据已保存，可继续开启下一桌</span>
      </div>
    </div>
  </section>
</template>
