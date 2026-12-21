<script setup lang="ts">
import { computed } from 'vue'
import { session } from '../store'
import { fmtAmount, pad2 } from '../core/money'
import { requestScreenAction, screenControlOn } from '../core/actions'
import CaseBox from '../components/CaseBox.vue'

const t = computed(
  () => session.tables.find((x) => x.no === session.currentTableNo) ?? session.tables[0]
)
const initial = computed(() => t.value.cases.find((c) => c.status === 'initial'))
const amounts = computed(() => session.config.caseAmounts.map((a) => a.amount))

/** 大屏点选初始箱：第一次点击弹确认，第二次点击确认后才提交 */
const canPick = computed(() => screenControlOn.value && !initial.value && t.value.stage === 'selecting')

function pick(c: { no: number; status: string }) {
  if (!canPick.value || c.status === 'opened') return
  requestScreenAction('select', { caseNo: c.no })
}
</script>

<template>
  <section class="scene active">
    <div class="scene-head">
      <div class="scene-title">
        <span class="cn">选择初始箱</span><span class="en">Pick Your Case</span>
      </div>
      <div class="scene-note">
        <template v-if="canPick">点箱子后需再确认一次 · 后台按钮同样可用</template>
        <template v-else>选中后由后台代确认锁定 · 金额结算时揭晓</template>
      </div>
    </div>

    <div class="select-grid">
      <div class="case-grid">
        <CaseBox
          v-for="c in t.cases"
          :key="c.no"
          :item="c"
          mode="select"
          :selected-at="c.status === 'initial' ? t.initialSelectedAt ?? 0 : 0"
          :initial-no="t.initialNo"
          :actionable="canPick && c.status === 'sealed'"
          @click="pick(c)"
        />
      </div>

      <aside class="side-panel">
        <div class="info-card">
          <div class="k">当 前 挑 战</div>
          <div class="v">员工 {{ t.no }} 桌 · 桌代表</div>
          <p class="hint" style="margin-top: 8px">
            桌代表无独立设备：可由大屏点选或后台代选，两种方式都会记录日志。
          </p>
        </div>
        <div class="info-card">
          <div class="k">初 始 箱</div>
          <div class="v money gold" style="font-size: 44px">
            {{ initial ? '#' + pad2(initial.no) : '待选择' }}
          </div>
          <p class="hint" style="margin-top: 6px">
            金额保密至结算环节；未选中箱子保持背面状态。
          </p>
        </div>
        <div class="info-card" style="flex: 1">
          <div class="k">十 二 档 奖 池</div>
          <div class="value-list">
            <span
              v-for="(a, i) in amounts"
              :key="a"
              :class="{ max: i === amounts.length - 1, used: t.cases.find((c) => c.amount === a && c.status === 'opened') }"
            >
              {{ fmtAmount(a) }}
            </span>
          </div>
          <div class="tier-legend">
            <span class="t1"><i></i>保底 10–20</span>
            <span class="t2"><i></i>低奖 50–300</span>
            <span class="t3"><i></i>中奖 500–800</span>
            <span class="t4"><i></i>高奖 1,200–2,500</span>
            <span class="t5"><i></i>终极大奖 3,000</span>
          </div>
          <p class="hint" style="margin-top: 14px">
            整桌 {{ t.voteBase ?? t.joined ?? 0 }} 人共享箱内金额；每桌仅 1 次 AI 分析机会，仅大屏展示。
          </p>
        </div>
      </aside>
    </div>
  </section>
</template>
