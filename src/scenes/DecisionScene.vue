<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { table } from '../store'
import { fmtAmount } from '../core/money'
import { currentRound, lastOffer } from '../core/match'
import { recommendationText } from '../core/ai'
import { audio } from '../core/audio'
import { screenAction, screenBusy, screenControlOn } from '../core/actions'

const t = computed(() => table.value)
const decision = computed(() => t.value.decision ?? 'deal')
const isDeal = computed(() => decision.value === 'deal')
const offer = computed(() => lastOffer(t.value) ?? 0)
const votes = computed(() => currentRound(t.value).votes)
const aiText = computed(() =>
  t.value.ai ? `${recommendationText(t.value.ai)}（仅参考）` : '未使用'
)

/** 成交：5 秒后自动进入结算画面（无需后台确认）；不成交：10 秒后自动回开箱页，期间可点击立即返回 */
const remain = ref(isDeal.value ? 5 : 10)
let tick: ReturnType<typeof setInterval> | null = null

function returnOpening() {
  if (!screenControlOn.value || screenBusy.value) return
  void screenAction('return_opening')
}

onMounted(() => {
  audio.play(isDeal.value ? 'deal' : 'nodeal')
  tick = setInterval(() => {
    if (remain.value > 0) remain.value -= 1
  }, 1000)
})
onUnmounted(() => {
  if (tick) clearInterval(tick)
})
</script>

<template>
  <section class="scene active">
    <div class="decision-wrap" :class="isDeal ? 'deal' : 'nodeal'">
      <div class="rays"></div>
      <div class="decision-kicker">桌 代 表 最 终 决 策</div>
      <div class="decision-name">
        <span class="en">{{ isDeal ? '成 交' : '继 续 开 箱' }}</span>
        <span class="cn">{{ isDeal ? '接受银行家报价' : '拒绝报价，继续开箱' }}</span>
      </div>
      <div class="decision-sub">
        {{
          isDeal
            ? `接受银行家 ¥${fmtAmount(offer)} 报价 · 整桌奖金锁定`
            : `拒绝 ¥${fmtAmount(offer)} 报价 · 回到开箱继续下一批`
        }}
      </div>
      <div class="stamp">桌代表确认</div>
      <div class="decision-meta">
        <div class="m">
          <div class="k">本 批 投 票</div>
          <div class="v">{{ votes.deal }} : {{ votes.noDeal }}</div>
        </div>
        <div class="m">
          <div class="k">本 批 报 价</div>
          <div class="v">¥{{ fmtAmount(offer) }}</div>
        </div>
        <div class="m">
          <div class="k">A I 建 议</div>
          <div class="v" style="font-size: 24px; color: var(--ai)">{{ aiText }}</div>
        </div>
      </div>
      <div class="decision-return">
        <template v-if="!isDeal">
          <span class="dr-count"><b>{{ remain }}</b> 秒后自动返回开箱页</span>
          <button
            v-if="screenControlOn"
            class="dr-btn"
            type="button"
            data-screen-hit="1"
            :disabled="screenBusy"
            @click="returnOpening"
          >
            立即返回开箱
          </button>
        </template>
        <template v-else>
          <span class="dr-count deal"><b>{{ remain }}</b> 秒后自动进入结算画面</span>
        </template>
      </div>
    </div>
  </section>
</template>
