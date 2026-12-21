<script setup lang="ts">
import { computed } from 'vue'
import { session } from '../store'
import { fmtAmount, fmtSignedMoney } from '../core/money'
import ytiLogo from '../assets/yti-logo-white.svg'

const settled = computed(() =>
  session.tables
    .filter((t) => t.settle)
    .sort(
      (a, b) =>
        (b.settle!.employeePrize - a.settle!.employeePrize) ||
        (b.settle!.caseAmount - a.settle!.caseAmount)
    )
)
const waiting = computed(() => session.tables.filter((t) => !t.settle).sort((a, b) => a.no - b.no))
const rows = computed(() => [...settled.value, ...waiting.value])
const total = computed(() =>
  settled.value.reduce((sum, t) => sum + (t.settle?.employeePrize ?? 0), 0)
)
const netDelta = computed(() => session.leaderPool - session.leaderPoolInitial)
const dense = computed(() => session.tables.length > 7)
const ultra = computed(() => session.tables.length > 10)
const champion = computed(() => settled.value[0])
const lead = computed(() =>
  settled.value.length > 1
    ? (settled.value[0].settle?.employeePrize ?? 0) - (settled.value[1].settle?.employeePrize ?? 0)
    : 0
)

function rankOf(i: number): string {
  const cur = rows.value[i].settle?.employeePrize
  if (i > 0 && cur != null && cur === rows.value[i - 1].settle?.employeePrize) {
    return String(i).padStart(2, '0')
  }
  return String(i + 1).padStart(2, '0')
}

function isTie(i: number): boolean {
  const cur = rows.value[i].settle?.employeePrize
  return i > 0 && cur != null && cur === rows.value[i - 1].settle?.employeePrize
}
</script>

<template>
  <section class="scene active">
    <div class="scene-head">
      <div class="scene-title">
        <img class="title-logo" :src="ytiLogo" alt="YTI 英泰工业集团" />
        <span class="cn">英泰工业集团 · 一掷千金</span><span class="en">全场总榜 · Leaderboard</span>
      </div>
      <div class="scene-note">
        已完成 <b style="color: var(--gold-200)">{{ settled.length }} / {{ session.tables.length }}</b>
        桌 · 数据实时更新
      </div>
    </div>

    <div class="board-layout">
      <div class="board-table">
        <div class="board-row board-head" :class="{ dense, ultra }">
          <span>排 名</span><span>桌 号</span><span>最终选择</span>
          <span style="text-align: right">箱 内 金 额</span>
          <span style="text-align: right">员 工 奖 金</span>
          <span style="text-align: right">A I 使 用</span>
        </div>
        <div class="board-body" :class="{ dense, ultra }">
          <div
            v-for="(r, i) in rows"
            :key="r.no"
            class="board-row board-item"
            :class="{ top: i === 0 && !!r.settle, waiting: !r.settle }"
          >
            <span class="rank">{{ r.settle ? rankOf(i) : '—' }}</span>
            <span class="who">
              <span v-if="i === 0 && r.settle" class="crown">冠</span>
              <span class="tn">员工 {{ r.no }} 桌</span>
              <span v-if="isTie(i)" class="tag">并列</span>
            </span>
            <template v-if="r.settle">
              <span class="dec" :class="r.settle.earlyOpen || r.settle.decision === 'deal' ? 'deal' : 'nodeal'">
                {{ r.settle.earlyOpen ? '提前开箱' : r.settle.decision === 'deal' ? '成交' : '继续开箱' }}
              </span>
              <span class="amt" :class="{ dim: r.settle.decision === 'deal' }">
                ¥{{ fmtAmount(r.settle.caseAmount) }}
              </span>
              <span class="amt">¥{{ fmtAmount(r.settle.employeePrize) }}</span>
              <span class="ai" :class="{ used: r.aiUsed }">{{ r.aiUsed ? '已使用' : '未使用' }}</span>
            </template>
            <template v-else>
              <span class="dec" style="color: var(--ink-4)">—</span>
              <span class="amt dim">—</span>
              <span class="amt dim">—</span>
              <span class="ai">—</span>
            </template>
          </div>
        </div>
      </div>

      <aside class="board-side">
        <div class="sum-card">
          <div class="k">全 场 累 计 员 工 奖 金</div>
          <div class="v money gold"><span class="cur">¥</span>{{ fmtAmount(total) }}</div>
          <div class="s">
            {{ settled.length }} 桌已结算{{
              settled.length ? ` · 平均每桌 ¥${fmtAmount(Math.round(total / settled.length))}` : ''
            }}
          </div>
          <div class="sum-bar">
            <i :style="{ width: (settled.length / session.tables.length) * 100 + '%' }"></i>
          </div>
        </div>

        <div class="sum-card">
          <div class="k">银 行 家 奖 金 池</div>
          <div class="v money gold"><span class="cur">¥</span>{{ fmtAmount(session.leaderPool) }}</div>
          <div class="s">
            初始 ¥{{ fmtAmount(session.leaderPoolInitial) }} · 净变化 {{ fmtSignedMoney(netDelta) }} ·
            最低 0 元
          </div>
        </div>

        <div class="sum-card plain">
          <div class="k">暂 列 冠 军</div>
          <template v-if="champion">
            <div class="champ">
              <div class="c">冠</div>
              <div class="t">
                <b>员工 {{ champion.no }} 桌</b>
                <span>
                  {{ champion.settle!.earlyOpen ? '提前开箱' : champion.settle!.decision === 'deal' ? '成交' : '继续开箱' }} · 箱内 ¥{{
                    fmtAmount(champion.settle!.caseAmount)
                  }}
                </span>
              </div>
            </div>
            <div class="champ-diff">
              <template v-if="settled.length > 1">领先第 2 名 <b>¥{{ fmtAmount(lead) }}</b> · </template>
              {{ waiting.length ? `剩余 ${waiting.length} 桌待挑战` : '全部桌已完成' }}
            </div>
          </template>
          <template v-else>
            <div class="champ"><div class="t"><b>首桌即将开始</b><span>尚无结算数据</span></div></div>
          </template>
        </div>

        <div v-if="settled.length === session.tables.length" class="board-final">
          全 场 挑 战 结 束 · 感 谢 参 与
        </div>
      </aside>
    </div>
  </section>
</template>
