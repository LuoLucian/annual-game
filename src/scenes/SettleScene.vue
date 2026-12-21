<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { session, table } from '../store'
import { screenAction, screenBusy } from '../core/actions'
import { fmtAmount, fmtSignedMoney, pad2 } from '../core/money'
import { audio } from '../core/audio'

const t = computed(() => table.value)
const st = computed(() => t.value.settle)
const isDeal = computed(() => st.value?.decision === 'deal')
const early = computed(() => !!st.value?.earlyOpen)
const autoFinal = computed(() => !!st.value?.autoFinal)
const source = computed(() => st.value?.poolDeltaSource ?? (isDeal.value ? 'deal_diff' : 'none'))
const forfeited = computed(() => source.value === 'forfeited_offer')
const forfeitedDelta = computed(() => st.value?.forfeitedDelta ?? 0)
const diff = computed(() => st.value?.employeeDiff ?? 0)
const poolDelta = computed(() => st.value?.poolDelta ?? 0)
const nextTable = computed(() => session.tables.find((x) => x.no === t.value.no + 1))
/** 下一桌待开始的员工桌：本桌结算后一键开启 */
const nextWaiting = computed(
  () => session.tables.find((x) => x.no !== t.value.no && x.stage === 'waiting') ?? null
)
function startNextTable() {
  if (!nextWaiting.value || screenBusy.value) return
  void screenAction('start_table', { tableNo: nextWaiting.value.no })
}
function backStandby() {
  if (screenBusy.value) return
  void screenAction('standby')
}
const prizeTotal = computed(() =>
  session.tables.reduce((sum, x) => sum + (x.settle?.employeePrize ?? 0), 0)
)
const diffClass = computed(() => (diff.value > 0 ? 'pos' : diff.value < 0 ? 'neg' : 'zero'))
const poolClass = computed(() =>
  poolDelta.value > 0 ? 'pos' : poolDelta.value < 0 ? 'neg' : 'zero'
)
const modeClass = computed(() =>
  isDeal.value ? 'deal' : early.value || autoFinal.value ? 'early' : 'nodeal'
)
const modeLabel = computed(() =>
  early.value ? '已提前开箱' : autoFinal.value ? '11 箱开满 · 自动终局' : isDeal.value ? '已成交' : '继续开箱'
)
const diffSummary = computed(() => {
  const d = diff.value
  if (d > 0) return `成交价比初始箱高 ¥${fmtAmount(d)} · 员工相对多拿`
  if (d < 0) return `成交价比初始箱低 ¥${fmtAmount(-d)} · 员工相对少拿`
  return '成交价与初始箱持平'
})

onMounted(() => audio.play('settle'))
</script>

<template>
  <section class="scene active">
    <div class="scene-head">
      <div class="scene-title"><span class="cn">本桌结算</span><span class="en">Settlement</span></div>
      <div class="scene-note">
        员工 {{ t.no }} 桌 · <b style="color: var(--gold-200)">{{ modeLabel }}</b>
      </div>
    </div>

    <div v-if="st" class="settle-layout settle-simple">
      <!-- 成交：成交金额 vs 初始箱金额，强对比大数字 -->
      <div v-if="isDeal" class="settle-faceoff">
        <div class="so-card offer">
          <div class="so-top">
            <span class="so-k">成 交 金 额</span>
            <span class="so-badge">银行家报价</span>
          </div>
          <div class="so-v"><span class="cur">¥</span>{{ fmtAmount(st.bankerOffer) }}</div>
          <div class="so-sub">员工桌最终奖金按成交金额发放 · 整桌 {{ t.voteBase ?? t.joined ?? 0 }} 人共享</div>
        </div>

        <div class="so-mid">
          <span class="so-vs">VS</span>
          <div class="so-diff-box" :class="diffClass">
            <span>成交 − 初始箱</span>
            <b>{{ fmtSignedMoney(diff) }}</b>
          </div>
          <span class="so-diff-note" :class="diffClass">{{ diffSummary }}</span>
        </div>

        <div class="so-card case">
          <div class="so-top">
            <span class="so-k">初 始 箱 金 额</span>
            <span class="so-badge">#{{ pad2(st.initialNo) }} 揭晓</span>
          </div>
          <div class="so-v"><span class="cur">¥</span>{{ fmtAmount(st.caseAmount) }}</div>
          <div class="so-sub">员工所选初始箱内的真实金额 · 若继续开箱即按此金额发放</div>
        </div>
      </div>

      <!-- 未成交 / 提前开箱 / 自动终局：单张大金额卡，清晰直接 -->
      <div v-else class="settle-single" :class="modeClass">
        <div class="ss-tag">
          {{ early ? '✓ 提前开箱' : autoFinal ? '✓ 11 箱开满 · 自动终局' : '✕ 继续开箱' }}
        </div>
        <div class="ss-k">员 工 桌 奖 金</div>
        <div class="ss-v"><span class="cur">¥</span>{{ fmtAmount(st.employeePrize) }}</div>
        <div class="ss-sub">
          <template v-if="early">
            累计开满 {{ session.config.earlyOpenAfter ?? 5 }} 箱，开启初始箱 #{{ pad2(st.initialNo) }} · 按箱内金额直接发放 · 整桌 {{ t.voteBase ?? t.joined ?? 0 }} 人共享
          </template>
          <template v-else-if="autoFinal">
            11 箱全部开满 · 初始箱 #{{ pad2(st.initialNo) }} 金额 ¥{{ fmtAmount(st.caseAmount) }} 直接发放
          </template>
          <template v-else>
            桌代表选择继续开箱 · 初始箱 #{{ pad2(st.initialNo) }} 金额 ¥{{ fmtAmount(st.caseAmount) }} 直接发放
          </template>
        </div>
      </div>

      <!-- 银行家结算：弱化为底部一行小字 -->
      <div class="settle-bankline">
        <div class="sb-item">
          <span>银行家奖金池</span>
          <b>¥{{ fmtAmount(st.poolBefore) }} → ¥{{ fmtAmount(st.poolAfter) }}</b>
        </div>
        <div class="sb-item">
          <span>本轮变化</span>
          <b :class="poolClass">{{ fmtSignedMoney(poolDelta) }}</b>
        </div>
        <div class="sb-note">
          <template v-if="forfeited">
            提前开箱：报价 ¥{{ fmtAmount(st.bankerOffer) }} 高于箱内，报价作废并按差额 ¥{{ fmtAmount(forfeitedDelta) }} 补入奖金池
          </template>
          <template v-else-if="early">提前开箱：本轮银行家奖金池不变</template>
          <template v-else-if="autoFinal">11 箱开满自动终局：本轮银行家奖金池不变</template>
          <template v-else-if="isDeal">成交：银行家奖金池 = 初始箱金额 − 成交金额（最低为 0）</template>
          <template v-else>继续开箱：本轮银行家奖金池不变</template>
        </div>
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
