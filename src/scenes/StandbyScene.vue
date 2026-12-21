<script setup lang="ts">
import { computed } from 'vue'
import { session } from '../store'
import { screenAction, screenBusy, screenControlOn } from '../core/actions'
import { fmtAmount, fmtSignedMoney, pad2 } from '../core/money'
import { tablePoolLog } from '../core/view'
import ytiLogo from '../assets/yti-logo-white.svg'

const n = computed(() => session.tables.length)
/** 大屏待机页主推桌：当前进行中的桌优先；current 已结算时自动推到下一桌待开始的桌 */
const cur = computed(() => {
  const current = session.tables.find((t) => t.no === session.currentTableNo)
  if (current && current.stage !== 'settled') return current
  return (
    session.tables.find((t) => t.stage === 'waiting') ??
    session.tables.find((t) => t.stage !== 'settled') ??
    current ??
    session.tables[0]
  )
})
/** 开始某桌：直接大屏操作，无需等后台点开始 */
function startTable(tableNo: number) {
  if (screenBusy.value) return
  void screenAction('start_table', { tableNo })
}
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
              员工 {{ cur.no }} 桌 · {{ cur.stage === 'waiting' ? '准备开始' : cur.stage === 'settled' ? '已完成' : '挑战中' }}
            </div>
            <div class="line2">
              <span class="tag-chip">12 箱已就绪</span>
              <span class="tag-chip green">{{ cur.stage === 'waiting' ? '等待开始' : cur.stage === 'settled' ? '全部完成' : '挑战中' }}</span>
            </div>
          </div>
        </div>

        <div class="standby-cta enter-up d4">
          <button
            v-if="cur.stage === 'waiting'"
            class="standby-start-btn"
            type="button"
            data-screen-hit="1"
            :disabled="screenBusy"
            @click="startTable(cur.no)"
          >
            <span class="play">▶</span>
            开始游戏
            <small>员工 {{ cur.no }} 桌</small>
          </button>
          <div v-else-if="cur.stage === 'settled'" class="standby-cta-note">
            本桌已结算 · 等待开启下一桌
          </div>
          <div v-else class="standby-cta-note">员工 {{ cur.no }} 桌挑战进行中</div>
          <span class="standby-cta-hint">
            {{ screenControlOn ? '也可在右侧点击任意桌「开始此桌」' : '点击即可开始；选箱/开箱等操作需在后台开启大屏操作模式' }}
          </span>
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
              <div class="prize dim">{{ t.stage === 'waiting' ? '待挑战' : '进行中' }}</div>
              <button
                v-if="t.stage === 'waiting'"
                class="table-start-btn"
                type="button"
                data-screen-hit="1"
                :disabled="screenBusy"
                @click="startTable(t.no)"
              >
                开始此桌
              </button>
              <div v-else class="sub">12 箱 · 挑战进行中</div>
            </template>
            <template v-else>
              <div class="row1">
                <span class="tno"><b>{{ t.no }}</b>桌</span>
                <span class="st wait">{{ t.stage === 'waiting' ? '等待' : '挑战中' }}</span>
              </div>
              <div class="prize dim">{{ t.stage === 'waiting' ? '—' : '进行中' }}</div>
              <button
                v-if="t.stage === 'waiting'"
                class="table-start-btn"
                type="button"
                data-screen-hit="1"
                :disabled="screenBusy"
                @click="startTable(t.no)"
              >
                开始此桌
              </button>
              <div v-else class="sub">{{ t.stage === 'waiting' ? '未开始' : '进行中' }}</div>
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
