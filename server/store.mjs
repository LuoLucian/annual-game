/**
 * 持久化：场次状态（原子写 JSON）+ 审计日志（JSONL 追加）。
 * 同时保留 baseline（场次初始状态）与事件序列，用于「回退一步」与重启恢复。
 * 现场数据量很小，JSON 落地足够；如需换成 SQLite，只需替换本文件读写实现。
 */
import fs from 'node:fs'
import path from 'node:path'
import { applyEvent, createSession, currentRound, newSessionId, normalizeConfig, openableTotal } from './engine.mjs'

const clone = (v) => structuredClone(v)

function atomicWrite(file, text) {
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, file)
}

export class GameStore {
  constructor({ dataDir }) {
    this.dataDir = dataDir
    this.stateFile = path.join(dataDir, 'session.json')
    this.auditFile = path.join(dataDir, 'audit.jsonl')
    this.state = null
    this.baseline = null
    this.events = []
    this.seq = 0
    this.timer = null
    this.listeners = new Set()
  }

  init(config = {}) {
    fs.mkdirSync(this.dataDir, { recursive: true })
    if (fs.existsSync(this.stateFile)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'))
        if (raw && raw.session && raw.session.tables) {
          this.state = raw.session
          this.baseline = raw.baseline ?? clone(raw.session)
          // 旧场次补齐新增配置项（如提前开箱阈值），避免重启后缺字段
          const legacyOfferLimit = (this.state.config ?? {}).offerLimitRule !== 'per-round'
          this.state.config = normalizeConfig(this.state.config)
          const baseCfg = this.baseline.config ?? {}
          const legacyBaseOfferLimit = baseCfg.offerLimitRule !== 'per-round'
          this.baseline.config = normalizeConfig(baseCfg)
          // 旧口径（整桌累计报价上限默认 3 次）迁移为新口径：每轮开箱最多 2 次
          if (legacyOfferLimit) this.state.config.offerLimit = 2
          if (legacyBaseOfferLimit) this.baseline.config.offerLimit = 2
          this.events = Array.isArray(raw.events) ? raw.events : []
          this.seq = raw.seq ?? 0
          this.state.online = true
          this.state.updatedAt = Date.now()
          if (legacyOfferLimit || legacyBaseOfferLimit) this.persistNow()
          return { restored: true }
        }
      } catch (err) {
        console.error('[store] 读取场次失败，将新建场次：', err.message)
      }
    }
    this.reset(config)
    return { restored: false }
  }

  /** 新建场次（会清空历史事件，仅保留全新 baseline） */
  reset(config = {}, meta = {}) {
    const seed = meta.seed ?? Date.now()
    const session = createSession(config, seed, { id: meta.id ?? newSessionId(), name: meta.name })
    session.createdAt = Date.now()
    this.state = session
    this.baseline = clone(session)
    this.events = []
    this.seq = 0
    this.persistNow()
    this.audit({
      actor: meta.actor ?? 'admin',
      action: 'session_reset',
      detail: `新建场次 ${session.id} · ${session.config.tableCount} 桌 · ${openableTotal(session.config)} 箱`,
      event: { type: 'session_reset', config }
    })
    this.emit({ type: 'snapshot' })
    return session
  }

  on(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  emit(payload) {
    this.listeners.forEach((fn) => {
      try {
        fn(payload)
      } catch (err) {
        console.error('[store] listener error', err)
      }
    })
  }

  /** 应用事件：成功则进入历史序列并广播，失败不改状态 */
  commit(event, meta = {}) {
    const e = { ...event, at: event.at ?? Date.now() }
    if (meta.silent) e.silent = true
    const result = applyEvent(this.state, e)
    if (!result.ok) return result
    // 附加派生数据，保证大屏只靠事件也能得到与快照一致的结果
    const table = this.state.tables.find((t) => t.no === e.tableNo)
    if (table && (e.type === 'vote_submitted' || e.type === 'vote_updated')) {
      e.tallies = { ...currentRound(table).votes }
    }
    if (table && (e.type === 'settlement_completed' || e.type === 'initial_case_opened') && table.settle) {
      e.settle = { ...table.settle }
    }
    this.events.push(e)
    this.seq += 1
    this.state.updatedAt = Date.now()
    if (!meta.silent) {
      this.audit({
        actor: meta.actor ?? 'system',
        action: e.type,
        tableNo: e.tableNo ?? null,
        detail: meta.detail ?? '',
        event: e
      })
    }
    this.persist()
    this.emit({ type: 'event', event: e, state: this.state })
    return result
  }

  /** 回退最后一条事件：用 baseline + 剩余事件重放 */
  undo(actor = 'admin') {
    // 只回退「一条」：自动结算、自动返回这类静默事件本身就是一次独立操作，
    // 不能整串吃掉（否则结算后回退会连决策一起撤掉）。
    // 只有设备入场这类纯登记事件不占用回退步数，且保留在事件流里不回退。
    let idx = this.events.length - 1
    while (idx >= 0 && this.events[idx].type === 'device_joined') idx -= 1
    if (idx < 0) return { ok: false, error: '没有可回退的操作' }
    const removed = this.events.splice(idx, 1)[0]
    const replay = clone(this.baseline)
    for (const e of this.events) {
      const r = applyEvent(replay, e)
      if (!r.ok) console.warn('[store] 回放事件失败', e.type, r.error)
    }
    replay.updatedAt = Date.now()
    this.state = replay
    this.audit({
      actor,
      action: 'undo',
      tableNo: removed.tableNo ?? null,
      detail: `回退 ${removed.type}`,
      event: removed
    })
    this.persistNow()
    this.emit({ type: 'snapshot' })
    return { ok: true, removed }
  }

  audit(entry) {
    const row = { ts: Date.now(), ...entry }
    try {
      fs.appendFileSync(this.auditFile, `${JSON.stringify(row)}\n`)
    } catch (err) {
      console.error('[store] 审计日志写入失败', err.message)
    }
  }

  readAudit(limit = 300) {
    try {
      const lines = fs.readFileSync(this.auditFile, 'utf8').trim().split('\n').filter(Boolean)
      return lines
        .slice(-limit)
        .map((line) => {
          try {
            return JSON.parse(line)
          } catch {
            return null
          }
        })
        .filter(Boolean)
        .reverse()
    } catch {
      return []
    }
  }

  persist() {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      try {
        this.persistNow()
      } catch (err) {
        console.error('[store] 持久化失败', err.message)
      }
    }, 150)
  }

  persistNow() {
    const payload = {
      version: 1,
      savedAt: Date.now(),
      seq: this.seq,
      session: this.state,
      baseline: this.baseline,
      events: this.events
    }
    atomicWrite(this.stateFile, JSON.stringify(payload))
  }
}
