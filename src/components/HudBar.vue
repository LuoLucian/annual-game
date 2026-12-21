<script setup lang="ts">
import { computed } from 'vue'
import { session } from '../store'
import { fmtAmount } from '../core/money'
import ytiLogo from '../assets/yti-logo-white.svg'

const poolText = computed(() => fmtAmount(session.leaderPool))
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
    <div class="pool">
      <span class="tag">银行家奖金池</span>
      <span class="amt"><small>¥</small>{{ poolText }}</span>
    </div>
  </header>
</template>
