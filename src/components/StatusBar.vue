<script setup lang="ts">
import { computed } from 'vue'
import { session } from '../store'
import { hostLine } from '../core/view'
import { flowHint } from '../core/flow'
import { BUILD_TAG } from '../core/build'

const flow = computed(() => flowHint(session))
const host = computed(() => hostLine(session))
const online = computed(() => session.online)
const dim = computed(() => session.page === 'ai')
</script>

<template>
  <footer class="statusbar">
    <div class="flow-strip" :class="[flow.tone, { dim }]">
      <span class="dot" :class="flow.tone"></span>
      <span class="t">{{ flow.text }}</span>
      <span class="d">{{ flow.detail }}</span>
    </div>
    <div class="host-line" v-html="host"></div>
    <div class="net-state">
      <i :style="online ? '' : 'background:rgba(240,201,122,.7);box-shadow:0 0 8px rgba(240,201,122,.5)'"></i>
      <span>{{ online ? '实时连接正常' : '同步中 · 保留最后数据' }}</span>
      <span class="build-tag">{{ BUILD_TAG }}</span>
    </div>
  </footer>
</template>
