/** 构建版本与水印：由 vite.config 在构建时注入，现场可据此确认是否在跑旧包 */
declare const __BUILD_VERSION__: string
declare const __BUILD_TIME__: string

export const BUILD_VERSION = typeof __BUILD_VERSION__ === 'string' ? __BUILD_VERSION__ : 'dev'
export const BUILD_TIME = typeof __BUILD_TIME__ === 'string' ? __BUILD_TIME__ : ''

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** 构建时间（本地时区）→ 12-18 09:31 */
export const BUILD_TIME_TEXT = (() => {
  if (!BUILD_TIME) return '未注入'
  const d = new Date(BUILD_TIME)
  if (Number.isNaN(d.getTime())) return BUILD_TIME
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
})()

export const BUILD_TAG = `v${BUILD_VERSION} · ${BUILD_TIME_TEXT}`
