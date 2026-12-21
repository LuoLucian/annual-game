<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { session, now } from '../store'
import { fmtAmount, fmtSignedMoney, hhmm, mmss } from '../core/money'
import { currentRound, remainingCases } from '../core/match'
import { aiSummary, recommendationCn, recommendationText } from '../core/ai'
import { roundLabelSpaced } from '../core/view-labels'
import { requestScreenAction, screenControlOn, screenBusy } from '../core/actions'
import Amount from '../components/Amount.vue'
import { audio } from '../core/audio'

const t = computed(
  () => session.tables.find((x) => x.no === session.currentTableNo) ?? session.tables[0]
)
const round = computed(() => currentRound(t.value))
const offer = computed(() => round.value.offer ?? 0)
const prevRound = computed(() => {
  const list = t.value.rounds.filter((r) => r.no < round.value.no && r.offer != null)
  return list[list.length - 1]
})
const prevOffer = computed(() => prevRound.value?.offer ?? null)
const remaining = computed(() => remainingCases(t.value).length)
const openedTotal = computed(() => t.value.cases.filter((c) => c.status === 'opened').length)
const offerVersion = computed(() => round.value.offerVersion ?? t.value.offerSeq ?? 0)
const offerUsed = computed(() => round.value.offerCount ?? t.value.roundOfferCount ?? 0)
const offerLeftCount = computed(() =>
  Math.max(0, (session.config.offerLimit ?? 2) - offerUsed.value)
)

const dealCount = computed(() => round.value.votes.deal)
const noDealCount = computed(() => round.value.votes.noDeal)
const voted = computed(() => dealCount.value + noDealCount.value)
/** 大屏直接触发 AI 分析：需本桌还有次数且报价待决 */
const aiLeft = computed(() =>
  Math.max(0, (session.config.aiPerTable ?? 1) - (t.value.aiCount ?? 0))
)
const aiReady = computed(
  () =>
    screenControlOn.value &&
    aiLeft.value > 0 &&
    round.value.offer != null &&
    round.value.status === 'open' &&
    t.value.stage !== 'settled'
)

function useAi() {
  if (!aiReady.value || screenBusy.value) return
  requestScreenAction('ai')
}

/** AI 分析返回报价页后保留结论：大屏持续可见，直到进入决策/下一轮 */
const aiReport = computed(() => round.value.offer != null ? t.value.ai ?? null : null)
const aiBasedVersion = computed(
  () => aiReport.value?.offerVersion ?? t.value.aiOfferVersion ?? offerVersion.value
)

/** 大屏桌代表决策：银行家报价待决时，可直接选择成交 / 不成交继续开箱 / 不成交打开初始箱（点击后二次确认） */
const showDecision = computed(
  () => screenControlOn.value && t.value.stage === 'offered' && round.value.offer != null
)
const decisionReady = computed(() => showDecision.value && !screenBusy.value)
/** 累计开满 earlyOpenAfter 箱后才开放「不成交 · 打开初始箱」 */
const earlyNeed = computed(() => Math.max(1, Number(session.config.earlyOpenAfter ?? 5)))
const earlyOpened = computed(
  () => t.value.cases.filter((c) => c.status === 'opened' && c.no !== t.value.initialNo).length
)
const earlyOpenReady = computed(() => earlyOpened.value >= earlyNeed.value)
function decide(decision: 'deal' | 'no_deal') {
  if (!decisionReady.value) return
  requestScreenAction(decision)
}
function openInitial() {
  if (!decisionReady.value || !earlyOpenReady.value) return
  requestScreenAction('open_initial')
}
const dealPct = computed(() => (voted.value ? Math.round((dealCount.value / voted.value) * 100) : 0))
const noDealPct = computed(() => (voted.value ? 100 - dealPct.value : 0))
// 投票分母按已扫码去重人数重算；无扫码数据时回退到配置人数
const voters = computed(() => t.value.voteBase || t.value.joined || 0)
const locked = computed(() => round.value.status === 'locked')
const elapsed = computed(() =>
  round.value.openedAt ? mmss(now.value - round.value.openedAt) : '--:--'
)

const barReveal = ref(false)
const timers: ReturnType<typeof setTimeout>[] = []

onMounted(() => {
  timers.push(setTimeout(() => (barReveal.value = true), 1200))
  timers.push(setTimeout(() => audio.play('offer'), 120))
})
onUnmounted(() => timers.forEach(clearTimeout))

let lastTick = 0
watch(voted, (n, p) => {
  if (n <= p) return
  const ts = Date.now()
  if (ts - lastTick < 80) return
  lastTick = ts
  audio.play('vote')
})
</script>

<template>
  <section class="scene active">
    <div class="scene-head">
      <div class="scene-title">
        <span class="cn">银行家已报价</span><span class="en">Offer Made</span>
      </div>
      <div class="scene-note offer-note">
        <span class="offer-choice-line">银行家已报价，请桌代表做出选择。</span>
        <span class="offer-meta">
          剩余 <b style="color: var(--gold-200)">{{ remaining }}</b> 个箱子 ·
          {{ locked ? '本轮投票已锁定' : '员工投票进行中' }} · 本轮报价
          <b style="color: var(--gold-200)">{{ offerUsed }} / {{ session.config.offerLimit ?? 2 }}</b> 次
        </span>
      </div>
    </div>

    <div class="offer-layout">
      <div class="offer-card">
        <div class="label">
          <span class="l">{{ roundLabelSpaced(round.no) }}</span>
          <span class="round-chip">第 <b>{{ offerVersion }}</b> 次报价</span>
          <span v-if="(round.offerRevisions ?? 0) > 0" class="round-chip">已改价 {{ round.offerRevisions }} 次</span>
        </div>
        <div class="offer-num">
          <Amount :value="offer" gold :delay="160" />
        </div>
        <div class="offer-foot">
          <div class="item">
            <span class="k">剩 余 箱 子</span>
            <span class="v">{{ remaining }} <small>个</small></span>
          </div>
          <template v-if="prevOffer != null">
            <div class="item">
              <span class="k">上 次 报 价</span>
              <span class="v">¥{{ fmtAmount(prevOffer) }}</span>
            </div>
            <div class="item">
              <span class="k">较 上 次</span>
              <span class="v" :class="offer >= prevOffer ? 'up' : 'down'">
                {{ fmtSignedMoney(offer - prevOffer) }}
              </span>
            </div>
          </template>
          <div class="item">
            <span class="k">已 开 箱</span>
            <span class="v">{{ openedTotal }} <small>/ {{ t.cases.length }}</small></span>
          </div>
        </div>

        <!-- AI 辅助决策：分析完成返回大屏后常驻展示 -->
        <div v-if="aiReport" class="ai-verdict" :class="aiReport.recommendation">
          <div class="av-head">
            <span class="av-tag">AI 辅 助 决 策</span>
            <span class="av-ver">基于第 {{ aiBasedVersion }} 次报价 · 置信度 {{ aiReport.confidence }}</span>
          </div>
          <div class="av-main">
            <span class="av-cn">{{ recommendationCn(aiReport) }}</span>
            <span class="av-en">{{ recommendationText(aiReport) }}</span>
          </div>
          <p class="av-why">{{ aiSummary(aiReport) }}</p>
        </div>

        <button
          v-else-if="screenControlOn"
          class="ai-action"
          type="button"
          data-screen-hit="1"
          :disabled="!aiReady || screenBusy"
          @click="useAi"
        >
          <span class="t">{{ aiLeft > 0 ? 'AI 分析' : 'AI 次数已用完' }}</span>
          <span class="s">本桌 {{ session.config.aiPerTable ?? 1 }} 次 · 剩 {{ aiLeft }} 次 · 点两次确认</span>
        </button>

        <!-- 大屏桌代表决策：成交 / 不成交继续开箱 / 不成交打开初始箱 -->
        <div v-if="showDecision" class="decision-bar">
          <div class="db-label">
            <span class="k">桌 代 表 决 策</span>
            <span class="s">点击后需再确认一次</span>
          </div>
          <div class="db-btns" :class="earlyOpenReady ? 'three' : 'two'">
            <button
              class="dec-btn deal"
              type="button"
              data-screen-hit="1"
              :disabled="!decisionReady"
              @click="decide('deal')"
            >
              <span class="t">成 交</span>
              <span class="s">接受 ¥{{ fmtAmount(offer) }} 报价</span>
            </button>
            <button
              class="dec-btn nodeal"
              type="button"
              data-screen-hit="1"
              :disabled="!decisionReady"
              @click="decide('no_deal')"
            >
              <span class="t">不成交 · 继续开箱</span>
              <span class="s">拒绝报价 · 回去继续开箱</span>
            </button>
            <button
              v-if="earlyOpenReady"
              class="dec-btn open-init"
              type="button"
              data-screen-hit="1"
              :disabled="!decisionReady"
              @click="openInitial"
            >
              <span class="t">不成交 · 打开初始箱</span>
              <span class="s">放弃报价 · 与初始箱金额对比结算</span>
            </button>
          </div>
        </div>
      </div>

      <div class="vote-panel">
        <div class="head">
          <span class="t">员 工 投 票</span>
          <span class="live-chip" :class="locked ? 'locked' : voted ? '' : 'waiting'">
            <i></i>{{ locked ? '投票已锁定' : voted ? '投票进行中' : '等待投票' }}
          </span>
        </div>

        <div class="vote-total">
          <div class="n">{{ voted }}<em>/ {{ voters }} 人已投票</em></div>
          <div class="dots">
            <i v-for="i in voters" :key="i" :class="{ on: i <= voted }"></i>
          </div>
        </div>

        <div class="vote-pct" :class="{ empty: voted === 0 }">
          <div class="p deal"><b>{{ dealPct }}%</b><span>成交</span></div>
          <div class="p nodeal"><b>{{ noDealPct }}%</b><span>继续开箱</span></div>
        </div>

        <div class="vote-bar" :class="{ empty: voted === 0, reveal: barReveal }">
          <div class="seg deal" :style="{ width: dealPct + '%' }"></div>
          <div class="seg nodeal" :style="{ width: noDealPct + '%' }"></div>
          <div v-if="voted" class="divider" :style="{ left: dealPct + '%' }"></div>
          <div v-if="!voted" class="vote-empty">等待员工投票…</div>
        </div>

        <div class="vote-cols">
          <div class="vote-col deal">
            <span class="k">成交 · 接受报价</span>
            <span class="v">{{ dealCount }}<em>票</em></span>
          </div>
          <div class="vote-col nodeal">
            <span class="k">继续开箱 · 拒绝报价</span>
            <span class="v">{{ noDealCount }}<em>票</em></span>
          </div>
        </div>

        <div class="vote-foot">
          <div class="vote-extra">
            <div class="ve-item">
              <span class="k">上 批 投 票{{ prevRound ? `（第 ${prevRound.no} 批）` : '' }}</span>
              <span class="v">
                <template v-if="prevRound">{{ prevRound.votes.deal }} : {{ prevRound.votes.noDeal }}
                  <small style="font-size: 13px; color: var(--ink-3); font-family: var(--f-sans); margin-left: 6px; letter-spacing: 1px">已归档</small>
                </template>
                <template v-else>—</template>
              </span>
            </div>
            <div class="ve-item">
              <span class="k">投 票 截 止</span>
              <span class="v txt">{{ locked ? '桌代表已确认' : '下一次报价 / 决策时' }}</span>
            </div>
            <div class="ve-item">
              <span class="k">本 轮 报 价 次 数</span>
              <span class="v">{{ offerUsed }} / {{ session.config.offerLimit ?? 2 }} 次<small style="font-size: 13px; color: var(--ink-3); font-family: var(--f-sans); margin-left: 6px">本轮剩余 {{ offerLeftCount }} 次</small></span>
            </div>
          </div>

          <div class="vote-side">
            <div class="vote-rules">
              <span class="r">银行家报价后自动开放，无需后台手动开始</span>
              <span class="r">提交即锁定，同一员工仅 1 票、不可改票</span>
              <span class="r">银行家改价后旧票作废，需重新投票</span>
              <span class="r">桌代表确认成交 / 不成交后锁定，结果仅作参考</span>
            </div>

            <div class="vote-time">
              <div><span class="k">投 票 开 放</span><span class="v">{{ hhmm(round.openedAt) }}</span></div>
              <div><span class="k">已 持 续</span><span class="v">{{ elapsed }}</span></div>
              <div>
                <span class="k">投 票 状 态</span>
                <span class="v" :style="{ color: locked ? 'var(--gold-200)' : 'var(--deal)' }">
                  {{ locked ? '已锁定' : '投票进行中' }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div class="vote-note">
          投票仅作桌代表参考，<b>最终由桌代表现场决定</b>{{ showDecision ? '；已开启大屏直接确认成交、不成交继续开箱或不成交打开初始箱' : '' }}。
        </div>
      </div>
    </div>
  </section>
</template>
