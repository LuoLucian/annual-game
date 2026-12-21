/** 金额工具：内部统一使用整数分 */

export function yuan(v: number): number {
  return Math.round(v * 100)
}

/** 分 → 千分位金额文本（元），如 120000 → "1,200" */
export function fmtAmount(cents: number): string {
  const yuanValue = Math.round(cents / 100)
  const neg = yuanValue < 0
  const s = Math.abs(yuanValue)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return (neg ? '−' : '') + s
}

/** ¥1,200 / −¥400 */
export function fmtMoney(cents: number): string {
  return (cents < 0 ? '−¥' : '¥') + fmtAmount(Math.abs(cents))
}

/** +¥400 / −¥400 / ¥0 */
export function fmtSignedMoney(cents: number): string {
  if (cents === 0) return '¥0'
  return (cents > 0 ? '+¥' : '−¥') + fmtAmount(Math.abs(cents))
}

/** 百分比，保留整数 */
export function pct(part: number, total: number): number {
  if (!total) return 0
  return Math.round((part / total) * 100)
}

export function hhmm(ts: number | null): string {
  if (!ts) return '—'
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function mmss(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}
