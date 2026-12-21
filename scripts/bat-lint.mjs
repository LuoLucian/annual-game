#!/usr/bin/env node
/**
 * 批处理语法自检（Windows .bat）
 *
 * 为什么需要它：现场截图出现 `'ho' is not recognized` 与 `: set is not recognized`，
 * 根因是 UTF-8 + chcp 65001 的 .bat 在 cmd 里按字节读取时发生指针错位，
 * echo/set 行首字符被吃掉，甚至 exit /b 被截断成 `it /b` 而继续往下执行。
 *
 * 本脚本做静态自检，覆盖：
 *   01 行尾必须为 CRLF，禁止裸 LF / 裸 CR，文件必须以 CRLF 结束
 *   02 禁止 BOM
 *   03 编码必须是 GBK（chcp 936）或 UTF-8（chcp 65001），且与 chcp 声明一致
 *   04 chcp 必须出现在前 3 行
 *   05 括号配对：统计每行未转义、未在引号内的 ( )，全程 depth 不得为负，结束必须为 0
 *   06 每条命令首词合法（白名单），标签行 :xxx 合法
 *   07 无被截断的 echo / set / if / for / goto / call / exit / start / pause / title / chcp
 *   08 echo 文本里不出现未转义的 ( ) & | < > ^
 *   09 goto / call 的目标标签必须存在
 *   10 每条错误出口必须 exit /b；启动脚本必须带端口占用分支（choice + taskkill + 8788 回退）
 *   11 单行长度不超过 1024 字符
 *
 * 用法：
 *   node scripts/bat-lint.mjs              # 检查包内 bat
 *   node scripts/bat-lint.mjs 启动.bat     # 只检查指定文件
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname, basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** cmd 里合法的命令首词 */
const COMMANDS = new Set([
  '@echo', 'echo', 'echo.', 'echo;', 'set', 'setlocal', 'endlocal', 'if', 'for', 'goto', 'call',
  'exit', 'start', 'pause', 'title', 'chcp', 'cd', 'cls', 'rem', 'choice', 'taskkill', 'ping',
  'where', 'netstat', 'tasklist', 'findstr', 'timeout', 'shift', 'copy', 'del', 'mkdir',
  'powershell', 'node', 'npm', 'break', 'verify', 'color', 'mode', 'pushd', 'popd', 'type',
])

/** 行首出现这些片段，说明命令被截断（首词被吃掉了若干字符） */
const TRUNCATED = [
  'ho ', 'cho ', 'echo[', 'et "', 'etlocal', 'ndlocal', 'f exist', 'f not', 'f errorlevel',
  'f defined', 'or /f', 'oto ', 'all :', 'xit /b', 'tart ""', 'ause', 'itle ', 'chp ',
  'here node', 'd /d "', 'ho.', 'el ', 'opy ', 'elims',
]

const echoSpecial = /(?<!\^)[()&|<>^]/u

const problems = []
const notes = []
const add = (file, line, msg) => problems.push({ file, line, msg })
const note = (file, msg) => notes.push({ file, msg })

function decodeBuffer(buf, file) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    add(file, 0, '文件带 UTF-8 BOM，cmd 会把 BOM 当命令首字符，必须去掉')
    return { text: buf.subarray(3).toString('utf8'), enc: 'utf-8' }
  }
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) {
    add(file, 0, '文件是 UTF-16，cmd 无法解析，必须另存为 GBK 或 UTF-8')
    return { text: buf.toString('utf16le'), enc: 'utf-16' }
  }
  // 先按 UTF-8 严格解码；失败即视为 GBK/DBCS
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buf)
    const multi = /[^\x00-\x7f]/u.test(text)
    return { text, enc: multi ? 'utf-8' : 'ascii' }
  } catch {
    try {
      const text = new TextDecoder('gbk', { fatal: true }).decode(buf)
      return { text, enc: 'gbk' }
    } catch {
      add(file, 0, '既不是合法 UTF-8 也不是合法 GBK，编码已损坏')
      return { text: buf.toString('latin1'), enc: 'unknown' }
    }
  }
}

/** 去掉行内双引号包裹的内容，便于判断特殊字符与括号 */
function stripQuoted(line) {
  return line.replace(/"[^"]*"/g, '""')
}

/** 去掉 ^ 转义后的单个字符，避免把 ^( 当成真括号 */
function stripEscapes(line) {
  return line.replace(/\^./g, '~~')
}

function lintFile(path) {
  const file = basename(path)
  const buf = readFileSync(path)
  const { text, enc } = decodeBuffer(buf, file)

  // 01 行尾
  const crlf = (buf.toString('latin1').match(/\r\n/g) ?? []).length
  const lf = (buf.toString('latin1').match(/\n/g) ?? []).length
  const cr = (buf.toString('latin1').match(/\r/g) ?? []).length
  if (lf !== crlf) add(file, 0, `存在 ${lf - crlf} 处裸 LF 行尾，cmd 会读错行，必须全部转成 CRLF`)
  if (cr !== crlf) add(file, 0, `存在 ${cr - crlf} 处裸 CR 行尾，必须全部转成 CRLF`)
  if (!buf.toString('latin1').endsWith('\r\n')) add(file, 0, '文件末尾缺少 CRLF 换行')

  // 03 编码与 chcp
  // 行尾问题单独报错；逐行检查仍按任意换行切分，保证 LF 文件也能定位到具体行
  const lines = text.split(/\r\n|\n|\r/)
  if (lines.length && lines[lines.length - 1] === '') lines.pop()

  const chcpLine = lines.findIndex((l) => /^\s*@?chcp\s+\d+/i.test(l))
  const chcpCode = chcpLine >= 0 ? (lines[chcpLine].match(/chcp\s+(\d+)/i) ?? [])[1] : ''
  if (chcpLine < 0) {
    add(file, 0, '缺少 chcp 声明，中文在控制台会乱码')
  } else {
    if (chcpLine > 2) add(file, chcpLine + 1, `chcp 应在前 3 行内声明，当前在第 ${chcpLine + 1} 行`)
    if (enc === 'gbk' && chcpCode !== '936') add(file, chcpLine + 1, `文件是 GBK，chcp 必须为 936，当前为 ${chcpCode}`)
    if (enc === 'utf-8' && chcpCode !== '65001') add(file, chcpLine + 1, `文件是 UTF-8，chcp 必须为 65001，当前为 ${chcpCode}`)
    if (enc === 'utf-8' && chcpCode === '65001' && buf.length > 4096) {
      add(file, chcpLine + 1, `UTF-8 + chcp 65001 且文件 ${buf.length} B 超过 4 KB，cmd 读取会错位，请改用 GBK + chcp 936`)
    }
  }

  const labels = new Set()
  lines.forEach((l) => {
    const m = /^\s*:([^\s:]+)\s*$/.exec(l)
    if (m) labels.add(m[1].toLowerCase())
  })

  let depth = 0
  let echoChecked = 0
  const jumps = []

  lines.forEach((raw, i) => {
    const no = i + 1
    const line = raw.replace(/\s+$/, '')
    if (no === 1 && line !== '@echo off') add(file, no, '第一行必须是 @echo off')
    if (line.length > 1024) add(file, no, `单行 ${line.length} 字符，超过 1024，建议拆行`)
    if (!line) return

    // 标签行
    if (/^\s*:/.test(line)) {
      if (!/^\s*:[A-Za-z_][A-Za-z0-9_]*\s*$/.test(line)) {
        add(file, no, `标签行格式异常（可能被截断）：${line}`)
      }
      return
    }
    if (/^\s*rem(\s|$)/i.test(line) || /^\s*::/.test(line)) return

    // 05 括号配对（忽略引号内与 ^ 转义）
    const bare = stripEscapes(stripQuoted(line))
    for (const ch of bare) {
      if (ch === '(') depth += 1
      if (ch === ')') depth -= 1
      if (depth < 0) add(file, no, '出现多余的右括号 )，括号块未配对')
    }
    if (depth < 0) depth = 0

    // 06 命令首词
    const body = line.replace(/^@/, '').replace(/^>+[^\s]*\s+/, '').trim()
    const first = body.split(/[\s(]/)[0].toLowerCase()
    const isVar = body.startsWith('%') || body.startsWith('"') || body.startsWith('(')
    if (!isVar && !COMMANDS.has(first)) {
      add(file, no, `命令首词不合法：${first || '(空)'} —— ${line}`)
    }
    // 07 截断特征
    const lower = body.toLowerCase()
    if (TRUNCATED.some((t) => lower.startsWith(t))) {
      add(file, no, `疑似被截断的命令：${line}`)
    }
    if (/^:\s/.test(body)) add(file, no, `行首出现孤立的冒号，set/echo 很可能被吃掉首字符：${line}`)

    // 08 echo 文本里的裸特殊字符
    if (/^echo(\s|\.|$)/i.test(body)) {
      echoChecked += 1
      const textPart = stripQuoted(body.replace(/^echo(\s|\.|;)?/i, ''))
      const hit = echoSpecial.exec(textPart)
      if (hit) {
        add(file, no, `echo 文本出现未转义的 ${hit[0]}，括号块内会截断语句，请改成全角或去掉：${line}`)
      }
    }

    // 09 goto / call 目标
    const jm = /^\s*@?(?:goto|call)\s+:([A-Za-z_][A-Za-z0-9_]*)/i.exec(body)
    if (jm) jumps.push({ line: no, target: jm[1].toLowerCase(), text: line })
  })

  if (depth !== 0) add(file, lines.length, `括号未闭合，缺少 ${depth} 个右括号 )`)

  jumps.forEach((j) => {
    if (j.target === 'eof') return // :eof 是 goto 的内置跳转，不需要声明标签
    if (!labels.has(j.target)) add(file, j.line, `跳转目标 :${j.target} 不存在`)
  })

  // 10 结构断言
  const hasExitB = lines.some((l) => /^\s*@?exit\s+\/b/i.test(l))
  if (!hasExitB) add(file, 0, '缺少 exit /b，出错后可能继续往下执行')
  if (/启动\.bat$/.test(file)) {
    const need = [
      ['choice', '端口占用必须给出 Y / N 明确选择'],
      ['taskkill', '选择 Y 时必须能结束旧进程'],
      ['TRY_PORT=8788', '选择 N 时必须能自动改用 8788 起的端口'],
      ['netstat', '必须探测端口是否被占用'],
    ]
    need.forEach(([kw, msg]) => {
      if (!lines.some((l) => l.toLowerCase().includes(kw.toLowerCase()))) add(file, 0, msg)
    })
    // 每个错误出口都必须以 pause + exit /b 结束
    lines.forEach((l, i) => {
      if (!/^:err_/i.test(l.trim())) return
      const seg = lines.slice(i, Math.min(i + 12, lines.length))
      if (!seg.some((s) => /^\s*@?exit\s+\/b/i.test(s))) add(file, i + 1, `错误出口 ${l.trim()} 缺少 exit /b`)
    })
  }

  note(file, `${buf.length} B · ${lines.length} 行 · 编码 ${enc.toUpperCase()} · chcp ${chcpCode || '无'} · CRLF ${crlf} · 标签 ${labels.size} · echo ${echoChecked}`)
}

const args = process.argv.slice(2)
const targets = args.length
  ? args.map((a) => resolve(a))
  : readdirSync(ROOT)
      .filter((f) => f.toLowerCase().endsWith('.bat'))
      .map((f) => join(ROOT, f))

console.log('================ 批处理语法自检 ================')
targets.forEach((t) => {
  if (!existsSync(t)) { add(basename(t), 0, '文件不存在'); return }
  lintFile(t)
})

notes.forEach((n) => {
  const own = problems.filter((p) => p.file === n.file).length
  console.log(`${own ? 'FAIL' : 'PASS'}  ${n.file}  ${n.msg}`)
})
if (problems.length) {
  console.log('\n---------------- 问题清单 ----------------')
  problems.forEach((p, i) => console.log(`${String(i + 1).padStart(2, '0')}. ${p.file}${p.line ? ` :${p.line}` : ''}  ${p.msg}`))
  console.log(`\n结果：FAIL，共 ${problems.length} 项`)
  process.exit(1)
}
console.log(`\n结果：PASS，${targets.length} 个文件 0 问题`)
