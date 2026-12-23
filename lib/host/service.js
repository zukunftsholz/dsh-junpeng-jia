// The Host half of the panel: one Cordis service, exposed to the browser through
// Typert Remote under the `junpengjia` namespace.
//
// Remote contribution (DSH 0.3.0-rc.2): a stable, versioned prototype marker.
// Typert Gateway reads the descriptor below from the service's class prototype;
// no decorators, no synthetic initializer. Keep `REMOTE_METHOD_NAMES` in the
// same order as contract.REMOTE_METHODS.
//
//   '@deepseek-ai/dsh-typert-protocol/remote-methods'
//     -> { version: 1, methods: [{ method, invocation: { kind: 'direct' } }, ...] }
//
// HARD CONSTRAINT (gateway SRC fallback): every Remote method must use
// single-identifier positional parameters. The gateway parses parameter names
// out of Function.prototype.toString, so no destructuring, no defaults, no rest:
//   inspect(name) · recheck(name) · previewNudge(name, mode) · nudge(name, mode)
//   confirmNudge(name, mode, confirmationToken) · saveSettings(patch) · setToken(token)
//
// Return shapes:
//   overview()   -> BundleOverview (plain)       settings()   -> SettingsView (plain)
//   history()    -> { entries } (plain)          inspect()/recheck() -> { ok, report } | { ok:false, error }
//   previewNudge(name, mode) -> { ok, preview } | { ok:false, error }
//   nudge()      -> { ok, outcome, url, number, message, ... } | { ok:false, error }
//   confirmNudge(name, mode, confirmationToken) -> { ok, outcome, ... } | { ok:false, error }
//   saveSettings(patch) -> { ok, settings } | { ok:false, error, fieldErrors }
//   setToken()   -> { ok, tokenConfigured }
//
// Nothing here throws across the Remote boundary: each method resolves to its
// documented shape, because an exception would surface in the UI as an opaque
// transport error with no actionable text.
//
// The service has NO hard dependency on Settings/pluginManager/etc.; every
// optional service is read through `ctx.get(...)`, so the agent tool and the
// Remote surface still mount in headless profiles.

import { createHash, randomBytes } from 'node:crypto'
import path from 'node:path'

import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'

import {
  DEFAULTS,
  NAMESPACE,
  REMOTE_METHODS,
  REPORT_SCHEMA_VERSION,
  REPORT_TTL_MS,
  ROW_ID,
  TOKEN_REF,
} from '../contract.js'
import { readConfig, snapshotConfig } from '../config.js'
import {
  dailyCapOf,
  normalisePatch,
  renudgeDaysOf,
  validatePatch,
  validateToken,
} from './settings.js'
import { inspectBundle } from './inspect.js'
import {
  buildIssue,
  draftUrl,
  draftUrlInfo,
  fileIssue,
  parseGithubRepo,
  resolveRepoFor,
} from './github.js'
import { createStore } from './store.js'
import { containsSensitivePath, scrubDiagnostic, scrubText } from './redact.js'
import {
  profileDirFromContext,
  profileNameFromContext,
  profileNameFromDir,
  resolvePackageDir,
  resolveRuntimeVersionAsync,
} from './runtime.js'

/** Namespace the browser half calls as `ctx.remote.junpengjia.*`. */
export const SERVICE_NAMESPACE = NAMESPACE

/** How long one inspected Report stays reusable by inspect()/overview(). */
export { REPORT_TTL_MS }

/** How long a confirmation token for previewNudge(mode='auto') stays valid. */
export const PREVIEW_TOKEN_TTL_MS = 10 * 60 * 1000

/** Remote method names, in contract order (the 10 methods of the v2 contract). */
export const REMOTE_METHOD_NAMES = [...REMOTE_METHODS]

/** Upper bound on outstanding in-memory confirmation tokens. */
const MAX_PREVIEW_TOKENS = 200

/** Parallel bundle inspections in one overview() call. */
const OVERVIEW_CONCURRENCY = 4

/**
 * The live service instance, if one has been mounted.
 *
 * The agent tool must call "the same service methods" as the panel, and
 * `ctx.plugin()` does not hand back the instance. Publishing it from the
 * constructor keeps one implementation behind both entry points; the fiber's
 * effect clears it on unload/reload.
 */
let mountedService = null

/**
 * The Loader row entry announced by the top-level plugin entry before the
 * Service fiber is created. Walking fiber parents usually finds it too, but
 * handing it over explicitly keeps configEditor.edit() reliable across Cordis
 * versions that wrap plugin() contexts differently.
 */
let announcedRowEntry = null

/** @param {any} entry */
export function setRowEntry(entry) {
  announcedRowEntry = entry || null
}

/** @returns {JunpengJiaService|null} */
export function currentService() {
  return mountedService
}

function errorText(error) {
  const raw = error && typeof error.message === 'string' && error.message ? error.message : String(error)
  // Underlying writers/credential providers often include absolute paths in
  // their error text; never echo those across the Remote boundary or to a tool.
  return scrubDiagnostic(raw, 300)
}

function fail(message) {
  return { ok: false, error: scrubDiagnostic(String(message || 'unknown error'), 300) }
}

function clampNumber(value, fallback, min, max) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

/** Storage is usable for automatic filing only when durable, writable and healthy. */
function storageReady(storage) {
  return Boolean(storage) && storage.mode === 'disk' && storage.healthy === true && storage.writable === true
}

function mapLimit(items, limit, fn) {
  const list = Array.isArray(items) ? items : []
  const results = new Array(list.length)
  let next = 0
  const width = Math.max(1, Math.min(limit, list.length))
  const workers = []
  for (let i = 0; i < width; i++) {
    workers.push((async () => {
      for (;;) {
        const index = next++
        if (index >= list.length) return
        results[index] = await fn(list[index], index)
      }
    })())
  }
  return Promise.all(workers).then(() => results)
}

function localisedText(value) {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    if (typeof value.en === 'string') return value.en
    const first = Object.values(value).find((item) => typeof item === 'string')
    if (first) return first
  }
  return ''
}

function titleOfBundle(bundle) {
  return localisedText(bundle && bundle.meta ? bundle.meta.title : undefined)
}

function descriptionOfBundle(bundle) {
  const fromMeta = localisedText(bundle && bundle.meta ? bundle.meta.description : undefined)
  if (fromMeta) return fromMeta
  return typeof bundle.description === 'string' ? bundle.description : ''
}

/** Only 'owner/repo' (or a github.com URL) is accepted; returns null otherwise. */
function splitRepo(repo) {
  if (typeof repo !== 'string') return null
  const parsed = parseGithubRepo(repo)
  return parsed ? { owner: parsed.owner, repo: parsed.repo } : null
}

/**
 * Walk up the fiber chain for this plugin's Loader row entry.
 * Prefers the entry whose `options.id === 'junpengjia'`, falls back to the
 * first entry carrying options (the old behaviour) so the service stays usable
 * in slightly different Loader shapes.
 */
function locateEntry(ctx) {
  try {
    let fiber = ctx && ctx.fiber
    let guard = 0
    let first = null
    while (fiber && guard++ < 32) {
      const entry = fiber.entry || null
      if (entry && entry.options && typeof entry.options === 'object') {
        if (!first) first = entry
        if (entry.options.id === ROW_ID) return entry
      }
      const parent = fiber.parent
      const next = parent && parent.fiber ? parent.fiber : parent
      if (!next || typeof next !== 'object' || next === fiber) break
      fiber = next
    }
    return first
  } catch {
    return null
  }
}

class JunpengJiaService extends TypertRemoteService {
  /** @param {any} ctx Cordis context of the plugin fiber */
  /** @param {any} config profile-row config (may hold Volatile references) */
  constructor(ctx, config) {
    super(ctx, 'junpengjia', { namespace: SERVICE_NAMESPACE })
    this.config = config
    this.profileDir = profileDirFromContext(ctx)
    this.profileName = profileNameOf(ctx, this.profileDir)
    const announced = announcedRowEntry && announcedRowEntry.options && announcedRowEntry.options.id === ROW_ID
      ? announcedRowEntry
      : null
    this.entry = announced || locateEntry(ctx)
    announcedRowEntry = null
    // Loader Entry.id is the Config namespace used by the 0.3 SettingsForms
    // fallback (`include:<row id>`); options.id is the row id and the last
    // resort for older Loader shapes.
    this.entryId = this.entry && typeof this.entry.id === 'string' && this.entry.id
      ? this.entry.id
      : (this.entry && this.entry.options && typeof this.entry.options.id === 'string'
          ? this.entry.options.id
          : undefined)
    this.store = createStore({ profileDir: this.profileDir })

    // Runtime resolution memo: keyed by override + probe-relevant environment.
    this._runtime = null
    this._runtimeKey = ''

    // Report / inspection generations.
    this.compositionRevision = 0
    this._seq = 0
    this._inflight = new Map()
    this._cacheMeta = new Map()
    this._exemptionWarnings = new Set()

    // Automatic filing state (in-memory only).
    this._locks = new Map()
    this._previewTokens = new Map()

    this._disposed = false

    // Publish for the agent tool; cleared by the owning fiber's effect.
    mountedService = this
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => () => {
        this._disposed = true
        this._previewTokens.clear()
        this._cacheMeta.clear()
        this._inflight.clear()
        if (mountedService === this) mountedService = null
      }, 'dsh-junpeng-jia: service handle')
    }
  }

  // ── settings plumbing ────────────────────────────────────────────────────

  /** Live config read; always re-`get()`s Volatile references. */
  get settingsSnapshot() {
    return snapshotConfig(this.config)
  }

  /** Optional services, each fetched defensively (never a hard dependency). */
  services() {
    const get = (name) => {
      try {
        return typeof this.ctx.get === 'function' ? this.ctx.get(name) : undefined
      } catch {
        return undefined
      }
    }
    return {
      pluginManager: get('pluginManager'),
      clientModules: get('clientModules'),
      credentials: get('credentials'),
      settings: get('settings'),
      configEditor: get('configEditor'),
      pluginContext: get('pluginContext'),
    }
  }

  /** Whether the running composition provides one Cordis service. */
  hasService(key) {
    if (typeof key !== 'string' || !key) return false
    try {
      return this.ctx.get(key) !== undefined
    } catch {
      return false
    }
  }

  // ── runtime ──────────────────────────────────────────────────────────────

  /**
   * Resolve the running DSH version. Re-resolves whenever the configured
   * override (or a probe-relevant environment input) changes, so saving
   * `runtimeVersionOverride` takes effect without restarting the Host.
   */
  async runtime() {
    const settings = this.settingsSnapshot
    const override = typeof settings.runtimeVersionOverride === 'string' ? settings.runtimeVersionOverride.trim() : ''
    const env = typeof process !== 'undefined' && process.env ? process.env : {}
    const key = JSON.stringify([
      override,
      this.profileDir,
      env.DSH_INSTALL_DIR || '',
      env.DSH_VERSION || '',
      env.DSH_DESKTOP_VERSION || '',
      env.DSH_PROFILE || '',
      typeof process !== 'undefined' && typeof process.resourcesPath === 'string' ? process.resourcesPath : '',
    ])
    if (this._runtime && this._runtimeKey === key) return this._runtime
    let runtime
    try {
      runtime = await resolveRuntimeVersionAsync({ config: settings, profileDir: this.profileDir })
    } catch {
      runtime = { version: '', source: 'unknown' }
    }
    if (!runtime || typeof runtime !== 'object') runtime = { version: '', source: 'unknown' }
    // A concurrent call may have resolved a newer key while we awaited.
    const stillCurrent = this.runtimeKeyNow() === key
    if (stillCurrent) {
      this._runtime = runtime
      this._runtimeKey = key
      return runtime
    }
    const currentKey = this.runtimeKeyNow()
    if (this._runtime && this._runtimeKey === currentKey) return this._runtime
    return runtime
  }

  /** Cache key for runtime resolution, computed synchronously. */
  runtimeKeyNow() {
    const settings = this.settingsSnapshot
    const override = typeof settings.runtimeVersionOverride === 'string' ? settings.runtimeVersionOverride.trim() : ''
    const env = typeof process !== 'undefined' && process.env ? process.env : {}
    return JSON.stringify([
      override,
      this.profileDir,
      env.DSH_INSTALL_DIR || '',
      env.DSH_VERSION || '',
      env.DSH_DESKTOP_VERSION || '',
      env.DSH_PROFILE || '',
      typeof process !== 'undefined' && typeof process.resourcesPath === 'string' ? process.resourcesPath : '',
    ])
  }

  // ── Remote: overview ─────────────────────────────────────────────────────

  /**
   * Every third-party bundle with its current grade.
   * @returns {Promise<object>} BundleOverview (plain; never throws)
   */
  async overview() {
    try {
      const runtime = await this.runtime()
      const listed = await this.thirdPartyBundles()
      const bundles = Array.isArray(listed.bundles) ? listed.bundles : []
      const warnings = []
      if (listed.warning && !warnings.includes(listed.warning)) warnings.push(listed.warning)
      if (!this.profileName || this.profileName === 'unknown') warnings.push('profile-unknown')
      this._exemptionWarnings.clear()

      const limit = Math.floor(clampNumber(readConfig(this.config, 'maxBundles', DEFAULTS.maxBundles), DEFAULTS.maxBundles, 1, 5000))
      const truncated = bundles.length > limit
      const selected = bundles.slice(0, limit)

      const summaries = await mapLimit(selected, OVERVIEW_CONCURRENCY, async (bundle) => {
        try {
          return await this.bundleSummary(bundle, runtime)
        } catch (error) {
          // One broken bundle must not blank the whole page.
          return this.brokenSummary(bundle, runtime, errorText(error))
        }
      })

      for (const warning of this._exemptionWarnings) {
        if (warning && !warnings.includes(warning)) warnings.push(warning)
      }

      const summary = { total: summaries.length, green: 0, yellow: 0, red: 0, unknown: 0, eligible: 0 }
      for (const item of summaries) {
        if (Object.prototype.hasOwnProperty.call(summary, item.grade) && item.grade !== 'total' && item.grade !== 'eligible') {
          summary[item.grade] += 1
        }
        if (item.eligible === true) summary.eligible += 1
      }

      return {
        runtimeVersion: runtime.version || '',
        runtimeSource: runtime.source || 'unknown',
        profile: this.profileName,
        checkedAt: Date.now(),
        settings: await this.settingsView(),
        bundles: summaries,
        summary,
        truncated,
        warnings,
        storage: this.storageStatus(),
        compositionRevision: this.compositionRevision,
      }
    } catch (error) {
      return {
        runtimeVersion: '',
        runtimeSource: 'unknown',
        profile: this.profileName,
        checkedAt: Date.now(),
        settings: this.defaultSettingsView(),
        bundles: [],
        summary: { total: 0, green: 0, yellow: 0, red: 0, unknown: 0, eligible: 0 },
        truncated: false,
        warnings: (!this.profileName || this.profileName === 'unknown') ? ['profile-unknown'] : [],
        storage: this.storageStatus(),
        compositionRevision: this.compositionRevision,
        error: scrubText(errorText(error)),
      }
    }
  }

  // ── Remote: inspect / recheck ────────────────────────────────────────────

  /**
   * Run (or reuse a TTL-fresh cache of) the inspection for one bundle.
   * @param {string} name package name
   * @returns {Promise<{ok:true, report:object}|{ok:false, error:string}>}
   */
  async inspect(name) {
    try {
      const packageName = typeof name === 'string' ? name.trim() : ''
      const report = await this.inspectOne(packageName)
      if (!report) return fail(unknownPluginMessage(packageName, await this.thirdPartyBundles()))
      return { ok: true, report }
    } catch (error) {
      return fail(errorText(error))
    }
  }

  /**
   * Bypass the Host cache and always run a fresh inspection. A new generation
   * is opened; earlier in-flight results can no longer write the cache.
   * @param {string} name package name
   */
  async recheck(name) {
    try {
      const packageName = typeof name === 'string' ? name.trim() : ''
      const report = await this.inspectOne(packageName, { force: true })
      if (!report) return fail(unknownPluginMessage(packageName, await this.thirdPartyBundles()))
      return { ok: true, report }
    } catch (error) {
      return fail(errorText(error))
    }
  }

  // ── Remote: nudge preview / draft / confirm ──────────────────────────────

  /**
   * Read-only preview for an update request. Zero network, zero history.
   * Generates a one-time confirmation token ONLY for mode='auto' when every
   * automatic-filing gate is open.
   *
   * @param {string} name package name
   * @param {string} mode 'draft' | 'auto'
   * @returns {Promise<{ok:true, preview:object}|{ok:false, error:string}>}
   */
  async previewNudge(name, mode) {
    try {
      const requested = mode === 'auto' ? 'auto' : 'draft'
      const packageName = typeof name === 'string' ? name.trim() : ''
      const report = await this.inspectOne(packageName)
      if (!report) return fail(unknownPluginMessage(packageName, await this.thirdPartyBundles()))
      const preview = await this.buildPreview(report, requested)
      return { ok: true, preview }
    } catch (error) {
      return fail(errorText(error))
    }
  }

  /**
   * Prepare a draft, or return a preview when automatic filing is ready.
   * NEVER submits an issue: mode='auto' either returns `preview_required` or
   * degrades to a draft. Submission happens only through confirmNudge() with
   * the one-time token issued by previewNudge(mode='auto').
   *
   * @param {string} name package name
   * @param {string} mode 'draft' | 'auto'
   */
  async nudge(name, mode) {
    try {
      const requested = mode === 'auto' ? 'auto' : 'draft'
      const packageName = typeof name === 'string' ? name.trim() : ''
      const report = await this.inspectOne(packageName)
      if (!report) return fail(unknownPluginMessage(packageName, await this.thirdPartyBundles()))

      // Gate 1: eligibility is defined ONLY by the report's verdict pipeline.
      if (report.eligible !== true) {
        const blockers = this.blockersOf(report)
        const detail = blockers.length ? ` Blockers: ${blockers.join(', ')}.` : ''
        return {
          ok: true,
          outcome: 'blocked',
          url: null,
          number: null,
          message: `This plugin is not eligible for an update request (grade ${report.grade || 'unknown'}).${detail}`,
          blockers,
          grade: report.grade || 'unknown',
          reason: 'not_eligible',
        }
      }

      // Gate 2: a usable GitHub owner/repo pair.
      const address = splitRepo(report.repo)
      if (!address) {
        return this.blocked('The plugin declares no usable GitHub repository, so no issue can be addressed to its maintainers.', 'repo_missing', { blockers: ['repo_missing'] })
      }

      let issue
      let url
      let draftTruncated = false
      try {
        issue = buildIssue(report, { dshVersion: report.runtimeVersion })
        const draftInfo = draftUrlInfo(address.owner, address.repo, issue)
        url = draftInfo.url
        draftTruncated = draftInfo.truncated === true
      } catch (error) {
        return fail(`Could not build the update request: ${errorText(error)}`)
      }
      if (!url) {
        return this.blocked('The resolved repository is not a usable GitHub owner/repo pair.', 'repo_missing', { blockers: ['repo_missing'] })
      }
      if (this.isUnsafeIssue(issue)) {
        return this.blocked('The generated update request was withheld because it appears to contain a local path or credentials. Nothing was filed.', 'privacy_blocked', { blockers: ['privacy_blocked'] })
      }

      if (requested === 'auto') {
        let preview
        try {
          preview = await this.buildPreview(report, 'auto')
        } catch (error) {
          return fail(errorText(error))
        }
        if (preview.autoReady === true) {
          // Nothing is recorded and nothing is posted; the user confirms in the
          // panel with the one-time token bound to this exact preview.
          return {
            ok: true,
            outcome: 'preview_required',
            url: null,
            number: null,
            message: 'Preview ready. Open Plugins → Compatibility to review and confirm; nothing has been filed yet.',
            preview,
          }
        }
        // Not ready: degrade to a draft (history records `drafted` only).
        this.record(report, 'draft', 'drafted', url, null, { title: issue.title })
        return {
          ok: true,
          outcome: 'drafted',
          url,
          draftUrl: url,
          draftUrlTruncated: draftTruncated,
          number: null,
          message: `Draft prepared for ${report.name}@${report.version}. Automatic filing is not available: ${degradeReasons(preview)}.`,
          issue: { title: issue.title, body: issue.body },
          mode: 'auto',
          repo: report.repo || null,
          repoVia: this.repoViaOf({ name: report.name }, report),
          autoBlockers: preview.autoBlockers,
          ...this.duplicateFields(preview),
        }
      }

      // Explicit draft: allowed even when the dedupe window is open.
      this.record(report, 'draft', 'drafted', url, null, { title: issue.title })
      const dedupe = report.dedupe || {}
      const duplicate = dedupe.duplicate === true
      const note = duplicate
        ? ' The same incompatibility was already reported for this plugin; the draft link is still available.'
        : ''
      return {
        ok: true,
        outcome: 'drafted',
        url,
        draftUrl: url,
        draftUrlTruncated: draftTruncated,
        number: null,
        message: `Draft prepared for ${report.name}@${report.version}.${note}`,
        issue: { title: issue.title, body: issue.body },
        mode: 'draft',
        repo: report.repo || null,
        repoVia: this.repoViaOf({ name: report.name }, report),
        ...this.duplicateFields({ duplicate, existingUrl: dedupe.existingUrl ?? null, existingNumber: dedupe.existingNumber ?? null, existingOutcome: dedupe.existingOutcome ?? null, allowedAt: dedupe.allowedAt ?? null }),
      }
    } catch (error) {
      return fail(errorText(error))
    }
  }

  /**
   * Consume a one-time confirmation token and file the previewed issue.
   * The token is invalidated by this call no matter what happens afterwards
   * (it is read and deleted before the first await).
   *
   * @param {string} name package name
   * @param {string} mode must be 'auto'
   * @param {string} confirmationToken token from previewNudge(name, 'auto')
   */
  async confirmNudge(name, mode, confirmationToken) {
    const packageName = typeof name === 'string' ? name.trim() : ''
    const requested = mode === 'auto' ? 'auto' : 'draft'
    const tokenKey = typeof confirmationToken === 'string' ? confirmationToken : ''
    const now = Date.now()

    // A malformed mode must not burn a valid token.
    if (requested !== 'auto') {
      return this.blocked('Confirmation is only available for automatic filing. Review the preview and confirm it again.', 'mode_not_auto')
    }

    // One-time semantics: read and remove the token synchronously, before any
    // await, so two concurrent confirmations can never both consume it.
    this.prunePreviewTokens(now)
    const record = tokenKey ? this._previewTokens.get(tokenKey) : undefined
    if (tokenKey) this._previewTokens.delete(tokenKey)

    try {
      const staleMessage = 'Preview expired or stale; review the update request again.'
      if (!tokenKey || !record) return this.blocked(staleMessage, 'preview_invalid')
      if (record.used === true || typeof record.expiresAt !== 'number' || record.expiresAt <= now) {
        return this.blocked(staleMessage, 'preview_expired')
      }
      if (record.mode !== 'auto' || record.name !== packageName) return this.blocked(staleMessage, 'preview_invalid')
      // Mark used even if a later gate blocks; the token can never be replayed.
      record.used = true

      // Settings / credential / storage gates are re-read at confirmation time.
      const settings = this.settingsSnapshot
      if (settings.autoNudge !== true || settings.draftOnly !== false) {
        return this.blocked('Automatic filing is disabled in settings now; review the update request again. Nothing was filed.', 'settings_changed')
      }
      const tokenInfo = await this.tokenStatus()
      if (tokenInfo.configured !== true) {
        return this.blocked('No GitHub token is configured now; review the update request again. Nothing was filed.', 'token_missing')
      }
      if (!storageReady(this.storageStatus())) {
        return this.blocked('Local state storage is not healthy, so automatic filing is disabled. Nothing was filed.', 'storage_unavailable')
      }

      // Re-inspect through the ordinary cache identity. If the package changed,
      // the signature or repo no longer matches the token and we block.
      const report = await this.inspectOne(packageName)
      if (!report) return this.blocked(staleMessage, 'report_missing')
      if (report.eligible !== true) {
        const blockers = this.blockersOf(report)
        return this.blocked(`The plugin is no longer eligible for an update request${blockers.length ? ` (${blockers.join(', ')})` : ''}. Nothing was filed.`, 'not_eligible', { blockers })
      }
      if (report.autoEligible !== true) {
        return this.blocked('This report is eligible for a manually reviewed draft only; automatic filing is not enabled for its evidence category. Nothing was filed.', 'category_draft_only', { blockers: ['category_draft_only'] })
      }
      const address = splitRepo(report.repo)
      if (!address || record.repo !== report.repo) return this.blocked(staleMessage, 'repo_changed')
      if (record.signature !== (report.signature || '')) return this.blocked(staleMessage, 'signature_changed')

      let issue
      try {
        issue = buildIssue(report, { dshVersion: report.runtimeVersion })
      } catch (error) {
        return this.blocked(`Could not rebuild the update request: ${errorText(error)}`, 'build_failed')
      }
      const draft = draftUrl(address.owner, address.repo, issue)
      if (!draft) return this.blocked('The resolved repository is not a usable GitHub owner/repo pair.', 'repo_missing')
      if (record.title !== issue.title || record.bodyDigest !== this.issueDigest(issue)) {
        return this.blocked(staleMessage, 'content_changed')
      }
      if (this.isUnsafeIssue(issue)) {
        return this.blocked('The generated update request failed the privacy check. Nothing was filed.', 'privacy_blocked')
      }

      // Dedupe window and daily cap, re-evaluated now (not at preview time).
      const days = renudgeDaysOf(settings)
      let dedupe = this.dedupeStateFor(report, days)
      if (dedupe.duplicate === true) {
        return this.blocked('The same incompatibility was already reported for this plugin; the dedupe window is still open. Nothing was filed.', 'dedupe_open', {
          ...this.duplicateFields(dedupe),
        })
      }
      const cap = dailyCapOf(settings)
      const daily = this.safeCountIssuesToday(now, cap)
      if (!daily.allowed) {
        return this.blocked(`Daily issue limit reached (${daily.count}/${daily.cap}); nothing was filed.`, 'daily_cap', { daily })
      }

      // Single-flight per repo+package: if another confirmation is filing for
      // the same target, refuse instead of queueing a second POST.
      const lockKey = `${address.owner}/${address.repo}|${report.name}`
      if (this._locks.has(lockKey)) {
        return this.blocked('An update request for this plugin is already in progress; wait for it to finish before trying again.', 'in_progress')
      }
      const lock = { at: now }
      this._locks.set(lockKey, lock)
      try {
        // Re-check inside the lock: another request may have completed between
        // our pre-checks and acquiring the lock.
        const insideDays = renudgeDaysOf(this.settingsSnapshot)
        dedupe = this.dedupeStateFor(report, insideDays)
        if (dedupe.duplicate === true) {
          return this.blocked('The same incompatibility was already reported for this plugin; the dedupe window is still open. Nothing was filed.', 'dedupe_open', {
            ...this.duplicateFields(dedupe),
          })
        }
        const insideDaily = this.safeCountIssuesToday(Date.now(), dailyCapOf(this.settingsSnapshot))
        if (!insideDaily.allowed) {
          return this.blocked(`Daily issue limit reached (${insideDaily.count}/${insideDaily.cap}); nothing was filed.`, 'daily_cap', { daily: insideDaily })
        }
        if (!storageReady(this.storageStatus())) {
          return this.blocked('Local state storage became unavailable, so automatic filing is disabled. Nothing was filed.', 'storage_unavailable')
        }

        const token = await this.readToken()
        if (!token) {
          return this.blocked('No GitHub token is configured now; review the update request again. Nothing was filed.', 'token_missing')
        }
        // Settings may have changed while the credential was being read.
        const finalSettings = this.settingsSnapshot
        if (finalSettings.autoNudge !== true || finalSettings.draftOnly !== false) {
          return this.blocked('Automatic filing is disabled in settings now; review the update request again. Nothing was filed.', 'settings_changed')
        }

        const result = await fileIssue({ owner: address.owner, repo: address.repo, issue, token })

        if (result && result.ok === true) {
          const number = Number.isFinite(result.number) ? result.number : null
          let url = typeof result.url === 'string' && result.url ? result.url : null
          if (!url && number !== null) url = `https://github.com/${address.owner}/${address.repo}/issues/${number}`
          this.record(report, 'auto', 'filed', url, number, {
            title: issue.title,
            legacySignature: report.legacySignature,
            message: result.message,
          })
          return {
            ok: true,
            outcome: 'filed',
            url,
            number,
            message: result.message || `Issue filed for ${report.name}@${report.version}.`,
            issue: { title: issue.title, body: issue.body },
            mode: 'auto',
          }
        }

        // Deterministic failures (4xx, invalid, unsafe, missing scope...) never
        // occupy the dedupe window or the daily quota. Timeouts, network errors
        // and other 5xx/unknown outcomes are uncertain and DO occupy both.
        const filingOutcome = result && typeof result.outcome === 'string' ? result.outcome : ''
        const status = result && Number.isFinite(result.status) ? result.status : 0
        const uncertain = filingOutcome === 'timeout'
          || filingOutcome === 'error'
          || (filingOutcome === '' && (status === 0 || status >= 500))
        const outcome = uncertain ? 'uncertain' : 'failed'
        const baseMessage = result && typeof result.message === 'string' && result.message
          ? result.message
          : (uncertain ? 'GitHub could not be reached.' : 'GitHub rejected the request.')
        const message = `${baseMessage}${uncertain ? ' The request may have reached GitHub; check the repository before retrying.' : ''} A draft link was prepared instead.`
        this.record(report, 'auto', outcome, null, null, {
          title: issue.title,
          legacySignature: report.legacySignature,
          uncertain,
          message: baseMessage,
        })
        return {
          ok: true,
          outcome,
          url: draft,
          draftUrl: draft,
          number: null,
          message,
          issue: { title: issue.title, body: issue.body },
          draftFallback: true,
          mode: 'auto',
          failure: { outcome, status, uncertain, filingOutcome: filingOutcome || null },
        }
      } finally {
        if (this._locks.get(lockKey) === lock) this._locks.delete(lockKey)
      }
    } catch (error) {
      return fail(errorText(error))
    }
  }

  // ── Remote: settings ─────────────────────────────────────────────────────

  /** @returns {Promise<object>} SettingsView (plain) */
  async settings() {
    try {
      return await this.settingsView()
    } catch {
      return this.defaultSettingsView()
    }
  }

  /**
   * Merge writable fields into the profile row through configEditor.edit(),
   * falling back to ctx.settings.update() only when configEditor is absent.
   * Validation is all-or-nothing; on failure nothing is written.
   *
   * @param {object} patch partial of WRITABLE_FIELDS
   * @returns {Promise<{ok:true, settings:object}|{ok:false, error:string, fieldErrors?:object}>}
   */
  async saveSettings(patch) {
    try {
      const validation = validatePatch(patch)
      if (!validation.ok) {
        return { ok: false, error: validation.error, fieldErrors: validation.fieldErrors || {} }
      }
      const clean = validation.clean
      const { configEditor, settings } = this.services()
      const entry = this.entry || locateEntry(this.ctx)
      const beforeOverride = this.settingsSnapshot.runtimeVersionOverride

      if (configEditor && typeof configEditor.edit === 'function') {
        if (!entry) {
          return { ok: false, error: 'This plugin row is not addressable through the profile patch, so its settings cannot be saved.' }
        }
        await configEditor.edit(entry, (current) => ({
          ...(current && typeof current === 'object' && !Array.isArray(current) ? current : {}),
          ...clean,
        }))
      } else if (settings && typeof settings.update === 'function') {
        if (!this.entryId) {
          return { ok: false, error: 'This plugin row is not addressable through the profile patch, so its settings cannot be saved.' }
        }
        await settings.update(this.entryId, clean)
      } else {
        return { ok: false, error: 'No configuration writer is available in this composition (neither configEditor nor settings).' }
      }

      // Runtime override may have changed: drop the runtime memo unconditionally
      // (cheap) and invalidate every cached Report / preview token.
      this._runtime = null
      this._runtimeKey = ''
      if (beforeOverride !== this.settingsSnapshot.runtimeVersionOverride) {
        this._seq += 1
      }
      this.invalidateAll()

      // If the edit restarted the plugin, the freshly mounted instance is the
      // authoritative one for the SettingsView we return.
      const active = mountedService && mountedService !== this && !this._disposed ? mountedService : this
      return { ok: true, settings: await active.settingsView() }
    } catch (error) {
      return { ok: false, error: errorText(error), fieldErrors: {} }
    }
  }

  // ── Remote: setToken ─────────────────────────────────────────────────────

  /**
   * Store (or clear, with '') the GitHub PAT. The token is validated first and
   * is never echoed, logged, or returned.
   *
   * @param {string} token
   * @returns {Promise<{ok:true, tokenConfigured:boolean}|{ok:false, error:string}>}
   */
  async setToken(token) {
    try {
      const check = validateToken(token)
      if (!check.ok) return fail(check.error)
      const value = check.value
      const { credentials } = this.services()
      if (!credentials) {
        return fail('The Credentials service is not available in this composition.')
      }
      const { credentialRef } = await loadCredentialsApi()
      let ref
      try {
        ref = credentialRef(String(this.settingsSnapshot.tokenRef || TOKEN_REF))
      } catch {
        return fail('The configured tokenRef is not a valid credential reference.')
      }
      if (value === '') {
        if (typeof credentials.unset !== 'function') {
          return fail('The Credentials service cannot clear values in this composition.')
        }
        await credentials.unset(ref)
        return { ok: true, tokenConfigured: false }
      }
      if (typeof credentials.set !== 'function') {
        return fail('The Credentials service cannot store values in this composition.')
      }
      await credentials.set(ref, value)
      return { ok: true, tokenConfigured: true }
    } catch (error) {
      return fail(errorText(error))
    }
  }

  // ── Remote: history ──────────────────────────────────────────────────────

  /** @returns {Promise<{entries:object[]}>} newest first, capped at 100 */
  async history() {
    try {
      const entries = this.store.history(100)
      return { entries: Array.isArray(entries) ? entries : [] }
    } catch {
      return { entries: [] }
    }
  }

  // ── internals: bundle inventory ──────────────────────────────────────────

  /**
   * Third-party (non-official, non-installation) bundles from the plugin manager.
   * @returns {Promise<{bundles:object[], warning?:string}>}
   */
  async thirdPartyBundles() {
    const { pluginManager } = this.services()
    if (!pluginManager || typeof pluginManager.listBundles !== 'function') {
      return { bundles: [], warning: 'plugin-manager-unavailable' }
    }
    let bundles
    try {
      bundles = await pluginManager.listBundles()
    } catch {
      return { bundles: [], warning: 'plugin-manager-unavailable' }
    }
    if (!Array.isArray(bundles)) return { bundles: [], warning: 'plugin-manager-unavailable' }
    const filtered = bundles.filter((bundle) => {
      if (!bundle || typeof bundle !== 'object' || typeof bundle.name !== 'string' || !bundle.name) return false
      if (bundle.official === true) return false
      if (bundle.availability === 'installation') return false
      // "installed" may be undefined for profile third-party rows in some
      // versions: only an explicit false (or an unavailable 'missing' bundle)
      // excludes a row.
      if (bundle.installed === false) return false
      if (bundle.availability === 'missing') return false
      return true
    })
    return { bundles: filtered }
  }

  /**
   * Live Loader rows, bundle error, exemptions and enablement for one bundle
   * descriptor already fetched from pluginManager.listBundles().
   *
   * @param {object} bundle BundleInfo
   */
  async admissionFor(bundle) {
    const { pluginManager } = this.services()
    const name = bundle && typeof bundle.name === 'string' ? bundle.name : ''
    const bundleError = bundle && bundle.error ? bundle.error : null
    const incompatible = bundleError && Array.isArray(bundleError.incompatible) ? bundleError.incompatible : []
    const enabled = Boolean(bundle) && bundle.enabled !== false && bundle.availability !== 'missing'
    const admission = {
      rows: [],
      bundleError,
      incompatible,
      readOnlyReason: bundle && bundle.readOnlyReason !== undefined ? bundle.readOnlyReason : undefined,
      available: true,
      enabled,
      observed: false,
      exempted: undefined,
    }
    if (!pluginManager) return admission

    // Live rows: exact match on bundle.rows[].entryId first, then the legacy
    // rowId === plugin.entryId shape, then moduleName.
    let plugins
    try {
      plugins = typeof pluginManager.listPlugins === 'function' ? await pluginManager.listPlugins() : undefined
    } catch {
      plugins = undefined
    }
    if (Array.isArray(plugins)) {
      const bundleRows = Array.isArray(bundle.rows) ? bundle.rows : []
      const entryIds = new Set()
      const rowIds = new Set()
      const moduleNames = new Set()
      if (name) moduleNames.add(name)
      for (const row of bundleRows) {
        if (!row || typeof row !== 'object') continue
        if (typeof row.entryId === 'string' && row.entryId) entryIds.add(row.entryId)
        if (typeof row.rowId === 'string' && row.rowId) rowIds.add(row.rowId)
        if (typeof row.moduleName === 'string' && row.moduleName) moduleNames.add(row.moduleName)
      }
      for (const plugin of plugins) {
        if (!plugin || typeof plugin !== 'object') continue
        const entryId = typeof plugin.entryId === 'string' ? plugin.entryId : ''
        const pluginRowId = typeof plugin.rowId === 'string' ? plugin.rowId : ''
        const moduleName = typeof plugin.moduleName === 'string' ? plugin.moduleName : ''
        const match = (entryId && entryIds.has(entryId))
          || (entryId && rowIds.has(entryId))
          || (pluginRowId && (rowIds.has(pluginRowId) || entryIds.has(pluginRowId)))
          || (moduleName && moduleNames.has(moduleName))
        if (!match) continue
        admission.rows.push({
          rowId: pluginRowId || entryId,
          entryId: entryId || pluginRowId,
          moduleName,
          fiberPhase: plugin.fiberPhase ?? null,
          enabled: plugin.enabled !== false,
        })
      }
      // "listPlugins returned an array" is not observation of THIS bundle.
      // Only a settled Loader row (active/failed) counts as runtime evidence;
      // a current bundle.error is handled separately by the inspector.
      admission.observed = enabled && admission.rows.some((row) => row.fiberPhase === 'active' || row.fiberPhase === 'failed')
    }

    // Exemptions: optional evidence, never fatal. listVersionExemptions() is
    // synchronous in 0.3.0-rc.2; await accepts both sync and async shapes.
    if (typeof pluginManager.listVersionExemptions === 'function') {
      try {
        const result = await pluginManager.listVersionExemptions()
        if (result && typeof result === 'object' && !Array.isArray(result)) {
          if (result.exemptions !== undefined) admission.exempted = result.exemptions
          else admission.exempted = result
          if (Array.isArray(result.warnings)) {
            for (const warning of result.warnings) {
              const code = typeof warning === 'string'
                ? warning
                : (warning && typeof warning === 'object' ? (warning.code || warning.message) : '')
              if (code) this._exemptionWarnings.add(scrubText(String(code)).slice(0, 200))
            }
          }
        } else if (result !== undefined && result !== null) {
          admission.exempted = result
        }
      } catch {
        this._exemptionWarnings.add('version-exemptions-unavailable')
      }
    }
    return admission
  }

  /** Composed browser module graph ids, or undefined when unavailable. */
  async clientGraphIds() {
    const { clientModules } = this.services()
    if (!clientModules || typeof clientModules.graph !== 'function') return undefined
    try {
      const graph = await clientModules.graph()
      const entries = graph && Array.isArray(graph.entries) ? graph.entries : []
      const ids = [...new Set(entries.map((entry) => entry && entry.id).filter((id) => typeof id === 'string' && id))]
      return ids.length ? ids : undefined
    } catch {
      return undefined
    }
  }

  // ── internals: inspection + cache ────────────────────────────────────────

  /** Config fingerprint + bundle/runtime identity used to key cached Reports. */
  reportCacheIdentity(bundle, runtime) {
    const settings = this.settingsSnapshot
    let overrides = '[]'
    try {
      const map = settings.repoOverrides && typeof settings.repoOverrides === 'object' ? settings.repoOverrides : {}
      overrides = JSON.stringify(Object.keys(map).sort().map((key) => [key, map[key]]))
    } catch { overrides = '[]' }
    return JSON.stringify({
      name: String(bundle && bundle.name || ''),
      version: String(bundle && bundle.version || ''),
      runtimeVersion: String(runtime && runtime.version || ''),
      runtimeSource: String(runtime && runtime.source || ''),
      runtimeOverride: String(settings.runtimeVersionOverride || ''),
      repoOverrides: overrides,
      checkTimeoutMs: Math.floor(clampNumber(readConfig(this.config, 'checkTimeoutMs', DEFAULTS.checkTimeoutMs), DEFAULTS.checkTimeoutMs, 100, 120000)),
      compositionRevision: this.compositionRevision,
      // BundleInfo.source is an absolute local path for path/link installs;
      // keep only a one-way digest in the cache identity so the persisted
      // identity cannot leak the user's filesystem layout.
      source: createHash('sha256').update(String(bundle && bundle.source || '')).digest('hex'),
      enabled: !bundle || bundle.enabled !== false,
      availability: String(bundle && bundle.availability || ''),
    })
  }

  /** Cached Report for this exact identity and TTL, or null. */
  readCachedReport(name, identity) {
    const now = Date.now()
    const meta = this._cacheMeta.get(name)
    if (meta) {
      if (meta.identity === identity && now - meta.at <= REPORT_TTL_MS) return meta.report
      if (meta.identity !== identity || now - meta.at > REPORT_TTL_MS) this._cacheMeta.delete(name)
    }
    try {
      const cached = this.store.cachedReport(name, REPORT_TTL_MS, identity)
      if (cached && typeof cached === 'object' && cached.name === name && cached.schemaVersion === REPORT_SCHEMA_VERSION) {
        this._cacheMeta.set(name, { identity, at: now, report: cached })
        return cached
      }
    } catch { /* a cache read problem is a miss, never a failed inspection */ }
    return null
  }

  /** Store a Report under its identity, only for the current generation. */
  writeCachedReport(report, identity) {
    if (!report || typeof report !== 'object') return report
    let stored = report
    try {
      const persisted = this.store.cacheReport(report, identity)
      if (persisted && typeof persisted === 'object') stored = persisted
    } catch { /* memory cache below still works */ }
    this._cacheMeta.set(String(report.name), { identity, at: Date.now(), report: stored })
    return stored
  }

  /**
   * Inspect one package: cache hit → attachDedupe; otherwise a fresh run (with
   * single-flight sharing for non-forced runs).
   *
   * @param {string} name
   * @param {{force?:boolean}} [options]
   */
  async inspectOne(name, options = {}) {
    const packageName = typeof name === 'string' ? name.trim() : ''
    if (!packageName) return null
    const force = Boolean(options && options.force === true)

    if (force) {
      // New generation: every older in-flight result becomes stale for caching.
      const generation = ++this._seq
      const listed = await this.thirdPartyBundles()
      const bundle = (listed.bundles || []).find((item) => item && item.name === packageName)
      if (!bundle) return null
      const runtime = await this.runtime()
      return this.freshInspectBundle(bundle, runtime, generation)
    }

    const inflight = this._inflight.get(packageName)
    if (inflight) return inflight

    const run = (async () => {
      const listed = await this.thirdPartyBundles()
      const bundle = (listed.bundles || []).find((item) => item && item.name === packageName)
      if (!bundle) return null
      const runtime = await this.runtime()
      const identity = this.reportCacheIdentity(bundle, runtime)
      const cached = this.readCachedReport(packageName, identity)
      if (cached) return this.attachDedupe(cached)
      return this.freshInspectBundle(bundle, runtime, this._seq)
    })()
    this._inflight.set(packageName, run)
    try {
      return await run
    } finally {
      if (this._inflight.get(packageName) === run) this._inflight.delete(packageName)
    }
  }

  /**
   * Fresh inspection for one bundle, caching the result only if its generation
   * is still current and its identity still matches at completion.
   */
  async freshInspectBundle(bundle, runtime, generation) {
    const name = String(bundle.name)
    const identity = this.reportCacheIdentity(bundle, runtime)
    const report = await this.runInspection(bundle, runtime, generation)
    if (!report || typeof report !== 'object') throw new Error(`Inspection returned no report for ${name}.`)

    if (!this._disposed && generation === this._seq) {
      let currentRuntime = runtime
      try { currentRuntime = await this.runtime() } catch { currentRuntime = runtime }
      const currentIdentity = this.reportCacheIdentity(bundle, currentRuntime)
      if (currentIdentity === identity && generation === this._seq && !this._disposed) {
        const stored = this.writeCachedReport(report, identity)
        return this.attachDedupe(stored)
      }
    }
    return this.attachDedupe(report)
  }

  /** Obtain a Report for overview(): TTL cache or a fresh run (never forced). */
  async obtainReport(bundle, runtime) {
    const name = String(bundle.name)
    const identity = this.reportCacheIdentity(bundle, runtime)
    const cached = this.readCachedReport(name, identity)
    if (cached) return cached
    return this.freshInspectBundle(bundle, runtime, this._seq)
  }

  /** The actual four-layer run for one bundle descriptor. */
  async runInspection(bundle, runtime, generation) {
    const name = String(bundle.name)
    const settings = this.settingsSnapshot
    // `bundle.source` is a pnpm spec (a git address or a range), not a directory.
    // Resolve the installed package directory through the profile's resolution;
    // a linked install resolves to the real workspace path.
    let dir = resolvePackageDir(name, this.profileDir)
    if (!dir && typeof bundle.source === 'string' && path.isAbsolute(bundle.source)) dir = bundle.source
    const budgetMs = clampNumber(readConfig(this.config, 'checkTimeoutMs', DEFAULTS.checkTimeoutMs), DEFAULTS.checkTimeoutMs, 100, 120000)
    const report = await inspectBundle({
      pkg: { name, version: String(bundle.version || ''), dir },
      runtime,
      hasService: (key) => this.hasService(key),
      config: settings,
      profileDir: this.profileDir,
      budgetMs,
      runtimeOverrideActive: Boolean(runtime && runtime.source === 'config'),
      loaders: {
        // Admission and client-graph lookups are bounded by the same absolute
        // inspection budget as the manifest/symbol probes: a hanging optional
        // service must not hold recheck()/overview() forever.
        admission: () => this.admissionFor(bundle),
        clientGraph: () => this.clientGraphIds(),
        repo: (manifest) => resolveRepoFor(name, manifest, settings.repoOverrides, bundle.source),
      },
    })
    if (report && typeof report === 'object') {
      if (report.legacySignature === undefined && typeof report.signature === 'string') {
        // host-core v2 always emits legacySignature; absence means an older engine.
        report.legacySignature = null
      }
    }
    return report
  }

  /** Repo address (with via) for one bundle, using the same resolver as inspect. */
  async repoFor(bundle, settings) {
    try {
      const snap = settings || this.settingsSnapshot
      // The manifest loader inside host-core resolves via repoOverrides first;
      // this helper only covers engines that do not return repo on the report.
      return null
    } catch {
      return null
    }
  }

  /** Drop every cached Report and preview token; keep nudges/signatures. */
  invalidateAll() {
    this.compositionRevision += 1
    this._seq += 1
    this._cacheMeta.clear()
    this._inflight.clear()
    this._previewTokens.clear()
    try {
      if (this.store && typeof this.store.clearReports === 'function') this.store.clearReports()
    } catch { /* invalidation is best-effort */ }
  }

  // ── internals: dedupe overlays ───────────────────────────────────────────

  /**
   * Dedupe state for a report, checking both the v2 signature and the legacy
   * signature (so a submission made before the upgrade still blocks a repeat).
   */
  dedupeStateFor(report, days) {
    const repo = typeof report.repo === 'string' ? report.repo : ''
    const pkg = typeof report.name === 'string' ? report.name : ''
    const sigV2 = typeof report.signature === 'string' ? report.signature : ''
    const sigV1 = typeof report.legacySignature === 'string' ? report.legacySignature : ''
    const empty = {
      key: sigV2,
      lastNudgedAt: null,
      allowedAt: null,
      duplicate: false,
      existingUrl: null,
      existingNumber: null,
      existingOutcome: null,
    }
    if (!repo || !pkg || !sigV2) return empty
    const signatures = [sigV2]
    if (sigV1 && sigV1 !== sigV2) signatures.push(sigV1)
    const candidates = []
    for (const signature of signatures) {
      try {
        const result = this.store.dedupeFor(repo, pkg, signature, days)
        if (result && typeof result === 'object') candidates.push(result)
      } catch { /* ignore one bad lookup */ }
    }
    if (candidates.length === 0) return empty
    const when = (item) => (Number.isFinite(item.lastNudgedAt) ? item.lastNudgedAt : -Infinity)
    const rank = (item) => when(item) + ((item.url || item.number !== null) ? 0.5 : 0)
    const duplicates = candidates.filter((item) => item.duplicate === true)
    const pool = duplicates.length ? duplicates : candidates
    let chosen = pool[0]
    for (const item of pool.slice(1)) if (rank(item) > rank(chosen)) chosen = item
    return {
      key: sigV2,
      lastNudgedAt: Number.isFinite(chosen.lastNudgedAt) ? chosen.lastNudgedAt : null,
      allowedAt: Number.isFinite(chosen.allowedAt) ? chosen.allowedAt : null,
      duplicate: chosen.duplicate === true,
      existingUrl: typeof chosen.url === 'string' && chosen.url ? chosen.url : null,
      existingNumber: Number.isFinite(chosen.number) ? chosen.number : null,
      existingOutcome: typeof chosen.outcome === 'string' && chosen.outcome ? chosen.outcome : null,
    }
  }

  /**
   * Overlay dedupe state onto a Report. `report.eligible` is NEVER changed
   * here: eligibility is defined by the inspection engine only.
   */
  attachDedupe(report) {
    if (!report || typeof report !== 'object') return report
    const days = renudgeDaysOf(this.settingsSnapshot)
    const dedupe = report.repo
      ? this.dedupeStateFor(report, days)
      : { key: report.signature || '', lastNudgedAt: null, allowedAt: null, duplicate: false, existingUrl: null, existingNumber: null, existingOutcome: null }
    dedupe.key = typeof report.signature === 'string' && report.signature ? report.signature : dedupe.key
    return { ...report, dedupe }
  }

  // ── internals: summaries ─────────────────────────────────────────────────

  /** One row for overview(). */
  async bundleSummary(bundle, runtime) {
    const report = this.attachDedupe(await this.obtainReport(bundle, runtime))
    return this.summariseReport(bundle, report)
  }

  /** Map a Report (+ bundle metadata) onto the BundleSummary wire shape. */
  summariseReport(bundle, report) {
    const name = String(bundle.name)
    const rawFindings = Array.isArray(report.findings) ? report.findings : []
    const rawCauses = Array.isArray(report.causes) ? report.causes : []
    const reportCounts = report.counts && typeof report.counts === 'object' ? report.counts : {}
    const counts = { fail: 0, warn: 0, info: 0, rootCauses: rawCauses.length }
    if (Array.isArray(report.findings)) {
      for (const item of rawFindings) {
        if (!item || typeof item !== 'object') continue
        if (item.severity === 'fail') counts.fail += 1
        else if (item.severity === 'warn') counts.warn += 1
        else if (item.severity === 'info') counts.info += 1
      }
    } else {
      counts.fail = Number(reportCounts.fail) || 0
      counts.warn = Number(reportCounts.warn) || 0
      counts.info = Number(reportCounts.info) || 0
      if (!rawCauses.length && Number.isFinite(reportCounts.rootCauses)) counts.rootCauses = reportCounts.rootCauses
    }
    const dedupe = report.dedupe && typeof report.dedupe === 'object' ? report.dedupe : {}
    const checkedAt = Number.isFinite(report.checkedAt) ? report.checkedAt : null
    const summary = {
      name,
      version: String(bundle.version || ''),
      title: titleOfBundle(bundle) || (typeof report.title === 'string' && report.title) || name,
      description: descriptionOfBundle(bundle),
      official: false,
      enabled: bundle.enabled !== false && bundle.availability !== 'missing',
      availability: typeof bundle.availability === 'string' ? bundle.availability : 'profile',
      repo: report.repo || null,
      repoVia: this.repoViaOf(bundle, report),
      grade: report.grade || 'unknown',
      verdictReason: this.verdictReasonOf(report),
      eligible: report.eligible === true,
      autoEligible: report.autoEligible === true,
      issueCategory: typeof report.issueCategory === 'string' ? report.issueCategory : null,
      categories: Array.isArray(report.issueCategories)
        ? report.issueCategories.map((category) => ({
          id: String(category.id || ''),
          confidence: String(category.confidence || ''),
          policyConfirmed: category.policyConfirmed === true,
          runtimeObserved: category.runtimeObserved === true,
          autoEligible: category.autoEligible === true,
        }))
        : [],
      blockers: this.blockersOf(report),
      factorA: this.sideOf(report.factorA),
      factorB: this.sideOf(report.factorB),
      primaryReason: this.primaryReasonOf(report),
      counts,
      lastCheckedAt: checkedAt,
      checkedAt,
      stale: checkedAt === null || Date.now() - checkedAt > REPORT_TTL_MS,
      signature: typeof report.signature === 'string' && report.signature ? report.signature : null,
      nudge: this.nudgeSummaryOf(report),
    }
    if (report.truncated === true) summary.truncated = true
    if (typeof report.error === 'string' && report.error) summary.error = scrubText(report.error).slice(0, 300)
    return summary
  }

  /** Summary row used when one bundle's inspection itself failed. */
  brokenSummary(bundle, runtime, message) {
    const name = String(bundle.name)
    const safe = scrubText(errorText(message)).slice(0, 300)
    return {
      name,
      version: String(bundle.version || ''),
      title: titleOfBundle(bundle) || name,
      description: descriptionOfBundle(bundle),
      official: false,
      enabled: bundle.enabled !== false && bundle.availability !== 'missing',
      availability: typeof bundle.availability === 'string' ? bundle.availability : 'profile',
      repo: null,
      repoVia: null,
      grade: 'unknown',
      verdictReason: 'incomplete-coverage',
      eligible: false,
      autoEligible: false,
      issueCategory: null,
      categories: [],
      blockers: ['not_red'],
      factorA: { status: 'unknown', reasons: [] },
      factorB: { status: 'unknown', reasons: [] },
      primaryReason: safe,
      counts: { fail: 0, warn: 0, info: 0, rootCauses: 0 },
      lastCheckedAt: null,
      checkedAt: null,
      stale: true,
      signature: null,
      nudge: { state: 'none', url: null, at: null, number: null, allowedAt: null },
      error: safe,
    }
  }

  /** A side verdict, tolerating an old/minimal report shape. */
  sideOf(side) {
    if (!side || typeof side !== 'object') return { status: 'unknown', reasons: [] }
    const status = typeof side.status === 'string' && side.status ? side.status : 'unknown'
    const reasons = (Array.isArray(side.reasons) ? side.reasons : [])
      .map((reason) => (typeof reason === 'string' ? reason : (reason && typeof reason === 'object' && typeof reason.message === 'string' ? reason.message : '')))
      .filter(Boolean)
      .map((reason) => scrubText(reason).slice(0, 300))
    return { status, reasons }
  }

  /** Eligibility blockers; the engine's list when present, else a safe legacy fallback. */
  blockersOf(report) {
    if (!report || typeof report !== 'object') return ['not_red']
    if (Array.isArray(report.blockers)) {
      return report.blockers.filter((item) => typeof item === 'string' && item)
    }
    if (report.eligible === true) return []
    const out = []
    if (report.grade !== 'red') out.push('not_red')
    if (!report.repo) out.push('repo_missing')
    if (out.length === 0) out.push('evidence_incomplete')
    return out
  }

  /** Machine-readable verdict reason; fallback derivation for pre-v2 reports. */
  verdictReasonOf(report) {
    if (report && typeof report.verdictReason === 'string' && report.verdictReason) return report.verdictReason
    if (report && report.grade === 'green') return 'clear'
    if (report && report.grade === 'red') return report.issueCategory || 'unclassified-failure'
    if (report && report.grade === 'unknown') return report.runtimeVersion ? 'incomplete-coverage' : 'runtime-unknown'
    return 'warnings'
  }

  /** How the report's repository was resolved. */
  repoViaOf(bundle, report) {
    if (typeof report.repoVia === 'string' && report.repoVia) return report.repoVia
    if (!report.repo) return null
    try {
      const overrides = this.settingsSnapshot.repoOverrides || {}
      const pkg = String(bundle && bundle.name || report.name || '')
      if (Object.prototype.hasOwnProperty.call(overrides, pkg)) {
        const parsed = parseGithubRepo(overrides[pkg])
        if (parsed && `${parsed.owner}/${parsed.repo}` === report.repo) return 'override'
      }
    } catch { /* fall through */ }
    return 'manifest'
  }

  /** First failing root cause title, else the first fail/warn finding message. */
  primaryReasonOf(report) {
    const causes = Array.isArray(report.causes) ? report.causes : []
    const failCause = causes.find((cause) => cause && cause.severity === 'fail' && typeof cause.title === 'string' && cause.title.trim())
    let text = failCause ? failCause.title : ''
    if (!text) {
      const findings = Array.isArray(report.findings) ? report.findings : []
      const finding = findings.find((item) => item && (item.severity === 'fail' || item.severity === 'warn'))
      if (finding) text = typeof finding.message === 'string' && finding.message ? finding.message : String(finding.code || '')
    }
    if (!text) return null
    const clean = scrubText(text)
    return clean.length > 240 ? `${clean.slice(0, 239)}…` : clean
  }

  /**
   * The `nudge` summary for one bundle: the newest history row whose signature
   * (v2 or legacy) matches this report, falling back to the stored signature
   * record. `state` is that record's outcome, or 'none'. Never inferred from
   * `dedupe.duplicate`.
   */
  nudgeSummaryOf(report) {
    const dedupe = report.dedupe && typeof report.dedupe === 'object' ? report.dedupe : {}
    const sigs = new Set()
    if (typeof report.signature === 'string' && report.signature) sigs.add(report.signature)
    if (typeof report.legacySignature === 'string' && report.legacySignature) sigs.add(report.legacySignature)
    const matches = (entry) => {
      if (!entry || typeof entry !== 'object') return false
      if (entry.package !== report.name) return false
      if (report.repo && entry.repo && entry.repo !== report.repo) return false
      return (typeof entry.signature === 'string' && sigs.has(entry.signature))
        || (typeof entry.legacySignature === 'string' && sigs.has(entry.legacySignature))
    }
    try {
      const entries = this.store.history(100)
      const latest = Array.isArray(entries) ? entries.find(matches) : null
      if (latest) {
        return {
          state: typeof latest.outcome === 'string' && latest.outcome ? latest.outcome : 'none',
          url: latest.url ?? null,
          at: Number.isFinite(latest.at) ? latest.at : null,
          number: Number.isFinite(latest.number) ? latest.number : null,
          allowedAt: Number.isFinite(dedupe.allowedAt) ? dedupe.allowedAt : null,
        }
      }
    } catch { /* history is best-effort */ }
    let record = null
    if (report.repo && sigs.size) {
      for (const signature of sigs) {
        try {
          const found = typeof this.store.findSignature === 'function'
            ? this.store.findSignature(report.repo, report.name, signature)
            : null
          if (found && (!record || (Number(found.at) || 0) > (Number(record.at) || 0))) record = found
        } catch { /* ignore */ }
      }
    }
    if (record) {
      return {
        state: typeof record.outcome === 'string' && record.outcome ? record.outcome : 'none',
        url: record.url ?? null,
        at: Number.isFinite(record.at) ? record.at : null,
        number: Number.isFinite(record.number) ? record.number : null,
        allowedAt: Number.isFinite(dedupe.allowedAt) ? dedupe.allowedAt : null,
      }
    }
    return {
      state: 'none',
      url: null,
      at: null,
      number: null,
      allowedAt: Number.isFinite(dedupe.allowedAt) ? dedupe.allowedAt : null,
    }
  }

  // ── internals: nudge preview + recording ─────────────────────────────────

  /** Persist one nudge attempt (history always; occupying outcomes write signatures in the store). */
  record(report, mode, outcome, url, number, extra = {}) {
    try {
      this.store.recordNudge({
        package: report.name,
        version: report.version,
        runtimeVersion: report.runtimeVersion,
        repo: report.repo,
        signature: report.signature,
        legacySignature: report.legacySignature,
        mode,
        outcome,
        url,
        number: number === undefined ? null : number,
        ...extra,
      })
    } catch { /* history is best-effort; the outcome is already known */ }
  }

  /** Standard blocked result for nudge/confirmNudge. */
  blocked(message, reason, extra = {}) {
    return {
      ok: true,
      outcome: 'blocked',
      url: null,
      number: null,
      message: String(message),
      ...(reason ? { reason } : {}),
      ...extra,
    }
  }

  /** Duplicate-related result fields (only when a duplicate window is open). */
  duplicateFields(source) {
    const duplicate = source && source.duplicate === true
    if (!duplicate) return {}
    return {
      duplicate: true,
      existingUrl: source.existingUrl ?? null,
      existingNumber: source.existingNumber ?? null,
      existingOutcome: source.existingOutcome ?? null,
      ...(Number.isFinite(source.allowedAt) ? { allowedAt: source.allowedAt } : {}),
      ...(source.existingOutcome === 'filed' ? { alreadyFiled: true } : {}),
    }
  }

  isUnsafeIssue(issue) {
    if (!issue || typeof issue !== 'object') return true
    try {
      return containsSensitivePath(issue.title) || containsSensitivePath(issue.body)
    } catch {
      return true
    }
  }

  issueDigest(issue) {
    return createHash('sha256').update(`${issue && issue.title !== undefined ? issue.title : ''}\n${issue && issue.body !== undefined ? issue.body : ''}`).digest('hex')
  }

  /** Remove expired / used confirmation tokens; bound the map size. */
  prunePreviewTokens(now = Date.now()) {
    for (const [key, token] of this._previewTokens) {
      if (!token || typeof token.expiresAt !== 'number' || token.expiresAt <= now || token.used === true) {
        this._previewTokens.delete(key)
      }
    }
    if (this._previewTokens.size > MAX_PREVIEW_TOKENS) {
      const oldest = [...this._previewTokens.entries()]
        .sort((a, b) => (a[1].expiresAt || 0) - (b[1].expiresAt || 0))
        .slice(0, this._previewTokens.size - MAX_PREVIEW_TOKENS)
      for (const [key] of oldest) this._previewTokens.delete(key)
    }
  }

  /** Daily cap check that fails closed on any store problem. */
  safeCountIssuesToday(at, cap) {
    try {
      const result = this.store.countIssuesToday(at, cap)
      const count = Number.isFinite(result && result.count) ? result.count : 0
      const effectiveCap = Number.isFinite(result && result.cap) ? result.cap : cap
      return { count, cap: effectiveCap, allowed: result && result.allowed === true }
    } catch {
      return { count: 0, cap, allowed: false }
    }
  }

  /**
   * Build the preview payload for one report (no history, no network).
   * Issues a one-time confirmation token only when mode==='auto' and every
   * automatic-filing gate (including privacy) is open.
   */
  async buildPreview(report, requested) {
    const now = Date.now()
    const settings = this.settingsSnapshot
    const storage = this.storageStatus()
    let tokenInfo = { configured: false, writable: false, source: null, masked: null }
    try { tokenInfo = await this.tokenStatus() } catch { /* unconfigured */ }

    const dedupe = report.dedupe && typeof report.dedupe === 'object' ? report.dedupe : {}
    const blockers = this.blockersOf(report).slice()
    const autoBlockers = blockers.slice()
    const add = (code) => { if (!autoBlockers.includes(code)) autoBlockers.push(code) }

    if (settings.autoNudge !== true) add('auto_disabled')
    if (settings.draftOnly !== false) add('draft_only')
    if (tokenInfo.configured !== true) add('token_missing')
    if (dedupe.duplicate === true) add('dedupe_open')
    if (report.eligible === true && report.autoEligible !== true) add('category_draft_only')
    const daily = this.safeCountIssuesToday(now, dailyCapOf(settings))
    if (!daily.allowed) add('daily_cap')
    if (!storageReady(storage)) add('storage_unavailable')

    let issue
    try {
      issue = buildIssue(report, { dshVersion: report.runtimeVersion })
    } catch (error) {
      throw new Error(`Could not build the update request: ${errorText(error)}`)
    }
    const address = splitRepo(report.repo)
    const draftInfo = address ? draftUrlInfo(address.owner, address.repo, issue) : null
    let draft = draftInfo ? draftInfo.url : null
    if (!address || !draft) {
      if (!blockers.includes('repo_missing')) blockers.push('repo_missing')
      add('repo_missing')
      draft = null
    }
    const unsafe = this.isUnsafeIssue(issue)
    if (unsafe) {
      if (!blockers.includes('privacy_blocked')) blockers.push('privacy_blocked')
      add('privacy_blocked')
    }
    const safeDraft = unsafe ? null : draft
    const draftUrlTruncated = Boolean(!unsafe && draftInfo && draftInfo.truncated && safeDraft)

    const autoReady = requested === 'auto' && report.eligible === true && report.autoEligible === true && autoBlockers.length === 0 && !unsafe && Boolean(safeDraft)
    let confirmationToken = null
    let expiresAt = null
    if (autoReady) {
      this.prunePreviewTokens(now)
      confirmationToken = randomBytes(24).toString('hex')
      expiresAt = now + PREVIEW_TOKEN_TTL_MS
      this._previewTokens.set(confirmationToken, {
        token: confirmationToken,
        name: report.name,
        signature: typeof report.signature === 'string' ? report.signature : '',
        legacySignature: typeof report.legacySignature === 'string' ? report.legacySignature : '',
        repo: report.repo,
        title: issue.title,
        bodyDigest: this.issueDigest(issue),
        mode: 'auto',
        expiresAt,
        used: false,
      })
    }

    let message
    if (requested === 'auto') {
      message = autoReady
        ? `Automatic filing is ready for ${report.name}@${report.version}. Review the preview and confirm to file it on GitHub.`
        : `Automatic filing is not available (${autoBlockers.join(', ') || 'not ready'}).${unsafe ? ' The draft was withheld because it failed the privacy check.' : ' A draft link is ready instead.'}`
    } else {
      message = unsafe
        ? `Draft preview for ${report.name}@${report.version} was withheld because it failed the privacy check.`
        : `Draft preview ready for ${report.name}@${report.version}. Nothing will be filed.`
    }

    return {
      repo: report.repo || null,
      repoVia: this.repoViaOf({ name: report.name }, report),
      // Fail closed: a preview that failed the privacy screen never returns
      // the title or body (even scrubbed) over the Remote boundary.
      title: unsafe ? '' : issue.title,
      body: unsafe ? '' : issue.body,
      draftUrl: safeDraft,
      draftUrlTruncated,
      mode: requested,
      eligible: report.eligible === true,
      autoEligible: report.autoEligible === true,
      blockers,
      duplicate: dedupe.duplicate === true,
      existingUrl: dedupe.existingUrl ?? null,
      existingNumber: dedupe.existingNumber ?? null,
      allowedAt: Number.isFinite(dedupe.allowedAt) ? dedupe.allowedAt : null,
      autoReady,
      autoBlockers,
      daily: { count: daily.count, cap: daily.cap, allowed: daily.allowed === true },
      confirmationToken,
      expiresAt,
      message,
    }
  }

  // ── internals: settings view / token helpers ─────────────────────────────

  /** Current credential state without revealing the value. */
  async tokenStatus() {
    const empty = { configured: false, writable: false, source: null, masked: null }
    const { credentials } = this.services()
    if (!credentials) return empty
    let ref
    try {
      const { credentialRef } = await loadCredentialsApi()
      ref = credentialRef(String(this.settingsSnapshot.tokenRef || TOKEN_REF))
    } catch {
      return empty
    }
    try {
      if (typeof credentials.describe === 'function') {
        const info = await credentials.describe(ref)
        if (info && typeof info === 'object') {
          let configured
          if (typeof info.configured === 'boolean') configured = info.configured
          else if (typeof info.set === 'boolean') configured = info.set
          else if (typeof info.present === 'boolean') configured = info.present
          if (configured !== undefined) {
            return {
              configured,
              writable: info.writable === true,
              source: typeof info.source === 'string' ? info.source : null,
              masked: typeof info.masked === 'string' ? info.masked : null,
            }
          }
        } else if (typeof info === 'boolean') {
          return { configured: info, writable: false, source: null, masked: null }
        }
      }
      if (typeof credentials.resolve === 'function') {
        const resolved = await credentials.resolve(ref)
        const value = resolved && typeof resolved === 'object'
          ? (typeof resolved.value === 'string' ? resolved.value : (typeof resolved.secret === 'string' ? resolved.secret : ''))
          : (typeof resolved === 'string' ? resolved : '')
        return {
          configured: Boolean(value),
          writable: false,
          source: resolved && typeof resolved === 'object' && typeof resolved.source === 'string' ? resolved.source : null,
          masked: null,
        }
      }
    } catch {
      return empty
    }
    return empty
  }

  /** Whether a PAT is currently stored (never returns the value). */
  async tokenConfigured() {
    return (await this.tokenStatus()).configured === true
  }

  /** Read the PAT for one filing attempt; '' when absent. Never logged. */
  async readToken() {
    const { credentials } = this.services()
    if (!credentials || typeof credentials.resolve !== 'function') return ''
    try {
      const { credentialRef } = await loadCredentialsApi()
      const ref = credentialRef(String(this.settingsSnapshot.tokenRef || TOKEN_REF))
      const resolved = await credentials.resolve(ref)
      if (typeof resolved === 'string') return resolved
      if (resolved && typeof resolved.value === 'string') return resolved.value
      if (resolved && typeof resolved.secret === 'string') return resolved.secret
    } catch {
      return ''
    }
    return ''
  }

  /** Storage status, normalised to {mode, healthy, writable, persistent}. */
  storageStatus() {
    let raw = null
    try {
      raw = this.store && typeof this.store.status === 'function' ? this.store.status() : null
    } catch { raw = null }
    const mode = raw && raw.mode === 'disk' ? 'disk' : 'memory'
    const writable = Boolean(raw && raw.writable === true)
    const healthy = Boolean(raw && raw.healthy === true)
    const out = { mode, writable, healthy, persistent: mode === 'disk' && writable }
    if (raw && typeof raw.degradedReason === 'string' && raw.degradedReason) {
      out.degradedReason = raw.degradedReason
    }
    return out
  }

  /** SettingsView for the settings() Remote method and overview().settings. */
  async settingsView() {
    const settings = this.settingsSnapshot
    const storage = this.storageStatus()
    let token = { configured: false, writable: false, source: null, masked: null }
    try { token = await this.tokenStatus() } catch { /* unconfigured */ }
    const autoBlockers = []
    if (settings.autoNudge !== true) autoBlockers.push('auto_disabled')
    if (settings.draftOnly !== false) autoBlockers.push('draft_only')
    if (token.configured !== true) autoBlockers.push('token_missing')
    if (!storageReady(storage)) autoBlockers.push('storage_unavailable')
    return {
      autoNudge: settings.autoNudge === true,
      draftOnly: settings.draftOnly !== false,
      renudgeAfterDays: renudgeDaysOf(settings),
      maxIssuesPerDay: dailyCapOf(settings),
      runtimeVersionOverride: typeof settings.runtimeVersionOverride === 'string' ? settings.runtimeVersionOverride : '',
      tokenRef: typeof settings.tokenRef === 'string' && settings.tokenRef ? settings.tokenRef : TOKEN_REF,
      tokenConfigured: token.configured === true,
      repoOverrides: settings.repoOverrides && typeof settings.repoOverrides === 'object' && !Array.isArray(settings.repoOverrides)
        ? { ...settings.repoOverrides }
        : {},
      tokenWritable: token.writable === true,
      tokenSource: typeof token.source === 'string' ? token.source : null,
      tokenMasked: typeof token.masked === 'string' ? token.masked : null,
      checkTimeoutMs: Math.floor(clampNumber(readConfig(this.config, 'checkTimeoutMs', DEFAULTS.checkTimeoutMs), DEFAULTS.checkTimeoutMs, 100, 120000)),
      maxBundles: Math.floor(clampNumber(readConfig(this.config, 'maxBundles', DEFAULTS.maxBundles), DEFAULTS.maxBundles, 1, 5000)),
      autoReady: autoBlockers.length === 0,
      autoBlockers,
      effectiveMode: settings.autoNudge === true && settings.draftOnly === false ? 'auto' : 'draft',
      storage,
    }
  }

  /** Safe SettingsView when the live view cannot be computed. */
  defaultSettingsView() {
    let storage = { mode: 'memory', writable: false, healthy: false, persistent: false }
    try { storage = this.storageStatus() } catch { /* keep fallback */ }
    return {
      ...DEFAULTS,
      repoOverrides: { ...DEFAULTS.repoOverrides },
      tokenConfigured: false,
      tokenWritable: false,
      tokenSource: null,
      tokenMasked: null,
      autoReady: false,
      autoBlockers: ['auto_disabled', 'draft_only', 'token_missing'],
      effectiveMode: 'draft',
      storage,
    }
  }
}

/** Profile display name using the 0.3 profileContext when available. */
function profileNameOf(ctx, profileDir) {
  try {
    if (typeof profileNameFromContext === 'function') {
      const name = profileNameFromContext(ctx)
      if (typeof name === 'string' && name) return name
    }
  } catch { /* fall through */ }
  try {
    if (typeof profileNameFromDir === 'function') return profileNameFromDir(profileDir)
  } catch { /* ignore */ }
  return 'unknown'
}

/** Human-readable message when a package is not a known third-party bundle. */
function unknownPluginMessage(name, listed) {
  const label = typeof name === 'string' && name ? name : ''
  if (listed && listed.warning === 'plugin-manager-unavailable') {
    return `Unknown plugin: ${label} (the plugin manager is unavailable in this composition)`
  }
  return `Unknown plugin: ${label}`
}

/** Short phrases explaining why automatic filing degraded to a draft. */
function degradeReasons(preview) {
  const codes = preview && Array.isArray(preview.autoBlockers) ? preview.autoBlockers : []
  const parts = []
  if (codes.includes('auto_disabled')) parts.push('automatic filing is disabled (autoNudge is off)')
  if (codes.includes('draft_only')) parts.push('draft-only mode is on')
  if (codes.includes('token_missing')) parts.push('no GitHub token is configured')
  if (codes.includes('storage_unavailable')) parts.push('local state storage is not healthy')
  if (codes.includes('dedupe_open')) parts.push('the same incompatibility is already inside the dedupe window')
  if (codes.includes('daily_cap')) {
    const daily = preview && preview.daily ? preview.daily : {}
    parts.push(`the daily issue limit is reached (${Number(daily.count) || 0}/${Number(daily.cap) || 0})`)
  }
  if (codes.includes('privacy_blocked')) parts.push('the generated text failed the privacy check')
  if (codes.includes('category_draft_only')) parts.push('this evidence category is draft-only (automatic filing is not allowed)')
  for (const code of ['not_red', 'repo_missing', 'evidence_incomplete', 'runtime_override', 'exempted', 'unobserved_runtime']) {
    if (codes.includes(code)) parts.push(`the report is blocked by ${code}`)
  }
  return parts.length ? parts.join('; ') : (codes.join(', ') || 'not ready')
}

/**
 * `credentialRef` lives in @deepseek-ai/dsh-credentials, which a plain Node
 * process cannot resolve from the profile directory (the runtime supplies it by
 * module fallback). Load it lazily and fall back to the identity function: a
 * plain string ref is valid for the local credential store, and the runtime's
 * copy understands it.
 */
let credentialsApi = null
async function loadCredentialsApi() {
  if (credentialsApi) return credentialsApi
  try {
    const mod = await import('@deepseek-ai/dsh-credentials')
    const ref = mod && (mod.credentialRef ?? (mod.default && mod.default.credentialRef))
    credentialsApi = { credentialRef: typeof ref === 'function' ? ref : identityRef }
  } catch {
    credentialsApi = { credentialRef: identityRef }
  }
  return credentialsApi
}

function identityRef(name) {
  return name
}

// Stable, versioned Remote method marker read by Typert Gateway's SRC fallback.
// Mirrors the shape produced by `@Remote` decorators in dsh-full-throttle.
Object.defineProperty(JunpengJiaService.prototype, '@deepseek-ai/dsh-typert-protocol/remote-methods', {
  configurable: true,
  value: {
    version: 1,
    methods: REMOTE_METHOD_NAMES.map((method) => ({ method, invocation: { kind: 'direct' } })),
  },
})

export {
  JunpengJiaService as Service,
  JunpengJiaService as JunpengJiaService,
  normalisePatch,
}
export default JunpengJiaService
