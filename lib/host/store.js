// Durable local state for dsh-junpeng-jia (schema 2).
//
// Location: <DSH_PROFILE_DIR>/.junpeng-jia/state.json — the profile, never the
// plugin directory (which is a linked checkout and would lose the file on
// reinstall), and never the user's home root.
//
// Durability rules:
//   * Writes are atomic: serialise to state.json.tmp-<pid>-<ts>, then rename
//     over the target (rename is atomic on NTFS and POSIX alike).
//   * A corrupt or unreadable file is moved aside to state.json.corrupt-<ts> and
//     rebuilt from defaults, so a half-written file can never wedge the plugin.
//   * Every degradation is visible through `store.status()`:
//       { mode: 'disk'|'memory', writable, healthy, degradedReason? }
//     and never contains an absolute path. With no profile directory the store
//     runs in `memory` mode: everything works for this session, nothing is
//     persisted, `writable` is false and the caller must fail closed on any
//     automatic filing that depends on durable dedupe/limits.
//   * Every method is synchronous and cheap; the file is small by construction
//     (history is capped, per-package records are keyed).
//
// Schema 2 (nudge accounting):
//   * nudges[]        newest first, capped at 100. Outcomes: drafted | filed |
//                     duplicate | blocked | failed | uncertain.
//   * signatures{}    dedupeKey(repo, package, signature) -> { at, count, url,
//                     number, outcome }. ONLY `filed`, `uncertain` (or a record
//                     explicitly flagged `occupyDedupe: true`) write here.
//                     Drafts / failed / blocked / duplicate never occupy the
//                     window or the daily quota; they only land in history.
//   * reports{}       package -> { at, report, identity }. Schema-1 reports are
//                     discarded on read (they have the old triage shape).
//
// Signature algorithms live in ./signature.js (v2 `signatureOf` /
// `dedupeSignature`, plus `legacySignatureOf` for the v1 key); this module only
// re-exports them and never implements a second variant.
//
// Everything is injectable (profileDir, now, fs) so the state machine can be
// unit-tested without touching the real profile.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { STATE_DIRNAME, STATE_FILENAME } from '../contract.js'
import { scrubDiagnostic, scrubText, scrubDeep } from './redact.js'

export { signatureOf, dedupeSignature, legacySignatureOf } from './signature.js'

/** Current on-disk schema. */
export const SCHEMA = 2
export const HISTORY_CAP = 100
const NUDGE_KEYS_CAP = 500
const REPORT_CACHE_CAP = 200
const DEFAULT_RENUDGE_DAYS = 30
const DEFAULT_MAX_ISSUES_PER_DAY = 3
const REPORT_TTL_DEFAULT = 5 * 60 * 1000

/** Outcomes a nudge history record may carry. */
export const NUDGE_OUTCOMES = ['drafted', 'filed', 'duplicate', 'blocked', 'failed', 'uncertain']

/** Outcomes that occupy the dedupe window and the daily quota. */
export const OCCUPYING_OUTCOMES = ['filed', 'uncertain']

const OUTCOME_SET = new Set(NUDGE_OUTCOMES)
const OCCUPYING_SET = new Set(OCCUPYING_OUTCOMES)

/** Empty state. Every consumer treats a missing field as its default. */
export function emptyState() {
  return {
    schema: SCHEMA,
    nudges: [],       // NudgeRecord[], newest first
    signatures: {},   // dedupeKey -> { at, count, url, number, outcome }
    reports: {},      // package name -> { at, report, identity }
    daily: {},        // local day -> occupying (filed/uncertain) count; never truncated with nudges[]
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function cleanString(value) {
  return typeof value === 'string' ? scrubText(value) : ''
}

function cleanNudge(raw, fallbackAt) {
  if (!isPlainObject(raw)) return null
  const at = Number.isFinite(raw.at) ? raw.at : fallbackAt
  if (!Number.isFinite(at)) return null
  const outcome = OUTCOME_SET.has(raw.outcome) ? raw.outcome : 'drafted'
  const entry = {
    at,
    package: cleanString(raw.package),
    version: cleanString(raw.version),
    runtimeVersion: cleanString(raw.runtimeVersion),
    repo: cleanString(raw.repo),
    signature: cleanString(raw.signature),
    legacySignature: cleanString(raw.legacySignature),
    mode: raw.mode === 'auto' ? 'auto' : 'draft',
    outcome,
    url: typeof raw.url === 'string' ? (scrubText(raw.url) || null) : null,
    number: Number.isFinite(raw.number) ? raw.number : null,
    uncertain: typeof raw.uncertain === 'boolean' ? raw.uncertain : outcome === 'uncertain',
  }
  if (typeof raw.message === 'string' && raw.message) {
    entry.message = scrubDiagnostic(raw.message, 500)
  }
  if (typeof raw.title === 'string' && raw.title) {
    entry.title = scrubDiagnostic(raw.title, 300)
  }
  return entry
}

function cleanSignature(raw) {
  if (!isPlainObject(raw) || !Number.isFinite(raw.at)) return null
  return {
    at: raw.at,
    count: Number.isFinite(raw.count) && raw.count > 0 ? Math.max(1, Math.floor(raw.count)) : 1,
    url: typeof raw.url === 'string' ? raw.url : null,
    number: Number.isFinite(raw.number) ? raw.number : null,
    outcome: typeof raw.outcome === 'string' && OUTCOME_SET.has(raw.outcome) ? raw.outcome : null,
  }
}

function cleanReportEntry(raw) {
  if (!isPlainObject(raw) || !Number.isFinite(raw.at) || !isPlainObject(raw.report)) return null
  return {
    at: raw.at,
    // Reports are scrubbed on the way in *and* on the way out, so neither a
    // raw write() nor a hand-edited schema-2 file can persist local paths.
    report: scrubDeep(raw.report),
    // The identity is persisted only as a SHA-256 digest. It may contain local
    // install paths (BundleInfo.source is absolute for local installs) and must
    // never leak a path, a user name or a file URL into state.json.
    identity: typeof raw.identity === 'string' ? hashIdentity(raw.identity) : null,
  }
}

/** One-way digest for a canonical cache identity (raw identity never hits disk). */
function hashIdentity(raw) {
  if (typeof raw !== 'string' || !raw) return null
  if (raw.startsWith('sha256:')) return raw
  return `sha256:${createHash('sha256').update(raw).digest('hex')}`
}

/**
 * Coerce a parsed file into the current shape without trusting any field.
 *
 * Schema hands-off rules:
 *   * nudges & signatures from schema 1 are migrated (kept, sanitised);
 *   * reports from schema 1 (or any schema other than 2) are dropped, because
 *     an old Report/triage shape must not leak into the v2 UI;
 *   * only whitelisted fields survive, and free-text fields are scrubbed.
 */
export function normaliseState(raw) {
  const state = emptyState()
  if (!isPlainObject(raw)) return state

  if (Array.isArray(raw.nudges)) {
    const allNudges = raw.nudges
      .map((entry) => cleanNudge(entry))
      .filter(Boolean)
      .sort((a, b) => b.at - a.at)
    state.nudges = allNudges.slice(0, HISTORY_CAP)
    // The daily ledger is independent of the 100-entry display history. Old
    // schema-2 files without it are backfilled from all supplied nudges.
    if (isPlainObject(raw.daily)) {
      for (const [day, value] of Object.entries(raw.daily)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(value) && value >= 0) {
          state.daily[day] = Math.floor(value)
        }
      }
    } else {
      for (const entry of allNudges) {
        if (!OCCUPYING_SET.has(entry.outcome)) continue
        const day = dayKey(entry.at)
        state.daily[day] = (state.daily[day] || 0) + 1
      }
    }
  }

  if (isPlainObject(raw.signatures)) {
    for (const [key, value] of Object.entries(raw.signatures)) {
      if (typeof key !== 'string' || !key) continue
      const entry = cleanSignature(value)
      if (entry) state.signatures[key] = entry
    }
  }

  // Reports are only trusted when written by the same schema version.
  if (raw.schema === SCHEMA && isPlainObject(raw.reports)) {
    for (const [key, value] of Object.entries(raw.reports)) {
      if (typeof key !== 'string' || !key) continue
      const entry = cleanReportEntry(value)
      if (entry) state.reports[key] = entry
    }
  }
  return state
}

/** Stable dedupe key: repo + package + signature. */
export function dedupeKey(repo, pkg, signature) {
  return `${String(repo || '')}|${String(pkg || '')}|${String(signature || '')}`
}

/** Local calendar day key (not UTC: "3 per day" should follow the user's clock). */
export function dayKey(epochMs) {
  const date = new Date(epochMs)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/**
 * Canonical form of a report-cache identity. Accepts a plain string or an
 * object such as `{ version, runtimeVersion }` (further primitive fields are
 * folded in deterministically). Returns null for unusable input.
 */
export function identityKey(identity) {
  if (typeof identity === 'string') return identity
  if (!isPlainObject(identity)) return null
  const keys = Object.keys(identity).sort()
  if (keys.length === 0) return null
  const canonical = {}
  for (const key of keys) {
    const value = identity[key]
    if (value === undefined) continue
    if (value === null) canonical[key] = null
    else if (typeof value === 'object') canonical[key] = JSON.stringify(value)
    else canonical[key] = String(value)
  }
  if (Object.keys(canonical).length === 0) return null
  return JSON.stringify(canonical)
}

function trimByAt(map, cap) {
  const keys = Object.keys(map)
  if (keys.length <= cap) return map
  const keep = keys.sort((a, b) => map[b].at - map[a].at).slice(0, cap)
  const trimmed = {}
  for (const key of keep) trimmed[key] = map[key]
  return trimmed
}

function safeError(error) {
  return scrubDiagnostic(error && error.message ? error.message : String(error), 200)
}

/**
 * Create a store bound to one profile directory.
 *
 * @param {{
 *   profileDir?: string,
 *   fs?: { existsSync?: Function, mkdirSync?: Function, readFileSync?: Function, renameSync?: Function, writeFileSync?: Function, rmSync?: Function },
 *   now?: () => number,
 *   log?: (message: string) => void,
 * }} [options]
 */
export function createStore(options = {}) {
  const opts = isPlainObject(options) ? options : {}
  const profileDir = typeof opts.profileDir === 'string' ? opts.profileDir : ''
  const injected = isPlainObject(opts.fs) ? opts.fs : {}
  const fs = {
    existsSync: typeof injected.existsSync === 'function' ? injected.existsSync : existsSync,
    mkdirSync: typeof injected.mkdirSync === 'function' ? injected.mkdirSync : mkdirSync,
    readFileSync: typeof injected.readFileSync === 'function' ? injected.readFileSync : readFileSync,
    renameSync: typeof injected.renameSync === 'function' ? injected.renameSync : renameSync,
    writeFileSync: typeof injected.writeFileSync === 'function' ? injected.writeFileSync : writeFileSync,
    rmSync: typeof injected.rmSync === 'function' ? injected.rmSync : rmSync,
  }
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now()
  const log = typeof opts.log === 'function' ? opts.log : () => {}

  let cached = null
  let lastCorrupt = null
  // Degradation reasons are short, absolute-path-free literals.
  let writeError = null   // 'state-dir-unavailable' | 'write-failed' | 'rename-failed'
  let readError = null    // 'read-failed'
  let corruptReason = null // 'corrupt-state-recovered' | 'corrupt-backup-failed'

  const dir = profileDir ? path.join(profileDir, STATE_DIRNAME) : ''
  const file = dir ? path.join(dir, STATE_FILENAME) : ''

  function ensureDir() {
    if (!dir) return false
    try {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
      return true
    } catch (error) {
      log(`state dir unavailable: ${safeError(error)}`)
      return false
    }
  }

  function recoverCorrupt() {
    const backup = `${file}.corrupt-${now()}`
    try {
      fs.renameSync(file, backup)
      lastCorrupt = backup
      corruptReason = 'corrupt-state-recovered'
      log(`state corrupt; backed up to ${path.basename(backup)}`)
    } catch (error) {
      corruptReason = 'corrupt-backup-failed'
      log(`state corrupt; backup failed: ${safeError(error)}`)
    }
    readError = null
    cached = emptyState()
    return cached
  }

  function read() {
    if (cached) return cached
    if (!file) return (cached = emptyState())
    let text = ''
    try {
      if (!fs.existsSync(file)) {
        readError = null
        return (cached = emptyState())
      }
      text = fs.readFileSync(file, 'utf8')
    } catch (error) {
      log(`state unreadable: ${safeError(error)}`)
      readError = 'read-failed'
      return (cached = emptyState())
    }
    if (typeof text !== 'string') text = String(text ?? '')
    let parsed
    try {
      parsed = JSON.parse(text)
      if (!isPlainObject(parsed)) throw new SyntaxError('state root is not an object')
    } catch {
      // Corrupt: keep the evidence, start clean.
      return recoverCorrupt()
    }
    readError = null
    try {
      cached = normaliseState(parsed)
    } catch {
      return recoverCorrupt()
    }
    return cached
  }

  function write(state) {
    const normalised = normaliseState(state)
    normalised.nudges = normalised.nudges.slice(0, HISTORY_CAP)
    // Bound the maps so a pathological profile cannot grow the file forever.
    normalised.signatures = trimByAt(normalised.signatures, NUDGE_KEYS_CAP)
    normalised.reports = trimByAt(normalised.reports, REPORT_CACHE_CAP)

    cached = normalised
    if (!file) return normalised
    if (!ensureDir()) {
      writeError = 'state-dir-unavailable'
      return normalised
    }
    const tmp = `${file}.tmp-${process.pid}-${now()}`
    try {
      fs.writeFileSync(tmp, `${JSON.stringify(normalised, null, 2)}\n`, 'utf8')
    } catch (error) {
      log(`state write failed: ${safeError(error)}`)
      writeError = error && (error.code === 'ENOENT' || error.code === 'ENOTDIR') ? 'state-dir-unavailable' : 'write-failed'
      try { fs.rmSync(tmp, { force: true }) } catch { /* best effort */ }
      return normalised
    }
    try {
      fs.renameSync(tmp, file)
    } catch (error) {
      log(`state rename failed: ${safeError(error)}`)
      writeError = 'rename-failed'
      try { fs.rmSync(tmp, { force: true }) } catch { /* best effort */ }
      return normalised
    }
    writeError = null
    readError = null
    return normalised
  }

  function status() {
    // Reading first lets a corrupt-on-disk file surface in the status even
    // before any mutation attempt.
    read()
    if (!file) {
      return { mode: 'memory', writable: false, healthy: false, degradedReason: 'memory-only' }
    }
    const writable = writeError === null
    const healthy = writeError === null && readError === null && corruptReason === null
    const degradedReason = writeError || corruptReason || readError || undefined
    const out = { mode: 'disk', writable, healthy }
    if (degradedReason) out.degradedReason = degradedReason
    return out
  }

  function recordNudge(record) {
    const state = read()
    const raw = isPlainObject(record) ? record : {}
    const entry = cleanNudge({ ...raw, at: Number.isFinite(raw.at) ? raw.at : now() })
    if (!entry) {
      // Should be unreachable (at is always finite now), but never corrupt state.
      return null
    }
    state.nudges = [entry, ...state.nudges].slice(0, HISTORY_CAP)
    // Quota accounting is kept in a dedicated per-day ledger so generated
    // drafts can never evict filed/uncertain records out of the 100-row history
    // and reset the daily cap.
    if (OCCUPYING_SET.has(entry.outcome)) {
      const day = dayKey(entry.at)
      state.daily[day] = (Number.isFinite(state.daily[day]) ? state.daily[day] : 0) + 1
    }

    const occupies = OCCUPYING_SET.has(entry.outcome) || raw.occupyDedupe === true
    if (occupies && entry.repo && (entry.signature || entry.legacySignature)) {
      const keys = []
      if (entry.signature) keys.push(dedupeKey(entry.repo, entry.package, entry.signature))
      // Compatibility: also occupy the v1 dedupe key so a submission made just
      // before an upgrade still blocks a duplicate after the upgrade.
      if (entry.legacySignature) {
        const legacyKey = dedupeKey(entry.repo, entry.package, entry.legacySignature)
        if (!keys.includes(legacyKey)) keys.push(legacyKey)
      }
      for (const key of keys) {
        const previous = state.signatures[key]
        state.signatures[key] = {
          at: entry.at,
          count: (previous && Number.isFinite(previous.count) ? previous.count : 0) + 1,
          url: entry.url,
          number: entry.number,
          outcome: entry.outcome,
        }
      }
    }
    write(state)
    return { ...entry }
  }

  function history(limit = HISTORY_CAP) {
    const cap = Number.isFinite(limit) ? Math.max(0, Math.min(HISTORY_CAP, Math.floor(limit))) : HISTORY_CAP
    return read().nudges.slice(0, cap).map((entry) => ({ ...entry }))
  }

  function emptyDedupe(key) {
    return { key, lastNudgedAt: null, allowedAt: null, duplicate: false, url: null, number: null, outcome: null }
  }

  function dedupeFor(repo, pkg, signature, renudgeAfterDays = DEFAULT_RENUDGE_DAYS, at = now()) {
    const key = dedupeKey(repo, pkg, signature)
    const entry = read().signatures[key]
    if (!entry) return emptyDedupe(key)
    const days = Number.isFinite(renudgeAfterDays) && renudgeAfterDays > 0 ? renudgeAfterDays : DEFAULT_RENUDGE_DAYS
    const allowedAt = entry.at + days * 24 * 60 * 60 * 1000
    return {
      key,
      lastNudgedAt: entry.at,
      allowedAt,
      duplicate: at < allowedAt,
      url: entry.url ?? null,
      number: entry.number ?? null,
      outcome: entry.outcome ?? null,
    }
  }

  /**
   * Look up the stored signature record for (repo, package, signature).
   * For convenience a single argument is treated as the already-built key.
   * @returns {{ at:number, count:number, url:string|null, number:number|null, outcome:string|null }|null}
   */
  function findSignature(repo, pkg, signature) {
    const key = pkg === undefined && signature === undefined
      ? String(repo || '')
      : dedupeKey(repo, pkg, signature)
    const entry = read().signatures[key]
    return entry ? { ...entry } : null
  }

  function readSignature(repo, pkg, signature) {
    return findSignature(repo, pkg, signature)
  }

  function countIssuesToday(at = now(), maxIssuesPerDay = DEFAULT_MAX_ISSUES_PER_DAY) {
    const day = dayKey(at)
    const state = read()
    const ledger = isPlainObject(state.daily) ? state.daily[day] : undefined
    const count = Number.isFinite(ledger)
      ? ledger
      : state.nudges.filter((entry) => OCCUPYING_SET.has(entry.outcome) && dayKey(entry.at) === day).length
    const cap = Number.isFinite(maxIssuesPerDay) && maxIssuesPerDay > 0 ? maxIssuesPerDay : DEFAULT_MAX_ISSUES_PER_DAY
    return { count, allowed: count < cap, cap }
  }

  function cacheReport(report, identity) {
    if (!isPlainObject(report) || typeof report.name !== 'string' || !report.name) return null
    const state = read()
    // Never persist raw diagnostics: scrub every string in the report first.
    const safeReport = scrubDeep(report)
    const name = typeof safeReport.name === 'string' && safeReport.name ? safeReport.name : report.name
    const id = hashIdentity(identity === undefined
      ? identityKey({ version: report.version, runtimeVersion: report.runtimeVersion })
      : identityKey(identity))
    state.reports[name] = { at: now(), report: safeReport, identity: id }
    write(state)
    return safeReport
  }

  function cachedReport(name, maxAgeMs = REPORT_TTL_DEFAULT, identity) {
    const entry = read().reports[String(name ?? '')]
    if (!entry) return null
    const ttl = Number.isFinite(maxAgeMs) ? maxAgeMs : REPORT_TTL_DEFAULT
    if (ttl >= 0 && now() - entry.at > ttl) return null
    if (identity !== undefined && identity !== null) {
      const wanted = hashIdentity(identityKey(identity))
      if (wanted === null || entry.identity !== wanted) return null
    }
    return entry.report
  }

  function clearReports() {
    const state = read()
    if (Object.keys(state.reports).length === 0) return
    state.reports = {}
    write(state)
  }

  function invalidate() {
    // In memory mode there is no disk to re-read from; keep the session state.
    if (!file) return
    cached = null
  }

  /** Forget one dedupe key (explicit user action only; migration never deletes). */
  function forgetSignature(repo, pkg, signature) {
    const state = read()
    const key = dedupeKey(repo, pkg, signature)
    if (!state.signatures[key]) return false
    delete state.signatures[key]
    write(state)
    return true
  }

  return {
    /** Absolute state file path ('' when no profile dir is known). */
    get path() { return file },
    /** Backup path created by the most recent corruption recovery, if any. */
    get corruptBackup() { return lastCorrupt },
    /** Force a re-read from disk on the next access. */
    invalidate,
    read,
    write,
    state: read,
    status,
    recordNudge,
    history,
    dedupeFor,
    findSignature,
    readSignature,
    countIssuesToday,
    cacheReport,
    cachedReport,
    clearReports,
    forgetSignature,
  }
}

export default createStore
