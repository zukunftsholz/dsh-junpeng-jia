// Store v2: schema migration, draft-vs-filed accounting, legacy signature
// compatibility, identity-aware report cache, corruption recovery and storage
// health. Pure node:test; disk tests use a throw-away os.tmpdir() profile and
// always clean it up.
//
// Run: node --test test/store.test.mjs test/github.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import * as signature from '../lib/host/signature.js'
import * as storeModule from '../lib/host/store.js'

const {
  createStore,
  emptyState,
  normaliseState,
  dedupeKey,
  dayKey,
  identityKey,
  SCHEMA,
  HISTORY_CAP,
} = storeModule

const RUNTIME = '0.3.0-rc.2'

function fixedClock(start = new Date(2026, 0, 10, 12, 0, 0).getTime()) {
  let now = start
  const clock = () => now
  clock.set = (value) => { now = value }
  clock.advance = (ms) => { now += ms }
  return clock
}

function tempProfile(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'jpj-store-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function diskStore(t, options = {}) {
  const dir = tempProfile(t)
  const profileDir = options.profileDir === undefined ? dir : options.profileDir
  const store = createStore({ ...options, profileDir })
  return { dir, store, stateFile: path.join(dir, '.junpeng-jia', 'state.json'), stateDir: path.join(dir, '.junpeng-jia') }
}

function memoryStore(options = {}) {
  const store = createStore({ ...options })
  return { store }
}

/** Real fs with optional per-call overrides. */
function spyFs(overrides = {}) {
  return {
    existsSync: (...args) => existsSync(...args),
    mkdirSync: (...args) => mkdirSync(...args),
    readFileSync: (...args) => readFileSync(...args),
    renameSync: (...args) => renameSync(...args),
    writeFileSync: (...args) => writeFileSync(...args),
    rmSync: (...args) => rmSync(...args),
    ...overrides,
  }
}

function writeRawState(dir, value) {
  const stateDir = path.join(dir, '.junpeng-jia')
  mkdirSync(stateDir, { recursive: true })
  writeFileSync(path.join(stateDir, 'state.json'), typeof value === 'string' ? value : JSON.stringify(value), 'utf8')
  return path.join(stateDir, 'state.json')
}

function reportFixture(overrides = {}) {
  return {
    name: 'dsh-fake',
    version: '0.9.0',
    runtimeVersion: RUNTIME,
    repo: 'owner/repo',
    grade: 'red',
    eligible: true,
    signature: `v2:${'a'.repeat(64)}`,
    legacySignature: 'b'.repeat(64),
    causes: [],
    findings: [],
    activation: { rows: [], error: null },
    ...overrides,
  }
}

function nudge(clock, overrides = {}) {
  return {
    at: clock(),
    package: 'dsh-fake',
    version: '0.9.0',
    runtimeVersion: RUNTIME,
    repo: 'owner/repo',
    signature: 'v2:abc123',
    legacySignature: '',
    mode: 'auto',
    outcome: 'filed',
    url: 'https://github.com/owner/repo/issues/1',
    number: 1,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// shape and migration
// ---------------------------------------------------------------------------

test('emptyState returns schema 2 with nudges, signatures and reports', (t) => {
  const state = emptyState()
  assert.equal(state.schema, 2)
  assert.equal(SCHEMA, 2)
  assert.deepEqual(state.nudges, [])
  assert.deepEqual(state.signatures, {})
  assert.deepEqual(state.reports, {})
  assert.deepEqual(Object.keys(state).sort(), ['daily', 'nudges', 'reports', 'schema', 'signatures'])
})

test('HISTORY_CAP is 100 and emptyState returns a fresh object each time', (t) => {
  assert.equal(HISTORY_CAP, 100)
  const a = emptyState()
  a.nudges.push({ at: 1 })
  a.signatures.x = { at: 1 }
  assert.deepEqual(emptyState().nudges, [])
  assert.deepEqual(emptyState().signatures, {})
})

test('normaliseState coerces null, arrays and primitives to an empty schema-2 state', (t) => {
  for (const raw of [null, undefined, [], 'text', 42, true]) {
    const state = normaliseState(raw)
    assert.equal(state.schema, 2)
    assert.deepEqual(state.nudges, [])
    assert.deepEqual(state.signatures, {})
    assert.deepEqual(state.reports, {})
  }
})

test('normaliseState migrates nudges and signatures from schema 1 and drops old reports', (t) => {
  const raw = {
    schema: 1,
    nudges: [
      { at: 1000, package: 'old-pkg', version: '1.0.0', runtimeVersion: '0.2.0', repo: 'o/r', signature: 'old-sig', mode: 'auto', outcome: 'filed', url: 'https://github.com/o/r/issues/7', number: 7, junk: 'drop me' },
      { at: 900, package: 'old-pkg', version: '1.0.0', runtimeVersion: '0.2.0', repo: 'o/r', signature: 'old-sig', mode: 'draft', outcome: 'drafted', url: null, number: null },
    ],
    signatures: {
      'o/r|old-pkg|old-sig': { at: 1000, count: 3, url: 'https://github.com/o/r/issues/7', number: 7 },
    },
    reports: {
      'old-pkg': { at: 1000, report: { name: 'old-pkg', grade: 'red', findings: [{ code: 'old.code' }] } },
    },
  }
  const state = normaliseState(raw)
  assert.equal(state.schema, 2)
  assert.equal(state.nudges.length, 2)
  assert.equal(state.nudges[0].at, 1000)
  assert.equal(state.nudges[0].outcome, 'filed')
  assert.equal('junk' in state.nudges[0], false, 'unknown fields must be dropped')
  assert.deepEqual(state.signatures['o/r|old-pkg|old-sig'], {
    at: 1000,
    count: 3,
    url: 'https://github.com/o/r/issues/7',
    number: 7,
    outcome: null,
  })
  assert.deepEqual(state.reports, {}, 'schema-1 reports must never survive migration')
})

test('normaliseState migrates a file with no schema field (pre-versioned) and still drops reports', (t) => {
  const state = normaliseState({
    nudges: [{ at: 5, package: 'p', repo: 'o/r', signature: 's', outcome: 'filed' }],
    signatures: { 'o/r|p|s': { at: 5, count: 1, url: null, number: null } },
    reports: { p: { at: 5, report: { name: 'p' } } },
  })
  assert.equal(state.nudges.length, 1)
  assert.equal(state.signatures['o/r|p|s'].at, 5)
  assert.deepEqual(state.reports, {})
})

test('normaliseState keeps reports written by schema 2 with at, report and identity', (t) => {
  const raw = {
    schema: 2,
    nudges: [],
    signatures: {},
    reports: {
      pkg: { at: 123, report: { name: 'pkg', grade: 'green' }, identity: 'identity-a', extra: 'drop' },
      legacyShape: { at: 124, report: { name: 'legacyShape' } },
    },
  }
  const state = normaliseState(raw)
    assert.deepEqual(state.reports.pkg, { at: 123, report: { name: 'pkg', grade: 'green' }, identity: 'sha256:207554e1d17a88f402020c93f89102058dd1330d1f670ea6d50baa7ca1c9c836' })
  assert.deepEqual(state.reports.legacyShape, { at: 124, report: { name: 'legacyShape' }, identity: null })
})

test('normaliseState drops reports from any schema other than 2 (including future schemas)', (t) => {
  for (const schema of [0, 1, 3, '2', null, undefined]) {
    const state = normaliseState({
      schema,
      nudges: [],
      signatures: {},
      reports: { pkg: { at: 1, report: { name: 'pkg' } } },
    })
    assert.deepEqual(state.reports, {}, `reports must be dropped for schema ${String(schema)}`)
  }
})

test('normaliseState sanitises report entries and drops malformed ones', (t) => {
  const state = normaliseState({
    schema: 2,
    reports: {
      good: { at: 10, report: { name: 'good' } },
      badAt: { at: 'ten', report: { name: 'badAt' } },
      badReport: { at: 10, report: 'nope' },
      missingReport: { at: 10 },
      nullEntry: null,
      '': { at: 10, report: {} },
    },
  })
  assert.deepEqual(Object.keys(state.reports), ['good'])
})

test('normaliseState sanitises nudge entries and drops entries without a finite timestamp', (t) => {
  const raw = {
    schema: 2,
    nudges: [
      null,
      'text',
      { package: 'no-at' },
      { at: 'yesterday', package: 'string-at' },
      {
        at: 10,
        package: 'pkg',
        version: '1.0.0',
        runtimeVersion: RUNTIME,
        repo: 'o/r',
        signature: 'sig',
        legacySignature: 'legacy',
        mode: 'weird',
        outcome: 'mystery',
        url: 42,
        number: '7',
        uncertain: 'yes',
        extra: 'drop',
        nested: { deep: true },
      },
    ],
    signatures: {},
  }
  const state = normaliseState(raw)
  assert.equal(state.nudges.length, 1)
  const entry = state.nudges[0]
  assert.deepEqual(Object.keys(entry).sort(), [
    'at', 'legacySignature', 'mode', 'number', 'outcome', 'package', 'repo', 'runtimeVersion', 'signature', 'uncertain', 'url', 'version',
  ])
  assert.equal(entry.mode, 'draft')
  assert.equal(entry.outcome, 'drafted')
  assert.equal(entry.url, null)
  assert.equal(entry.number, null)
  assert.equal(entry.uncertain, false)
  assert.equal(entry.legacySignature, 'legacy')
})

test('normaliseState accepts all six outcomes and preserves an explicit uncertain flag', (t) => {
  for (const outcome of ['drafted', 'filed', 'duplicate', 'blocked', 'failed', 'uncertain']) {
    const state = normaliseState({ schema: 2, nudges: [{ at: 1, outcome, uncertain: outcome === 'filed' }] })
    assert.equal(state.nudges[0].outcome, outcome)
    assert.equal(state.nudges[0].uncertain, outcome === 'filed')
  }
  const derived = normaliseState({ schema: 2, nudges: [{ at: 1, outcome: 'uncertain' }] })
  assert.equal(derived.nudges[0].uncertain, true, 'uncertain defaults to true for outcome uncertain')
})

test('normaliseState sorts nudges newest-first and caps them at 100', (t) => {
  const raw = {
    schema: 2,
    nudges: Array.from({ length: 130 }, (_, index) => ({ at: index + 1, package: `p${index}`, outcome: 'drafted' })),
  }
  const state = normaliseState(raw)
  assert.equal(state.nudges.length, 100)
  assert.equal(state.nudges[0].at, 130)
  assert.equal(state.nudges[99].at, 31)
  for (let index = 1; index < state.nudges.length; index += 1) {
    assert.ok(state.nudges[index - 1].at >= state.nudges[index].at, 'nudges must be newest first')
  }
})

test('normaliseState sanitises signature entries and keeps only known fields', (t) => {
  const state = normaliseState({
    schema: 1,
    signatures: {
      good: { at: 100, count: 2, url: 'https://github.com/o/r/issues/2', number: 2, outcome: 'filed', junk: true },
      legacy: { at: 50, url: null, number: null },
      badOutcome: { at: 60, outcome: 'whatever' },
      badCount: { at: 70, count: -5 },
      badAt: { at: null },
      badNumber: { at: 80, number: 'three' },
      badUrl: { at: 90, url: 5 },
      notObject: 'x',
      nullValue: null,
    },
  })
  assert.deepEqual(Object.keys(state.signatures).sort(), ['badCount', 'badNumber', 'badOutcome', 'badUrl', 'good', 'legacy'])
  assert.deepEqual(state.signatures.good, { at: 100, count: 2, url: 'https://github.com/o/r/issues/2', number: 2, outcome: 'filed' })
  assert.deepEqual(state.signatures.legacy, { at: 50, count: 1, url: null, number: null, outcome: null })
  assert.equal(state.signatures.badOutcome.outcome, null)
  assert.equal(state.signatures.badCount.count, 1)
  assert.equal(state.signatures.badNumber.number, null)
  assert.equal(state.signatures.badUrl.url, null)
})

test('normaliseState scrubs local paths and secrets from free-text nudge fields', (t) => {
  const state = normaliseState({
    schema: 2,
    nudges: [
      {
        at: 10,
        package: 'pkg',
        repo: 'o/r',
        signature: 'sig',
        outcome: 'failed',
        message: `failed at C:\\Users\\Jane Doe\\My Documents\\secret.txt and /home/jane/token and https://alice:s3cr3t-token-value@example.com/x`,
      },
    ],
  })
  const message = state.nudges[0].message
  assert.ok(message.includes('<path>'))
  assert.ok(!message.includes('Jane Doe'))
  assert.ok(!message.includes('/home/jane'))
  assert.ok(!message.includes('alice'))
  assert.ok(!message.includes('s3cr3t-token-value'))
})

test('normaliseState truncates long nudge messages to a bounded diagnostic', (t) => {
  const state = normaliseState({
    schema: 2,
    nudges: [{ at: 10, package: 'pkg', repo: 'o/r', signature: 'sig', outcome: 'failed', message: 'x'.repeat(2000) }],
  })
  assert.ok(state.nudges[0].message.length <= 500)
  assert.ok(state.nudges[0].message.endsWith('…'))
})

test('dedupeKey is the stable repo|package|signature triple', (t) => {
  assert.equal(dedupeKey('owner/repo', 'dsh-fake', 'v2:abc'), 'owner/repo|dsh-fake|v2:abc')
  assert.equal(dedupeKey('owner/repo', 'dsh-fake', 'v1abc'), 'owner/repo|dsh-fake|v1abc')
  assert.equal(dedupeKey(null, undefined, 0), '||', 'legacy falsy coercion is preserved')
  assert.equal(dedupeKey(undefined, undefined, undefined), '||')
})

test('dayKey follows the local calendar date', (t) => {
  const at = new Date(2026, 4, 9, 23, 30, 0).getTime()
  assert.equal(dayKey(at), '2026-05-09')
  assert.equal(dayKey(new Date(2026, 4, 10, 0, 1, 0).getTime()), '2026-05-10')
})

test('identityKey canonicalises {version,runtimeVersion} objects and strings', (t) => {
  assert.equal(identityKey('abc'), 'abc')
  assert.equal(
    identityKey({ runtimeVersion: RUNTIME, version: '0.9.0' }),
    identityKey({ version: '0.9.0', runtimeVersion: RUNTIME }),
  )
  assert.notEqual(identityKey({ version: '0.9.0' }), identityKey({ version: '0.9.1' }))
  assert.equal(identityKey({ version: '0.9.0', runtimeVersion: RUNTIME }), identityKey({ runtimeVersion: RUNTIME, version: '0.9.0' }))
  assert.equal(identityKey(null), null)
  assert.equal(identityKey(undefined), null)
  assert.equal(identityKey(42), null)
  assert.equal(identityKey({}), null)
  assert.ok(identityKey({ version: '1.0.0', runtimeVersion: RUNTIME, revision: 3 }))
})

test('store re-exports signatureOf, dedupeSignature and legacySignatureOf from signature.js', (t) => {
  assert.equal(storeModule.signatureOf, signature.signatureOf)
  assert.equal(storeModule.dedupeSignature, signature.dedupeSignature)
  assert.equal(storeModule.legacySignatureOf, signature.legacySignatureOf)
})

// ---------------------------------------------------------------------------
// draft vs filed accounting
// ---------------------------------------------------------------------------

test('recordNudge filed writes history and occupies the v2 signature key', (t) => {
  const clock = fixedClock()
  const { store, stateFile } = diskStore(t, { now: clock })
  const entry = store.recordNudge(nudge(clock))
  assert.equal(entry.outcome, 'filed')
  assert.equal(entry.mode, 'auto')
  assert.equal(entry.uncertain, false)
  assert.equal(store.history().length, 1)
  const sig = store.findSignature('owner/repo', 'dsh-fake', 'v2:abc123')
  assert.deepEqual(sig, {
    at: clock(),
    count: 1,
    url: 'https://github.com/owner/repo/issues/1',
    number: 1,
    outcome: 'filed',
  })
  const onDisk = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(onDisk.schema, 2)
  assert.deepEqual(onDisk.signatures['owner/repo|dsh-fake|v2:abc123'], sig)
  assert.equal(onDisk.nudges[0].outcome, 'filed')
})

test('recordNudge uncertain occupies the signature and the daily quota without url/number', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  const store = createStore({ profileDir: dir, now: clock })
  const entry = store.recordNudge(nudge(clock, { outcome: 'uncertain', mode: 'auto', url: null, number: null }))
  assert.equal(entry.outcome, 'uncertain')
  assert.equal(entry.uncertain, true)
  const sig = store.findSignature('owner/repo', 'dsh-fake', 'v2:abc123')
  assert.deepEqual(sig, { at: clock(), count: 1, url: null, number: null, outcome: 'uncertain' })
  assert.equal(store.dedupeFor('owner/repo', 'dsh-fake', 'v2:abc123').duplicate, true)
  const daily = store.countIssuesToday(clock(), 3)
  assert.equal(daily.count, 1)
  assert.equal(daily.allowed, true)
})

test('recordNudge drafted writes history only: no signature, no dedupe window, no quota', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  const entry = store.recordNudge(nudge(clock, { mode: 'draft', outcome: 'drafted', url: 'https://github.com/owner/repo/issues/new?title=x', number: null }))
  assert.equal(entry.outcome, 'drafted')
  assert.equal(entry.mode, 'draft')
  assert.equal(store.history().length, 1)
  assert.equal(store.findSignature('owner/repo', 'dsh-fake', 'v2:abc123'), null)
  assert.equal(store.dedupeFor('owner/repo', 'dsh-fake', 'v2:abc123', 30, clock()).duplicate, false)
  assert.equal(store.countIssuesToday(clock(), 3).count, 0)
  assert.equal(store.countIssuesToday(clock(), 3).allowed, true)
})

test('recordNudge with an auto mode downgraded to draft (outcome drafted) does not occupy', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  for (let i = 0; i < 5; i += 1) {
    store.recordNudge(nudge(clock, { mode: 'auto', outcome: 'drafted', url: null, number: null }))
  }
  assert.equal(store.history().length, 5)
  assert.equal(store.findSignature('owner/repo', 'dsh-fake', 'v2:abc123'), null)
  assert.equal(store.countIssuesToday(clock(), 3).count, 0)
})

test('recordNudge duplicate, blocked and failed never occupy the window or quota', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  for (const outcome of ['duplicate', 'blocked', 'failed']) {
    const entry = store.recordNudge(nudge(clock, { outcome, url: null, number: null }))
    assert.equal(entry.outcome, outcome)
  }
  assert.equal(store.history().length, 3)
  assert.deepEqual(Object.keys(store.read().signatures), [])
  const daily = store.countIssuesToday(clock(), 3)
  assert.equal(daily.count, 0)
  assert.equal(daily.allowed, true)
})

test('recordNudge occupyDedupe:true forces a signature even for a failed outcome', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { outcome: 'failed', occupyDedupe: true, url: null, number: null }))
  const sig = store.findSignature('owner/repo', 'dsh-fake', 'v2:abc123')
  assert.equal(sig.outcome, 'failed')
  assert.equal(sig.count, 1)
  assert.equal(store.dedupeFor('owner/repo', 'dsh-fake', 'v2:abc123', 30, clock()).duplicate, true)
  assert.equal(store.countIssuesToday(clock(), 3).count, 0, 'only filed/uncertain count toward the daily quota')
})

test('recordNudge failed/blocked/duplicate/drafted history entries record mode and url but no signature', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { outcome: 'failed', signature: 'v2:other', url: null, number: null, message: 'HTTP 422: invalid' }))
  store.recordNudge(nudge(clock, { outcome: 'blocked', signature: 'v2:other', url: null, number: null }))
  store.recordNudge(nudge(clock, { outcome: 'duplicate', signature: 'v2:other', url: 'https://github.com/owner/repo/issues/9', number: 9 }))
  assert.equal(store.history().length, 3)
  assert.deepEqual(Object.keys(store.read().signatures), [])
  assert.equal(store.history()[2].message, 'HTTP 422: invalid')
})

test('recordNudge filed with legacySignature writes both the v2 and v1 keys', (t) => {
  const clock = fixedClock()
  const { store, stateFile } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, {
    signature: 'v2:newkey',
    legacySignature: 'legacyhex64',
    url: 'https://github.com/owner/repo/issues/11',
    number: 11,
  }))
  const v2 = store.findSignature('owner/repo', 'dsh-fake', 'v2:newkey')
  const v1 = store.findSignature('owner/repo', 'dsh-fake', 'legacyhex64')
  const expected = { at: clock(), count: 1, url: 'https://github.com/owner/repo/issues/11', number: 11, outcome: 'filed' }
  assert.deepEqual(v2, expected)
  assert.deepEqual(v1, expected)
  const onDisk = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.ok(onDisk.signatures['owner/repo|dsh-fake|v2:newkey'])
  assert.ok(onDisk.signatures['owner/repo|dsh-fake|legacyhex64'], 'the v1 key uses the legacy dedupeKey format')
  assert.equal(store.dedupeFor('owner/repo', 'dsh-fake', 'legacyhex64', 30, clock()).duplicate, true)
})

test('recordNudge uncertain with legacySignature also occupies the v1 key', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:newkey', legacySignature: 'legacyhex64', outcome: 'uncertain', url: null, number: null }))
  assert.equal(store.findSignature('owner/repo', 'dsh-fake', 'legacyhex64').outcome, 'uncertain')
  assert.equal(store.findSignature('owner/repo', 'dsh-fake', 'v2:newkey').outcome, 'uncertain')
  assert.equal(store.countIssuesToday(clock(), 3).count, 1)
})

test('a drafted record carrying legacySignature does not write either signature key', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:newkey', legacySignature: 'legacyhex64', outcome: 'drafted', mode: 'draft', url: null, number: null }))
  assert.deepEqual(Object.keys(store.read().signatures), [])
  assert.equal(store.history()[0].legacySignature, 'legacyhex64', 'history still remembers the legacy signature for reference')
})

test('a failed record carrying legacySignature does not write either signature key', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:newkey', legacySignature: 'legacyhex64', outcome: 'failed', url: null, number: null }))
  assert.deepEqual(Object.keys(store.read().signatures), [])
})

test('signature counts increment independently for the v2 and v1 keys across submissions', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:same', legacySignature: 'legacy-same', url: 'https://github.com/owner/repo/issues/1', number: 1 }))
  clock.advance(40 * 24 * 60 * 60 * 1000)
  store.recordNudge(nudge(clock, { signature: 'v2:same', legacySignature: 'legacy-same', url: 'https://github.com/owner/repo/issues/2', number: 2 }))
  const v2 = store.findSignature('owner/repo', 'dsh-fake', 'v2:same')
  const v1 = store.findSignature('owner/repo', 'dsh-fake', 'legacy-same')
  assert.equal(v2.count, 2)
  assert.equal(v1.count, 2)
  assert.equal(v2.at, clock())
  assert.equal(v2.url, 'https://github.com/owner/repo/issues/2')
  assert.equal(v2.number, 2)
  assert.equal(v1.url, 'https://github.com/owner/repo/issues/2')
})

test('a filed record with only a legacySignature still occupies the v1 key', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: '', legacySignature: 'legacy-only' }))
  const state = store.read()
  assert.deepEqual(Object.keys(state.signatures), ['owner/repo|dsh-fake|legacy-only'])
  assert.equal(state.signatures['owner/repo|dsh-fake|legacy-only'].outcome, 'filed')
})

test('a legacy record whose v1 signature equals the v2 signature is not double counted', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: 'same', legacySignature: 'same' }))
  const state = store.read()
  assert.deepEqual(Object.keys(state.signatures), ['owner/repo|dsh-fake|same'])
  assert.equal(state.signatures['owner/repo|dsh-fake|same'].count, 1)
})

test('recordNudge keeps a scrubbed issue title and message for history display', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  const entry = store.recordNudge(nudge(clock, {
    outcome: 'failed',
    message: 'HTTP 422 rejected at C:\\Users\\Jane Doe\\My Documents\\payload.json',
    title: '[compat] dsh-fake@0.9.0 fails on DeepSeek Harness 0.3.0-rc.2 at /home/jane/secret',
    url: null,
    number: null,
  }))
  assert.equal(entry.outcome, 'failed')
  assert.equal(entry.message, 'HTTP 422 rejected at <path>')
  assert.ok(!entry.title.includes('/home/jane'))
  assert.ok(entry.title.startsWith('[compat] dsh-fake@0.9.0 fails'))
  const onDisk = JSON.parse(readFileSync(path.join(store.path, '..', 'state.json'), 'utf8'))
  assert.equal(onDisk.nudges[0].title, entry.title)
  assert.ok(!JSON.stringify(onDisk).includes('Jane Doe'))
})

test('recordNudge history preserves newest-first order even for out-of-order timestamps', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { at: clock() - 1000, outcome: 'drafted', package: 'older', url: null, number: null }))
  store.recordNudge(nudge(clock, { at: clock() + 1000, outcome: 'drafted', package: 'newest', url: null, number: null }))
  store.recordNudge(nudge(clock, { at: clock(), outcome: 'drafted', package: 'middle', url: null, number: null }))
  assert.deepEqual(store.history().map((entry) => entry.package), ['newest', 'middle', 'older'])
})

test('recordNudge sanitises records and defaults unknown outcomes to drafted without occupying', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  const entry = store.recordNudge({ at: 'bad', package: 'pkg', repo: 'o/r', signature: 'v2:x', outcome: 'banana', unknownField: 'x' })
  assert.equal(entry.outcome, 'drafted')
  assert.equal(entry.at, clock(), 'missing at falls back to now()')
  assert.equal('unknownField' in entry, false)
  assert.deepEqual(Object.keys(store.read().signatures), [])
  const empty = store.recordNudge(null)
  assert.equal(empty.outcome, 'drafted')
  assert.equal(empty.package, '')
  assert.equal(empty.repo, '')
})

test('recordNudge requires both repo and signature to occupy a dedupe key', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { repo: '', signature: 'v2:abc' }))
  store.recordNudge(nudge(clock, { repo: 'owner/repo', signature: '' }))
  assert.deepEqual(Object.keys(store.read().signatures), [])
  assert.equal(store.history().length, 2)
})

test('history honours limit (0, negative, fractional, non-finite, above cap)', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  for (let i = 0; i < 5; i += 1) {
    clock.advance(1000)
    store.recordNudge(nudge(clock, { outcome: 'drafted', package: `p${i}`, url: null, number: null }))
  }
  assert.equal(store.history().length, 5)
  assert.deepEqual(store.history(2).map((entry) => entry.package), ['p4', 'p3'])
  assert.deepEqual(store.history(0), [])
  assert.deepEqual(store.history(-3), [])
  assert.equal(store.history(2.9).length, 2)
  assert.equal(store.history(Number.NaN).length, 5)
  assert.equal(store.history(1000).length, 5)
})

test('history is capped at 100 records and keeps the newest ones', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  for (let i = 0; i < 105; i += 1) {
    clock.advance(1000)
    store.recordNudge(nudge(clock, { outcome: 'drafted', package: `p${i}`, signature: `v2:${i}`, url: null, number: null }))
  }
  const history = store.history(1000)
  assert.equal(history.length, 100)
  assert.equal(history[0].package, 'p104')
  assert.equal(history[99].package, 'p5')
  assert.equal(store.read().nudges.length, 100)
  const onDisk = JSON.parse(readFileSync(store.path, 'utf8'))
  assert.equal(onDisk.nudges.length, 100)
})

test('history return values are copies that cannot mutate the cached state', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock))
  const history = store.history()
  history[0].outcome = 'hacked'
  history.push({ at: 1 })
  assert.equal(store.history().length, 1)
  assert.equal(store.history()[0].outcome, 'filed')
})

// ---------------------------------------------------------------------------
// dedupe window, signatures and daily quota
// ---------------------------------------------------------------------------

test('dedupeFor returns the full shape and is not a duplicate when no signature exists', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  const result = store.dedupeFor('owner/repo', 'dsh-fake', 'v2:none', 30, clock())
  assert.deepEqual(result, {
    key: 'owner/repo|dsh-fake|v2:none',
    lastNudgedAt: null,
    allowedAt: null,
    duplicate: false,
    url: null,
    number: null,
    outcome: null,
  })
})

test('dedupeFor reports duplicate with the existing url/number/outcome inside the window', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:win', url: 'https://github.com/owner/repo/issues/42', number: 42 }))
  const at = clock() + 5 * 24 * 60 * 60 * 1000
  const result = store.dedupeFor('owner/repo', 'dsh-fake', 'v2:win', 30, at)
  assert.equal(result.key, 'owner/repo|dsh-fake|v2:win')
  assert.equal(result.lastNudgedAt, clock())
  assert.equal(result.allowedAt, clock() + 30 * 24 * 60 * 60 * 1000)
  assert.equal(result.duplicate, true)
  assert.equal(result.url, 'https://github.com/owner/repo/issues/42')
  assert.equal(result.number, 42)
  assert.equal(result.outcome, 'filed')
})

test('dedupeFor window boundary: duplicate before allowedAt, allowed exactly at allowedAt', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:win' }))
  const allowedAt = clock() + 30 * 24 * 60 * 60 * 1000
  assert.equal(store.dedupeFor('owner/repo', 'dsh-fake', 'v2:win', 30, allowedAt - 1).duplicate, true)
  assert.equal(store.dedupeFor('owner/repo', 'dsh-fake', 'v2:win', 30, allowedAt).duplicate, false)
  assert.equal(store.dedupeFor('owner/repo', 'dsh-fake', 'v2:win', 30, allowedAt + 1).duplicate, false)
})

test('dedupeFor honours a custom renudge window and falls back to 30 days for invalid values', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:win' }))
  const day = 24 * 60 * 60 * 1000
  const seven = store.dedupeFor('owner/repo', 'dsh-fake', 'v2:win', 7, clock() + 7 * day)
  assert.equal(seven.allowedAt, clock() + 7 * day)
  assert.equal(seven.duplicate, false)
  for (const days of [0, -1, Number.NaN, '30', null]) {
    const result = store.dedupeFor('owner/repo', 'dsh-fake', 'v2:win', days, clock() + 29 * day)
    assert.equal(result.allowedAt, clock() + 30 * day)
    assert.equal(result.duplicate, true)
  }
})

test('dedupeFor defaults `at` to the store clock and returns outcome null for migrated v1 entries', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  writeRawState(dir, {
    schema: 1,
    nudges: [],
    signatures: { 'owner/repo|dsh-fake|oldhex': { at: clock() - 1000, count: 2, url: 'https://github.com/owner/repo/issues/3', number: 3 } },
    reports: {},
  })
  const store = createStore({ profileDir: dir, now: clock })
  const result = store.dedupeFor('owner/repo', 'dsh-fake', 'oldhex', 30)
  assert.equal(result.duplicate, true)
  assert.equal(result.url, 'https://github.com/owner/repo/issues/3')
  assert.equal(result.number, 3)
  assert.equal(result.outcome, null)
  assert.equal(result.lastNudgedAt, clock() - 1000)
})

test('findSignature and readSignature return stored entries (clones) or null', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:find' }))
  const viaFind = store.findSignature('owner/repo', 'dsh-fake', 'v2:find')
  const viaRead = store.readSignature('owner/repo', 'dsh-fake', 'v2:find')
  assert.deepEqual(viaFind, viaRead)
  assert.equal(store.findSignature('owner/repo', 'dsh-fake', 'v2:missing'), null)
  assert.equal(store.readSignature('owner/repo', 'dsh-fake', 'v2:missing'), null)
  const viaKey = store.findSignature('owner/repo|dsh-fake|v2:find')
  assert.deepEqual(viaKey, viaFind)
  viaFind.count = 99
  assert.equal(store.findSignature('owner/repo', 'dsh-fake', 'v2:find').count, 1, 'findSignature returns a copy')
})

test('countIssuesToday counts filed and uncertain only, ignoring drafts, failed, blocked and duplicates', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:a', outcome: 'filed' }))
  clock.advance(1000)
  store.recordNudge(nudge(clock, { signature: 'v2:b', outcome: 'uncertain', url: null, number: null }))
  clock.advance(1000)
  for (const [index, outcome] of ['drafted', 'failed', 'blocked', 'duplicate'].entries()) {
    store.recordNudge(nudge(clock, { signature: `v2:ignored-${index}`, outcome, url: null, number: null }))
    clock.advance(1000)
  }
  const daily = store.countIssuesToday(clock(), 3)
  assert.equal(daily.count, 2)
  assert.equal(daily.cap, 3)
  assert.equal(daily.allowed, true)
})

test('countIssuesToday enforces the cap at the boundary and falls back to a cap of 3', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:a', outcome: 'filed' }))
  store.recordNudge(nudge(clock, { signature: 'v2:b', outcome: 'uncertain', url: null, number: null }))
  const two = store.countIssuesToday(clock(), 2)
  assert.equal(two.count, 2)
  assert.equal(two.cap, 2)
  assert.equal(two.allowed, false)
  const three = store.countIssuesToday(clock(), 3)
  assert.equal(three.allowed, true)
  for (const cap of [0, -1, Number.NaN, '5', null]) {
    const result = store.countIssuesToday(clock(), cap)
    assert.equal(result.cap, 3)
  }
})

test('countIssuesToday ignores issues filed on previous local days', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  const yesterday = clock() - 24 * 60 * 60 * 1000
  store.recordNudge(nudge(clock, { at: yesterday, signature: 'v2:a', outcome: 'filed' }))
  store.recordNudge(nudge(clock, { at: clock(), signature: 'v2:b', outcome: 'filed' }))
  const daily = store.countIssuesToday(clock(), 3)
  assert.equal(daily.count, 1)
  assert.equal(store.countIssuesToday(yesterday, 3).count, 1)
})

test('forgetSignature deletes one key explicitly and reports whether it existed', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:a' }))
  assert.equal(store.forgetSignature('owner/repo', 'dsh-fake', 'v2:a'), true)
  assert.equal(store.findSignature('owner/repo', 'dsh-fake', 'v2:a'), null)
  assert.equal(store.forgetSignature('owner/repo', 'dsh-fake', 'v2:a'), false)
  assert.equal(store.forgetSignature('owner/repo', 'dsh-fake', 'v2:missing'), false)
})

// ---------------------------------------------------------------------------
// persistence, reports and identities
// ---------------------------------------------------------------------------

test('state round-trips through the profile directory across store instances', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  const first = createStore({ profileDir: dir, now: clock })
  first.recordNudge(nudge(clock, { signature: 'v2:persist', legacySignature: 'legacy-persist' }))
  const second = createStore({ profileDir: dir, now: clock })
  assert.equal(second.history().length, 1)
  assert.equal(second.history()[0].signature, 'v2:persist')
  assert.ok(second.findSignature('owner/repo', 'dsh-fake', 'v2:persist'))
  assert.ok(second.findSignature('owner/repo', 'dsh-fake', 'legacy-persist'))
  assert.equal(second.dedupeFor('owner/repo', 'dsh-fake', 'v2:persist', 30, clock()).duplicate, true)
  assert.equal(second.status().mode, 'disk')
  assert.equal(second.status().healthy, true)
})

test('a new store reads a state file written with schema 2, nudges, signatures and reports', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  writeRawState(dir, {
    schema: 2,
    nudges: [{ at: clock(), package: 'p', repo: 'o/r', signature: 's', outcome: 'filed', mode: 'auto' }],
    signatures: { 'o/r|p|s': { at: clock(), count: 1, url: null, number: null, outcome: 'filed' } },
    reports: { p: { at: clock(), report: { name: 'p', grade: 'red' }, identity: 'id' } },
  })
  const store = createStore({ profileDir: dir, now: clock })
  assert.equal(store.history().length, 1)
  assert.equal(store.dedupeFor('o/r', 'p', 's', 30, clock()).duplicate, true)
  assert.equal(store.cachedReport('p', 60_000).grade, 'red')
})

test('cacheReport and cachedReport store and return a report (deep-equal copy)', (t) => {
  const clock = fixedClock()
  const { store, stateFile } = diskStore(t, { now: clock })
  const report = reportFixture()
  const cached = store.cacheReport(report)
  assert.deepEqual(cached, report)
  const readBack = store.cachedReport('dsh-fake', 60_000)
  assert.deepEqual(readBack, report)
  const onDisk = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(onDisk.schema, 2)
  assert.ok(onDisk.reports['dsh-fake'].at === clock())
  assert.equal(typeof onDisk.reports['dsh-fake'].identity, 'string')
})

test('cacheReport derives a {version,runtimeVersion} identity that cachedReport can match', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.cacheReport(reportFixture())
  assert.ok(store.cachedReport('dsh-fake', 60_000, { version: '0.9.0', runtimeVersion: RUNTIME }))
  assert.ok(store.cachedReport('dsh-fake', 60_000, { runtimeVersion: RUNTIME, version: '0.9.0' }), 'key order must not matter')
  assert.equal(store.cachedReport('dsh-fake', 60_000, { version: '0.9.1', runtimeVersion: RUNTIME }), null)
  assert.equal(store.cachedReport('dsh-fake', 60_000, { version: '0.9.0', runtimeVersion: '0.3.0' }), null)
  assert.equal(store.cachedReport('dsh-fake', 60_000, 'something-else'), null)
  assert.ok(store.cachedReport('dsh-fake', 60_000), 'no identity filter returns whatever is cached')
})

test('cacheReport with an explicit string or object identity requires an exact match', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.cacheReport(reportFixture(), 'identity-A')
  assert.ok(store.cachedReport('dsh-fake', 60_000, 'identity-A'))
  assert.equal(store.cachedReport('dsh-fake', 60_000, 'identity-B'), null)
  assert.equal(store.cachedReport('dsh-fake', 60_000, { version: '0.9.0', runtimeVersion: RUNTIME }), null)
  assert.ok(store.cachedReport('dsh-fake', 60_000))

  store.cacheReport(reportFixture({ name: 'other' }), { compositionRevision: 4, runtimeVersion: RUNTIME })
  assert.ok(store.cachedReport('other', 60_000, { runtimeVersion: RUNTIME, compositionRevision: 4 }))
  assert.equal(store.cachedReport('other', 60_000, { runtimeVersion: RUNTIME, compositionRevision: 5 }), null)
})

test('cachedReport rejects an identity-less entry when the caller demands an identity', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  writeRawState(dir, {
    schema: 2,
    nudges: [],
    signatures: {},
    reports: { pkg: { at: clock(), report: { name: 'pkg', grade: 'green' }, identity: null } },
  })
  const store = createStore({ profileDir: dir, now: clock })
  assert.ok(store.cachedReport('pkg', 60_000))
  assert.equal(store.cachedReport('pkg', 60_000, 'identity-A'), null)
  assert.equal(store.cachedReport('pkg', 60_000, { version: '1.0.0', runtimeVersion: RUNTIME }), null)
})

test('cachedReport honours the TTL against the store clock', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.cacheReport(reportFixture())
  clock.advance(4 * 60 * 1000)
  assert.ok(store.cachedReport('dsh-fake', 5 * 60 * 1000), 'within TTL')
  assert.ok(store.cachedReport('dsh-fake'), 'default TTL is 5 minutes and still valid at 4 minutes')
  clock.advance(2 * 60 * 1000)
  assert.equal(store.cachedReport('dsh-fake', 5 * 60 * 1000), null, 'expired after TTL')
  assert.equal(store.cachedReport('dsh-fake'), null, 'default TTL expires too')
  assert.ok(store.cachedReport('dsh-fake', -1), 'negative maxAge disables expiry')
  assert.equal(store.cachedReport('missing', 60_000), null)
})

test('cacheReport rejects malformed reports without touching state', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  for (const bad of [null, undefined, 'text', 42, [], {}, { name: '' }, { name: 42 }]) {
    assert.equal(store.cacheReport(bad), null)
  }
  assert.deepEqual(store.read().reports, {})
  assert.equal(store.cachedReport('dsh-fake'), null)
})

test('cacheReport scrubs local paths, UUIDs and URL credentials out of the persisted report', (t) => {
  const clock = fixedClock()
  const { store, stateFile } = diskStore(t, { now: clock })
  const report = reportFixture({
    activation: { rows: [], error: 'loader failed at C:\\Users\\Jane Doe\\My Documents\\secret.txt' },
    findings: [
      { code: 'x.y', severity: 'fail', message: 'read /home/jane/token and file:///home/jane/state.json', hint: 'opened \\\\server\\share\\secret.txt' },
    ],
    nested: { deep: ['session 123e4567-e89b-12d3-a456-426614174000', 'https://alice:s3cr3t-token-value@example.com/x'] },
  })
  const cached = store.cacheReport(report)
  assert.equal(cached.activation.error, 'loader failed at <path>')
  assert.ok(cached.findings[0].message.includes('<path>'))
  assert.ok(!cached.findings[0].message.includes('/home/jane'))
  assert.ok(!cached.findings[0].hint.includes('server'))
  assert.equal(cached.nested.deep[0], 'session <id>')
  assert.equal(cached.nested.deep[1], 'https://example.com/x')
  const raw = readFileSync(stateFile, 'utf8')
  for (const fragment of ['Jane Doe', 'C:\\Users', '/home/jane', 'file:///', '\\\\server', 'alice', 's3cr3t-token-value', '123e4567-e89b-12d3-a456-426614174000', 'stateDir']) {
    assert.ok(!raw.includes(fragment), `state file leaked ${fragment}`)
  }
  const reread = store.cachedReport('dsh-fake', 60_000)
  assert.equal(reread.activation.error, 'loader failed at <path>')
  assert.ok(!readFileSync(stateFile, 'utf8').includes(path.join(store.path, '..')), 'state file must not contain the absolute profile path')
})

test('schema-2 reports with local paths are scrubbed when read from disk or written raw', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  writeRawState(dir, {
    schema: 2,
    nudges: [],
    signatures: {},
    reports: { pkg: { at: clock(), report: { name: 'pkg', activation: { error: 'failed at C:\\Users\\Jane Doe\\My Documents\\x.txt and /home/jane/token' } }, identity: null } },
  })
  const store = createStore({ profileDir: dir, now: clock })
  const readBack = store.cachedReport('pkg', 60_000)
  assert.equal(readBack.activation.error, 'failed at <path> and <path>')
  // A raw write() with an unscrubbed report must not persist the path either.
  const raw = emptyState()
  raw.reports.pkg = { at: clock(), report: { name: 'pkg', activation: { error: 'failed at /home/jane/token' } }, identity: null }
  store.write(raw)
  const onDisk = readFileSync(path.join(dir, '.junpeng-jia', 'state.json'), 'utf8')
  assert.ok(!onDisk.includes('/home/jane'))
  assert.ok(onDisk.includes('<path>'))
  assert.equal(JSON.parse(onDisk).reports.pkg.report.activation.error, 'failed at <path>')
})

test('clearReports drops every cached report but keeps history and signatures', (t) => {
  const clock = fixedClock()
  const { store } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:keep' }))
  store.cacheReport(reportFixture())
  store.cacheReport(reportFixture({ name: 'other' }))
  store.clearReports()
  assert.equal(store.cachedReport('dsh-fake'), null)
  assert.equal(store.cachedReport('other'), null)
  assert.deepEqual(store.read().reports, {})
  assert.equal(store.history().length, 1)
  assert.ok(store.findSignature('owner/repo', 'dsh-fake', 'v2:keep'))
  store.clearReports()
  assert.equal(store.clearReports(), undefined, 'clearing an empty cache is a harmless no-op')
})

test('invalidate forces a re-read so another store instance can publish state', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  const writer = createStore({ profileDir: dir, now: clock })
  const reader = createStore({ profileDir: dir, now: clock })
  assert.equal(reader.history().length, 0)
  writer.recordNudge(nudge(clock, { signature: 'v2:from-writer' }))
  assert.equal(reader.history().length, 0, 'cached reader does not see the write yet')
  reader.invalidate()
  assert.equal(reader.history().length, 1)
  assert.ok(reader.findSignature('owner/repo', 'dsh-fake', 'v2:from-writer'))
})

test('write trims history, signature keys and reports to their caps, keeping the newest', (t) => {
  const clock = fixedClock()
  const { store, stateFile } = diskStore(t, { now: clock })
  const state = emptyState()
  state.nudges = Array.from({ length: 120 }, (_, index) => ({ at: index + 1, package: `n${index}`, outcome: 'drafted' }))
  for (let index = 0; index < 520; index += 1) {
    state.signatures[`k${index}`] = { at: index + 1, count: 1, url: null, number: null, outcome: 'filed' }
  }
  for (let index = 0; index < 210; index += 1) {
    state.reports[`r${index}`] = { at: index + 1, report: { name: `r${index}` }, identity: null }
  }
  store.write(state)
  const onDisk = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(onDisk.nudges.length, 100)
  assert.equal(onDisk.nudges[0].package, 'n119')
  assert.equal(Object.keys(onDisk.signatures).length, 500)
  assert.ok(onDisk.signatures.k519)
  assert.equal(onDisk.signatures.k0, undefined)
  assert.equal(Object.keys(onDisk.reports).length, 200)
  assert.ok(onDisk.reports.r209)
  assert.equal(onDisk.reports.r0, undefined)
})

// ---------------------------------------------------------------------------
// storage health: memory mode, corruption, read/write/rename/dir failures
// ---------------------------------------------------------------------------

test('a fresh disk store reports mode disk, writable and healthy', (t) => {
  const { store } = diskStore(t)
  assert.deepEqual(store.status(), { mode: 'disk', writable: true, healthy: true })
  assert.equal('degradedReason' in store.status(), false)
})

test('memory mode (no profileDir) works for nudges and dedupe but reports unhealthy and non-writable', (t) => {
  const clock = fixedClock()
  const { store } = memoryStore({ now: clock })
  assert.deepEqual(store.status(), { mode: 'memory', writable: false, healthy: false, degradedReason: 'memory-only' })
  assert.equal(store.path, '')
  const entry = store.recordNudge(nudge(clock, { signature: 'v2:mem', legacySignature: 'legacy-mem' }))
  assert.equal(entry.outcome, 'filed')
  assert.equal(store.history().length, 1)
  assert.equal(store.dedupeFor('owner/repo', 'dsh-fake', 'v2:mem', 30, clock()).duplicate, true)
  assert.equal(store.dedupeFor('owner/repo', 'dsh-fake', 'legacy-mem', 30, clock()).duplicate, true)
  assert.equal(store.countIssuesToday(clock(), 3).count, 1)
  store.cacheReport(reportFixture())
  assert.equal(store.cachedReport('dsh-fake', 60_000).name, 'dsh-fake')
  assert.deepEqual(store.status(), { mode: 'memory', writable: false, healthy: false, degradedReason: 'memory-only' })
})

test('memory mode keeps its state across invalidate() (there is no disk to re-read)', (t) => {
  const clock = fixedClock()
  const { store } = memoryStore({ now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:mem' }))
  store.invalidate()
  assert.equal(store.history().length, 1)
  assert.ok(store.findSignature('owner/repo', 'dsh-fake', 'v2:mem'))
  assert.equal(store.status().mode, 'memory')
})

test('an empty-string profileDir is treated as memory mode', (t) => {
  const store = createStore({ profileDir: '' })
  assert.equal(store.path, '')
  assert.equal(store.status().mode, 'memory')
  assert.equal(store.status().writable, false)
})

test('a corrupt state file is backed up, rebuilt empty and reported unhealthy until the session ends', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  writeRawState(dir, '{ this is not valid json')
  const store = createStore({ profileDir: dir, now: clock })
  assert.deepEqual(store.history(), [])
  assert.deepEqual(store.read().signatures, {})
  assert.ok(store.corruptBackup, 'a backup path is recorded')
  const backupName = path.basename(store.corruptBackup)
  assert.match(backupName, /^state\.json\.corrupt-\d+$/)
  assert.equal(readFileSync(store.corruptBackup, 'utf8'), '{ this is not valid json')
  const status = store.status()
  assert.equal(status.mode, 'disk')
  assert.equal(status.healthy, false)
  assert.equal(status.degradedReason, 'corrupt-state-recovered')
  assert.equal(status.writable, true)

  // Next mutation rebuilds a valid schema-2 file.
  store.recordNudge(nudge(clock, { signature: 'v2:after-corrupt' }))
  const onDisk = JSON.parse(readFileSync(path.join(dir, '.junpeng-jia', 'state.json'), 'utf8'))
  assert.equal(onDisk.schema, 2)
  assert.equal(onDisk.nudges.length, 1)
  assert.ok(existsSync(store.corruptBackup), 'the backup is evidence and is never deleted')
  const after = store.status()
  assert.equal(after.writable, true)
  assert.equal(after.healthy, false, 'the corruption warning stays visible for this session')
  assert.equal(after.degradedReason, 'corrupt-state-recovered')
})

test('a reloaded store after corruption recovery is healthy again', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  writeRawState(dir, 'not json at all')
  const first = createStore({ profileDir: dir, now: clock })
  first.recordNudge(nudge(clock, { signature: 'v2:rebuilt' }))
  assert.equal(first.status().healthy, false)
  const second = createStore({ profileDir: dir, now: clock })
  assert.deepEqual(second.status(), { mode: 'disk', writable: true, healthy: true })
  assert.equal(second.history().length, 1)
})

test('valid JSON that is not an object (null, array, string) is treated as corrupt and backed up', (t) => {
  for (const [index, literal] of ['null', '[]', '"text"', '42'].entries()) {
    const clock = fixedClock()
    const dir = tempProfile(t)
    writeRawState(dir, literal)
    const store = createStore({ profileDir: dir, now: clock })
    assert.deepEqual(store.history(), [], `literal ${literal}`)
    assert.equal(store.status().degradedReason, 'corrupt-state-recovered', `literal ${literal}`)
    assert.ok(store.corruptBackup, `literal ${literal}`)
    assert.equal(readFileSync(store.corruptBackup, 'utf8'), literal, `literal ${literal}`)
    const files = readdirSync(path.join(dir, '.junpeng-jia'))
    assert.ok(files.includes(path.basename(store.corruptBackup)))
    assert.equal(files.filter((name) => name.startsWith('state.json.corrupt-')).length, 1, `literal ${literal}`)
  }
})

test('when the corrupt file cannot be backed up the store still recovers and reports corrupt-backup-failed', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  const stateFile = writeRawState(dir, 'broken {')
  const store = createStore({
    profileDir: dir,
    now: clock,
    fs: spyFs({ renameSync: () => { const error = new Error('EPERM: rename denied'); error.code = 'EPERM'; throw error } }),
  })
  assert.deepEqual(store.history(), [])
  assert.equal(store.corruptBackup, null)
  const status = store.status()
  assert.equal(status.mode, 'disk')
  assert.equal(status.healthy, false)
  assert.equal(status.writable, true)
  assert.equal(status.degradedReason, 'corrupt-backup-failed')
  assert.equal(readFileSync(stateFile, 'utf8'), 'broken {', 'the original file stays in place when the backup fails')
  assert.ok(!JSON.stringify(status).includes(dir), 'status must never include the profile path')
})

test('a write failure keeps the change in memory, reports write-failed and heals on the next successful write', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  let failWrites = true
  const fs = spyFs({
    writeFileSync: (...args) => {
      if (failWrites) {
        const error = new Error('ENOSPC: no space left on device')
        error.code = 'ENOSPC'
        throw error
      }
      return writeFileSync(...args)
    },
  })
  const store = createStore({ profileDir: dir, now: clock, fs })
  const entry = store.recordNudge(nudge(clock, { signature: 'v2:failwrite' }))
  assert.equal(entry.outcome, 'filed')
  assert.equal(store.history().length, 1, 'the in-memory state still reflects the record')
  assert.equal(existsSync(path.join(dir, '.junpeng-jia', 'state.json')), false, 'nothing was persisted')
  let status = store.status()
  assert.equal(status.mode, 'disk')
  assert.equal(status.writable, false)
  assert.equal(status.healthy, false)
  assert.equal(status.degradedReason, 'write-failed')
  assert.ok(!JSON.stringify(status).includes(dir))

  failWrites = false
  store.recordNudge(nudge(clock, { signature: 'v2:second' }))
  status = store.status()
  assert.deepEqual(status, { mode: 'disk', writable: true, healthy: true })
  const onDisk = JSON.parse(readFileSync(path.join(dir, '.junpeng-jia', 'state.json'), 'utf8'))
  assert.equal(onDisk.nudges.length, 2)
  assert.ok(onDisk.signatures['owner/repo|dsh-fake|v2:second'])
  const files = readdirSync(path.join(dir, '.junpeng-jia'))
  assert.deepEqual(files, ['state.json'], 'no temporary files survive a successful write')
})

test('a write failure cleans up its temporary file and leaves the previous file intact', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  writeRawState(dir, { schema: 2, nudges: [], signatures: {}, reports: {} })
  let failWrites = false
  const fs = spyFs({
    writeFileSync: (...args) => {
      if (failWrites) {
        writeFileSync(...args)
        const error = new Error('EIO: i/o error')
        error.code = 'EIO'
        throw error
      }
      return writeFileSync(...args)
    },
  })
  const store = createStore({ profileDir: dir, now: clock, fs })
  failWrites = true
  store.recordNudge(nudge(clock, { signature: 'v2:x' }))
  assert.equal(store.status().degradedReason, 'write-failed')
  const files = readdirSync(path.join(dir, '.junpeng-jia'))
  assert.ok(files.every((name) => !name.includes('.tmp-')), `temporary file left behind: ${files.join(', ')}`)
  const onDisk = JSON.parse(readFileSync(path.join(dir, '.junpeng-jia', 'state.json'), 'utf8'))
  assert.equal(onDisk.nudges.length, 0, 'the previous state file is untouched')
  failWrites = false
  store.recordNudge(nudge(clock, { signature: 'v2:y' }))
  assert.equal(store.status().healthy, true)
  assert.equal(JSON.parse(readFileSync(path.join(dir, '.junpeng-jia', 'state.json'), 'utf8')).nudges.length, 2)
})

test('an ENOENT from writeFileSync is reported as state-dir-unavailable', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  const store = createStore({
    profileDir: dir,
    now: clock,
    fs: spyFs({
      writeFileSync: () => { const error = new Error('ENOENT: no such file or directory'); error.code = 'ENOENT'; throw error },
    }),
  })
  store.recordNudge(nudge(clock))
  assert.equal(store.status().degradedReason, 'state-dir-unavailable')
  assert.equal(store.status().writable, false)
})

test('a rename failure reports rename-failed, cleans the temp file and keeps the old state file', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  let failRename = false
  const fs = spyFs({
    renameSync: (...args) => {
      if (failRename) {
        const error = new Error('EPERM: operation not permitted')
        error.code = 'EPERM'
        throw error
      }
      return renameSync(...args)
    },
  })
  const store = createStore({ profileDir: dir, now: clock, fs })
  store.recordNudge(nudge(clock, { signature: 'v2:before-rename-fail' }))
  const before = readFileSync(path.join(dir, '.junpeng-jia', 'state.json'), 'utf8')

  failRename = true
  store.recordNudge(nudge(clock, { signature: 'v2:during-rename-fail' }))
  const status = store.status()
  assert.equal(status.mode, 'disk')
  assert.equal(status.writable, false)
  assert.equal(status.healthy, false)
  assert.equal(status.degradedReason, 'rename-failed')
  assert.ok(!JSON.stringify(status).includes(dir))
  const files = readdirSync(path.join(dir, '.junpeng-jia'))
  assert.ok(files.every((name) => !name.includes('.tmp-')), `temporary file left behind: ${files.join(', ')}`)
  assert.equal(readFileSync(path.join(dir, '.junpeng-jia', 'state.json'), 'utf8'), before, 'target file keeps the previous content')
  assert.equal(store.history().length, 2, 'in-memory state has both records')

  failRename = false
  store.recordNudge(nudge(clock, { signature: 'v2:after-rename-fail' }))
  assert.deepEqual(store.status(), { mode: 'disk', writable: true, healthy: true })
  const onDisk = JSON.parse(readFileSync(path.join(dir, '.junpeng-jia', 'state.json'), 'utf8'))
  assert.equal(onDisk.nudges.length, 3)
})

test('an unavailable state directory (mkdir fails) reports state-dir-unavailable without throwing', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  const messages = []
  const store = createStore({
    profileDir: dir,
    now: clock,
    log: (message) => messages.push(message),
    fs: spyFs({ mkdirSync: () => { const error = new Error('EACCES: permission denied, mkdir'); error.code = 'EACCES'; throw error } }),
  })
  const entry = store.recordNudge(nudge(clock, { signature: 'v2:mkdir-fail' }))
  assert.equal(entry.outcome, 'filed')
  const status = store.status()
  assert.deepEqual(status, { mode: 'disk', writable: false, healthy: false, degradedReason: 'state-dir-unavailable' })
  assert.ok(!JSON.stringify(status).includes(dir))
  assert.equal(store.history().length, 1, 'state is still usable in memory')
  assert.equal(store.dedupeFor('owner/repo', 'dsh-fake', 'v2:mkdir-fail', 30, clock()).duplicate, true)
  assert.ok(messages.length >= 1, 'the failure is logged')
  assert.ok(!existsSync(path.join(dir, '.junpeng-jia')))
})

test('a directory that exists as a file reports state-dir-unavailable rather than throwing', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  writeFileSync(path.join(dir, '.junpeng-jia'), 'i am a file, not a directory', 'utf8')
  const store = createStore({ profileDir: dir, now: clock })
  store.recordNudge(nudge(clock, { signature: 'v2:dir-is-file' }))
  const status = store.status()
  assert.equal(status.writable, false)
  assert.equal(status.healthy, false)
  assert.equal(status.degradedReason, 'state-dir-unavailable')
})

test('a read failure yields an empty state and reports read-failed until a write heals storage', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  writeRawState(dir, { schema: 2, nudges: [{ at: clock(), package: 'existing', repo: 'o/r', signature: 's', outcome: 'filed' }], signatures: {}, reports: {} })
  let failReads = true
  const fs = spyFs({
    readFileSync: (...args) => {
      if (failReads) { const error = new Error('EACCES: permission denied, open'); error.code = 'EACCES'; throw error }
      return readFileSync(...args)
    },
  })
  const store = createStore({ profileDir: dir, now: clock, fs })
  assert.deepEqual(store.history(), [])
  let status = store.status()
  assert.equal(status.mode, 'disk')
  assert.equal(status.writable, true)
  assert.equal(status.healthy, false)
  assert.equal(status.degradedReason, 'read-failed')
  assert.ok(!JSON.stringify(status).includes(dir))
  failReads = false
  store.recordNudge(nudge(clock, { signature: 'v2:heal' }))
  status = store.status()
  assert.deepEqual(status, { mode: 'disk', writable: true, healthy: true })
})

test('a missing state file is a normal first run, not a degradation', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  const store = createStore({ profileDir: dir, now: clock })
  assert.deepEqual(store.history(), [])
  assert.deepEqual(store.status(), { mode: 'disk', writable: true, healthy: true })
  assert.equal(existsSync(path.join(dir, '.junpeng-jia', 'state.json')), false)
})

test('log messages scrub absolute paths from underlying errors', (t) => {
  const clock = fixedClock()
  const dir = tempProfile(t)
  const messages = []
  const store = createStore({
    profileDir: dir,
    now: clock,
    log: (message) => messages.push(message),
    fs: spyFs({
      writeFileSync: () => {
        const error = new Error(`ENOSPC: no space left, open '${path.join(dir, '.junpeng-jia', 'state.json.tmp')}'`)
        error.code = 'ENOSPC'
        throw error
      },
    }),
  })
  store.recordNudge(nudge(clock))
  assert.ok(messages.some((message) => message.includes('state write failed')))
  for (const message of messages) {
    assert.ok(!message.includes(dir), `log leaked the profile path: ${message}`)
  }
})

test('state file never contains the absolute profile path even when hostile text is recorded', (t) => {
  const clock = fixedClock()
  const { store, stateFile, dir } = diskStore(t, { now: clock })
  store.recordNudge(nudge(clock, { outcome: 'failed', message: `failed inside ${path.join(dir, '.junpeng-jia', 'state.json')} and C:\\Users\\Jane Doe\\My Documents\\x.txt` }))
  store.cacheReport(reportFixture({ activation: { rows: [], error: `bad ${dir}` } }))
  const raw = readFileSync(stateFile, 'utf8')
  assert.ok(!raw.includes(dir), 'the absolute profile directory must not be persisted')
  assert.ok(!raw.includes('Jane Doe'))
  assert.ok(!raw.includes('C:\\Users'))
})

