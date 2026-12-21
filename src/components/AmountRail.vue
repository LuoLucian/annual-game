<script setup lang="ts">
import { computed } from 'vue'
import { session } from '../store'
import { fmtAmount } from '../core/money'
import { tierSlots } from '../core/tiers'

const current = computed(
  () => session.tables.find((t) => t.no === session.currentTableNo) ?? session.tables[0]
)
const tiers = computed(() => tierSlots(session, current.value))
const left = computed(() => tiers.value.filter((t) => !t.out).length)
</script>

<template>
  <div class="tier-rail">
    <div class="lbl">
      <span class="t">剩 余 金 额</span>
      <span class="s">员工 {{ current?.no ?? 1 }} 桌 · 剩 <b>{{ left }}</b> / {{ tiers.length }} 档</span>
    </div>
    <div class="tier-grid">
      <span v-for="(t, i) in tiers" :key="i" class="tier-chip" :class="{ out: t.out }">
        <span class="cur">¥</span>{{ fmtAmount(t.amount) }}
      </span>
    </div>
  </div>
</template>
