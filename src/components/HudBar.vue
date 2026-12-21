<script setup lang="ts">
import { computed } from 'vue'
import { session } from '../store'
import { fmtAmount } from '../core/money'
import ytiLogo from '../assets/yti-logo-white.svg'

const total = computed(() => session.tables.length)
const aiPer = computed(() => session.config.aiPerTable ?? 1)
const many = computed(() => total.value > 8)

function chipClass(t: { no: number; stage: string }) {
  return {
    now: t.no === session.currentTableNo && t.stage !== 'settled',
    done: t.stage === 'settled'
  }
}

function aiUsed(t: { aiCount?: number }) {
  return (t.aiCount ?? 0) >= aiPer.value
}
</script>

<template>
  <header class="hud">
    <div class="brand">
      <img class="brand-logo" :src="ytiLogo" alt="YTI 英泰工业集团" />
      <div class="brand-text">
        <div class="brand-title">英泰工业集团 · 一掷千金</div>
        <div class="brand-sub">2026 公司年会 · 现场互动</div>
      </div>
    </div>
    <div class="hud-center">
      <div class="table-step">
        <span class="lbl">挑战进度</span>
        <span class="val">第 {{ session.currentTableNo }} 桌 <em>/ 共 {{ total }} 桌</em></span>
      </div>
      <div class="table-chips" :class="{ many }">
        <span
          v-for="t in session.tables"
          :key="t.no"
          class="tchip"
          :class="chipClass(t)"
          :title="`员工 ${t.no} 桌 · AI 已用 ${t.aiCount ?? 0} / ${aiPer} 次`"
        >
          <b>{{ t.no }}</b>
          <i class="ai" :class="{ used: aiUsed(t) }">
            <template v-if="!many">AI&nbsp;</template>{{ t.aiCount ?? 0 }}/{{ aiPer }}
          </i>
        </span>
      </div>
    </div>
    <div class="pool">
      <span class="tag">银行家奖金池</span>
      <span class="amt"><small>¥</small>{{ fmtAmount(session.leaderPool) }}</span>
    </div>
  </header>
</template>
