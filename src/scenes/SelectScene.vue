<script setup lang="ts">
import { computed } from 'vue'
import { session } from '../store'
import { fmtAmount, pad2 } from '../core/money'
import { requestScreenAction, screenAction, screenBusy, screenControlOn } from '../core/actions'
import CaseBox from '../components/CaseBox.vue'

const t = computed(
  () => session.tables.find((x) => x.no === session.currentTableNo) ?? session.tables[0]
)
const initial = computed(() => t.value.cases.find((c) => c.status === 'initial'))
const isBudget = computed(() => session.config.amountMode === 'budget')
const drawn = computed(() => !isBudget.value || !!t.value.amountsDrawn)
const amounts = computed(() => {
  if (isBudget.value) return (t.value.amounts ?? []).slice().sort((a, b) => a - b)
  return session.config.caseAmounts.map((a) => a.amount)
})

/** 大屏点选初始箱：第一次点击弹确认，第二次点击确认后才提交（预算模式需先完成本桌金额抽取） */
const canPick = computed(
  () => screenControlOn.value && drawn.value && !initial.value && t.value.stage === 'selecting'
)
const canDraw = computed(
  () =>
    isBudget.value &&
    !drawn.value &&
    t.value.stage === 'selecting' &&
    screenControlOn.value &&
    !screenBusy.value
)

function pick(c: { no: number; status: string }) {
  if (!canPick.value || c.status === 'opened') return
  requestScreenAction('select', { caseNo: c.no })
}

function drawAmounts() {
  if (!canDraw.value) return
  void screenAction('draw_amounts')
}
</script>

<template>
  <section class="scene active">
    <div class="scene-head">
      <div class="scene-title">
        <span class="cn">选择初始箱</span><span class="en">Pick Your Case</span>
      </div>
      <div class="scene-note">
        <template v-if="isBudget && !drawn">预算动态档位 · 每桌初始化抽取一次</template>
        <template v-else-if="canPick">点箱子后需再确认一次 · 后台按钮同样可用</template>
        <template v-else>选中后由后台代确认锁定 · 金额结算时揭晓</template>
      </div>
    </div>

    <div class="select-grid" :class="{ 'draw-locked': isBudget && !drawn }">
      <div v-if="isBudget && !drawn" class="draw-gate">
        <div class="dg-kicker">预 算 动 态 档 位 · 每桌仅 1 次</div>
        <div class="dg-title">抽取本桌 12 档奖金</div>
        <p class="dg-desc">
          按整场剩余预算动态生成，金额比例延续现有档位结构；<br />
          本桌未用完的预算会自动滚动到后续桌。
        </p>
        <button
          class="dg-btn"
          type="button"
          data-screen-hit="1"
          :disabled="!canDraw"
          @click="drawAmounts"
        >
          <span class="dg-spark">✦</span>
          点击抽取本桌金额
          <span class="dg-spark">✦</span>
        </button>
        <p v-if="!screenControlOn" class="dg-tip">大屏操作模式已关闭，请在后台点击「抽取本桌金额」</p>
      </div>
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
          <div v-if="isBudget && !drawn" class="value-list pending">
            <span class="pending-pill">等待本桌抽取金额</span>
          </div>
          <div v-else class="value-list">
            <span
              v-for="(a, i) in amounts"
              :key="a + '-' + i"
              :class="{ max: i === amounts.length - 1, used: t.cases.find((c) => c.amount === a && c.status === 'opened') }"
            >
              {{ fmtAmount(a) }}
            </span>
          </div>
          <div v-if="!isBudget" class="tier-legend">
            <span class="t1"><i></i>保底 10–20</span>
            <span class="t2"><i></i>低奖 50–300</span>
            <span class="t3"><i></i>中奖 500–800</span>
            <span class="t4"><i></i>高奖 1,200–2,500</span>
            <span class="t5"><i></i>终极大奖 3,000</span>
          </div>
          <p v-else class="hint" style="margin-top: 12px">
            预算动态模式：比例参考固定档位整体缩放，每桌开局抽取一次，剩余预算自动滚动到后续桌。
          </p>
          <p class="hint" style="margin-top: 14px">
            箱内金额归整桌所有，由整桌员工共同分配；每桌仅 1 次银行家 AI 提示，仅银行家本机可见。
          </p>
        </div>
      </aside>
    </div>
  </section>
</template>
