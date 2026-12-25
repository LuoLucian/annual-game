<script setup lang="ts">
import { computed } from 'vue'
import { live, session } from '../store'
import { fmtAmount } from '../core/money'
import ytiLogo from '../assets/yti-logo-white.svg'

const poolText = computed(() => fmtAmount(session.leaderPool))

/** 各桌已扫码人数一律以服务端下发的 voteBase 为准（换桌后两端同步变化） */
const tables = computed(() => session.tables)
const joinedOf = (t: { voteBase?: number; joined?: number }) => t.voteBase ?? t.joined ?? 0
const joinedTotal = computed(() => tables.value.reduce((sum, t) => sum + joinedOf(t), 0))
const many = computed(() => tables.value.length > 8)
</script>

<template>
  <header class="hud hud-focus">
    <div class="brand">
      <img class="brand-logo" :src="ytiLogo" alt="YTI 英泰工业集团" />
      <div class="brand-text">
        <div class="brand-title">英泰工业集团 · 一掷千金</div>
        <div class="brand-sub">2026 公司年会 · 现场互动</div>
      </div>
    </div>

    <!-- 各桌已扫码人数：常驻顶栏中央，任何页面（含结算后总榜）都显示，不压主舞台比分与箱子 -->
    <div v-if="live" class="join-monitor" :class="{ many }">
      <div class="jm-label">
        <span class="t">扫 码 入 场</span>
        <span class="s">全场 <b>{{ joinedTotal }}</b> 人</span>
      </div>
      <div class="jm-chips">
        <span
          v-for="t in tables"
          :key="t.no"
          class="jm-chip"
          :class="{ now: t.no === session.currentTableNo, done: t.stage === 'settled' }"
          :title="`员工 ${t.no} 桌 · 已扫码 ${joinedOf(t)} 人`"
        >
          <em>{{ t.no }}桌</em><b>{{ joinedOf(t) }}</b>
        </span>
      </div>
    </div>

    <div class="pool">
      <span class="tag">银行家奖金池</span>
      <span class="amt"><small>¥</small>{{ poolText }}</span>
    </div>
  </header>
</template>
