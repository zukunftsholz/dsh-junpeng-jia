// Pure-Node integration tests for the Host service.
//
// The real DSH runtime is deliberately NOT started here: the user's running
// Desktop instance must never be used to test a plugin. We install tiny module
// hooks for the two runtime-only imports (the Typert base class and the
// Schemastery schema builder) and drive the real Service + inspection engine +
// store + GitHub client against temporary profile directories and injected
// services. No network is touched: fetch is replaced per test.
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@deepseek-ai/dsh-typert-protocol') {
      return { url: new URL('./_mocks/typert-protocol.mjs', import.meta.url).href, shortCircuit: true }
    }
    if (specifier === '@deepseek-ai/schemastery') {
      return { url: new URL('./_mocks/schemastery.mjs', import.meta.url).href, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})

const { Service } = await import('../lib/host/service.js')
const { runToolAction } = await import('../lib/index.js')

const RUNTIME = '0.3.0-rc.2'
const originalFetch = globalThis.fetch
const originalVersion = process.env.DSH_VERSION

function writePackage(profileDir, name, manifest, entrySource = "export const inject = ['tools']\n") {
  const dir = path.join(profileDir, 'node_modules', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest, null, 2), 'utf8')
  writeFileSync(path.join(dir, 'index.js'), entrySource, 'utf8')
  return dir
}

function manifestOf(name, version, extra = {}) {
  return { name, version, main: 'index.js', ...extra }
}

async function createHarness() {
  const root = mkdtempSync(path.join(tmpdir(), 'junpengjia-svc-'))
  const profileDir = path.join(root, 'profile')
  mkdirSync(profileDir, { recursive: true })
  writeFileSync(path.join(profileDir, 'package.json'), JSON.stringify({ name: 'profile', private: true }), 'utf8')

  // ── package fixtures ────────────────────────────────────────────────────
  writePackage(profileDir, 'green-plugin', manifestOf('green-plugin', '1.2.0', {
    engines: { dsh: '^0.3.0-rc.2' },
    repository: { type: 'git', url: 'git+https://github.com/acme/green-plugin.git' },
  }))
  const redRange = '>=0.2.0-rc.1 <0.3.0-0'
  writePackage(profileDir, 'red-plugin', manifestOf('red-plugin', '2.0.0', {
    engines: { dsh: redRange },
  }))
  writePackage(profileDir, 'red2-plugin', manifestOf('red2-plugin', '2.1.0', {
    engines: { dsh: '^0.2.0' },
    repository: { type: 'git', url: 'https://github.com/acme/red2-plugin' },
  }))
  writePackage(profileDir, 'norepo-plugin', manifestOf('norepo-plugin', '1.0.0', {
    engines: { dsh: '^0.2.0' },
  }))
  writePackage(profileDir, 'disabled-plugin', manifestOf('disabled-plugin', '1.0.0', {
    engines: { dsh: '^0.2.0' },
    repository: { url: 'https://github.com/acme/disabled-plugin' },
  }))
  writePackage(
    profileDir,
    'yellow-plugin',
    manifestOf('yellow-plugin', '1.0.0', {
      engines: { dsh: '^0.3.0-rc.2' },
      repository: { url: 'https://github.com/acme/yellow-plugin' },
    }),
    "export const inject = ['tools', 'missingService']\n",
  )

  // ── fake plugin manager ─────────────────────────────────────────────────
  const bundles = [
    {
      name: 'green-plugin', version: '1.2.0', official: false, installed: true, enabled: true,
      availability: 'profile', source: 'github:acme/green-plugin', rows: [{ rowId: 'main', moduleName: 'green-plugin', entryId: 'include:green-main' }],
    },
    {
      name: 'red-plugin', version: '2.0.0', official: false, installed: true, enabled: true,
      availability: 'profile', source: 'github:acme/red-plugin', rows: [],
      error: { code: 'incompatible-version', incompatible: [{ name: 'red-plugin', version: '2.0.0', runtimeVersion: RUNTIME, requirements: { 'engines.dsh': redRange } }] },
    },
    {
      name: 'red2-plugin', version: '2.1.0', official: false, installed: true, enabled: true,
      availability: 'profile', source: 'file:../red2', rows: [],
      error: { code: 'incompatible-version', incompatible: [{ name: 'red2-plugin', version: '2.1.0', runtimeVersion: RUNTIME, requirements: { 'engines.dsh': '^0.2.0' } }] },
    },
    {
      name: 'norepo-plugin', version: '1.0.0', official: false, installed: true, enabled: true,
      availability: 'profile', source: 'file:../norepo', rows: [],
      error: { code: 'incompatible-version', incompatible: [{ name: 'norepo-plugin', version: '1.0.0', runtimeVersion: RUNTIME, requirements: { 'engines.dsh': '^0.2.0' } }] },
    },
    { name: 'disabled-plugin', version: '1.0.0', official: false, installed: true, enabled: false, availability: 'profile', source: 'file:../disabled', rows: [] },
    {
      name: 'yellow-plugin', version: '1.0.0', official: false, installed: true, enabled: true,
      availability: 'profile', source: 'file:../yellow', rows: [{ rowId: 'main', moduleName: 'yellow-plugin', entryId: 'include:yellow-main' }],
    },
    // Entries that must be filtered out of the third-party list.
    { name: 'official-plugin', official: true, installed: true, enabled: true, availability: 'profile', rows: [] },
    { name: 'missing-plugin', official: false, installed: false, enabled: true, availability: 'missing', rows: [] },
  ]
  const plugins = [
    { entryId: 'include:green-main', moduleName: 'green-plugin', enabled: true, fiberPhase: 'active' },
    { entryId: 'include:yellow-main', moduleName: 'yellow-plugin', enabled: true, fiberPhase: 'active' },
  ]
  const exemptions = {}
  const pluginManager = {
    async listBundles() { return bundles },
    async listPlugins() { return plugins },
    listVersionExemptions() { return { exemptions, warnings: [] } },
  }

  // ── fake credentials ────────────────────────────────────────────────────
  const secrets = new Map()
  const credentials = {
    async set(ref, value) { secrets.set(String(ref), value) },
    async unset(ref) { secrets.delete(String(ref)) },
    async describe(ref) {
      const configured = secrets.has(String(ref))
      return { configured, writable: true, ...(configured ? { source: 'file', masked: 'ghp_***' } : {}) }
    },
    async resolve(ref) {
      const value = secrets.get(String(ref))
      return value === undefined ? undefined : { value, source: 'file' }
    },
  }

  // ── fake client graph / config / profileContext ─────────────────────────
  const clientModules = {
    graph: () => ({ entries: [{ id: 'react' }, { id: '@deepseek-ai/dsh-client-ui-slots' }] }),
  }
  const values = {
    autoNudge: false,
    draftOnly: true,
    renudgeAfterDays: 30,
    maxIssuesPerDay: 3,
    runtimeVersionOverride: '',
    tokenRef: 'JUNPENG_JIA_GITHUB_TOKEN',
    repoOverrides: {},
    checkTimeoutMs: 5000,
    maxBundles: 100,
  }
  const config = {}
  for (const key of Object.keys(values)) config[key] = { get: () => values[key] }
  const edits = []
  const entry = { options: { id: 'junpengjia' }, name: 'dsh-junpeng-jia' }
  const configEditor = {
    async edit(target, change) {
      assert.equal(target, entry, 'configEditor.edit must receive the Loader row entry')
      const next = change({ ...values })
      edits.push(next)
      for (const key of Object.keys(values)) {
        if (Object.prototype.hasOwnProperty.call(next, key)) values[key] = next[key]
      }
    },
  }
  const settings = {
    async update() { throw new Error('settings.update fallback must not be used when configEditor exists') },
  }
  const profileContext = { name: 'desktop', dir: profileDir }
  const cleanups = []
  const ctx = {
    fiber: { entry, parent: null },
    get(name) {
      switch (name) {
        case 'pluginManager': return pluginManager
        case 'clientModules': return clientModules
        case 'credentials': return credentials
        case 'settings': return settings
        case 'configEditor': return configEditor
        case 'profileContext': return profileContext
        case 'tools': return {}
        default: return undefined
      }
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return dispose
    },
  }

  const service = new Service(ctx, config)
  const cleanup = () => {
    for (const dispose of cleanups.reverse()) { try { dispose() } catch { /* ignore */ } }
    globalThis.fetch = originalFetch
    rmSync(root, { recursive: true, force: true })
  }
  return { root, profileDir, bundles, plugins, exemptions, secrets, values, edits, ctx, service, pluginManager, configEditor, clientModules, cleanup }
}

// The runtime probe must produce a non-override version without the Desktop
// asar being readable by plain Node; the environment fallback is deterministic.
process.env.DSH_VERSION = RUNTIME
test.after(() => {
  globalThis.fetch = originalFetch
  if (originalVersion === undefined) delete process.env.DSH_VERSION
  else process.env.DSH_VERSION = originalVersion
})

test('overview summarises only third-party bundles and exposes rich summaries', async () => {
  const h = await createHarness()
  try {
    const overview = await h.service.overview()
    assert.equal(overview.error, undefined)
    assert.equal(overview.runtimeVersion, RUNTIME)
    assert.equal(overview.profile, 'desktop')
    assert.deepEqual(overview.warnings, [])
    assert.equal(overview.truncated, false)
    assert.equal(overview.storage.mode, 'disk')
    assert.equal(overview.storage.healthy, true)
    assert.equal(overview.summary.total, 6)
    assert.equal(overview.summary.green, 1)
    assert.equal(overview.summary.yellow, 0)
    assert.equal(overview.summary.red, 5)
    assert.equal(overview.summary.unknown, 0)
    assert.equal(overview.summary.eligible, 4)
    const names = overview.bundles.map((b) => b.name).sort()
    assert.deepEqual(names, ['disabled-plugin', 'green-plugin', 'norepo-plugin', 'red-plugin', 'red2-plugin', 'yellow-plugin'])
    const green = overview.bundles.find((b) => b.name === 'green-plugin')
    assert.equal(green.grade, 'green')
    assert.equal(green.verdictReason, 'clear')
    assert.equal(green.factorA.status, 'pass')
    assert.equal(green.factorB.status, 'pass')
    assert.equal(green.eligible, false)
    assert.deepEqual(green.blockers, ['not_red'])
    assert.equal(green.repo, 'acme/green-plugin')
    const red = overview.bundles.find((b) => b.name === 'red-plugin')
    assert.equal(red.grade, 'red')
    assert.equal(red.verdictReason, 'admission-incompatible')
    assert.equal(red.eligible, true)
    assert.equal(red.autoEligible, true)
    assert.equal(red.repo, 'acme/red-plugin')
    assert.equal(red.repoVia, 'source')
    assert.ok(red.primaryReason)
    const disabled = overview.bundles.find((b) => b.name === 'disabled-plugin')
    assert.equal(disabled.grade, 'red')
    assert.equal(disabled.verdictReason, 'admission-incompatible')
    assert.equal(disabled.factorB.status, 'unknown')
    assert.equal(disabled.eligible, true)
    assert.equal(disabled.autoEligible, false)
  } finally { h.cleanup() }
})

test('inspect returns corroborated red for incompatible-version and a non-eligible red without a repo', async () => {
  const h = await createHarness()
  try {
    const red = await h.service.inspect('red-plugin')
    assert.equal(red.ok, true)
    const r = red.report
    assert.equal(r.schemaVersion, 3)
    assert.equal(r.grade, 'red')
    assert.equal(r.verdictReason, 'admission-incompatible')
    assert.equal(r.factorA.status, 'fail')
    assert.equal(r.factorB.status, 'fail')
    assert.equal(r.factorB.observed, true)
    assert.equal(r.eligible, true)
    assert.equal(r.autoEligible, true)
    assert.equal(r.issueCategory, 'admission-incompatible')
    assert.deepEqual(r.blockers, [])
    assert.equal(r.repo, 'acme/red-plugin')
    assert.equal(r.repoVia, 'source')
    assert.ok(r.causes.some((c) => c.corroborated && c.sideA && c.sideB && c.severity === 'fail'))
    assert.ok(r.requirements['engines.dsh'])
    assert.match(r.signature, /^v2:[a-f0-9]{64}$/)
    assert.match(r.legacySignature, /^[a-f0-9]{64}$/)
    assert.ok(r.layers.length === 4)
    assert.ok(r.findings.every((f) => typeof f.causeKey === 'string'))
    // No local paths or profile directory can leak through inspection.
    assert.equal(JSON.stringify(r).includes(h.profileDir), false)
    assert.equal(JSON.stringify(r).includes(h.root), false)

    const norepo = await h.service.inspect('norepo-plugin')
    assert.equal(norepo.ok, true)
    assert.equal(norepo.report.grade, 'red')
    assert.equal(norepo.report.eligible, false)
    assert.ok(norepo.report.blockers.includes('repo_missing'))
    assert.equal(norepo.report.issueCategory, 'admission-incompatible')
  } finally { h.cleanup() }
})

test('a static-only api defect is eligible for a draft but automatic filing is blocked by category_draft_only', async () => {
  const h = await createHarness()
  try {
    const checked = await h.service.inspect('yellow-plugin')
    assert.equal(checked.ok, true)
    assert.equal(checked.report.grade, 'red')
    assert.equal(checked.report.issueCategory, 'api-defect')
    assert.equal(checked.report.eligible, true)
    assert.equal(checked.report.autoEligible, false)
    assert.equal((await h.service.saveSettings({ autoNudge: true, draftOnly: false })).ok, true)
    assert.equal((await h.service.setToken('ghp_1234567890abcdef')).ok, true)
    const preview = await h.service.previewNudge('yellow-plugin', 'auto')
    assert.equal(preview.ok, true)
    assert.equal(preview.preview.autoReady, false)
    assert.equal(preview.preview.confirmationToken, null)
    assert.ok(preview.preview.autoBlockers.includes('category_draft_only'))
    const draft = await h.service.nudge('yellow-plugin', 'draft')
    assert.equal(draft.ok, true)
    assert.equal(draft.outcome, 'drafted')
    assert.ok(draft.url.includes('/issues/new'))
  } finally { h.cleanup() }
})

test('an observed Loader failure with a passing static declaration is eligible and auto-ready', async () => {
  const h = await createHarness()
  try {
    const greenRow = h.plugins.find((plugin) => plugin.moduleName === 'green-plugin')
    greenRow.fiberPhase = 'failed'
    h.service.invalidateAll()
    const checked = await h.service.inspect('green-plugin')
    assert.equal(checked.ok, true)
    assert.equal(checked.report.grade, 'red')
    assert.equal(checked.report.verdictReason, 'runtime-failure')
    assert.equal(checked.report.issueCategory, 'runtime-failure')
    assert.equal(checked.report.factorA.status, 'pass')
    assert.equal(checked.report.factorB.status, 'fail')
    assert.equal(checked.report.eligible, true)
    assert.equal(checked.report.autoEligible, true)
    assert.equal((await h.service.saveSettings({ autoNudge: true, draftOnly: false })).ok, true)
    assert.equal((await h.service.setToken('ghp_1234567890abcdef')).ok, true)
    const preview = await h.service.previewNudge('green-plugin', 'auto')
    assert.equal(preview.ok, true)
    assert.equal(preview.preview.autoReady, true)
    assert.ok(preview.preview.confirmationToken)
    assert.equal(preview.preview.title.startsWith('[runtime]'), true)
  } finally { h.cleanup() }
})

test('green report: engines.dsh alone decides; missing non-DSH peer stays informational', async () => {
  const h = await createHarness()
  try {
    const green = await h.service.inspect('green-plugin')
    assert.equal(green.ok, true)
    assert.equal(green.report.grade, 'green')
    assert.equal(green.report.verdictReason, 'clear')
    assert.equal(green.report.eligible, false)
    assert.deepEqual(green.report.blockers, ['not_red'])
    assert.equal(green.report.repoVia, 'manifest')
    assert.equal(green.report.coverage.complete, true)
    const yellow = await h.service.inspect('yellow-plugin')
    assert.equal(yellow.ok, true)
    assert.equal(yellow.report.grade, 'red')
    assert.equal(yellow.report.verdictReason, 'api-defect')
    assert.equal(yellow.report.factorA.status, 'fail')
    assert.equal(yellow.report.factorB.status, 'pass')
    assert.equal(yellow.report.eligible, true)
    assert.equal(yellow.report.autoEligible, false)
    assert.ok(yellow.report.findings.some((f) => f.code === 'symbols.inject-unknown'))
  } finally { h.cleanup() }
})

test('recheck bypasses the host cache and picks up a changed bundle', async () => {
  const h = await createHarness()
  try {
    const before = await h.service.inspect('red-plugin')
    assert.equal(before.report.grade, 'red')
    // Simulate the plugin being updated and recomposed: now accepted and active.
    const redBundle = h.bundles.find((b) => b.name === 'red-plugin')
    delete redBundle.error
    redBundle.rows = [{ rowId: 'main', moduleName: 'red-plugin', entryId: 'include:red-main' }]
    h.plugins.push({ entryId: 'include:red-main', moduleName: 'red-plugin', enabled: true, fiberPhase: 'active' })
    writePackage(h.profileDir, 'red-plugin', manifestOf('red-plugin', '2.0.0', {
      engines: { dsh: '^0.3.0-rc.2' }, repository: { url: 'https://github.com/acme/red-plugin' },
    }))
    const stillCached = await h.service.inspect('red-plugin')
    assert.equal(stillCached.report.grade, 'red', 'plain inspect keeps its TTL cache')
    const fresh = await h.service.recheck('red-plugin')
    assert.equal(fresh.ok, true)
    assert.equal(fresh.report.grade, 'green')
    assert.equal(fresh.report.verdictReason, 'clear')
    // The fresh result replaces the cache for subsequent inspect calls.
    const cached = await h.service.inspect('red-plugin')
    assert.equal(cached.report.grade, 'green')
  } finally { h.cleanup() }
})

test('settings validation is all-or-nothing and saved through configEditor.edit', async () => {
  const h = await createHarness()
  try {
    const bad = await h.service.saveSettings({ autoNudge: 'yes', renudgeAfterDays: 0, repoOverrides: { 'bad name': 'x' } })
    assert.equal(bad.ok, false)
    assert.ok(bad.fieldErrors.autoNudge)
    assert.ok(bad.fieldErrors.renudgeAfterDays)
    assert.ok(bad.fieldErrors.repoOverrides)
    assert.equal(h.edits.length, 0)
    assert.equal(h.values.autoNudge, false)

    const ok = await h.service.saveSettings({ autoNudge: true, draftOnly: false, maxIssuesPerDay: 5 })
    assert.equal(ok.ok, true)
    assert.equal(h.edits.length, 1)
    assert.equal(ok.settings.autoNudge, true)
    assert.equal(ok.settings.draftOnly, false)
    assert.equal(ok.settings.maxIssuesPerDay, 5)
    assert.equal(h.values.autoNudge, true)
    assert.equal(h.values.draftOnly, false)

    const overrideBad = await h.service.saveSettings({ runtimeVersionOverride: 'not-a-version' })
    assert.equal(overrideBad.ok, false)
    assert.ok(overrideBad.fieldErrors.runtimeVersionOverride)

    const overrides = await h.service.saveSettings({ repoOverrides: { 'green-plugin': 'https://github.com/other-org/repo.git' } })
    assert.equal(overrides.ok, true)
    assert.deepEqual(overrides.settings.repoOverrides, { 'green-plugin': 'other-org/repo' })
    const report = await h.service.inspect('green-plugin')
    assert.equal(report.report.repo, 'other-org/repo')
    assert.equal(report.report.repoVia, 'override')
  } finally { h.cleanup() }
})

test('token stays write-only and drives the settings/auto readiness view', async () => {
  const h = await createHarness()
  try {
    const before = await h.service.settings()
    assert.equal(before.tokenConfigured, false)
    assert.equal(before.autoReady, false)
    assert.ok(before.autoBlockers.includes('auto_disabled'))
    assert.ok(before.autoBlockers.includes('draft_only'))
    assert.ok(before.autoBlockers.includes('token_missing'))

    const bad = await h.service.setToken('ghp bad\nheader')
    assert.equal(bad.ok, false)
    const set = await h.service.setToken('ghp_1234567890abcdef')
    assert.deepEqual(set, { ok: true, tokenConfigured: true })
    assert.equal(h.secrets.get('JUNPENG_JIA_GITHUB_TOKEN'), 'ghp_1234567890abcdef')
    assert.equal(JSON.stringify(set).includes('ghp_1234567890abcdef'), false)
    const withToken = await h.service.settings()
    assert.equal(withToken.tokenConfigured, true)
    assert.equal(withToken.tokenSource, 'file')
    assert.equal(withToken.tokenMasked, 'ghp_***')
    assert.equal(JSON.stringify(withToken).includes('ghp_1234567890abcdef'), false)

    h.values.autoNudge = true
    h.values.draftOnly = false
    const ready = await h.service.settings()
    assert.equal(ready.autoReady, true)
    assert.deepEqual(ready.autoBlockers, [])

    const cleared = await h.service.setToken('')
    assert.deepEqual(cleared, { ok: true, tokenConfigured: false })
    assert.equal(h.secrets.has('JUNPENG_JIA_GITHUB_TOKEN'), false)
  } finally { h.cleanup() }
})

test('draft flow is non-network, records history, and never occupies the dedupe window', async () => {
  const h = await createHarness()
  let fetchCalls = 0
  globalThis.fetch = async () => { fetchCalls += 1; throw new Error('network must not be used') }
  try {
    const preview = await h.service.previewNudge('red-plugin', 'draft')
    assert.equal(preview.ok, true)
    assert.equal(preview.preview.eligible, true)
    assert.equal(preview.preview.repo, 'acme/red-plugin')
    assert.match(preview.preview.draftUrl, /^https:\/\/github\.com\/acme\/red-plugin\/issues\/new\?/)
    assert.ok(preview.preview.title.includes('red-plugin@2.0.0'))
    assert.ok(preview.preview.body.includes('Root causes'))
    assert.equal(JSON.stringify(preview.preview).includes(h.profileDir), false)
    assert.deepEqual((await h.service.history()).entries, [], 'preview must not write history')
    assert.equal((await h.service.previewNudge('red-plugin', 'auto')).preview.autoReady, false)

    const draft = await h.service.nudge('red-plugin', 'draft')
    assert.equal(draft.ok, true)
    assert.equal(draft.outcome, 'drafted')
    assert.match(draft.url, /^https:\/\/github\.com\/acme\/red-plugin\/issues\/new\?/)
    assert.ok(draft.issue.title)
    assert.ok(draft.issue.body.includes('Root causes'))
    assert.equal(draft.repo, 'acme/red-plugin')
    assert.equal(draft.repoVia, 'source')
    assert.equal(draft.draftUrlTruncated, false)
    assert.equal(fetchCalls, 0)
    const history = (await h.service.history()).entries
    assert.equal(history.length, 1)
    assert.equal(history[0].outcome, 'drafted')

    // A draft does not occupy the dedupe window or the daily quota.
    const report = (await h.service.recheck('red-plugin')).report
    const dedupe = h.service.store.dedupeFor('acme/red-plugin', 'red-plugin', report.signature, 30)
    assert.equal(dedupe.duplicate, false)
    assert.equal(h.service.store.countIssuesToday(Date.now(), 3).count, 0)
    // A second draft is still allowed and does not become "duplicate".
    const second = await h.service.nudge('red-plugin', 'draft')
    assert.equal(second.outcome, 'drafted')
    assert.equal(second.duplicate, undefined)
    assert.equal(fetchCalls, 0)
  } finally { h.cleanup() }
})

test('auto flow requires preview + one-time token, then files, books quota and both signatures', async () => {
  const h = await createHarness()
  const requests = []
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init })
    return { status: 201, async json() { return { number: 7, html_url: 'https://github.com/acme/red-plugin/issues/7' } } }
  }
  try {
    // Not ready yet: Nudge returns a draft and no token.
    const notReady = await h.service.previewNudge('red-plugin', 'auto')
    assert.equal(notReady.preview.autoReady, false)
    assert.ok(notReady.preview.autoBlockers.includes('auto_disabled'))
    assert.equal(notReady.preview.confirmationToken, null)

    assert.equal((await h.service.saveSettings({ autoNudge: true, draftOnly: false })).ok, true)
    assert.equal((await h.service.setToken('ghp_1234567890abcdef')).ok, true)

    const preview = await h.service.previewNudge('red-plugin', 'auto')
    assert.equal(preview.ok, true)
    const p = preview.preview
    assert.equal(p.autoReady, true)
    assert.deepEqual(p.autoBlockers, [])
    assert.ok(p.confirmationToken)
    assert.ok(p.expiresAt > Date.now())
    assert.equal(requests.length, 0, 'preview must not touch the network')

    // nudge(auto) returns a second preview and never files by itself.
    const nudgeAuto = await h.service.nudge('red-plugin', 'auto')
    assert.equal(nudgeAuto.outcome, 'preview_required')
    assert.equal(nudgeAuto.url, null)
    assert.equal(requests.length, 0)
    assert.deepEqual((await h.service.history()).entries, [])

    const filed = await h.service.confirmNudge('red-plugin', 'auto', p.confirmationToken)
    assert.equal(filed.ok, true)
    assert.equal(filed.outcome, 'filed')
    assert.equal(filed.number, 7)
    assert.equal(filed.url, 'https://github.com/acme/red-plugin/issues/7')
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, 'https://api.github.com/repos/acme/red-plugin/issues')
    assert.equal(requests[0].init.method, 'POST')
    assert.equal(requests[0].init.headers.authorization, 'Bearer ghp_1234567890abcdef')
    const sent = JSON.parse(requests[0].init.body)
    assert.ok(sent.title.includes('red-plugin@2.0.0'))
    assert.ok(sent.body.includes('Root causes'))
    assert.equal(sent.body.includes('ghp_1234567890abcdef'), false)
    assert.equal(sent.body.includes(h.profileDir), false)

    const history = (await h.service.history()).entries
    assert.equal(history.length, 1)
    assert.equal(history[0].outcome, 'filed')
    assert.equal(history[0].number, 7)
    assert.equal(JSON.stringify(history).includes('ghp_1234567890abcdef'), false)

    const report = (await h.service.recheck('red-plugin')).report
    const v2 = h.service.store.dedupeFor('acme/red-plugin', 'red-plugin', report.signature, 30)
    const v1 = h.service.store.dedupeFor('acme/red-plugin', 'red-plugin', report.legacySignature, 30)
    assert.equal(v2.duplicate, true)
    assert.equal(v2.url, 'https://github.com/acme/red-plugin/issues/7')
    assert.equal(v2.number, 7)
    assert.equal(v1.duplicate, true, 'legacy v1 window must also be honored')
    assert.equal(h.service.store.countIssuesToday(Date.now(), 3).count, 1)

    // The token is one-time.
    const replay = await h.service.confirmNudge('red-plugin', 'auto', p.confirmationToken)
    assert.equal(replay.outcome, 'blocked')
    assert.equal(requests.length, 1)

    // A fresh preview sees the open dedupe window and daily count.
    const after = await h.service.previewNudge('red-plugin', 'auto')
    assert.equal(after.preview.autoReady, false)
    assert.ok(after.preview.autoBlockers.includes('dedupe_open'))
    assert.equal(after.preview.existingUrl, 'https://github.com/acme/red-plugin/issues/7')
    assert.equal(after.preview.existingNumber, 7)
    assert.equal(after.preview.daily.count, 1)
  } finally { h.cleanup() }
})

test('a deterministic GitHub rejection is recorded as failed and does not occupy quota or dedupe', async () => {
  const h = await createHarness()
  globalThis.fetch = async () => ({ status: 403, async json() { return { message: 'Forbidden' } } })
  try {
    await h.service.saveSettings({ autoNudge: true, draftOnly: false })
    await h.service.setToken('ghp_1234567890abcdef')
    const preview = (await h.service.previewNudge('red-plugin', 'auto')).preview
    assert.equal(preview.autoReady, true)
    const result = await h.service.confirmNudge('red-plugin', 'auto', preview.confirmationToken)
    assert.equal(result.ok, true)
    assert.equal(result.outcome, 'failed')
    assert.equal(result.draftFallback, true)
    assert.match(result.draftUrl, /issues\/new\?/)
    assert.equal(result.failure.uncertain, false)
    const history = (await h.service.history()).entries
    assert.equal(history.length, 1)
    assert.equal(history[0].outcome, 'failed')
    assert.equal(h.service.store.countIssuesToday(Date.now(), 3).count, 0)
    const report = (await h.service.recheck('red-plugin')).report
    assert.equal(h.service.store.dedupeFor('acme/red-plugin', 'red-plugin', report.signature, 30).duplicate, false)
    const again = await h.service.previewNudge('red-plugin', 'auto')
    assert.equal(again.preview.autoReady, true)
    assert.equal(again.preview.autoBlockers.includes('dedupe_open'), false)
  } finally { h.cleanup() }
})

test('an unselected bundle with a live plugin-manager incompatible-version error is eligible and can draft', async () => {
  const h = await createHarness()
  try {
    const bundle = h.bundles.find((b) => b.name === 'disabled-plugin')
    assert.equal(bundle.enabled, false)
    assert.equal(bundle.error, undefined)
    bundle.error = {
      code: 'incompatible-version',
      incompatible: [{ name: 'disabled-plugin', version: '1.0.0', runtimeVersion: RUNTIME, requirements: { 'engines.dsh': '^0.2.0' } }],
    }
    h.service.invalidateAll()
    const overview = await h.service.overview()
    const summary = overview.bundles.find((b) => b.name === 'disabled-plugin')
    assert.equal(summary.grade, 'red')
    assert.equal(summary.verdictReason, 'admission-incompatible')
    assert.equal(summary.eligible, true)
    assert.deepEqual(summary.blockers, [])
    const checked = await h.service.inspect('disabled-plugin')
    assert.equal(checked.ok, true)
    assert.equal(checked.report.factorB.status, 'fail')
    assert.equal(checked.report.issueCategory, 'admission-incompatible')
    assert.equal(checked.report.autoEligible, true)
    assert.equal(checked.report.activation.observed, true)
    assert.equal(checked.report.activation.enabled, false)
    assert.equal(checked.report.activation.error, 'incompatible-version')
    assert.ok(checked.report.causes.some((c) => c.corroborated))
    const draft = await h.service.nudge('disabled-plugin', 'draft')
    assert.equal(draft.ok, true)
    assert.equal(draft.outcome, 'drafted')
    assert.match(draft.url, /^https:\/\/github\.com\/acme\/disabled-plugin\/issues\/new\?/)
    assert.equal(draft.repo, 'acme/disabled-plugin')
  } finally { h.cleanup() }
})

test('a network failure is booked as uncertain: it occupies quota and dedupe and is not auto-retried', async () => {
  const h = await createHarness()
  globalThis.fetch = async () => { throw new Error('offline') }
  try {
    await h.service.saveSettings({ autoNudge: true, draftOnly: false })
    await h.service.setToken('ghp_1234567890abcdef')
    const preview = (await h.service.previewNudge('red-plugin', 'auto')).preview
    const result = await h.service.confirmNudge('red-plugin', 'auto', preview.confirmationToken)
    assert.equal(result.ok, true)
    assert.equal(result.outcome, 'uncertain')
    assert.equal(result.draftFallback, true)
    assert.equal(result.failure.uncertain, true)
    assert.match(result.message, /may have reached GitHub/)
    const history = (await h.service.history()).entries
    assert.equal(history[0].outcome, 'uncertain')
    assert.equal(h.service.store.countIssuesToday(Date.now(), 3).count, 1)
    const report = (await h.service.recheck('red-plugin')).report
    assert.equal(h.service.store.dedupeFor('acme/red-plugin', 'red-plugin', report.signature, 30).duplicate, true)
    const again = await h.service.previewNudge('red-plugin', 'auto')
    assert.equal(again.preview.autoReady, false)
    assert.ok(again.preview.autoBlockers.includes('dedupe_open'))
    assert.equal(again.preview.daily.count, 1)
  } finally { h.cleanup() }
})

test('missing repositories, non-red grades and stale tokens are blocked with explicit outcomes', async () => {
  const h = await createHarness()
  let fetchCalls = 0
  globalThis.fetch = async () => { fetchCalls += 1; throw new Error('must not be called') }
  try {
    const blockedRed = await h.service.nudge('norepo-plugin', 'draft')
    assert.equal(blockedRed.ok, true)
    assert.equal(blockedRed.outcome, 'blocked')
    assert.ok(blockedRed.blockers.includes('repo_missing'))
    assert.equal((await h.service.nudge('green-plugin', 'draft')).outcome, 'blocked')
    assert.equal((await h.service.nudge('not-installed', 'draft')).ok, false)
    assert.equal(fetchCalls, 0)
    const blocked = await h.service.confirmNudge('red-plugin', 'auto', 'not-a-real-token')
    assert.equal(blocked.outcome, 'blocked')
    assert.equal(blocked.reason, 'preview_invalid')
    assert.equal(fetchCalls, 0)
  } finally { h.cleanup() }
})

test('agent tool nudge is preview/draft-only and never calls confirmNudge', async () => {
  const source = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')
  // Tool execution lives in runToolAction and only calls service.nudge for nudge.
  assert.ok(source.includes("if (action === 'nudge')"))
  assert.ok(source.includes('await service.nudge(target, mode)'))
  assert.equal(/confirmNudge\s*\(/.test(source), false)
  // The nudge helper never imports or invokes a submit path directly.
  const serviceSource = readFileSync(new URL('../lib/host/service.js', import.meta.url), 'utf8')
  const nudgeStart = serviceSource.indexOf('async nudge(name, mode)')
  const confirmStart = serviceSource.indexOf('async confirmNudge(name, mode, confirmationToken)')
  assert.ok(nudgeStart > 0 && confirmStart > nudgeStart)
  assert.equal(serviceSource.slice(nudgeStart, confirmStart).includes('fileIssue('), false)
})

test('runToolAction status/check/nudge never submit and render previews without the token', async () => {
  const calls = []
  const preview = {
    repo: 'acme/red-plugin',
    title: 'Update request',
    body: 'Body text',
    draftUrl: 'https://github.com/acme/red-plugin/issues/new?title=x',
    mode: 'auto',
    eligible: true,
    blockers: [],
    duplicate: false,
    autoReady: true,
    autoBlockers: [],
    daily: { count: 0, cap: 3, allowed: true },
    confirmationToken: 'secret-confirmation-token',
  }
  const fakeService = {
    async overview() {
      return {
        runtimeVersion: RUNTIME, runtimeSource: 'env', profile: 'desktop',
        summary: { total: 1, green: 0, yellow: 0, red: 1, unknown: 0, eligible: 1 },
        bundles: [{ name: 'red-plugin', version: '2.0.0', grade: 'red', eligible: true, autoEligible: true, repo: 'acme/red-plugin', counts: { fail: 1, warn: 0, rootCauses: 1 }, verdictReason: 'admission-incompatible', blockers: [], primaryReason: 'engines.dsh rejects the runtime' }],
        warnings: [], storage: { mode: 'disk', healthy: true, writable: true },
      }
    },
    async inspect(name) {
      calls.push(['inspect', name])
      return { ok: true, report: { name, version: '2.0.0', grade: 'red', verdictReason: 'admission-incompatible', issueCategory: 'admission-incompatible', issueCategories: [{ id: 'admission-incompatible', confidence: 'policy-confirmed', policyConfirmed: true, runtimeObserved: false, autoEligible: true }], autoEligible: true, runtimeVersion: RUNTIME, runtimeSource: 'env', repo: 'acme/red-plugin', eligible: true, blockers: [], factorA: { status: 'fail', reasons: ['engines.dsh rejects the runtime'] }, factorB: { status: 'fail', reasons: ['incompatible-version'] }, causes: [], findings: [] } }
    },
    async nudge(name, mode) {
      calls.push(['nudge', name, mode])
      return { ok: true, outcome: 'preview_required', url: null, number: null, message: 'Preview ready.', preview }
    },
    async confirmNudge() { throw new Error('the agent tool must never confirm a filing') },
  }

  const status = await runToolAction({ action: 'status' }, fakeService)
  assert.match(status, /DeepSeek Harness 0\.3\.0-rc\.2/)
  assert.match(status, /Summary: 1 bundle/)
  assert.match(status, /red-plugin@2\.0\.0: RED/)
  assert.match(status, /primary reason: engines\.dsh rejects the runtime/)

  const check = await runToolAction({ action: 'check', name: 'red-plugin' }, fakeService)
  assert.match(check, /red-plugin@2\.0\.0 — RED \(admission-incompatible\)/)
  assert.match(check, /Eligible for an issue draft\./)
  assert.deepEqual(calls[0], ['inspect', 'red-plugin'])

  const auto = await runToolAction({ action: 'nudge', name: 'red-plugin', mode: 'auto' }, fakeService)
  assert.match(auto, /^PREVIEW ONLY/)
  assert.match(auto, /Update request preview \(auto\)/)
  assert.equal(auto.includes('FILED'), false)
  assert.equal(auto.includes('secret-confirmation-token'), false, 'confirmation tokens must never be printed')
  assert.deepEqual(calls[1], ['nudge', 'red-plugin', 'auto'])

  const draft = await runToolAction({ action: 'nudge', name: 'red-plugin' }, fakeService)
  assert.match(draft, /PREVIEW ONLY|DRAFTED|ERROR/) // preview_required is acceptable for auto only; draft mode is still service-driven
  assert.deepEqual(calls[2], ['nudge', 'red-plugin', 'draft'])
  assert.match(await runToolAction({ action: 'check' }, fakeService), /^ERROR: action=check requires `name`/)
  assert.match(await runToolAction({ action: 'bogus' }, fakeService), /^ERROR: action must be one of/)
})

test('privacy regressions: cache identities and writer errors never expose local paths', async () => {
  const h = await createHarness()
  try {
    const secretSource = 'C:\\Users\\Alice\\SecretProject\\plugins\\demo'
    const literalBundle = { name: 'demo', version: '1.0.0', source: secretSource, enabled: true, availability: 'profile' }
    const identity = h.service.reportCacheIdentity(literalBundle, { version: RUNTIME, source: 'env' })
    assert.equal(identity.includes(secretSource), false)
    assert.equal(identity.includes('Alice'), false)
    const stored = await h.service.inspect('green-plugin')
    assert.equal(stored.ok, true)
    h.service.writeCachedReport({ name: 'demo', version: '1.0.0', grade: 'green', findings: [] }, identity)
    const stateText = readFileSync(path.join(h.profileDir, '.junpeng-jia', 'state.json'), 'utf8')
    assert.equal(stateText.includes(secretSource), false)
    assert.equal(stateText.includes('SecretProject'), false)
    assert.equal(stateText.includes('"identity": "sha256:'), true)
    // A store-level identity passed straight through the public API is also hashed.
    const direct = 'C:\\Users\\Alice\\SecretProject\\cache-key'
    h.service.store.cacheReport({ name: 'direct', version: '1.0.0', report: { name: 'direct' } }, direct)
    const again = readFileSync(path.join(h.profileDir, '.junpeng-jia', 'state.json'), 'utf8')
    assert.equal(again.includes('SecretProject'), false)
    assert.ok(h.service.store.cachedReport('direct', 60000, direct))

    h.configEditor.edit = async () => {
      throw new Error("EACCES: permission denied, open 'C:\\Users\\Alice\\SecretProject\\profile\\cordis.patch.yml'")
    }
    const result = await h.service.saveSettings({ autoNudge: true })
    assert.equal(result.ok, false)
    assert.equal(result.error.includes('Alice'), false)
    assert.equal(result.error.includes('SecretProject'), false)
    assert.equal(/[A-Za-z]:[\\/]/.test(result.error), false)
    assert.equal(result.error.includes('permission denied'), true)
  } finally { h.cleanup() }
})

test('a hanging pluginManager.listPlugins is bounded by checkTimeoutMs', async () => {
  const h = await createHarness()
  try {
    h.values.checkTimeoutMs = 100
    h.pluginManager.listPlugins = () => new Promise(() => {})
    const started = Date.now()
    const result = await h.service.recheck('red-plugin')
    const elapsed = Date.now() - started
    assert.equal(result.ok, true)
    assert.ok(elapsed < 2000, `recheck should settle near the 100ms budget, took ${elapsed}ms`)
    assert.equal(result.report.factorB.status, 'unknown')
    assert.equal(result.report.factorB.observed, false)
    // The manifest alone proves an admission mismatch: draft-only, not auto.
    assert.equal(result.report.eligible, true)
    assert.equal(result.report.autoEligible, false)
    assert.equal(result.report.grade, 'red')
    assert.equal(result.report.coverage.complete, false)
    assert.deepEqual(result.report.blockers, [])
  } finally { h.cleanup() }
})

test('a hanging clientModules.graph is bounded by checkTimeoutMs', async () => {
  const h = await createHarness()
  try {
    h.values.checkTimeoutMs = 100
    h.clientModules.graph = () => new Promise(() => {})
    const started = Date.now()
    const result = await h.service.recheck('green-plugin')
    const elapsed = Date.now() - started
    assert.equal(result.ok, true)
    assert.ok(elapsed < 2000, `recheck should settle near the 100ms budget, took ${elapsed}ms`)
    assert.equal(result.report.grade, 'unknown')
    assert.equal(result.report.eligible, false)
    assert.equal(result.report.coverage.complete, false)
    assert.ok(result.report.blockers.includes('evidence_incomplete'))
  } finally { h.cleanup() }
})

test('daily quota ledger is immune to draft history eviction', async () => {
  const h = await createHarness()
  try {
    const store = h.service.store
    const now = Date.now()
    for (let i = 0; i < 3; i++) {
      store.recordNudge({
        at: now - 3000 + i, package: `filed-${i}`, version: '1.0.0', runtimeVersion: RUNTIME,
        repo: `acme/filed-${i}`, signature: `sig-${i}`, mode: 'auto', outcome: 'filed',
        url: `https://github.com/acme/filed-${i}/issues/1`, number: 1,
      })
    }
    assert.deepEqual(store.countIssuesToday(now, 3), { count: 3, allowed: false, cap: 3 })
    for (let i = 0; i < 120; i++) {
      store.recordNudge({
        at: now + i + 1, package: 'draft-spam', version: '1.0.0', runtimeVersion: RUNTIME,
        repo: 'acme/draft-spam', signature: 'draft-sig', mode: 'draft', outcome: 'drafted', url: 'https://github.com/acme/draft-spam/issues/new?x=1',
      })
    }
    assert.equal(store.history(100).length, 100)
    assert.deepEqual(store.countIssuesToday(now, 3), { count: 3, allowed: false, cap: 3 })
    assert.equal(store.countIssuesToday(now, 4).count, 3)
  } finally { h.cleanup() }
})

test('overview warns when the profile is unknown and never renders that as a zero-plugin empty state', async () => {
  const h = await createHarness()
  try {
    h.service.profileName = 'unknown'
    const overview = await h.service.overview()
    assert.ok(overview.warnings.includes('profile-unknown'))
    const { renderStatus } = await import('../lib/host/render.js')
    const text = renderStatus({ ...overview, bundles: [] })
    assert.match(text, /No bundle could be inspected; see the warnings above\./)
    assert.equal(text.includes('No third-party bundles are installed'), false)
  } finally { h.cleanup() }
})

test('an enabled bundle with no matching Loader row is unobserved, not a false green', async () => {
  const h = await createHarness()
  try {
    const original = h.pluginManager.listPlugins
    h.pluginManager.listPlugins = async () => []
    h.service.invalidateAll()
    const overview = await h.service.overview()
    const green = overview.bundles.find((b) => b.name === 'green-plugin')
    assert.equal(green.grade, 'unknown')
    assert.equal(green.verdictReason, 'unobserved')
    assert.ok(green.blockers.includes('unobserved_runtime'))
    assert.equal(overview.summary.green, 0)
    h.pluginManager.listPlugins = original
    h.service.invalidateAll()
    const restored = await h.service.overview()
    assert.equal(restored.bundles.find((b) => b.name === 'green-plugin').grade, 'green')
  } finally { h.cleanup() }
})
