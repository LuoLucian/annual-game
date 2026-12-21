import fs from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

/** 构建水印：scripts/build-info.mjs 生成，缺失时回退到 package.json 版本 */
function buildInfo() {
  try {
    return JSON.parse(fs.readFileSync(path.resolve('build-info.json'), 'utf8'))
  } catch {
    const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'))
    return { version: pkg.version, buildTime: new Date().toISOString() }
  }
}

const info = buildInfo()

export default defineConfig({
  plugins: [vue()],
  server: { host: '0.0.0.0', port: 5173 },
  define: {
    __BUILD_VERSION__: JSON.stringify(info.version),
    __BUILD_TIME__: JSON.stringify(info.buildTime)
  },
  build: { target: 'chrome100' }
})
