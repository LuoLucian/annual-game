const CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']

/** 第一轮 / 第二轮 … */
export function roundLabel(n: number): string {
  if (n <= 0) return '第 0 轮'
  if (n <= 10) return `第 ${CN[n - 1]} 轮`
  return `第 ${n} 轮`
}

/** 用于「第 二 轮 报 价」这样的字距标题 */
export function roundLabelSpaced(n: number): string {
  const s = n <= 10 ? CN[n - 1] : String(n)
  return `第 ${s} 轮 报 价`
}
