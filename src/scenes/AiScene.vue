<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { aiRevealed, now, session, table } from '../store'
import { fmtAmount, fmtSignedMoney } from '../core/money'
import { remainingAmounts } from '../core/match'
import { aiSummary, recommendationCn, recommendationText } from '../core/ai'
import { audio } from '../core/audio'
import { screenAction, screenBusy } from '../core/actions'

const t = computed(() => table.value)
const rep = computed(() => t.value.ai)
const offer = computed(() => rep.value?.offer ?? 0)
const revealed = computed(() => aiRevealed.value && !!rep.value)
const remain = computed(() => rep.value?.remaining ?? remainingAmounts(t.value))
const evMax = computed(() => Math.max(display('evContinue'), offer.value, 1))
const acceptW = computed(() => Math.round((display('evDeal') / evMax.value) * 100))
const chipsLimit = computed(() => remain.value)
/** 本次 AI 结论绑定的报价版本（大屏明确标注基于第几次报价） */
const basedVersion = computed(() => rep.value?.offerVersion ?? t.value.aiOfferVersion ?? t.value.offerSeq ?? 0)

// 计算过程数字滚动跳变：只展示随机跳动的占位数字，结论出现后才显示真实值
const roll = reactive({
  min: 0,
  max: 0,
  mean: 0,
  median: 0,
  pAbove: 0,
  pEqual: 0,
  pBelow: 0,
  countAbove: 0,
  countEqual: 0,
  countBelow: 0,
  evDeal: 0,
  evContinue: 0,
  evDiff: 0
})
let rollTimer: ReturnType<typeof setInterval> | null = null

function rollOnce() {
  if (revealed.value) return
  const amounts = remain.value.length ? remain.value : [1000]
  const lo = amounts[0]
  const hi = amounts[amounts.length - 1]
  const pick = () => lo + Math.round(Math.random() * (hi - lo))
  roll.min = pick()
  roll.max = pick()
  roll.mean = pick()
  roll.median = pick()
  const a = Math.round(Math.random() * 100)
  const b = Math.round(Math.random() * (100 - a))
  roll.pAbove = a
  roll.pEqual = b
  roll.pBelow = 100 - a - b
  roll.countAbove = Math.round(Math.random() * amounts.length)
  roll.countEqual = Math.round(Math.random() * 2)
  roll.countBelow = Math.max(0, amounts.length - roll.countAbove - roll.countEqual)
  roll.evDeal = offer.value
  roll.evContinue = pick()
  roll.evDiff = roll.evContinue - roll.evDeal
}

function display(key: keyof typeof roll): number {
  if (revealed.value && rep.value) {
    const src = rep.value as unknown as Record<string, number>
    return Number(src[key] ?? 0)
  }
  return roll[key]
}

/** 概率展示（真实值 0–1，滚动占位值已是百分数） */
function probPct(key: 'pAbove' | 'pEqual' | 'pBelow'): number {
  if (revealed.value && rep.value) return Math.round(Number(rep.value[key] ?? 0) * 100)
  return Math.round(roll[key])
}

// 结论出现前，进度条按真实剩余等待时间走完（默认 5 秒，可由 aiRevealSec 配置）
const waitSec = ref(5)
const returnLeft = computed(() =>
  session.aiReturnAt ? Math.max(0, Math.ceil((session.aiReturnAt - now.value) / 1000)) : 0
)

onMounted(() => {
  waitSec.value = Math.max(1, Math.round((session.aiRevealAt - Date.now()) / 1000))
  rollOnce()
  rollTimer = setInterval(rollOnce, 90)
  audio.play('ai')
})
onUnmounted(() => {
  if (rollTimer) clearInterval(rollTimer)
})

/** 员工侧 AI 分析可立即返回报价页，不等自动返回倒计时 */
function returnFromAi() {
  if (screenBusy.value) return
  void screenAction('return_ai')
}
</script>

<template>
  <section class="scene active">
    <div class="scene-head">
      <div class="scene-title">
        <span class="cn">AI 概率分析</span><span class="en">Probability Insight</span>
      </div>
      <div class="scene-note ai-head-right">
        <span>
          第 <b style="color: var(--ai)">{{ basedVersion }}</b> 次报价 · 报价
          <b style="color: var(--gold-200)">¥{{ fmtAmount(offer) }}</b> · 本桌 AI 已用
          <b style="color: var(--ai)">{{ t.aiCount ?? 0 }} / {{ session.config.aiPerTable }}</b>
        </span>
        <button
          class="ai-back-btn"
          type="button"
          data-screen-hit="1"
          :disabled="screenBusy"
          @click="returnFromAi"
        >
          ← 立即返回报价页
        </button>
      </div>
    </div>

    <div class="ai-layout">
      <div class="ai-steps">
        <!-- 01 剩余金额 -->
        <div class="ai-step">
          <div class="step-head">
            <span class="no">01</span>
            <span class="t">剩余金额</span>
            <span class="s">{{ remain.length }} 箱 · 含初始箱</span>
          </div>
          <div class="remain-chips">
            <span
              v-for="a in chipsLimit"
              :key="a"
              :class="{ hi: a > offer, eq: a === offer }"
            >{{ fmtAmount(a) }}</span>
          </div>
          <div class="ai-stats">
            <div class="st"><div class="k2">最 小 值</div><div class="v2">¥{{ fmtAmount(display('min')) }}</div></div>
            <div class="st"><div class="k2">中 位 数</div><div class="v2">¥{{ fmtAmount(display('median')) }}</div></div>
            <div class="st"><div class="k2">最 大 值</div><div class="v2">¥{{ fmtAmount(display('max')) }}</div></div>
            <div class="st"><div class="k2">平 均 值</div><div class="v2">¥{{ fmtAmount(display('mean')) }}</div></div>
          </div>
          <div class="step-note">{{ remain.length }} 个可能金额，含初始箱未知值。</div>
        </div>

        <!-- 02 开出概率 -->
        <div class="ai-step">
          <div class="step-head">
            <span class="no">02</span>
            <span class="t">开出概率</span>
            <span class="s">对比报价 ¥{{ fmtAmount(offer) }}</span>
          </div>
          <div class="prob-dist">
            <div class="pd-row">
              <span class="n">高于 ¥{{ fmtAmount(offer) }}</span>
              <div class="pd-track"><i :style="{ width: probPct('pAbove') + '%' }"></i></div>
              <span class="p">{{ probPct('pAbove') }}%</span>
            </div>
            <div class="pd-row">
              <span class="n">等于 ¥{{ fmtAmount(offer) }}</span>
              <div class="pd-track"><i :style="{ width: probPct('pEqual') + '%' }"></i></div>
              <span class="p">{{ probPct('pEqual') }}%</span>
            </div>
            <div class="pd-row low">
              <span class="n">低于 ¥{{ fmtAmount(offer) }}</span>
              <div class="pd-track"><i :style="{ width: probPct('pBelow') + '%' }"></i></div>
              <span class="p">{{ probPct('pBelow') }}%</span>
            </div>
          </div>
          <div class="prob-split">
            <span class="up">{{ display('countAbove') }} 箱高</span>
            <span class="eq">{{ display('countEqual') }} 箱持平</span>
            <span class="down">{{ display('countBelow') }} 箱低</span>
          </div>
          <div class="step-note">
            {{ display('countAbove') }} 高于 · {{ display('countEqual') }} 持平 ·
            {{ display('countBelow') }} 低于报价。
          </div>
        </div>

        <!-- 03 期望收益 -->
        <div class="ai-step">
          <div class="step-head">
            <span class="no">03</span>
            <span class="t">期望收益</span>
            <span class="s">继续 vs 接受</span>
          </div>
          <div class="ev-chart">
            <div class="ev-row accept">
              <span class="n">接受报价</span>
              <div class="ev-track"><i :style="{ width: acceptW + '%' }"></i></div>
              <span class="num">¥{{ fmtAmount(display('evDeal')) }}</span>
            </div>
            <div class="ev-row cont">
              <span class="n">继续博弈</span>
              <div class="ev-track"><i style="width: 100%"></i></div>
              <span class="num">¥{{ fmtAmount(display('evContinue')) }}</span>
            </div>
          </div>
          <div class="ev-note">
            期望差 <b>{{ fmtSignedMoney(display('evDiff')) }}</b> · 期望值 = 剩余金额平均值
          </div>
          <div class="step-note">
            继续期望 ¥{{ fmtAmount(display('evContinue')) }} · 接受报价 ¥{{ fmtAmount(display('evDeal')) }}
          </div>
        </div>
      </div>

      <!-- 结论：计算过程至少展示 aiRevealSec 秒（默认 5）后才淡入 -->
      <div v-if="revealed" class="ai-conclusion revealed">
        <div class="verdict-side">
          <div class="k">A I 结 论 · 基 于 第 {{ basedVersion }} 次 报 价</div>
          <div class="verdict">
            <span class="en">{{ recommendationText(rep!) }}</span>
            <span class="cn">{{ recommendationCn(rep!) }}</span>
          </div>
          <div class="conf">置信度 <b>{{ rep!.confidence }}</b> · 仅供桌代表参考</div>
        </div>
        <div class="why">
          <p><b>为什么：</b>{{ aiSummary(rep!) }}</p>
          <p class="risk"><b>但要注意：</b>{{ rep!.risks[0] }}</p>
        </div>
        <div v-if="returnLeft > 0" class="ai-return">
          <span>结论展示中 · 约 <b>{{ returnLeft }}</b> 秒后自动返回主大屏</span>
          <div class="bar"><i :style="{ width: Math.min(100, (returnLeft / (session.config.aiReturnSec || 8)) * 100) + '%' }"></i></div>
          <button
            class="ai-return-now"
            type="button"
            data-screen-hit="1"
            :disabled="screenBusy"
            @click="returnFromAi"
          >
            立即返回
          </button>
        </div>
      </div>

      <div v-else class="ai-pending" :style="{ '--ai-wait': waitSec + 's' }">
        <div class="row1">
          <span class="dot3"><i></i><i></i><i></i></span>
          <span class="t">AI 正在计算本桌概率</span>
          <span class="s">结论将在三步计算展示完成后给出</span>
        </div>
        <div class="steps">
          <b>01</b> 剩余金额 <i>→</i> <b>02</b> 开出概率 <i>→</i> <b>03</b> 期望收益
        </div>
        <div class="bar"><i></i></div>
        <div class="foot">
          <span>数据来自本桌剩余箱子的真实金额，概率由系统计算</span>
          <span>AI 仅作现场参考</span>
        </div>
      </div>

      <div class="ai-foot">
        <div class="disclaimer">
          <i>i</i>AI 按剩余箱子金额计算，仅作现场参考；最终选择由桌代表决定
        </div>
      </div>
    </div>
  </section>
</template>
