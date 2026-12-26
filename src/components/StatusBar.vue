<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { session, soundOn, toggleSound, unlockSound } from '../store'
import { hostLine } from '../core/view'
import { flowHint } from '../core/flow'
import { BUILD_TAG } from '../core/build'
import { audio } from '../core/audio'

const flow = computed(() => flowHint(session))
const host = computed(() => hostLine(session))
const online = computed(() => session.online)
const dim = computed(() => session.page === 'ai')

/** 浏览器要求一次用户手势后才允许出声：未解锁时底栏提示「轻触开启音效」 */
const running = ref(false)
let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  running.value = audio.isRunning()
  timer = setInterval(() => {
    running.value = audio.isRunning()
  }, 600)
})
onUnmounted(() => {
  if (timer) clearInterval(timer)
})

function onSfx() {
  if (!soundOn.value) return void toggleSound()
  if (!audio.isRunning()) return void unlockSound()
  void toggleSound()
}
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
      <span class="sfx-attr" title='"Oculus Audio Pack 01" by Oculus VR, LLC (https://developers.meta.com/vr/downloads/package/oculus-audio-pack-1/), licensed under CC BY 4.0.'>
        <a href="https://developers.meta.com/vr/downloads/package/oculus-audio-pack-1/" target="_blank" rel="noopener">Oculus Audio Pack 01</a>
        (Oculus VR, LLC · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a> · <a href="/common/audio/ATTRIBUTION.txt" target="_blank" rel="noopener">完整署名</a>)
      </span>
      <span class="build-tag">{{ BUILD_TAG }}</span>
    </div>
    <button
      class="sfx-chip"
      :class="{ ready: soundOn && running, off: !soundOn }"
      type="button"
      title="音效开关（M）"
      @click="onSfx"
    >
      {{ !soundOn ? '音效 关' : running ? '音效 开' : '轻触开启音效' }}
    </button>
  </footer>
</template>
