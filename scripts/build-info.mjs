/**
 * 生成构建水印：build-info.json（版本号 + 构建时间）。
 * 大屏构建时通过 vite define 注入，服务端通过 /api/version 提供给各手机端页面。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const info = {
  version: pkg.version,
  buildTime: new Date().toISOString()
}
fs.writeFileSync(path.join(root, 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`)
console.log(`[build-info] v${info.version} · ${info.buildTime}`)
