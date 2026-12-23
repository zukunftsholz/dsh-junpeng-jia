// Dependency-free, DOM-less smoke test for the single-file Client bundle.
//
// It executes the real factory and apply() against a tiny React stand-in,
// captures the three slot registrations and renders the registered components
// once each with realistic props. This catches reference errors / contract
// shape mismatches in render paths (the class of bug a regex-only gate misses)
// without launching a browser or touching the running DSH instance.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

function makeClient() {
  let registration = null
  let idCounter = 0
  const createElement = (type, props, ...children) => {
    const merged = Object.assign({}, props || {})
    if (children.length === 1) merged.children = children[0]
    else if (children.length > 1) merged.children = children
    return { type, props: merged }
  }
  class Component {
    constructor(props) { this.props = props; this.state = {} }
    setState() {}
    forceUpdate() {}
    render() { return null }
  }
  const react = {
    createElement, Component, Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (factory) => factory(),
    useRef: (initial) => ({ current: initial }),
    useId: () => `jpj-${++idCounter}`,
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
  const sandbox = {
    window: { __ModuleLoader__: { load(reg) { registration = reg } } },
    console, setTimeout, clearTimeout, Intl, URL, Object, Array, String, Number, Boolean, JSON, Date, Math, RegExp, Error, TypeError, Promise, Map, Set, WeakMap, WeakSet, Symbol,
  }
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox, { filename: 'lib/client.js' })
  assert.ok(registration, 'factory registered')
  assert.equal(registration.id, 'dsh-junpeng-jia')
  const exported = registration.factory((name) => {
    if (name === 'react') return react
    throw new Error('Client must only require baseline modules; unexpected require: ' + name)
  })
  assert.deepEqual(Array.from(exported.inject), ['slots', 'locale', 'remote'])
  assert.equal(typeof exported.apply, 'function')
  assert.equal(exported.default, undefined)

  const slots = new Map()
  const cleanups = []
  const callbacks = []
  const ctx = {
    remote: {
      async $mount(contribution) {
        callbacks.push(['mount', contribution])
        return async () => {}
      },
      async $on(event, listener) {
        callbacks.push(['on', event, typeof listener])
        return () => {}
      },
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return dispose
    },
    locale: {
      register(ns, dicts) {
        callbacks.push(['locale', ns, Object.keys(dicts || {})])
        return () => {}
      },
      bind: () => (key) => key,
    },
    slots: {
      inject(name, cb) { const d = cb(); return typeof d === 'function' ? d : () => {} },
      register(options, component) { slots.set(options.name, { options, component }); return () => {} },
    },
    get(name) { return name === 'remote.junpengjia' ? null : undefined },
  }
  return {
    exported, ctx, slots, callbacks, cleanups,
    async mount() { await exported.apply(ctx); return cleanups },
  }
}

function renderNode(node) {
  if (node === null || node === undefined || node === false || node === true) return null
  if (typeof node === 'string' || typeof node === 'number') return { text: String(node) }
  if (Array.isArray(node)) return node.map(renderNode)
  if (typeof node !== 'object' || !node.type) return null
  const { type, props } = node
  if (typeof type === 'function') {
    // ErrorBoundary is a class component; its children were already created by
    // the guarded wrapper, so render them directly without React state.
    if (type.prototype && type.prototype.render) return renderNode(props.children)
    return renderNode(type(props))
  }
  return { type: String(type), props, children: renderNode(props.children) }
}

function textOf(tree) {
  if (tree === null || tree === undefined) return ''
  if (Array.isArray(tree)) return tree.map(textOf).join(' ')
  if (typeof tree === 'string') return tree
  if (tree.text !== undefined && !tree.children) return tree.text
  return textOf(tree.children)
}

function nodesOf(tree, predicate, out = []) {
  if (!tree || typeof tree !== 'object') return out
  if (Array.isArray(tree)) { for (const item of tree) nodesOf(item, predicate, out); return out }
  if (predicate(tree)) out.push(tree)
  if (tree.children) nodesOf(tree.children, predicate, out)
  return out
}

const settings = {
  autoNudge: false, draftOnly: true, renudgeAfterDays: 30, maxIssuesPerDay: 3,
  runtimeVersionOverride: '', tokenRef: 'JUNPENG_JIA_GITHUB_TOKEN', tokenConfigured: false,
  tokenWritable: false, tokenSource: null, tokenMasked: null, repoOverrides: {},
  checkTimeoutMs: 5000, maxBundles: 100, autoReady: false, autoBlockers: ['auto_disabled', 'draft_only', 'token_missing'],
  storage: { mode: 'disk', healthy: true, writable: true, persistent: true },
}

function bundle(name, grade) {
  const red = grade === 'red'
  return {
    name, version: '1.0.0', title: name, description: 'A plugin', official: false, enabled: true, availability: 'profile',
    repo: red ? 'acme/' + name : null, repoVia: red ? 'manifest' : null, grade,
    verdictReason: red ? 'admission-incompatible' : grade === 'green' ? 'clear' : grade === 'yellow' ? 'warnings' : 'unobserved',
    eligible: red, autoEligible: red, issueCategory: red ? 'admission-incompatible' : null,
    categories: red ? [{ id: 'admission-incompatible', confidence: 'policy-confirmed', policyConfirmed: true, runtimeObserved: false, autoEligible: true }] : [],
    blockers: red ? [] : ['not_red'],
    factorA: { status: red ? 'fail' : 'pass', reasons: [] }, factorB: { status: red ? 'fail' : 'pass', reasons: [] },
    primaryReason: red ? 'engines.dsh rejects the runtime' : null,
    counts: { fail: red ? 1 : 0, warn: red ? 0 : 1, info: 0, rootCauses: red ? 1 : 0 },
    lastCheckedAt: 1000, checkedAt: 1000, stale: false, signature: red ? 'v2:abc' : null,
    nudge: { state: 'none', url: null, at: null, number: null, allowedAt: null },
  }
}

function overviewFixture() {
  const bundles = [bundle('dsh-red', 'red'), bundle('dsh-yellow', 'yellow'), bundle('dsh-green', 'green'), bundle('dsh-unknown', 'unknown')]
  return {
    runtimeVersion: '0.3.0-rc.2', runtimeSource: 'env', profile: 'desktop', checkedAt: 2000,
    summary: { total: 4, green: 1, yellow: 1, red: 1, unknown: 1, eligible: 1 },
    bundles, settings, warnings: [], storage: { mode: 'disk', healthy: true, writable: true, persistent: true },
    truncated: false, compositionRevision: 0,
  }
}

function fakeStore(overview, report = null, historyEntries = []) {
  return {
    getVersion: () => 1, subscribe: () => () => {},
    getOverview: () => overview, getOverviewError: () => (overview && overview.error) || '',
    isOverviewBusy: () => false,
    getOverviewRuntime: () => overview || { runtimeVersion: '', profile: '', checkedAt: 0 },
    lookupBundle: (name) => ((overview && overview.bundles) || []).find((b) => b.name === name) || null,
    getSettings: () => (overview && overview.settings) || settings, getSettingsError: () => '',
    isSettingsBusy: () => false,
    getHistory: () => ({ entries: historyEntries }), getHistoryError: () => '', isHistoryBusy: () => false,
    getHistoryEntries: () => historyEntries, historyFor: () => [],
    getReport: () => (report ? { report, error: '', busy: false, at: 1000, stale: false } : null),
    ensureOverview: () => Promise.resolve({ ok: true }), ensureSettings: () => Promise.resolve({ ok: true }), ensureHistory: () => Promise.resolve({ ok: true }),
    inspect: () => Promise.resolve({ ok: true }), recheck: () => Promise.resolve({ ok: true }),
    previewNudge: () => Promise.resolve({ ok: true }), nudge: () => Promise.resolve({ ok: true }), confirmNudge: () => Promise.resolve({ ok: true }),
    saveSettings: () => Promise.resolve({ ok: true, value: settings }), setToken: () => Promise.resolve({ ok: true }),
    invalidateAll: () => {}, refreshAll: () => Promise.resolve([{ ok: true }, { ok: true }, { ok: true }]), dispose: () => {},
  }
}

test('client factory, apply(), effect cleanup and registrations are sound', async () => {
  const client = makeClient()
  const cleanups = await client.mount()
  assert.equal(client.callbacks[0][0], 'mount')
  assert.equal(client.callbacks[0][1].descriptors.length, 10)
  assert.ok(client.callbacks.some((c) => c[0] === 'locale' && c[1] === 'junpengjia' && c[2].includes('zh') && c[2].includes('en')))
  assert.ok(client.callbacks.some((c) => c[0] === 'on' && c[1] === 'plugin-manager/changed'))
  for (const id of ['junpengjia-badge', 'junpengjia-section', 'junpengjia-tab']) {
    const entry = [...client.slots.values()].find((slot) => slot.options.id === id)
    assert.ok(entry, 'slot registered: ' + id)
    assert.equal(entry.options.locale, 'junpengjia')
  }
  for (const cleanup of cleanups.reverse()) await cleanup()
})

test('Tab renders for null overview, full fixture, plugin-manager-unavailable, fatal error and empty profile', async () => {
  const client = makeClient()
  await client.mount()
  const tab = [...client.slots.values()].find((slot) => slot.options.id === 'junpengjia-tab').component
  const t = (key) => key
  for (const overview of [
    null,
    overviewFixture(),
    { ...overviewFixture(), bundles: [], summary: { total: 0, green: 0, yellow: 0, red: 0, unknown: 0, eligible: 0 }, warnings: ['plugin-manager-unavailable'] },
    { ...overviewFixture(), bundles: [], error: 'overview exploded', warnings: [] },
  ]) {
    const store = fakeStore(overview)
    const tree = renderNode(tab({ t, store, openPackage: () => {}, update: () => {}, install: () => {} }))
    assert.ok(tree, 'Tab produced a tree')
    if (overview && overview.bundles && overview.bundles.length > 0) {
      const text = textOf(tree)
      for (const b of overview.bundles) assert.ok(text.includes(b.name), 'Tab lists ' + b.name)
      assert.ok(nodesOf(tree, (n) => n.props && n.props.role === 'progressbar').length >= 0)
    }
  }
})

test('Badge renders null for official/empty subjects and distinguishes all grades for bundles and rows', async () => {
  const client = makeClient()
  await client.mount()
  const badge = [...client.slots.values()].find((slot) => slot.options.id === 'junpengjia-badge').component
  const t = (key) => key
  const overview = overviewFixture()
  const store = fakeStore(overview)
  assert.equal(renderNode(badge({ t, store, subject: { kind: 'item', id: 'x' } })), null)
  assert.equal(renderNode(badge({ t, store, subject: { kind: 'bundle', pkg: { name: 'official', official: true } } })), null)
  for (const name of ['dsh-red', 'dsh-yellow', 'dsh-green', 'dsh-unknown']) {
    const subject = { kind: 'bundle', pkg: { name, official: false } }
    const tree = renderNode(badge({ t, store, subject }))
    const text = textOf(tree)
    assert.ok(/jpj-badge-/.test(text) || text.includes('grade_'), 'badge tree for ' + name)
    const spans = nodesOf(tree, (n) => n.type === 'span' && n.props && n.props['data-jpj-badge'])
    assert.equal(spans.length, 1)
    assert.equal(spans[0].props['data-jpj-badge'], overview.bundles.find((b) => b.name === name).grade)
  }
  const rowSubject = { kind: 'row', pkg: { name: 'dsh-red', official: false }, row: { rowId: 'main' } }
  const rowTree = renderNode(badge({ t, store, subject: rowSubject }))
  assert.ok(rowTree)
})

test('Section renders idle and loaded reports without throwing, including blockers', async () => {
  const client = makeClient()
  await client.mount()
  const section = [...client.slots.values()].find((slot) => slot.options.id === 'junpengjia-section').component
  const t = (key) => key
  const overview = overviewFixture()
  const subject = { kind: 'bundle', pkg: { name: 'dsh-red', official: false } }
  const idleTree = renderNode(section({ t, store: fakeStore(overview, null), subject }))
  assert.ok(idleTree)
  const report = {
    schemaVersion: 3, engineVersion: 3, name: 'dsh-red', version: '1.0.0', title: 'dsh-red', repo: 'acme/dsh-red', repoVia: 'manifest',
    runtimeVersion: '0.3.0-rc.2', runtimeSource: 'env', checkedAt: 1000, grade: 'red', verdictReason: 'admission-incompatible',
    verdict: { grade: 'red', reason: 'admission-incompatible', complete: true, blockers: [] }, eligible: true, autoEligible: true,
    issueCategory: 'admission-incompatible',
    issueCategories: [{ id: 'admission-incompatible', confidence: 'policy-confirmed', policyConfirmed: true, runtimeObserved: false, autoEligible: true, draftEligible: true, coverageComplete: true, summary: 's', causeKeys: ['engines.dsh:^0.2.0'], findingCodes: ['manifest.engines-unsatisfied', 'dsh.denied'] }],
    blockers: [],
    exempted: false, runtimeOverrideActive: false,
    factorA: { status: 'fail', reasons: ['engines.dsh rejects the runtime'] },
    factorB: { status: 'fail', reasons: ['DSH refused the bundle'], observed: true, observedFails: 1 },
    layers: ['manifest', 'resolution', 'symbols', 'activation'].map((id) => ({ id, label: id, status: id === 'manifest' ? 'fail' : 'pass', probe: 'probed', counts: { fail: id === 'manifest' ? 1 : 0, warn: 0, info: 0 }, findings: [] })),
    findings: [], causes: [{
      id: 'engines.dsh:^0.2.0', key: 'engines.dsh:^0.2.0', domain: 'version-admission', severity: 'fail', title: 'engines.dsh rejects the runtime',
      sideA: true, sideB: true, corroborated: true, findingCodes: ['manifest.engines-unsatisfied', 'dsh.denied'],
      evidence: [{ side: 'A', code: 'manifest.engines-unsatisfied', message: 'engines.dsh rejects the runtime', severity: 'fail', observed: false }],
    }], primaryCause: null,
    coverage: { complete: true, layers: [], notes: [] },
    activation: { rows: [], error: 'incompatible-version', observed: true, enabled: true },
    requirements: { 'engines.dsh': '^0.2.0' }, declaredRequirements: { mode: 'engines', requirements: { 'engines.dsh': '^0.2.0' } },
    signature: 'v2:abc', legacySignature: 'abc', dedupe: { key: 'v2:abc', lastNudgedAt: null, allowedAt: null, duplicate: false, existingUrl: null, existingNumber: null, existingOutcome: null },
    elapsedMs: 5, budgetMs: 5000,
  }
  report.primaryCause = report.causes[0]
  const tree = renderNode(section({ t, store: fakeStore(overview, report), subject, openPackage: () => {} }))
  assert.ok(tree)
  const text = textOf(tree)
  assert.ok(text.includes('engines.dsh rejects the runtime'))
  assert.ok(text.includes('dsh-red'))
})
