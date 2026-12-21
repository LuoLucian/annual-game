<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { session, table } from '../store'
import { screenAction, screenBusy } from '../core/actions'
import { fmtAmount, fmtSignedMoney, pad2 } from '../core/money'
import { audio } from '../core/audio'

const t = computed(() => table.value)
const st = computed(() => t.value.settle)
const isDeal = computed(() => st.value?.decision === 'deal')
const early = computed(() => !!st.value?.earlyOpen)
const autoFinal = computed(() => !!st.value?.autoFinal)
const noDealLike = computed(() => early.value || autoFinal.value || !isDeal.value)
const source = computed(() => st.value?.poolDeltaSource ?? (isDeal.value ? 'deal_diff' : 'none'))
const forfeited = computed(() => source.value === 'forfeited_offer')
const forfeitedDelta = computed(() => st.value?.forfeitedDelta ?? 0)
const diff = computed(() => st.value?.employeeDiff ?? 0)
const poolDelta = computed(() => st.value?.poolDelta ?? 0)
const nextTable = computed(() => session.tables.find((x) => x.no === t.value.no + 1))
/** 下一桌待开始的员工桌：本桌结算后一键开启 */
const nextWaiting = computed(
  () => session.tables.find((x) => x.no !== t.value.no && x.stage === 'waiting') ?? null
)
function startNextTable() {
  if (!nextWaiting.value || screenBusy.value) return
  void screenAction('start_table', { tableNo: nextWaiting.value.no })
}
function backStandby() {
  if (screenBusy.value) return
  void screenAction('standby')
}
const prizeTotal = computed(() =>
  session.tables.reduce((sum, x) => sum + (x.settle?.employeePrize ?? 0), 0)
)
const diffClass = computed(() => (diff.value > 0 ? 'pos' : diff.value < 0 ? 'neg' : 'zero'))
const poolClass = computed(() =>
  poolDelta.value > 0 ? 'pos' : poolDelta.value < 0 ? 'neg' : 'zero'
)

onMounted(() => audio.play('settle'))
</script>

<template>
  <section class="scene active">
    <div class="scene-head">
      <div class="scene-title"><span class="cn">本桌结算</span><span class="en">Settlement</span></div>
      <div class="scene-note">
        员工 {{ t.no }} 桌 · <b style="color: var(--gold-200)">{{ early ? '已提前开箱' : autoFinal ? '11 箱开满 · 自动终局' : '已结算' }}</b> · 结算数据已落库
      </div>
    </div>

    <div v-if="st" class="settle-layout">
      <div class="settle-hero two">
        <div class="settle-decision">
          <span class="pill-decision" :class="early || autoFinal || isDeal ? 'deal' : 'nodeal'">
            {{ early ? '✓ 已提前开箱' : autoFinal ? '✓ 11 箱开满 · 自动终局' : isDeal ? '✓ 成交' : '✕ 继续开箱' }}
          </span>
          <span class="who">{{ early ? `累计开满 ${session.config.earlyOpenAfter ?? 5} 箱 · 按箱内金额直接结算${forfeited ? ' · 待决报价作废并补齐差额' : ''}` : autoFinal ? '累计 11 箱全部开完 · 按未成交结算 · 银行家奖金池不变' : `员 工 ${t.no} 桌 · 桌 代 表 已 确 认` }}</span>
        </div>
        <div class="settle-prize">
          <div class="k">员 工 桌 奖 金</div>
          <div class="v money gold"><span class="cur">¥</span>{{ fmtAmount(st.employeePrize) }}</div>
          <div class="d">整桌 {{ t.voteBase ?? t.joined ?? 0 }} 人共享 · 系统不记录个人分配</div>
        </div>
      </div>

      <!-- 员工视角 / 银行家视角：两个方向并排展示，符号相反 -->
      <div class="settle-dual">
        <div class="dual-cell emp" :class="diffClass">
          <div class="l">
            <span class="k">员 工 侧 差 值</span>
            <span class="formula">
              <template v-if="early">提前开箱 · 不计算员工差值</template>
              <template v-else-if="autoFinal">11 箱全部开完 · 按未成交结算，不计算差值</template>
              <template v-else-if="isDeal">
                报价 <b>¥{{ fmtAmount(st.bankerOffer) }}</b> − 箱内
                <b>¥{{ fmtAmount(st.caseAmount) }}</b>
              </template>
              <template v-else>继续开箱直接拿箱内金额，本批不结算差值</template>
            </span>
            <span class="sub">
              {{ early ? (forfeited ? `报价高于箱内 ¥${fmtAmount(forfeitedDelta)} · 已作废` : '直接领取箱内金额') : autoFinal ? '未成交 · 直接领取箱内金额，池不变' : isDeal ? (diff < 0 ? '成交价低于箱内 · 相对少拿' : diff > 0 ? '成交价高于箱内 · 相对多拿' : '成交价与箱内持平') : '拒绝报价 · 银行家奖金池不变' }}
            </span>
          </div>
          <div class="v" :class="diffClass">
            {{ noDealLike ? '不结算' : fmtSignedMoney(diff) }}
          </div>
        </div>

        <div class="dual-cell pool" :class="poolClass">
          <div class="l">
            <span class="k">银 行 家 奖 金 池 变 化</span>
            <span class="formula">
              <template v-if="forfeited">
                报价 <b>¥{{ fmtAmount(st.bankerOffer) }}</b> − 箱内
                <b>¥{{ fmtAmount(st.caseAmount) }}</b> · 已放弃报价
              </template>
              <template v-else-if="early">提前开箱 · 本轮银行家奖金池不变</template>
              <template v-else-if="autoFinal">11 箱开满自动终局 · 本轮银行家奖金池不变</template>
              <template v-else-if="isDeal">
                箱内 <b>¥{{ fmtAmount(st.caseAmount) }}</b> − 报价
                <b>¥{{ fmtAmount(st.bankerOffer) }}</b>
              </template>
              <template v-else>员工选择继续开箱 · 本轮银行家奖金池不变</template>
            </span>
            <span class="sub">
              池 ¥{{ fmtAmount(st.poolBefore) }} → ¥{{ fmtAmount(st.poolAfter) }}
              <template v-if="st.clamp === 'bottom'"> · 已扣至 0（最低 0 元）</template>
              <template v-if="st.clamp === 'top'"> · 已达上限</template>
            </span>
          </div>
          <div class="v" :class="poolClass">{{ fmtSignedMoney(poolDelta) }}</div>
        </div>
      </div>

      <div class="settle-flow">
        <div class="flow-cell">
          <div class="k">银 行 家 报 价</div>
          <div class="v">{{ (early || autoFinal) && !st.abandonedOffer ? '—' : `¥${fmtAmount(st.bankerOffer)}` }}</div>
          <div class="s">{{ early ? (forfeited ? '提前开箱 · 报价作废并补池' : st.abandonedOffer ? '提前开箱 · 报价未生效' : '提前开箱 · 未使用报价') : autoFinal ? (st.abandonedOffer ? '自动终局 · 报价已释放' : '自动终局 · 未使用报价') : isDeal ? '成交价 · 员工奖金' : '本轮报价 · 未成交' }}</div>
        </div>
        <div class="flow-arrow">→</div>
        <div class="flow-cell initial-pick">
          <span class="pick-tag">员工已选</span>
          <div class="k">初 始 箱 #{{ pad2(st.initialNo) }} 揭 晓</div>
          <div class="v gold">¥{{ fmtAmount(st.caseAmount) }}</div>
          <div class="s">{{ early ? '提前开箱时公开箱内金额' : autoFinal ? '11 箱开满自动终局，公开箱内金额' : '结算时公开箱内金额' }}</div>
        </div>
        <div class="flow-arrow">→</div>
        <div class="flow-cell">
          <div class="k">员 工 桌 奖 金</div>
          <div class="v">¥{{ fmtAmount(st.employeePrize) }}</div>
          <div class="s">{{ early ? '按箱内金额发放' : isDeal ? '按成交报价发放' : '按箱内金额发放' }}</div>
        </div>
      </div>

      <div class="settle-pool">
        <div class="lbl">
          <div class="k">银 行 家 奖 金 池</div>
          <div class="s">
            池变化 = 箱内金额 − 成交报价<br />
            {{ forfeited ? '未成交但报价高于箱内：按「报价 − 箱内」补齐银行家奖金池' : early ? '员工提前开箱，银行家奖金池本轮不变' : autoFinal ? '11 箱开满自动终局，银行家奖金池本轮不变' : isDeal ? '成交：池 = 箱内 − 报价，最低为 0' : '员工选择继续开箱，银行家奖金池本轮不变' }}
          </div>
        </div>
        <div class="pool-flow">
          <span class="amt before">¥{{ fmtAmount(st.poolBefore) }}</span>
          <span class="arrow">➜</span>
          <span class="amt after">¥{{ fmtAmount(st.poolAfter) }}</span>
        </div>
        <div class="pool-delta">
          <div class="v" :class="poolClass">{{ fmtSignedMoney(poolDelta) }}</div>
          <div class="s">本 轮 奖 金 池 变 化</div>
        </div>
      </div>

      <div class="next-hint">
        <span class="dot"></span>
        <template v-if="nextTable">
          下一桌：<b>员工 {{ nextTable.no }} 桌</b> · 请桌代表准备上台
        </template>
        <template v-else>最后一桌已完成 · 即将进入全场总榜</template>
        ｜ 全场累计员工奖金 <b>¥{{ fmtAmount(prizeTotal) }}</b>
      </div>

      <div class="settle-actions">
        <button
          v-if="nextWaiting"
          class="btn-start-next"
          type="button"
          data-screen-hit="1"
          :disabled="screenBusy"
          @click="startNextTable"
        >
          <span class="play">▶</span> 开始下一桌 <small>员工 {{ nextWaiting.no }} 桌</small>
        </button>
        <button
          class="btn-back-standby"
          type="button"
          data-screen-hit="1"
          :disabled="screenBusy"
          @click="backStandby"
        >
          返回待机页选桌
        </button>
        <span class="settle-actions-hint">本桌数据已保存，可继续开启下一桌</span>
      </div>
    </div>
  </section>
</template>
