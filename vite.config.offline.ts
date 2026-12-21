import fs from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { viteSingleFile } from 'vite-plugin-singlefile'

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

/**
 * 离线单文件构建：JS / CSS 全部内联进一个 HTML，输出 dist-offline/一掷千金大屏.html。
 * 工程本身不加载任何 Web 字体与音频文件（金额/标题使用系统字体回退，音效由 WebAudio 合成），
 * 因此单文件在 file:// 下不会发起任何外部请求。
 */
export default defineConfig({
  plugins: [vue(), viteSingleFile({ removeViteModuleLoader: true })],
  base: './',
  define: {
    __BUILD_VERSION__: JSON.stringify(info.version),
    __BUILD_TIME__: JSON.stringify(info.buildTime)
  },
  build: {
    target: 'es2019',
    outDir: 'dist-offline',
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100 * 1024 * 1024,
    reportCompressedSize: false
  }
})
