/**
 * 离线单文件收尾：
 * 1. vite 构建产物 dist-offline/index.html → 一掷千金大屏.html
 * 2. 按 build-info.json 版本复制出带版本号的文件（避免新旧文件混淆）
 * 3. 复制离线版使用说明，并打印文件名、大小、SHA256，便于现场核对
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'dist-offline')
const baseName = '一掷千金大屏'

const indexFile = path.join(outDir, 'index.html')
const mainFile = path.join(outDir, `${baseName}.html`)
if (!fs.existsSync(indexFile)) {
  console.error(`[offline] 未找到 ${indexFile}，请先执行 vite build --config vite.config.offline.ts`)
  process.exit(1)
}
fs.renameSync(indexFile, mainFile)

function readVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'build-info.json'), 'utf8')).version
  } catch {
    return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
  }
}

const version = readVersion()
const versionedFile = path.join(outDir, `${baseName}-v${version}.html`)
fs.copyFileSync(mainFile, versionedFile)

const doc = path.join(root, '离线版使用说明.txt')
if (fs.existsSync(doc)) fs.copyFileSync(doc, path.join(outDir, '离线版使用说明.txt'))

const sha256 = crypto.createHash('sha256').update(fs.readFileSync(versionedFile)).digest('hex')
const size = fs.statSync(versionedFile).size
console.log(`[offline] ${path.basename(mainFile)}`)
console.log(`[offline] ${path.basename(versionedFile)} · ${size} 字节 · SHA256 ${sha256}`)
