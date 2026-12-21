<script setup lang="ts">
import { computed } from 'vue'
import { session } from '../store'
import { fmtAmount, fmtSignedMoney, pad2 } from '../core/money'
import { tablePoolLog } from '../core/view'
import ytiLogo from '../assets/yti-logo-white.svg'

const n = computed(() => session.tables.length)
const cur = computed(
  () => session.tables.find((t) => t.no === session.currentTableNo) ?? session.tables[0]
)
const cols = computed(() => (n.value <= 4 ? 2 : n.value <= 9 ? 3 : 4))
const settled = computed(() => session.tables.filter((t) => t.stage === 'settled'))
const totalPrize = computed(() =>
  session.tables.reduce((sum, t) => sum + (t.settle?.employeePrize ?? 0), 0)
)
const netDelta = computed(() => session.leaderPool - session.leaderPoolInitial)
const lastSettled = computed(() => settled.value[settled.value.length - 1])
const poolLog = computed(() => tablePoolLog(lastSettled.value))
const poolHint = computed(() =>
  lastSettled.value?.settle?.poolDeltaSource === 'forfeited_offer'
    ? '未成交但报价高于箱内 · 按「报价 − 箱内」补入银行家奖金池'
    : lastSettled.value?.settle?.earlyOpen
      ? '员工提前开箱 · 按箱内金额结算 · 银行家奖金池本轮不变'
      : lastSettled.value?.settle?.decision === 'no_deal'
        ? '员工选择继续开箱 · 银行家奖金池本轮不变'
        : '池变化 = 箱内金额 − 成交报价 · 最低 0 元'
)
</script>

<template>
  <section class="scene scene-standby active">
    <div class="standby-grid">
      <div class="standby-hero">
        <img class="standby-logo enter-up" :src="ytiLogo" alt="YTI 英泰工业集团" />
        <div class="eyebrow enter-up">英泰工业集团 · 2026 公司年会</div>
        <h1 class="hero-title enter-up d1">一掷千金</h1>
        <div class="hero-en enter-up d2">Deal or No Deal</div>
        <div class="hero-rule enter-fade d3">
          <i></i><span>{{ n }} 桌挑战 · 12 个箱子 · 1 位银行家</span>
        </div>

        <div class="hero-table enter-up d3">
          <div class="no">{{ pad2(cur.no) }}<small>桌</small></div>
          <div class="meta">
            <div class="line1">
              员工 {{ cur.no }} 桌 · {{ cur.stage === 'waiting' ? '准备开始' : '挑战中' }}
            </div>
            <div class="line2">
              <span class="tag-chip">12 箱已就绪</span>
              <span class="tag-chip green">等待入场</span>
            </div>
          </div>
        </div>

        <div class="hero-tip enter-up d4">
          <div class="ico">票</div>
          <div class="txt">
            请 <b>员工 {{ cur.no }} 桌</b> 扫描桌卡二维码进入投票页<br />
            银行家提交报价后，投票将自动开放
          </div>
        </div>

        <div class="flow-steps enter-fade d5">
          <span><b>01</b>扫码入场</span><i>→</i>
          <span><b>02</b>观看报价</span><i>→</i>
          <span><b>03</b>投票 成交 / 继续开箱</span>
        </div>
      </div>

      <div class="tables-panel" :class="{ many: n > 6 }">
        <div class="panel-label">
          <span class="t">各 桌 战 况</span>
          <span class="n">已完成 {{ settled.length }} / {{ n }} 桌 · 累计员工奖金 ¥{{
            fmtAmount(totalPrize)
          }}</span>
        </div>

        <div class="tables-grid" :class="['cols-' + cols, { dense: n > 6 }]">
          <div
            v-for="t in session.tables"
            :key="t.no"
            class="table-card"
            :class="{ now: t.no === cur.no && t.stage !== 'settled' }"
          >
            <template v-if="t.settle">
              <div class="row1">
                <span class="tno"><b>{{ t.no }}</b>桌</span>
                <span class="st done">已完成</span>
              </div>
              <div class="prize">¥{{ fmtAmount(t.settle.employeePrize) }}</div>
              <div class="sub">
                {{ t.settle.earlyOpen ? '提前开箱' : t.settle.decision === 'deal' ? '成交' : '继续开箱' }} · 箱内 ¥{{
                  fmtAmount(t.settle.caseAmount)
                }}
              </div>
            </template>
            <template v-else-if="t.no === cur.no">
              <div class="row1">
                <span class="tno"><b>{{ t.no }}</b>桌</span>
                <span class="st now">{{ t.stage === 'waiting' ? '准备开始' : '挑战中' }}</span>
              </div>
              <div class="prize dim">待挑战</div>
              <div class="sub">12 箱 · 尚未选箱</div>
            </template>
            <template v-else>
              <div class="row1">
                <span class="tno"><b>{{ t.no }}</b>桌</span>
                <span class="st wait">等待</span>
              </div>
              <div class="prize dim">—</div>
              <div class="sub">未开始</div>
            </template>
          </div>
        </div>

        <div class="pool-card">
          <div class="l">
            <div class="k">银 行 家 奖 金 池</div>
            <div class="v money gold"><span class="cur">¥</span>{{ fmtAmount(session.leaderPool) }}</div>
            <div class="d">初始 ¥{{ fmtAmount(session.leaderPoolInitial) }} · {{ poolHint }}</div>
          </div>
          <div class="stats">
            <div>
              <span class="k2">初 始 池</span>
              <span class="v2">¥{{ fmtAmount(session.leaderPoolInitial) }}</span>
            </div>
            <div>
              <span class="k2">累 计 净 变 化</span>
              <span class="v2" :style="{ color: netDelta >= 0 ? 'var(--deal)' : 'var(--nodeal)' }">
                {{ fmtSignedMoney(netDelta) }}
              </span>
            </div>
            <div>
              <span class="k2">累 计 员 工 奖 金</span>
              <span class="v2">¥{{ fmtAmount(totalPrize) }}</span>
            </div>
          </div>
          <div class="pool-log"><span class="tagx">银行家奖金池最近变化</span>{{ poolLog }}</div>
        </div>
      </div>
    </div>
  </section>
</template>
