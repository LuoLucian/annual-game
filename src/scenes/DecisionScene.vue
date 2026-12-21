<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { table } from '../store'
import { fmtAmount } from '../core/money'
import { currentRound, lastOffer } from '../core/match'
import { recommendationText } from '../core/ai'
import { audio } from '../core/audio'

const t = computed(() => table.value)
const decision = computed(() => t.value.decision ?? 'deal')
const isDeal = computed(() => decision.value === 'deal')
const offer = computed(() => lastOffer(t.value) ?? 0)
const votes = computed(() => currentRound(t.value).votes)
const aiText = computed(() =>
  t.value.ai ? `${recommendationText(t.value.ai)}（仅参考）` : '未使用'
)

onMounted(() => audio.play(isDeal.value ? 'deal' : 'nodeal'))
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
      <div
        style="
          margin-top: 26px;
          font-size: 16px;
          letter-spacing: 2px;
          color: var(--ink-3);
          position: relative;
          z-index: 2;
        "
      >
        {{ isDeal ? '后台正在确认结算' : '即将回到开箱页继续下一批' }}
      </div>
    </div>
  </section>
</template>
