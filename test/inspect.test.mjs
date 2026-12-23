import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  LAYER_IDS,
  computeGrade,
  dedupeSignature,
  extractInjectDeclaration,
  extractInjectSymbols,
  inspectBundle,
  inspectBundleSync,
  missingSymbols,
  readEntrySource,
  readManifest,
  resolvePeers,
  sideVerdict,
} from '../lib/host/inspect.js'
import { legacySignatureOf } from '../lib/host/signature.js'

const RT = '0.3.0-rc.2'

function manifest(extra = {}, omitEngines = false) {
  const base = {
    name: 'demo-plugin',
    version: '1.0.0',
    main: 'index.js',
    repository: { type: 'git', url: 'git+https://github.com/acme/demo-plugin.git' },
    engines: { dsh: '^0.3.0-rc.2' },
  }
  if (omitEngines) delete base.engines
  return { ...base, ...extra }
}

function input(overrides = {}) {
  const hasManifest = Object.prototype.hasOwnProperty.call(overrides, 'manifest')
  const m = hasManifest ? overrides.manifest : manifest()
  const { dir, ...rest } = overrides
  delete rest.manifest
  return {
    pkg: { name: m && m.name, version: m && m.version, manifest: m, ...(dir ? { dir } : {}) },
    runtime: { version: RT, source: 'env' },
    admission: { observed: true, enabled: true, rows: [{ rowId: 'main', moduleName: 'demo-plugin', fiberPhase: 'active', enabled: true }] },
    injectSymbols: ['tools'],
    hasService: (key) => key === 'tools',
    resolves: new Map(),
    repo: { owner: 'acme', repo: 'demo-plugin', via: 'manifest' },
    budgetMs: 5000,
    ...rest,
  }
}

function failingAdmission(m, range) {
  return {
    observed: true,
    enabled: true,
    rows: [],
    bundleError: {
      code: 'incompatible-version',
      incompatible: [{ name: m.name, version: m.version, runtimeVersion: RT, requirements: { 'engines.dsh': range } }],
    },
  }
}

function tmp(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'junpengjia-inspect-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

// ── pure grading table ──────────────────────────────────────────────────────

test('computeGrade: a confirmed issue category is red regardless of which side found it', () => {
  const confirmed = [{ id: 'runtime-failure', draftEligible: true, coverageComplete: true }]
  assert.equal(computeGrade({ status: 'pass' }, { status: 'fail' }, RT, confirmed), 'red')
  assert.equal(computeGrade({ status: 'fail' }, { status: 'pass' }, RT, confirmed), 'red')
  assert.equal(computeGrade({ status: 'pass' }, { status: 'pass' }, RT, confirmed), 'red')
  // No confirmed category: unclassified fail/warn remains yellow, never red.
  assert.equal(computeGrade({ status: 'fail' }, { status: 'fail' }, RT, []), 'yellow')
  assert.equal(computeGrade({ status: 'fail' }, { status: 'pass' }, RT), 'yellow')
  assert.equal(computeGrade({ status: 'pass' }, { status: 'fail' }, RT), 'yellow')
  assert.equal(computeGrade({ status: 'warn' }, { status: 'pass' }, RT), 'yellow')
  assert.equal(computeGrade({ status: 'unknown' }, { status: 'pass' }, RT), 'unknown')
  assert.equal(computeGrade({ status: 'pass' }, { status: 'unknown' }, RT), 'unknown')
  assert.equal(computeGrade(undefined, undefined, RT), 'green')
  assert.equal(computeGrade({ status: 'pass' }, { status: 'pass' }, 'not-a-version', confirmed), 'unknown')
  assert.equal(computeGrade({ status: 'pass' }, { status: 'pass' }, '0.3'), 'unknown')
  assert.equal(computeGrade({ status: 'fail' }, { status: 'fail' }, '   ', confirmed), 'unknown')
})

test('sideVerdict and LAYER_IDS keep their public shapes', () => {
  assert.deepEqual(sideVerdict('fail', ['a', 'b']), { status: 'fail', reasons: ['a', 'b'] })
  assert.deepEqual(sideVerdict(undefined, null), { status: 'pass', reasons: [] })
  assert.deepEqual(LAYER_IDS, ['manifest', 'resolution', 'symbols', 'activation'])
})

// ── inject scanner / helpers ────────────────────────────────────────────────

test('extractInjectDeclaration parses array declarations and ignores comments', () => {
  const src = "// export const inject = ['fake']\n/* export const inject = ['fake2'] */\nexport const inject = ['tools', \"slots\", 'tools']\n"
  assert.deepEqual(extractInjectDeclaration(src), { declared: true, required: ['tools', 'slots'], optional: [] })
  assert.deepEqual(extractInjectSymbols(src), ['tools', 'slots'])
})

test('extractInjectDeclaration parses object required/optional declarations', () => {
  const src = "export let inject = { optional: ['ui'], required: ['tools', 'settings'] }"
  assert.deepEqual(extractInjectDeclaration(src), { declared: true, required: ['tools', 'settings'], optional: ['ui'] })
})

test('extractInjectDeclaration returns not-declared for absent/unsupported forms', () => {
  for (const src of ['', 'export const other = 1', 'const inject = ["tools"]', 'export const inject = makeInject()']) {
    assert.deepEqual(extractInjectDeclaration(src), { declared: false, required: [], optional: [] })
    assert.equal(extractInjectSymbols(src), null)
  }
})

test('missingSymbols handles arrays, Sets and Maps', () => {
  assert.deepEqual(missingSymbols(['a', 'b', 'c'], ['a', 'c']), ['b'])
  assert.deepEqual(missingSymbols(['a', 'b'], new Set(['a'])), ['b'])
  assert.deepEqual(missingSymbols(['a', 'b'], new Map([['a', 1]])), ['b'])
  assert.deepEqual(missingSymbols(['a'], null), ['a'])
})

// ── green / yellow / red / unknown ──────────────────────────────────────────

test('a healthy observed bundle is green with no blockers other than not_red', () => {
  const r = inspectBundleSync(input())
  assert.equal(r.grade, 'green')
  assert.equal(r.verdictReason, 'clear')
  assert.equal(r.eligible, false)
  assert.deepEqual(r.blockers, ['not_red'])
  assert.equal(r.factorA.status, 'pass')
  assert.equal(r.factorB.status, 'pass')
  assert.equal(r.factorB.observed, true)
  assert.equal(r.coverage.complete, true)
  assert.equal(r.repo, 'acme/demo-plugin')
  assert.equal(r.repoVia, 'manifest')
  assert.deepEqual(r.requirements, {})
  assert.equal(r.schemaVersion, 3)
  assert.equal(r.autoEligible, false)
  assert.equal(r.issueCategory, null)
  assert.deepEqual(r.issueCategories, [])
  assert.ok(r.findings.every((f) => typeof f.id === 'string' && f.id && typeof f.causeKey === 'string'))
})

test('an unsatisfied engines.dsh with an observed refusal is a corroborated eligible red', () => {
  const m = manifest({ engines: { dsh: '>=0.2.0-rc.1 <0.3.0-0' } })
  const r = inspectBundleSync(input({ manifest: m, admission: failingAdmission(m, '>=0.2.0-rc.1 <0.3.0-0') }))
  assert.equal(r.grade, 'red')
  assert.equal(r.verdictReason, 'admission-incompatible')
  assert.equal(r.issueCategory, 'admission-incompatible')
  assert.equal(r.autoEligible, true)
  assert.equal(r.issueCategories[0].policyConfirmed, true)
  assert.equal(r.eligible, true)
  assert.deepEqual(r.blockers, [])
  assert.equal(r.factorA.status, 'fail')
  assert.equal(r.factorB.status, 'fail')
  assert.equal(r.requirements['engines.dsh'], '>=0.2.0-rc.1 <0.3.0-0')
  const cause = r.causes.find((c) => c.key === 'engines.dsh:>=0.2.0-rc.1 <0.3.0-0')
  assert.ok(cause)
  assert.equal(cause.corroborated, true)
  assert.equal(cause.sideA, true)
  assert.equal(cause.sideB, true)
  assert.equal(r.primaryCause.key, cause.key)
  assert.equal(cause.evidence.length, 2)
  assert.deepEqual(cause.evidence.map((e) => e.side).sort(), ['A', 'B'])
})

test('the same refusal without a repository is red but not eligible', () => {
  const m = manifest({ engines: { dsh: '^0.2.0' } })
  const r = inspectBundleSync(input({ manifest: m, admission: failingAdmission(m, '^0.2.0'), repo: null }))
  assert.equal(r.grade, 'red')
  assert.equal(r.eligible, false)
  assert.deepEqual(r.blockers, ['repo_missing'])
  assert.ok(r.findings.some((f) => f.code === 'repo.missing'))
})

test('runtime override blocks eligibility even for a corroborated red', () => {
  const m = manifest({ engines: { dsh: '^0.2.0' } })
  const r = inspectBundleSync(input({ manifest: m, admission: failingAdmission(m, '^0.2.0'), runtime: { version: RT, source: 'config' } }))
  assert.equal(r.grade, 'red')
  assert.equal(r.runtimeOverrideActive, true)
  assert.equal(r.eligible, false)
  assert.deepEqual(r.blockers, ['runtime_override'])
})

test('static manifest failure without a DSH refusal is a draft-only admission category', () => {
  const m = manifest({ engines: { dsh: '^0.2.0' } })
  const r = inspectBundleSync(input({ manifest: m, admission: { observed: true, enabled: true, rows: [{ rowId: 'main', moduleName: 'demo-plugin', fiberPhase: 'active', enabled: true }] } }))
  assert.equal(r.grade, 'red')
  assert.equal(r.verdictReason, 'admission-incompatible')
  assert.equal(r.issueCategory, 'admission-incompatible')
  assert.equal(r.eligible, true)
  assert.equal(r.autoEligible, false)
  assert.equal(r.issueCategories[0].policyConfirmed, false)
  assert.equal(r.issueCategories[0].confidence, 'static')
  assert.deepEqual(r.factorB.status, 'pass')
  assert.deepEqual(r.blockers, [])
  assert.equal(r.causes.some((c) => c.corroborated), false)
})

test('unobserved/disabled runtime is unknown (not pass, not fail)', () => {
  const r = inspectBundleSync(input({ admission: { observed: false, enabled: false, rows: [] } }))
  assert.equal(r.grade, 'unknown')
  assert.equal(r.verdictReason, 'unobserved')
  assert.equal(r.factorA.status, 'pass')
  assert.equal(r.factorB.status, 'unknown')
  assert.equal(r.factorB.observed, false)
  assert.equal(r.coverage.complete, true)
  assert.deepEqual(r.blockers, ['not_red', 'unobserved_runtime'])
  assert.ok(r.findings.some((f) => f.code === 'dsh.unobserved' && f.severity === 'info'))
})

test('a disabled bundle with a static manifest failure is still a draft-only admission category', () => {
  const m = manifest({ engines: { dsh: '^0.2.0' } })
  const r = inspectBundleSync(input({ manifest: m, admission: { observed: false, enabled: false, rows: [] } }))
  assert.equal(r.grade, 'red')
  assert.equal(r.verdictReason, 'admission-incompatible')
  assert.equal(r.factorB.status, 'unknown')
  assert.equal(r.eligible, true)
  assert.equal(r.autoEligible, false)
  assert.deepEqual(r.blockers, [])
})

test('observed row failure without any plugin-side failure is a confirmed runtime-failure category', () => {
  const r = inspectBundleSync(input({ admission: { observed: true, enabled: true, rows: [{ rowId: 'main', moduleName: 'demo-plugin', fiberPhase: 'failed', enabled: true }] } }))
  assert.equal(r.grade, 'red')
  assert.equal(r.verdictReason, 'runtime-failure')
  assert.equal(r.issueCategory, 'runtime-failure')
  assert.equal(r.eligible, true)
  assert.equal(r.autoEligible, true)
  assert.deepEqual(r.blockers, [])
  assert.equal(r.factorA.status, 'pass')
  assert.equal(r.factorB.status, 'fail')
  assert.ok(r.findings.some((f) => f.code === 'activation.row-failed' && f.observed === true))
  const cause = r.causes.find((c) => c.key === 'activation:row:main')
  assert.ok(cause)
  assert.equal(cause.corroborated, false)
  assert.equal(r.issueCategories[0].runtimeObserved, true)
})

test('a static packaging defect is a confirmed draft-only packaging category', () => {
  const m = manifest({ dsh: { client: { platform: 'node' } }, exports: { './client': './client.js' } })
  const r = inspectBundleSync(input({ manifest: m }))
  assert.equal(r.grade, 'red')
  assert.equal(r.verdictReason, 'packaging-defect')
  assert.equal(r.issueCategory, 'packaging-defect')
  assert.equal(r.eligible, true)
  assert.equal(r.autoEligible, false)
  assert.equal(r.issueCategories[0].confidence, 'static')
  assert.equal(r.factorA.status, 'fail')
  assert.equal(r.factorB.status, 'pass')
})

test('a management bundle.error without any static failure is a confirmed runtime-failure category', () => {
  const r = inspectBundleSync(input({
    admission: { observed: true, enabled: true, rows: [], bundleError: { code: 'operation-error', diagnostic: 'activation threw' } },
  }))
  assert.equal(r.grade, 'red')
  assert.equal(r.verdictReason, 'runtime-failure')
  assert.equal(r.issueCategory, 'runtime-failure')
  assert.equal(r.eligible, true)
  assert.equal(r.autoEligible, true)
  assert.equal(r.factorA.status, 'pass')
  assert.equal(r.factorB.status, 'fail')
})

test('a missing service and failed loader rows stay separate causes and independent issue categories', () => {
  const r = inspectBundleSync(input({
    injectSymbols: ['tools', 'missingService'],
    hasService: (key) => key === 'tools',
    admission: { observed: true, enabled: true, rows: [
      { rowId: 'main', moduleName: 'demo-plugin', fiberPhase: 'failed', enabled: true },
      { rowId: 'second', moduleName: 'demo-plugin', fiberPhase: 'failed', enabled: true },
    ] },
  }))
  assert.equal(r.grade, 'red')
  assert.equal(r.verdictReason, 'multiple-issues')
  assert.equal(r.eligible, true)
  assert.equal(r.autoEligible, true)
  assert.deepEqual(r.blockers, [])
  assert.deepEqual(r.issueCategories.map((c) => c.id).sort(), ['api-defect', 'runtime-failure'])
  assert.equal(r.issueCategory, 'runtime-failure')
  const api = r.causes.find((c) => c.key === 'runtime-api:service:missingService')
  assert.ok(api)
  assert.equal(api.corroborated, false)
  assert.equal(api.evidence.length, 1)
  assert.equal(r.causes.filter((c) => c.severity === 'fail' && c.corroborated).length, 0)
  assert.equal(r.causes.filter((c) => c.key.startsWith('activation:row:')).length, 2)
})

test('warnings alone produce yellow and never red', () => {
  const r = inspectBundleSync(input({ admission: { observed: true, enabled: true, rows: [{ rowId: 'main', moduleName: 'demo-plugin', fiberPhase: 'active', enabled: true }], readOnlyReason: 'unaddressable' } }))
  assert.equal(r.grade, 'yellow')
  assert.equal(r.verdictReason, 'warnings')
  assert.equal(r.factorB.status, 'warn')
  assert.equal(r.eligible, false)
  assert.ok(r.findings.some((f) => f.code === 'activation.unaddressable' && f.severity === 'warn'))
})

test('an active exemption is a warning and blocks eligibility', () => {
  const m = manifest({ engines: { dsh: '^0.4.0' } })
  const r = inspectBundleSync(input({
    manifest: m,
    admission: {
      observed: true, enabled: true, rows: [{ rowId: 'main', moduleName: 'demo-plugin', fiberPhase: 'active', enabled: true }],
      exempted: { 'demo-plugin@1.0.0': [RT] },
    },
  }))
  assert.equal(r.factorA.status, 'fail')
  assert.equal(r.factorB.status, 'warn')
  assert.equal(r.grade, 'red')
  assert.equal(r.verdictReason, 'admission-incompatible')
  assert.equal(r.eligible, false)
  assert.ok(r.blockers.includes('exempted'))
  assert.ok(r.findings.some((f) => f.code === 'dsh.exempted' && f.severity === 'warn'))
})

test('unknown runtime version yields grade unknown with runtime-unknown reason', () => {
  const r = inspectBundleSync(input({ runtime: { version: '', source: 'unknown' } }))
  assert.equal(r.grade, 'unknown')
  assert.equal(r.verdictReason, 'runtime-unknown')
  assert.equal(r.eligible, false)
  assert.ok(r.findings.some((f) => f.code === 'dsh.runtime-unknown' && f.severity === 'info'))
})

test('a non-empty but invalid runtime string is also unknown, never green', () => {
  const r = inspectBundleSync(input({ runtime: { version: 'not-a-version', source: 'resolve' } }))
  assert.equal(r.grade, 'unknown')
  assert.equal(r.verdictReason, 'runtime-unknown')
  assert.equal(r.eligible, false)
  assert.notEqual(r.grade, 'green')
  assert.ok(r.findings.some((f) => f.code === 'dsh.runtime-unknown' && f.severity === 'info'))
})

// ── admission-aware manifest behaviour ─────────────────────────────────────

test('with engines.dsh present, peer mismatches stay informational and the bundle remains green', () => {
  const m = manifest({ engines: { dsh: '^0.3.0-rc.2' }, peerDependencies: { '@deepseek-ai/dsh-web': '^0.1.0', react: '^18.0.0' } })
  const r = inspectBundleSync(input({ manifest: m, resolves: new Map([['@deepseek-ai/dsh-web', { version: '0.3.0-rc.2', source: 'installation' }], ['react', { version: '19.0.0', source: 'profile' }]]) }))
  assert.equal(r.grade, 'green')
  assert.equal(r.factorA.status, 'pass')
  const peerFindings = r.findings.filter((f) => f.code === 'manifest.peer-unsatisfied')
  assert.ok(peerFindings.length >= 2)
  assert.ok(peerFindings.every((f) => f.severity === 'info' && f.admissionInput === false))
})

test('peers-only manifests are admitted by workspace: shorthands and refused by other workspace ranges', () => {
  const m = manifest({ peerDependencies: { '@deepseek-ai/dsh-web': 'workspace:*' } }, true)
  const ok = inspectBundleSync(input({ manifest: m, resolves: new Map([['@deepseek-ai/dsh-web', { version: RT, source: 'installation' }]]) }))
  assert.equal(ok.grade, 'green')

  const badManifest = manifest({ peerDependencies: { '@deepseek-ai/dsh-web': 'workspace:>=0.4.0' } }, true)
  const bad = inspectBundleSync(input({
    manifest: badManifest,
    resolves: new Map([['@deepseek-ai/dsh-web', { version: RT, source: 'installation' }]]),
    admission: failingAdmission(badManifest, 'workspace:>=0.4.0'),
  }))
  assert.equal(bad.grade, 'red')
  const cause = bad.causes.find((c) => c.key === 'peer:@deepseek-ai/dsh-web:workspace:>=0.4.0')
  assert.ok(cause)
  assert.equal(cause.corroborated, true)
})

test('a peers-only unsatisfied range produces corroborated red when DSH refused it', () => {
  const m = manifest({ peerDependencies: { '@deepseek-ai/dsh-web': '^0.2.0' } }, true)
  const admission = {
    observed: true, enabled: true, rows: [],
    bundleError: { code: 'incompatible-version', incompatible: [{ name: m.name, version: m.version, runtimeVersion: RT, requirements: { '@deepseek-ai/dsh-web': '^0.2.0' } }] },
  }
  const r = inspectBundleSync(input({ manifest: m, resolves: new Map([['@deepseek-ai/dsh-web', { version: RT, source: 'installation' }]]), admission }))
  assert.equal(r.grade, 'red')
  assert.equal(r.eligible, true)
  assert.ok(r.causes.some((c) => c.key === 'peer:@deepseek-ai/dsh-web:^0.2.0' && c.corroborated))
})

test('malformed engines / engines.dsh / peers are fatal manifest findings', () => {
  for (const m of [
    manifest({ engines: 'bad' }),
    manifest({ engines: [] }),
    manifest({ engines: { dsh: 42 } }),
    manifest({ engines: { dsh: '' } }),
    manifest({ peerDependencies: 'bad' }, true),
    manifest({ peerDependencies: { react: 42 } }, true),
  ]) {
    const r = inspectBundleSync(input({ manifest: m }))
    assert.equal(r.factorA.status, 'fail', JSON.stringify(m.engines || m.peerDependencies))
    assert.equal(r.grade, 'red')
    assert.ok(r.issueCategories.length > 0)
    assert.equal(r.autoEligible, false)
    assert.ok(r.findings.some((f) => f.severity === 'fail' && f.admissionInput === true))
  }
})

test('a bundle with no engines and no DSH peers is unconstrained by version', () => {
  const m = manifest({}, true)
  const r = inspectBundleSync(input({ manifest: m }))
  assert.equal(r.grade, 'green')
  assert.ok(r.findings.some((f) => f.code === 'manifest.engines-missing' && f.severity === 'info'))
})

// ── management errors / conditioning ───────────────────────────────────────

test('a general bundle error stays unlinked from an unrelated packaging failure but diagnostics are redacted', () => {
  const m = manifest({ dsh: { bundle: { patch: '' } } })
  const r = inspectBundleSync(input({
    manifest: m,
    admission: { observed: true, enabled: true, rows: [], bundleError: { code: 'operation-error', diagnostic: 'failed to read C:\\Users\\Secret User\\profile\\bad.yml' } },
  }))
  assert.equal(r.grade, 'red')
  assert.equal(r.eligible, true)
  assert.equal(r.autoEligible, true)
  assert.equal(r.verdictReason, 'multiple-issues')
  assert.deepEqual(r.blockers, [])
  assert.deepEqual(r.issueCategories.map((c) => c.id).sort(), ['packaging-defect', 'runtime-failure'])
  assert.ok(r.findings.some((f) => f.code === 'activation.bundle-error' && f.causeKey === 'activation:bundle:operation-error'))
  assert.equal(r.causes.some((c) => c.key === 'packaging:bundle-patch' && c.corroborated), false)
  assert.equal(JSON.stringify(r).includes('Secret User'), false)
  assert.equal(JSON.stringify(r).includes('C:\\Users'), false)
})

test('a general bundle error and an unrelated admission failure form independent report categories', () => {
  const m = manifest({ engines: { dsh: '^0.2.0' } })
  const r = inspectBundleSync(input({
    manifest: m,
    admission: { observed: true, enabled: true, rows: [], bundleError: { code: 'operation-error', diagnostic: 'boom' } },
  }))
  assert.equal(r.grade, 'red')
  assert.equal(r.verdictReason, 'multiple-issues')
  assert.equal(r.eligible, true)
  assert.equal(r.autoEligible, true)
  assert.deepEqual(r.blockers, [])
  assert.deepEqual(r.issueCategories.map((c) => c.id).sort(), ['admission-incompatible', 'runtime-failure'])
  assert.ok(r.findings.some((f) => f.code === 'activation.bundle-error' && f.observed === true))
})

test('unsupported-platform links the packaging:bundle-platform cause', () => {
  const other = process.platform === 'aix' ? 'sunos' : 'aix'
  const m = manifest({ dsh: { bundle: { platforms: [other] } } })
  const r = inspectBundleSync(input({
    manifest: m,
    admission: { observed: true, enabled: true, rows: [], bundleError: { code: 'unsupported-platform', platforms: [other] } },
  }))
  assert.equal(r.factorA.status, 'fail')
  assert.ok(r.causes.some((c) => c.key === 'packaging:bundle-platform' && c.corroborated))
  assert.equal(r.grade, 'red')
  assert.equal(r.eligible, true)
})

test('legacy admission.denied without bundleError still produces observed refusal evidence', () => {
  const m = manifest({ engines: { dsh: '^0.2.0' } })
  const r = inspectBundleSync(input({ manifest: m, admission: { observed: true, enabled: true, rows: [], denied: true } }))
  assert.equal(r.grade, 'red')
  assert.equal(r.eligible, true)
  assert.ok(r.findings.some((f) => f.code === 'dsh.denied' && f.observed === true))
})

// ── manifest packaging / client details ─────────────────────────────────────

test('dsh.bundle.patch accepts a single existing file or an ordered array and rejects missing/escaping files', (t) => {
  const dir = tmp(t)
  writeFileSync(path.join(dir, 'index.js'), "export const inject = ['tools']\n")
  writeFileSync(path.join(dir, 'a.yml'), '- insert: []\n')
  writeFileSync(path.join(dir, 'b.yml'), '- insert: []\n')
  const run = (patch) => inspectBundleSync(input({
    manifest: manifest({ dsh: { bundle: { patch } } }),
    dir,
    injectSymbols: ['tools'],
  }))
  assert.equal(run('a.yml').factorA.status, 'pass')
  assert.equal(run(['a.yml', 'b.yml']).factorA.status, 'pass')
  for (const patch of ['', 'missing.yml', ['a.yml', 'missing.yml'], '../outside.yml', ['a.yml', ''], []]) {
    const r = run(patch)
    assert.ok(r.findings.some((f) => f.code === 'manifest.bundle-patch-missing' && f.severity === 'fail'), JSON.stringify(patch))
  }
})

test('dsh.bundle.platforms validates the list and the current host', () => {
  const good = inspectBundleSync(input({ manifest: manifest({ dsh: { bundle: { patch: 'cordis.patch.yml', platforms: [process.platform] } } }) }))
  assert.equal(good.factorA.status, 'pass')
  for (const platforms of [[], ['not-a-platform'], 'win32', [42]]) {
    const r = inspectBundleSync(input({ manifest: manifest({ dsh: { bundle: { patch: 'cordis.patch.yml', platforms } } }) }))
    assert.ok(r.findings.some((f) => f.code === 'manifest.bundle-platform' && f.severity === 'fail'), JSON.stringify(platforms))
  }
  const other = process.platform === 'aix' ? 'sunos' : 'aix'
  const unsupported = inspectBundleSync(input({ manifest: manifest({ dsh: { bundle: { patch: 'cordis.patch.yml', platforms: [other] } } }) }))
  assert.ok(unsupported.findings.some((f) => f.code === 'manifest.bundle-platform' && f.severity === 'fail'))
})

test('dsh.client wiring validates platform, inject, external and the ./client export', () => {
  const withClient = (client, exports = { '.': './index.js', './client': './client.js' }) =>
    manifest({ dsh: { client }, exports })

  assert.equal(inspectBundleSync(input({ manifest: withClient({ platform: 'web', inject: ['@deepseek-ai/dsh-client-locale'] }) })).factorA.status, 'pass')

  const cases = [
    [{ platform: 'node' }, undefined, 'manifest.client-platform'],
    [{ platform: '' }, undefined, 'manifest.client-platform'],
    [{ platform: 'web', inject: 'bad' }, undefined, 'manifest.client-inject-missing'],
    [{ platform: 'web', external: 'bad' }, undefined, 'manifest.client-external-invalid'],
    [{ platform: 'web' }, { '.': './index.js' }, 'manifest.client-export-missing'],
    [{ platform: 'web', immediately: 'yes' }, undefined, 'manifest.malformed'],
  ]
  for (const [client, exports, code] of cases) {
    const r = inspectBundleSync(input({ manifest: withClient(client, exports) }))
    assert.ok(r.findings.some((f) => f.code === code && f.severity === 'fail'), code)
  }
  const nonObject = inspectBundleSync(input({ manifest: manifest({ dsh: { client: 'yes' } }) }))
  assert.ok(nonObject.findings.some((f) => f.code === 'manifest.malformed' && f.severity === 'fail'))
})

test('a missing or invalid package.json produces manifest.unreadable', (t) => {
  for (const m of [null, undefined]) {
    const r = inspectBundleSync(input({ manifest: m, injectSymbols: null }))
    assert.equal(r.factorA.status, 'fail')
    assert.ok(r.findings.some((f) => f.code === 'manifest.unreadable' && f.severity === 'fail'))
  }
  const dir = tmp(t)
  writeFileSync(path.join(dir, 'package.json'), '{ not json')
  assert.equal(readManifest(dir), null)
  assert.equal(readManifest(path.join(dir, 'missing')), null)
})

// ── symbols: inject / external / entry ──────────────────────────────────────

test('optional inject services that are absent are notes, not failures', () => {
  const r = inspectBundleSync(input({
    injectSymbols: ['tools'],
    injectOptional: ['optionalUi'],
    hasService: (key) => key === 'tools',
  }))
  assert.equal(r.factorA.status, 'pass')
  assert.equal(r.grade, 'green')
  const symbols = r.layers.find((l) => l.id === 'symbols')
  assert.match(symbols.note || '', /optional services absent: optionalUi/)
})

test('a required inject service probe with no service table is unavailable, not a silent green', () => {
  const r = inspectBundleSync(input({ injectSymbols: ['missingService'], hasService: undefined, serviceKeys: undefined }))
  assert.equal(r.grade, 'unknown')
  assert.equal(r.verdictReason, 'incomplete-coverage')
  assert.equal(r.factorA.status, 'unknown')
  assert.equal(r.coverage.complete, false)
  assert.equal(r.layers.find((l) => l.id === 'symbols').probe, 'unavailable')
  assert.equal(r.eligible, false)
  assert.ok(r.blockers.includes('evidence_incomplete'))
})

test('disabled bundles ignore stale failed Loader rows, but a current bundle error is still observed evidence', () => {
  const rows = [{ rowId: 'main', moduleName: 'demo-plugin', fiberPhase: 'failed', enabled: false }]
  const staleRow = inspectBundleSync(input({ admission: { observed: false, enabled: false, rows } }))
  assert.equal(staleRow.grade, 'unknown')
  assert.equal(staleRow.verdictReason, 'unobserved')
  assert.equal(staleRow.factorB.status, 'unknown')
  assert.equal(staleRow.factorB.observed, false)
  assert.equal(staleRow.findings.some((f) => f.code === 'activation.row-failed'), false)

  const m = manifest({ engines: { dsh: '^0.2.0' } })
  // DSH 0.3 lists an installed-but-unselected incompatible bundle with
  // `enabled:false` AND a fresh `error.code='incompatible-version'`. That
  // refusal is observed runtime evidence and must corroborate Factor A.
  const refusal = inspectBundleSync(input({
    manifest: m,
    admission: {
      observed: false, enabled: false, rows: [],
      bundleError: { code: 'incompatible-version', incompatible: [{ name: m.name, version: m.version, runtimeVersion: RT, requirements: { 'engines.dsh': '^0.2.0' } }] },
    },
  }))
  assert.equal(refusal.grade, 'red')
  assert.equal(refusal.verdictReason, 'admission-incompatible')
  assert.equal(refusal.factorB.status, 'fail')
  assert.equal(refusal.factorB.observed, true)
  assert.equal(refusal.activity, undefined)
  assert.equal(refusal.activation.observed, true)
  assert.equal(refusal.activation.enabled, false)
  assert.equal(refusal.activation.error, 'incompatible-version')
  assert.equal(refusal.eligible, true)
  assert.deepEqual(refusal.blockers, [])
  assert.ok(refusal.findings.some((f) => f.code === 'dsh.denied' && f.observed === true))
  assert.ok(refusal.causes.some((c) => c.key === `engines.dsh:^0.2.0` && c.corroborated))
})

test('required inject services are checked through hasService or serviceKeys', () => {
  const viaFn = inspectBundleSync(input({ injectSymbols: ['tools', 'nope'], hasService: (key) => key === 'tools' }))
  assert.ok(viaFn.findings.some((f) => f.code === 'symbols.inject-unknown' && f.severity === 'fail'))
  const viaKeys = inspectBundleSync(input({ injectSymbols: ['tools', 'nope'], hasService: undefined, serviceKeys: new Set(['tools']) }))
  assert.ok(viaKeys.findings.some((f) => f.code === 'symbols.inject-unknown' && f.severity === 'fail'))
  const noProbe = inspectBundleSync(input({ injectSymbols: ['tools', 'nope'], hasService: undefined, serviceKeys: undefined }))
  assert.equal(noProbe.findings.some((f) => f.code === 'symbols.inject-unknown'), false)
})

test('an unreadable entry does not veto an otherwise proven admission refusal', () => {
  const m = manifest({ engines: { dsh: '^0.2.0' } })
  const admission = failingAdmission(m, '^0.2.0')
  const r = inspectBundleSync(input({
    manifest: m,
    admission,
    entryUnreadable: true,
  }))
  assert.equal(r.grade, 'red')
  assert.equal(r.verdictReason, 'admission-incompatible')
  assert.equal(r.factorB.status, 'fail')
  assert.equal(r.coverage.complete, false)
  assert.equal(r.layers.find((l) => l.id === 'symbols').probe, 'unavailable')
  assert.equal(r.eligible, true)
  assert.equal(r.blockers.includes('evidence_incomplete'), false)
})

test('absence of a static inject declaration is informational, not a failure', () => {
  const r = inspectBundleSync(input({ injectSymbols: null }))
  assert.equal(r.grade, 'green')
  assert.ok(r.findings.some((f) => f.code === 'symbols.inject-missing' && f.severity === 'info'))
})

test('an unreadable entry marks the symbols probe unavailable and prevents a false green', () => {
  const r = inspectBundleSync(input({ injectSymbols: null, entryUnreadable: true }))
  assert.equal(r.grade, 'unknown')
  assert.equal(r.verdictReason, 'incomplete-coverage')
  assert.equal(r.coverage.complete, false)
  assert.equal(r.factorA.status, 'unknown')
  assert.equal(r.layers.find((l) => l.id === 'symbols').probe, 'unavailable')
  assert.ok(r.findings.some((f) => f.code === 'manifest.entry-unreadable' && f.severity === 'info'))
  assert.ok(r.blockers.includes('evidence_incomplete'))
})

test('client external modules accept direct graph ids, /client aliases and baseline modules', () => {
  const m = manifest({ dsh: { client: { platform: 'web', external: ['@deepseek-ai/dsh-client-ui-primitives/client', 'react', '@deepseek-ai/missing-module'] } }, exports: { '.': './index.js', './client': './client.js' } })
  const r = inspectBundleSync(input({
    manifest: m,
    clientGraph: ['@deepseek-ai/dsh-client-ui-primitives', 'react'],
  }))
  const missing = r.findings.filter((f) => f.code === 'symbols.client-external-missing')
  assert.equal(missing.length, 1)
  assert.match(missing[0].actual, /@deepseek-ai\/missing-module/)
  assert.equal(missing[0].admissionInput, true)
  assert.equal(r.factorA.status, 'fail')
  assert.equal(r.grade, 'red')
  assert.equal(r.verdictReason, 'api-defect')
  assert.equal(r.eligible, true)
  assert.equal(r.autoEligible, false)
})

test('missing client graph leaves the symbols probe unavailable instead of fabricating a pass', () => {
  const m = manifest({ dsh: { client: { platform: 'web', external: ['react'] } }, exports: { '.': 'index.js', './client': 'client.js' } })
  const r = inspectBundleSync(input({ manifest: m, clientGraph: undefined }))
  assert.equal(r.grade, 'unknown')
  assert.equal(r.verdictReason, 'incomplete-coverage')
  assert.equal(r.factorA.status, 'unknown')
  assert.equal(r.layers.find((l) => l.id === 'symbols').probe, 'unavailable')
  assert.equal(r.coverage.complete, false)
  assert.equal(r.eligible, false)
  assert.ok(r.blockers.includes('evidence_incomplete'))
  assert.match(r.layers.find((l) => l.id === 'symbols').note || '', /client module graph unavailable/)
})

test('readEntrySource reads main/exports/fallbacks and refuses traversal or huge files', (t) => {
  const dir = tmp(t)
  const parent = tmp(t)
  const pkgDir = path.join(parent, 'pkg')
  mkdirSync(pkgDir)
  const outside = path.join(parent, 'outside.js')
  writeFileSync(outside, "export const inject = ['evil']\n")
  writeFileSync(path.join(dir, 'index.js'), "export const inject = ['tools']\n")
  assert.match(readEntrySource(dir, { main: 'index.js' }), /inject/)
  assert.match(readEntrySource(dir, { exports: { '.': './index.js' } }), /inject/)
  // A package whose main escapes and has no in-package fallback reads nothing.
  assert.equal(readEntrySource(pkgDir, { main: '../outside.js' }), '', 'path traversal is refused')
  assert.equal(readEntrySource(pkgDir, { main: path.join(outside) }), '')
  rmSync(path.join(dir, 'index.js'))
  assert.equal(readEntrySource(dir, { main: 'index.js' }), '')
  assert.equal(readEntrySource('', { main: 'index.js' }), '')
})

// ── coverage, budget, resolution, async gathering ───────────────────────────

test('a tiny inspection budget skips remaining layers and never produces green', () => {
  const r = inspectBundleSync(input({ budgetMs: 0.000001 }))
  assert.equal(r.grade, 'unknown')
  assert.equal(r.verdictReason, 'incomplete-coverage')
  assert.equal(r.coverage.complete, false)
  assert.ok(r.layers.some((l) => l.probe === 'skipped'))
  assert.ok(r.findings.some((f) => f.code === 'probe.timeout' && f.severity === 'info'))
  assert.ok(r.blockers.includes('evidence_incomplete'))
  assert.equal(r.eligible, false)
})

test('peers without a resolution map leave the resolution probe unavailable and A unknown', () => {
  const m = manifest({ peerDependencies: { '@deepseek-ai/dsh-web': '^0.3.0-rc.2' } }, true)
  const r = inspectBundleSync(input({ manifest: m, resolves: null, admission: { observed: true, enabled: true, rows: [{ rowId: 'main', moduleName: 'demo-plugin', fiberPhase: 'active', enabled: true }] } }))
  const layer = r.layers.find((l) => l.id === 'resolution')
  assert.equal(layer.probe, 'unavailable')
  assert.equal(r.factorA.status, 'unknown')
  assert.equal(r.grade, 'unknown')
  assert.equal(r.verdictReason, 'incomplete-coverage')
})

test('resolution findings are advisory and never fail a green bundle', () => {
  const m = manifest({ peerDependencies: { '@deepseek-ai/dsh-web': '^0.2.0', 'some-peer': '^1.0.0' } })
  const r = inspectBundleSync(input({
    manifest: m,
    resolves: new Map([
      ['@deepseek-ai/dsh-web', { version: '0.3.0-rc.2', source: 'installation' }],
      ['some-peer', { version: '2.0.0', source: 'profile' }],
    ]),
  }))
  assert.equal(r.grade, 'green')
  const layer = r.layers.find((l) => l.id === 'resolution')
  assert.equal(layer.status, 'pass')
  assert.ok(layer.findings.length >= 2)
  assert.ok(layer.findings.every((f) => f.severity === 'info' && f.admissionInput === false))
})

test('missing peers in the resolved map are informational only', () => {
  const m = manifest({ peerDependencies: { '@deepseek-ai/dsh-web': '^0.3.0-rc.2' } }, true)
  const r = inspectBundleSync(input({ manifest: m, resolves: new Map([['@deepseek-ai/dsh-web', { version: '', source: 'unknown' }]]) }))
  assert.equal(r.factorA.status, 'pass')
  assert.equal(r.grade, 'green')
  assert.ok(r.findings.some((f) => f.code === 'manifest.peer-missing' && f.severity === 'info'))
})

test('resolvePeers uses resolveInstalledVersion and reports versions per peer', (t) => {
  const dir = tmp(t)
  const pkgDir = path.join(dir, 'node_modules', '@deepseek-ai', 'dsh-web')
  mkdirSync(pkgDir, { recursive: true })
  writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-web', version: '0.3.0-rc.2' }))
  const map = resolvePeers(manifest({ peerDependencies: { '@deepseek-ai/dsh-web': '^0.3.0-rc.2' } }), { profileDir: dir, env: {}, resourceDirs: [] })
  assert.equal(map.get('@deepseek-ai/dsh-web').version, '0.3.0-rc.2')
  assert.equal(map.get('@deepseek-ai/dsh-web').source, 'profile')
  assert.equal(resolvePeers(null).size, 0)
})

test('inspectBundle gathers manifest, entry, runtime and loaders asynchronously', async (t) => {
  const dir = tmp(t)
  const m = manifest({ engines: { dsh: '^0.3.0-rc.2' }, dsh: { client: { platform: 'web' } }, exports: { '.': './index.js', './client': './client.js' } })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(m))
  writeFileSync(path.join(dir, 'index.js'), "export const inject = { required: ['tools'], optional: ['ui'] }\n// nothing else\n")
  const report = await inspectBundle({
    pkg: { name: 'demo-plugin', version: '1.0.0', dir },
    runtime: { version: RT, source: 'env' },
    profileDir: dir,
    budgetMs: 5000,
    loaders: {
      admission: async () => ({ observed: true, enabled: true, rows: [{ rowId: 'main', moduleName: 'demo-plugin', fiberPhase: 'active', enabled: true }] }),
      clientGraph: async () => ['react'],
      hasService: (key) => key === 'tools',
      repo: async () => ({ owner: 'from-loader', repo: 'repo', via: 'source' }),
    },
  })
  assert.equal(report.grade, 'green')
  assert.equal(report.repo, 'from-loader/repo')
  assert.equal(report.repoVia, 'source')
  assert.equal(report.eligible, false)
  assert.ok(report.findings.every((f) => typeof f.id === 'string'))
})

test('inspectBundle tolerates failing or absent loaders without throwing', async () => {
  const report = await inspectBundle({
    pkg: { name: 'demo-plugin', version: '1.0.0', manifest: manifest() },
    runtime: { version: RT, source: 'env' },
    admission: undefined,
    budgetMs: 5000,
    loaders: {
      admission: async () => { throw new Error('manager down') },
      repo: async () => { throw new Error('no repo') },
    },
  })
  assert.equal(report.grade, 'unknown')
  assert.equal(report.factorB.status, 'unknown')
  assert.equal(report.repo, null)
})

test('inspectBundle sync fallback reads peers and respects explicit injectSymbols', async () => {
  const report = await inspectBundle({
    pkg: { name: 'demo-plugin', version: '1.0.0', manifest: manifest({ peerDependencies: { '@deepseek-ai/dsh-web': '^0.3.0-rc.2' } }) },
    runtime: { version: RT, source: 'env' },
    admission: { observed: true, enabled: true, rows: [{ rowId: 'main', moduleName: 'demo-plugin', fiberPhase: 'active', enabled: true }] },
    injectSymbols: ['tools'],
    hasService: (key) => key === 'tools',
    repo: { owner: 'acme', repo: 'demo-plugin', via: 'manifest' },
    budgetMs: 5000,
    env: {},
  })
  assert.equal(report.repo, 'acme/demo-plugin')
  assert.equal(report.grade, 'green')
})

// ── signatures and dedupe ───────────────────────────────────────────────────

test('inspectBundleSync report signatures are consistent with dedupeSignature and legacySignatureOf', () => {
  const m = manifest({ engines: { dsh: '^0.2.0' } })
  const r = inspectBundleSync(input({ manifest: m, admission: failingAdmission(m, '^0.2.0') }))
  assert.match(r.signature, /^v2:[a-f0-9]{64}$/)
  assert.equal(dedupeSignature(r), r.signature)
  assert.match(r.legacySignature, /^[a-f0-9]{64}$/)
  assert.equal(legacySignatureOf(r), r.legacySignature)
})

test('a red report keeps its v2 signature across runtime patch/prerelease metadata', () => {
  const m = manifest({ engines: { dsh: '^0.2.0' } })
  const a = inspectBundleSync(input({ manifest: m, admission: failingAdmission(m, '^0.2.0'), runtime: { version: '0.3.0-rc.2', source: 'env' } }))
  const b = inspectBundleSync(input({ manifest: m, admission: failingAdmission(m, '^0.2.0'), runtime: { version: '0.3.1', source: 'env' } }))
  assert.equal(a.signature, b.signature)
  assert.notEqual(a.legacySignature, b.legacySignature, 'v1 includes the exact runtime spelling')
})

test('repeated inspection is idempotent for findings, causes and signature', () => {
  const m = manifest({ engines: { dsh: '^0.2.0' } })
  const one = inspectBundleSync(input({ manifest: m, admission: failingAdmission(m, '^0.2.0') }))
  const two = inspectBundleSync(input({ manifest: m, admission: failingAdmission(m, '^0.2.0') }))
  assert.equal(one.signature, two.signature)
  assert.equal(one.grade, two.grade)
  assert.deepEqual(one.findings.map((f) => f.code), two.findings.map((f) => f.code))
})

test('dedupe input from the caller is normalised into the report', () => {
  const r = inspectBundleSync(input({ dedupe: { key: 'custom-key', lastNudgedAt: 123, allowedAt: 456, duplicate: true } }))
  assert.deepEqual(r.dedupe, { key: 'custom-key', lastNudgedAt: 123, allowedAt: 456, duplicate: true })
})
