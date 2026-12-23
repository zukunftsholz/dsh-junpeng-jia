// Unit tests for lib/host/render.js — the plain-text renderers behind the
// `junpengjia` agent tool (status / check / nudge output).
//
// Pure functions over the same plain objects the Remote methods return, so this
// suite runs in plain Node:
//
//   node --test test/render.test.mjs
//
// The suite pins the exported surface (renderReport, renderStatus,
// renderPreview + default mirror — there is no bare `render` export), the
// important content of each renderer for v2 Report / BundleOverview / preview
// shapes, the fallbacks for missing and malformed input, and the privacy
// guarantees: rendered output never carries an absolute local path, a UUID or a
// token (confirmation token, credentials, URL userinfo).

import test from 'node:test'
import assert from 'node:assert/strict'

import renderDefault, { renderPreview, renderReport, renderStatus } from '../lib/host/render.js'

// ── fixtures ────────────────────────────────────────────────────────────────

function makeReport(overrides = {}) {
  return {
    schemaVersion: 2,
    name: 'dsh-zgit',
    version: '1.4.0',
    grade: 'red',
    verdictReason: 'both-fail',
    runtimeVersion: '0.3.0-rc.2',
    runtimeSource: 'probe',
    repo: 'zukunftsholz/dsh-zgit',
    repoVia: 'override',
    eligible: false,
    blockers: ['not_red', 'cause_not_correlated'],
    factorA: { status: 'fail', reasons: ['engines.dsh does not admit this runtime', 'service "foo" is missing'] },
    factorB: { status: 'fail', reasons: ['bundle failed to activate'] },
    causes: [
      {
        id: 'engines.dsh:<0.3.0',
        key: 'engines.dsh:<0.3.0',
        domain: 'version-admission',
        severity: 'fail',
        title: 'Runtime is outside engines.dsh',
        sideA: true,
        sideB: true,
        corroborated: true,
        findingCodes: ['manifest.engines-unsatisfied', 'activation.bundle-error'],
        evidence: [
          { side: 'A', code: 'manifest.engines-unsatisfied', message: 'engines.dsh does not satisfy', expected: '>=0.3.0', actual: '0.3.0-rc.2', observed: true },
          { side: 'B', code: 'activation.bundle-error', message: 'bundle rejected', expected: 'admitted', actual: 'incompatible-version', observed: true },
          { side: 'B', code: 'activation.bundle-error', message: 'second observed failure' },
          { side: 'A', code: 'manifest.engines-unsatisfied', message: 'fourth evidence item' },
          { side: 'A', code: 'manifest.engines-unsatisfied', message: 'fifth evidence item (hidden)' },
        ],
      },
      {
        id: 'runtime-api:service:foo',
        key: 'runtime-api:service:foo',
        domain: 'runtime-api',
        severity: 'warn',
        title: 'Service "foo" is not provided',
        sideA: true,
        sideB: false,
        corroborated: false,
        findingCodes: ['symbols.inject-unknown'],
        evidence: [],
      },
    ],
    findings: [
      { severity: 'fail', code: 'manifest.engines-unsatisfied', layer: 'manifest', message: 'engines.dsh does not admit runtime', expected: '^0.3.0', actual: '0.2.0' },
      { severity: 'warn', code: 'symbols.inject-unknown', layer: 'symbols', message: 'service "foo" is not provided' },
      { severity: 'info', code: 'probe.layer', layer: 'symbols', message: 'INFO-SENTINEL must not be rendered' },
    ],
    ...overrides,
  }
}

function makeOverview(overrides = {}) {
  return {
    runtimeVersion: '0.3.0-rc.2',
    runtimeSource: 'probe',
    profile: 'work',
    checkedAt: 1700000000000,
    compositionRevision: 3,
    settings: { tokenRef: 'JUNPENG_JIA_GITHUB_TOKEN', tokenMasked: 'ghp_****', tokenConfigured: true, tokenWritable: true },
    summary: { total: 2, green: 0, yellow: 1, red: 1, unknown: 0, eligible: 1 },
    bundles: [
      {
        name: 'dsh-zgit',
        version: '1.4.0',
        grade: 'red',
        eligible: true,
        stale: true,
        repo: 'zukunftsholz/dsh-zgit',
        counts: { fail: 2, warn: 1, info: 4, rootCauses: 1 },
        verdictReason: 'both-fail',
        blockers: ['cause_not_correlated'],
        primaryReason: 'Runtime is outside engines.dsh',
      },
      {
        name: '@scope/other',
        version: '2.0.0',
        grade: 'yellow',
        repo: null,
        counts: { fail: 0, warn: 3, rootCauses: 0 },
        verdictReason: 'warnings',
        primaryReason: 'A warning finding',
        error: 'inspection failed hard',
      },
    ],
    truncated: true,
    warnings: ['version-exemptions-unavailable'],
    storage: { mode: 'disk', healthy: true, writable: true, persistent: true },
    ...overrides,
  }
}

function makePreview(overrides = {}) {
  return {
    repo: 'zukunftsholz/dsh-zgit',
    repoVia: 'manifest',
    title: 'Compatibility: dsh-zgit@1.4.0 with DSH 0.3.0-rc.2',
    body: '## Environment\n- DSH 0.3.0-rc.2\n- runtime 0.3.0-rc.2',
    draftUrl: 'https://github.com/zukunftsholz/dsh-zgit/issues/new?title=Compatibility&body=abc',
    mode: 'auto',
    eligible: true,
    blockers: ['not_red'],
    duplicate: false,
    existingUrl: null,
    existingNumber: null,
    allowedAt: null,
    autoReady: true,
    autoBlockers: ['auto_disabled', 'token_missing'],
    daily: { count: 2, cap: 3, allowed: true },
    confirmationToken: 'conf_secret_token_abc123',
    expiresAt: 1893456000000,
    message: 'Automatic filing is ready for dsh-zgit@1.4.0. Review the preview and confirm to file it on GitHub.',
    ...overrides,
  }
}

// Privacy helpers: values that must never survive into rendered output.
const UUID_SAMPLE = '123e4567-e89b-12d3-a456-426614174000'
// The drive-letter alternative excludes a letter immediately before it so the
// "s:/" inside an ordinary "https://" URL is not mistaken for a local path.
const ABSOLUTE_PATH_RE = /(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\[^\s\\]+\\(?=\S)|\/(?:Users|home|root|private|Volumes|opt|srv|mnt)\/[^\s]/
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i

function assertNoLeak(output, secrets = []) {
  assert.equal(typeof output, 'string')
  assert.equal(ABSOLUTE_PATH_RE.test(output), false, `rendered output contains an absolute path: ${JSON.stringify(output.match(ABSOLUTE_PATH_RE)?.[0])}`)
  assert.equal(UUID_RE.test(output), false, `rendered output contains a UUID: ${JSON.stringify(output.match(UUID_RE)?.[0])}`)
  for (const secret of secrets) {
    assert.equal(output.includes(secret), false, `rendered output leaks token/secret ${JSON.stringify(secret)}`)
  }
}

const linesOf = (output) => output.split('\n')

// ════════════════════════════════════════════════════════════════════════════
// Exported surface
// ════════════════════════════════════════════════════════════════════════════

test('render.js exports renderReport, renderStatus and renderPreview (named and default mirror)', () => {
  assert.equal(typeof renderReport, 'function')
  assert.equal(typeof renderStatus, 'function')
  assert.equal(typeof renderPreview, 'function')
  assert.deepEqual(Object.keys(renderDefault).sort(), ['renderPreview', 'renderReport', 'renderStatus'])
  assert.equal(renderDefault.renderReport, renderReport)
  assert.equal(renderDefault.renderStatus, renderStatus)
  assert.equal(renderDefault.renderPreview, renderPreview)
})

test('render.js exposes exactly the three renderers plus the default mirror (no bare "render" export)', async () => {
  const ns = await import('../lib/host/render.js')
  assert.deepEqual(Object.keys(ns).sort(), ['default', 'renderPreview', 'renderReport', 'renderStatus'])
  assert.equal('render' in ns, false)
})

// ════════════════════════════════════════════════════════════════════════════
// renderReport
// ════════════════════════════════════════════════════════════════════════════

test('renderReport renders the canonical v2 report with every important section', () => {
  const output = renderReport(makeReport())
  const expected = [
    'dsh-zgit@1.4.0 — RED (both-fail)',
    'DeepSeek Harness 0.3.0-rc.2 (probe) · repo: zukunftsholz/dsh-zgit (via override)',
    'Plugin side (Factor A): fail — engines.dsh does not admit this runtime; service "foo" is missing',
    'Runtime side (Factor B): fail — bundle failed to activate',
    'Blockers: not_red, cause_not_correlated',
    '',
    'Root causes (2):',
    '- [fail] engines.dsh:<0.3.0 (version-admission; sides A+B, corroborated): Runtime is outside engines.dsh',
    '  codes: manifest.engines-unsatisfied, activation.bundle-error',
    '  - [A] manifest.engines-unsatisfied: engines.dsh does not satisfy expected >=0.3.0 actual 0.3.0-rc.2',
    '  - [B] activation.bundle-error: bundle rejected expected admitted actual incompatible-version',
    '  - [B] activation.bundle-error: second observed failure',
    '  - [A] manifest.engines-unsatisfied: fourth evidence item',
    '  - +1 more evidence item(s)',
    '- [warn] runtime-api:service:foo (runtime-api; sides A): Service "foo" is not provided',
    '  codes: symbols.inject-unknown',
    '',
    'Findings (2):',
    '- [fail] manifest.engines-unsatisfied (manifest): engines.dsh does not admit runtime expected ^0.3.0 actual 0.2.0',
    '- [warn] symbols.inject-unknown (symbols): service "foo" is not provided',
    '',
    'Not eligible for an issue draft.',
  ].join('\n')
  assert.equal(output, expected)
  // Explicit content checks requested by the contract.
  assert.match(output, /dsh-zgit@1\.4\.0 — RED \(both-fail\)/)
  assert.match(output, /Plugin side \(Factor A\): fail/)
  assert.match(output, /Runtime side \(Factor B\): fail/)
  assert.match(output, /Root causes \(2\):/)
  assert.match(output, /sides A\+B, corroborated/)
  assert.match(output, /Blockers: not_red, cause_not_correlated/)
  assert.match(output, /Findings \(2\):/)
  assert.match(output, /Not eligible for an issue draft\./)
  assert.equal(output.includes('INFO-SENTINEL'), false, 'info findings must not be rendered')
})

test('renderReport header: grade is uppercased and verdictReason is shown only when it is a non-empty string', () => {
  for (const [grade, expected] of [['green', 'GREEN'], ['yellow', 'YELLOW'], ['red', 'RED'], ['unknown', 'UNKNOWN'], ['Red', 'RED'], ['weird', 'WEIRD']]) {
    const output = renderReport(makeReport({ grade, verdictReason: undefined }))
    assert.equal(linesOf(output)[0], `dsh-zgit@1.4.0 — ${expected}`)
  }
  for (const verdictReason of [undefined, null, '', 42, {}, []]) {
    const output = renderReport(makeReport({ verdictReason }))
    assert.equal(linesOf(output)[0], 'dsh-zgit@1.4.0 — RED')
  }
  for (const verdictReason of ['both-fail', 'warnings', 'incomplete-coverage']) {
    const output = renderReport(makeReport({ verdictReason }))
    assert.equal(linesOf(output)[0], `dsh-zgit@1.4.0 — RED (${verdictReason})`)
  }
})

test('renderReport header falls back to unknown-plugin / unknown / UNKNOWN', () => {
  const output = renderReport(makeReport({ name: undefined, version: undefined, grade: undefined, verdictReason: '' }))
  assert.equal(linesOf(output)[0], 'unknown-plugin@unknown — UNKNOWN')
  const output2 = renderReport(makeReport({ name: '', version: '', grade: '', verdictReason: undefined }))
  assert.equal(linesOf(output2)[0], 'unknown-plugin@unknown — UNKNOWN')
})

test('renderReport runtime line shows runtime version, source, repo and optional repoVia', () => {
  assert.equal(
    linesOf(renderReport(makeReport()))[1],
    'DeepSeek Harness 0.3.0-rc.2 (probe) · repo: zukunftsholz/dsh-zgit (via override)',
  )
  assert.equal(
    linesOf(renderReport(makeReport({ repoVia: undefined })))[1],
    'DeepSeek Harness 0.3.0-rc.2 (probe) · repo: zukunftsholz/dsh-zgit',
  )
  for (const repoVia of ['', null, false, 0]) {
    assert.equal(
      linesOf(renderReport(makeReport({ repoVia })))[1],
      'DeepSeek Harness 0.3.0-rc.2 (probe) · repo: zukunftsholz/dsh-zgit',
      `repoVia ${String(repoVia)} must not print a (via …) suffix`,
    )
  }
  assert.equal(
    linesOf(renderReport(makeReport({ repo: undefined, repoVia: 'override' })))[1],
    'DeepSeek Harness 0.3.0-rc.2 (probe) · repo: none (via override)',
  )
  assert.equal(
    linesOf(renderReport(makeReport({ runtimeVersion: undefined, runtimeSource: undefined, repo: null, repoVia: undefined })))[1],
    'DeepSeek Harness unknown (unknown) · repo: none',
  )
})

test('renderReport renders both factors with status and reasons', () => {
  const lines = linesOf(renderReport(makeReport()))
  assert.equal(lines[2], 'Plugin side (Factor A): fail — engines.dsh does not admit this runtime; service "foo" is missing')
  assert.equal(lines[3], 'Runtime side (Factor B): fail — bundle failed to activate')
  const missing = linesOf(renderReport(makeReport({ factorA: undefined, factorB: null })))
  assert.equal(missing[2], 'Plugin side (Factor A): unknown')
  assert.equal(missing[3], 'Runtime side (Factor B): unknown')
  const emptyStatus = linesOf(renderReport(makeReport({ factorA: { status: '', reasons: [] }, factorB: { status: 0, reasons: 'nope' } })))
  assert.equal(emptyStatus[2], 'Plugin side (Factor A): unknown')
  assert.equal(emptyStatus[3], 'Runtime side (Factor B): unknown')
})

test('renderReport caps factor reasons at three and reports the remainder', () => {
  const output = renderReport(makeReport({
    factorA: { status: 'warn', reasons: ['one', 'two', 'three', 'FOUR-SENTINEL', 'FIVE-SENTINEL'] },
    factorB: { status: 'pass', reasons: [] },
  }))
  const lines = linesOf(output)
  assert.equal(lines[2], 'Plugin side (Factor A): warn — one; two; three; +2 more')
  assert.equal(lines[2].includes('FOUR-SENTINEL'), false)
  assert.equal(lines[2].includes('FIVE-SENTINEL'), false)
  assert.equal(lines[3], 'Runtime side (Factor B): pass')
  const three = linesOf(renderReport(makeReport({ factorA: { status: 'warn', reasons: ['a', 'b', 'c'] } })))
  assert.equal(three[2], 'Plugin side (Factor A): warn — a; b; c')
})

test('renderReport renders blockers for a blocked report and prints "Blockers: none" only when eligible', () => {
  const blocked = renderReport(makeReport({ eligible: false, blockers: ['not_red', 'cause_not_correlated'] }))
  assert.ok(linesOf(blocked).includes('Blockers: not_red, cause_not_correlated'))
  assert.ok(blocked.endsWith('\nNot eligible for an issue draft.'))
  assert.equal(linesOf(blocked).includes('Eligible for an issue draft.'), false)

  const eligible = renderReport(makeReport({ eligible: true, blockers: [] }))
  assert.ok(linesOf(eligible).includes('Blockers: none'))
  assert.ok(eligible.endsWith('\nEligible for an issue draft.'))
  assert.equal(linesOf(eligible).includes('Not eligible for an issue draft.'), false)

  const blockedNoList = linesOf(renderReport(makeReport({ eligible: false, blockers: [] })))
  assert.equal(blockedNoList.some((line) => line.startsWith('Blockers:')), false, 'a non-eligible report with no blockers must not print "Blockers: none"')
})

test('renderReport filters empty and non-string blocker codes', () => {
  // Empty and nullish codes disappear; a non-string code is stringified and kept.
  const lines = linesOf(renderReport(makeReport({ blockers: ['not_red', '', 42, null, undefined, 'repo_missing'] })))
  assert.ok(lines.includes('Blockers: not_red, 42, repo_missing'))
  const none = linesOf(renderReport(makeReport({ blockers: ['', null, undefined] })))
  assert.equal(none.some((line) => line.startsWith('Blockers:')), false)
})

test('renderReport renders root causes with severity, key, domain, sides, corroboration and title', () => {
  const output = renderReport(makeReport())
  assert.ok(linesOf(output).includes('Root causes (2):'))
  assert.ok(linesOf(output).includes('- [fail] engines.dsh:<0.3.0 (version-admission; sides A+B, corroborated): Runtime is outside engines.dsh'))
  assert.ok(linesOf(output).includes('- [warn] runtime-api:service:foo (runtime-api; sides A): Service "foo" is not provided'))
  assert.equal(output.includes('fifth evidence item (hidden)'), false)
})

test('renderReport marks cause sides A, B, A+B or none using strict booleans only', () => {
  const cause = (overrides) => ({ causes: [{ key: 'k', domain: 'activation', severity: 'fail', title: 'T', ...overrides }], blockers: [], findings: [] })
  const lineFor = (overrides) => linesOf(renderReport(makeReport(cause(overrides)))).find((line) => line.startsWith('- [fail] k '))
  assert.match(lineFor({ sideA: true, sideB: false }), /sides A\): T$/)
  assert.match(lineFor({ sideA: false, sideB: true }), /sides B\): T$/)
  assert.match(lineFor({ sideA: true, sideB: true }), /sides A\+B\): T$/)
  assert.match(lineFor({}), /sides none\): T$/)
  assert.match(lineFor({ sideA: 1, sideB: 'yes' }), /sides none\): T$/, 'truthy non-boolean side flags must not count as sides')
  assert.match(lineFor({ sideA: true, sideB: true, corroborated: 'true' }), /sides A\+B\): T$/, 'corroborated must be strictly true')
  assert.match(lineFor({ sideA: true, sideB: true, corroborated: true }), /sides A\+B, corroborated\): T$/)
})

test('renderReport falls back for missing cause fields (key/id, domain, severity, title)', () => {
  const lines = linesOf(renderReport(makeReport({
    causes: [
      { id: 'cause-id', title: 'Has id only', sideA: true },
      {},
      { key: 'k', domain: 'runtime-api', severity: 'warn', title: 'Known', corroborated: true },
    ],
    blockers: [],
    findings: [],
  })))
  assert.ok(lines.includes('Root causes (3):'))
  assert.ok(lines.includes('- [warn] cause-id (unknown; sides A): Has id only'))
  assert.ok(lines.includes('- [warn] cause (unknown; sides none): (no summary)'))
  assert.ok(lines.includes('- [warn] k (runtime-api; sides none, corroborated): Known'))
})

test('renderReport renders cause finding codes and at most four evidence items with expected/actual', () => {
  const lines = linesOf(renderReport(makeReport()))
  assert.ok(lines.includes('  codes: manifest.engines-unsatisfied, activation.bundle-error'))
  assert.ok(lines.includes('  - [A] manifest.engines-unsatisfied: engines.dsh does not satisfy expected >=0.3.0 actual 0.3.0-rc.2'))
  assert.ok(lines.includes('  - [B] activation.bundle-error: second observed failure'), 'expected/actual must be omitted when absent')
  assert.ok(lines.includes('  - +1 more evidence item(s)'))
  assert.equal(lines.filter((line) => line.startsWith('  - [')).length, 4, 'only four evidence items per cause are printed')
  const noCodes = renderReport(makeReport({ causes: [{ key: 'k', title: 'T', severity: 'fail', findingCodes: [], evidence: [] }] }))
  assert.equal(noCodes.includes('codes:'), false, 'no codes line for a cause without finding codes')
})

test('renderReport filters non-object causes and shows no Root causes heading when there are none', () => {
  const output = renderReport(makeReport({ causes: [null, 'cause', 42, {}, makeReport().causes[0]] }))
  assert.ok(linesOf(output).includes('Root causes (2):'), 'only the two object causes count')
  const none = renderReport(makeReport({ causes: [null, 'cause', 42], blockers: [] }))
  assert.equal(none.includes('Root causes'), false)
})

test('renderReport renders only failed/warn findings and hides info findings', () => {
  const output = renderReport(makeReport())
  const findingsLines = linesOf(output).slice(linesOf(output).indexOf('Findings (2):') + 1)
  assert.ok(findingsLines.some((line) => line === '- [fail] manifest.engines-unsatisfied (manifest): engines.dsh does not admit runtime expected ^0.3.0 actual 0.2.0'))
  assert.ok(findingsLines.some((line) => line === '- [warn] symbols.inject-unknown (symbols): service "foo" is not provided'))
  assert.equal(output.includes('INFO-SENTINEL'), false)
  assert.equal(output.includes('probe.layer'), false)
  assert.equal(linesOf(output).includes('Findings (3):'), false)

  const infoOnly = renderReport(makeReport({ findings: [{ severity: 'info', code: 'i', layer: 'manifest', message: 'hidden' }] }))
  assert.ok(linesOf(infoOnly).includes('No failed or warning findings.'))
  const noFindings = renderReport(makeReport({ findings: [] }))
  assert.ok(linesOf(noFindings).includes('No failed or warning findings.'))
  const missingFindings = renderReport(makeReport({ findings: undefined }))
  assert.ok(linesOf(missingFindings).includes('No failed or warning findings.'))
})

test('renderReport treats findings without severity as important and non-object entries as absent', () => {
  const output = renderReport(makeReport({
    causes: [],
    blockers: [],
    findings: [null, 'finding', 42, { code: 'no-severity', layer: 'manifest', message: 'treated as warn' }, { severity: 'info', message: 'hidden' }],
  }))
  assert.ok(linesOf(output).includes('Findings (1):'))
  assert.ok(linesOf(output).includes('- [warn] no-severity (manifest): treated as warn'))
  assert.equal(output.includes('hidden'), false)
})

test('renderReport renders finding severity, code, layer, message, expected and actual with fallbacks', () => {
  const lines = linesOf(renderReport(makeReport({
    causes: [],
    blockers: [],
    findings: [
      { severity: 'fail', code: 'c1', layer: 'manifest', message: 'm1', expected: 'e1', actual: 'a1' },
      { severity: 'warn', code: 'c2', layer: 'symbols', message: 'm2' },
      { message: 'm3', expected: '', actual: null },
    ],
  })))
  assert.ok(lines.includes('Findings (3):'))
  assert.ok(lines.includes('- [fail] c1 (manifest): m1 expected e1 actual a1'))
  assert.ok(lines.includes('- [warn] c2 (symbols): m2'))
  assert.ok(lines.includes('- [warn] unknown (unknown): m3'), 'empty expected/actual must not add suffixes; code/layer/severity fall back')
})

test('renderReport caps findings at 40 and reports how many were omitted', () => {
  const findings = Array.from({ length: 45 }, (_, i) => ({ severity: 'fail', code: `code-${i}`, layer: 'manifest', message: `message-${i}` }))
  const lines = linesOf(renderReport(makeReport({ causes: [], blockers: [], findings })))
  assert.ok(lines.includes('Findings (45):'))
  const shown = lines.filter((line) => line.startsWith('- [fail] code-'))
  assert.equal(shown.length, 40)
  assert.ok(lines.includes('- [fail] code-0 (manifest): message-0'))
  assert.ok(lines.includes('- [fail] code-39 (manifest): message-39'))
  assert.ok(lines.includes('- +5 more finding(s) (see the panel)'))
  assert.equal(lines.some((line) => line.startsWith('- [fail] code-40 ')), false)
})

test('renderReport ends with the eligibility verdict and treats only eligible === true as eligible', () => {
  assert.ok(renderReport(makeReport({ eligible: true })).endsWith('\nEligible for an issue draft.'))
  for (const eligible of [false, undefined, null, 'true', 1, {}]) {
    const output = renderReport(makeReport({ eligible }))
    assert.ok(output.endsWith('\nNot eligible for an issue draft.'), `eligible=${JSON.stringify(eligible)} must render as not eligible`)
    assert.ok(linesOf(output).includes('Eligible for an issue draft.') === false)
  }
})

test('renderReport renders the minimal report with safe fallbacks', () => {
  assert.equal(renderReport({}), [
    'unknown-plugin@unknown — UNKNOWN',
    'DeepSeek Harness unknown (unknown) · repo: none',
    'Plugin side (Factor A): unknown',
    'Runtime side (Factor B): unknown',
    '',
    'No failed or warning findings.',
    '',
    'Not eligible for an issue draft.',
  ].join('\n'))
})

test('renderReport returns "No report." for nullish and primitive inputs', () => {
  for (const value of [null, undefined, 'report', '', 42, 0, true, false, Symbol('r'), () => {}]) {
    assert.equal(renderReport(value), 'No report.', `input ${String(value)} must yield the sentinel`)
  }
})

test('renderReport tolerates malformed nested values without throwing', () => {
  const malformed = {
    name: 42,
    version: null,
    grade: ['red'],
    verdictReason: 17,
    runtimeVersion: {},
    runtimeSource: [],
    repo: 123,
    repoVia: false,
    factorA: 'fail',
    factorB: 7,
    blockers: 'not_red',
    eligible: 'true',
    causes: [null, 'cause', 7, {}, { key: 5, title: ['x'], evidence: 'no', findingCodes: 'x' }, { evidence: [null, 1, {}] }],
    findings: [null, 'finding', 7, {}, { severity: 'info', message: 'HIDDEN-INFO' }, { severity: 'fail', expected: null, actual: undefined }],
  }
  let output
  assert.doesNotThrow(() => { output = renderReport(malformed) })
  assert.equal(typeof output, 'string')
  assert.ok(output.length > 0)
  assert.equal(output.includes('HIDDEN-INFO'), false)
  assert.ok(output.includes('sides none'), 'cause with non-object side flags renders as sides none')
  for (const value of [[], new Date(), Object.create(null)]) {
    assert.doesNotThrow(() => renderReport(value))
  }
})

test('renderReport truncates over-long names, versions, messages, expected and actual values', () => {
  const output = renderReport(makeReport({
    name: 'n'.repeat(200),
    version: 'v'.repeat(100),
    verdictReason: 'both-fail',
    causes: [],
    blockers: [],
    findings: [{ severity: 'fail', code: 'big', layer: 'manifest', message: 'a'.repeat(500), expected: 'e'.repeat(200), actual: 'x'.repeat(200) }],
  }))
  const header = linesOf(output)[0]
  assert.equal(header, `${'n'.repeat(159)}…@${'v'.repeat(79)}… — RED (both-fail)`)
  assert.ok(linesOf(output).includes(`- [fail] big (manifest): ${'a'.repeat(399)}… expected ${'e'.repeat(139)}… actual ${'x'.repeat(139)}…`))
  assert.equal(output.includes('a'.repeat(400)), false)

  const causeLine = linesOf(renderReport(makeReport({ causes: [{ key: 'k', severity: 'fail', title: 't'.repeat(400) }], blockers: [], findings: [] })))
    .find((line) => line.startsWith('- [fail] k '))
  assert.ok(causeLine.endsWith(`: ${'t'.repeat(299)}…`))
})

test('renderReport redacts local paths (Windows, POSIX, UNC, file URLs) in free text', () => {
  const windowsPath = String.raw`C:\Users\alice\secret-project\node_modules\x.js`
  const posixPath = '/home/alice/.ssh/id_rsa'
  const uncPath = String.raw`\\server\share\file`
  const output = renderReport(makeReport({
    name: String.raw`C:\Users\alice\my-plugin`,
    causes: [],
    blockers: ['not_red'],
    findings: [
      { severity: 'fail', code: 'p1', layer: 'manifest', message: `Failed at ${windowsPath} while loading`, expected: posixPath, actual: uncPath },
      { severity: 'fail', code: 'p2', layer: 'manifest', message: 'See file:///home/alice/secret for details' },
    ],
    factorA: { status: 'fail', reasons: [`Loaded from ${uncPath}`] },
  }))
  assertNoLeak(output, ['alice', 'secret-project', 'id_rsa', '\\server\\share', 'file:///'])
  assert.ok(output.includes('<path>'))
  assert.ok(output.includes('Failed at <path> while loading'))
  assert.ok(output.includes('See <path> for details'))
  assert.ok(output.includes('Plugin side (Factor A): fail — Loaded from <path>'))
})

test('renderReport masks UUIDs in free text with <id>', () => {
  const output = renderReport(makeReport({
    causes: [],
    blockers: ['not_red'],
    findings: [{ severity: 'fail', code: 'u1', layer: 'manifest', message: `Session ${UUID_SAMPLE} failed while activating` }],
    factorB: { status: 'fail', reasons: [`activation id ${UUID_SAMPLE}`] },
  }))
  assert.ok(output.includes('Session <id> failed while activating'))
  assert.ok(output.includes('Runtime side (Factor B): fail — activation id <id>'))
  assertNoLeak(output)
  assert.equal(output.toLowerCase().includes(UUID_SAMPLE), false)
})

test('renderReport strips URL userinfo so embedded credentials are never printed', () => {
  const secret = 'ghp_secret'
  const output = renderReport(makeReport({
    causes: [],
    blockers: ['not_red'],
    findings: [{ severity: 'warn', code: 'w1', layer: 'manifest', message: `Fetch https://alice:${secret}@github.com/zukunftsholz/dsh-zgit failed` }],
  }))
  assert.ok(output.includes('Fetch https://github.com/zukunftsholz/dsh-zgit failed'))
  assertNoLeak(output, ['alice', secret])
})

test('renderReport never prints token-like fields of the report', () => {
  const report = makeReport({
    token: 'ghp_SUPERSECRETTOKEN1234567890',
    confirmationToken: 'conf_secret_token_abc123',
    accessToken: 'xoxb-SENTINEL-TOKEN',
    githubToken: 'SENTINEL_GITHUB_TOKEN',
  })
  const output = renderReport(report)
  assertNoLeak(output, ['ghp_SUPERSECRETTOKEN1234567890', 'conf_secret_token_abc123', 'xoxb-SENTINEL-TOKEN', 'SENTINEL_GITHUB_TOKEN', 'confirmationToken'])
})

test('renderReport canonical output contains no absolute path, UUID or token material', () => {
  const output = renderReport(makeReport())
  assertNoLeak(output, ['ghp_', 'conf_secret_token', '{{PASSWORD_'])
})

// ════════════════════════════════════════════════════════════════════════════
// renderStatus
// ════════════════════════════════════════════════════════════════════════════

test('renderStatus renders the canonical overview with summary, truncation, warnings, storage and bundle rows', () => {
  const output = renderStatus(makeOverview())
  const expected = [
    'DeepSeek Harness 0.3.0-rc.2 (source: probe) · profile work',
    'Summary: 2 bundle(s) listed — red 1, yellow 1, green 0, unknown 0; ready for an issue draft: 1',
    'The bundle list was truncated by the maxBundles limit; not every installed plugin is listed.',
    'Warnings: version-exemptions-unavailable',
    'State storage: disk, healthy',
    '',
    'dsh-zgit@1.4.0: RED [eligible, stale] · zukunftsholz/dsh-zgit — 2 fail, 1 warn, 1 root cause(s)',
    '  verdict: both-fail',
    '  blockers: cause_not_correlated',
    '  primary reason: Runtime is outside engines.dsh',
    '@scope/other@2.0.0: YELLOW [inspection error] · no repository — 0 fail, 3 warn, 0 root cause(s)',
    '  verdict: warnings',
    '  primary reason: A warning finding',
    '  error: inspection failed hard',
  ].join('\n')
  assert.equal(output, expected)
  assert.match(output, /Summary: 2 bundle\(s\) listed — red 1, yellow 1, green 0, unknown 0; ready for an issue draft: 1/)
  assert.match(output, /The bundle list was truncated by the maxBundles limit/)
  assert.match(output, /Warnings: version-exemptions-unavailable/)
  assert.match(output, /State storage: disk, healthy/)
  assert.match(output, /primary reason: Runtime is outside engines\.dsh/)
})

test('renderStatus returns "No overview." for nullish and primitive inputs', () => {
  for (const value of [null, undefined, 'overview', '', 42, 0, true, Symbol('o'), () => {}]) {
    assert.equal(renderStatus(value), 'No overview.', `input ${String(value)} must yield the sentinel`)
  }
})

test('renderStatus header shows runtime, source and profile with unknown fallbacks', () => {
  assert.equal(linesOf(renderStatus(makeOverview()))[0], 'DeepSeek Harness 0.3.0-rc.2 (source: probe) · profile work')
  assert.equal(linesOf(renderStatus({}))[0], 'DeepSeek Harness unknown (source: unknown) · profile unknown')
  assert.equal(linesOf(renderStatus(makeOverview({ runtimeVersion: '', runtimeSource: 'asar', profile: 'dev' })))[0], 'DeepSeek Harness unknown (source: asar) · profile dev')
})

test('renderStatus renders ERROR only for a non-empty string error', () => {
  const withError = renderStatus(makeOverview({ error: 'boom happened' }))
  assert.ok(linesOf(withError).includes('ERROR: boom happened'))
  assert.equal(linesOf(withError).indexOf('ERROR: boom happened'), 1, 'ERROR follows the header line')
  for (const error of ['', undefined, null, 42, {}, []]) {
    const output = renderStatus(makeOverview({ error }))
    assert.equal(linesOf(output).some((line) => line.startsWith('ERROR:')), false, `error=${JSON.stringify(error)} must not render an ERROR line`)
  }
})

test('renderStatus renders the summary counts and falls back to the bundle count when total is missing', () => {
  const explicitTotal = renderStatus(makeOverview({ summary: { total: 7, green: 2, yellow: 1, red: 3, unknown: 1, eligible: 4 } }))
  assert.ok(linesOf(explicitTotal).includes('Summary: 7 bundle(s) listed — red 3, yellow 1, green 2, unknown 1; ready for an issue draft: 4'))
  const missingTotal = renderStatus(makeOverview({ summary: { red: 1, yellow: 1 } }))
  assert.ok(linesOf(missingTotal).includes('Summary: 2 bundle(s) listed — red 1, yellow 1, green 0, unknown 0; ready for an issue draft: 0'))
  const zeroTotal = renderStatus(makeOverview({ summary: { total: 0, red: 2 } }))
  assert.ok(linesOf(zeroTotal).includes('Summary: 2 bundle(s) listed — red 2, yellow 0, green 0, unknown 0; ready for an issue draft: 0'))
  const noSummary = renderStatus(makeOverview({ summary: undefined }))
  assert.equal(linesOf(noSummary).some((line) => line.startsWith('Summary:')), false)
})

test('renderStatus renders the truncation notice only when truncated === true', () => {
  const notice = 'The bundle list was truncated by the maxBundles limit; not every installed plugin is listed.'
  assert.ok(linesOf(renderStatus(makeOverview({ truncated: true }))).includes(notice))
  for (const truncated of [false, undefined, 'true', 1, {}]) {
    assert.equal(linesOf(renderStatus(makeOverview({ truncated }))).includes(notice), false, `truncated=${JSON.stringify(truncated)} must not render the notice`)
  }
})

test('renderStatus renders warnings, filtering empty/non-string entries', () => {
  const output = renderStatus(makeOverview({ warnings: ['first', '', 42, null, 'second'] }))
  assert.ok(linesOf(output).includes('Warnings: first, 42, second'))
  const none = renderStatus(makeOverview({ warnings: [] }))
  assert.equal(linesOf(none).some((line) => line.startsWith('Warnings:')), false)
  const nonArray = renderStatus(makeOverview({ warnings: 'plugin-manager-unavailable' }))
  assert.equal(linesOf(nonArray).some((line) => line.startsWith('Warnings:')), false)
})

test('renderStatus renders storage as healthy only when healthy === true, otherwise degraded with the optional reason', () => {
  assert.ok(linesOf(renderStatus(makeOverview({ storage: { mode: 'disk', healthy: true, writable: true, persistent: true } }))).includes('State storage: disk, healthy'))
  assert.ok(linesOf(renderStatus(makeOverview({ storage: { mode: 'memory', healthy: false, writable: false, degradedReason: 'memory-only' } }))).includes('State storage: memory, degraded (memory-only)'))
  assert.ok(linesOf(renderStatus(makeOverview({ storage: { mode: 'disk', healthy: 1 } }))).includes('State storage: disk, degraded'), 'truthy non-boolean healthy is degraded')
  assert.ok(linesOf(renderStatus(makeOverview({ storage: { healthy: false } }))).includes('State storage: unknown, degraded'))
  assert.ok(linesOf(renderStatus(makeOverview({ storage: { mode: 'memory', healthy: false, degradedReason: '' } }))).includes('State storage: memory, degraded'))
  assert.equal(linesOf(renderStatus(makeOverview({ storage: undefined }))).some((line) => line.startsWith('State storage:')), false)
  assert.equal(linesOf(renderStatus(makeOverview({ storage: 'disk' }))).some((line) => line.startsWith('State storage:')), false)
})

test('renderStatus renders bundle rows with grade, flags, repo and counts', () => {
  const output = renderStatus(makeOverview())
  const lines = linesOf(output)
  assert.ok(lines.includes('dsh-zgit@1.4.0: RED [eligible, stale] · zukunftsholz/dsh-zgit — 2 fail, 1 warn, 1 root cause(s)'))
  assert.ok(lines.includes('@scope/other@2.0.0: YELLOW [inspection error] · no repository — 0 fail, 3 warn, 0 root cause(s)'))
  const flags = renderStatus(makeOverview({ bundles: [
    { name: 'a', version: '1.0.0', grade: 'green', eligible: true, counts: { fail: 0, warn: 0, rootCauses: 0 } },
    { name: 'b', version: '1.0.0', grade: 'unknown', stale: true, counts: {} },
    { name: 'c', version: '1.0.0', grade: 'red', error: 'boom', counts: { fail: 1 } },
    { name: 'd', version: '1.0.0', grade: 'yellow', counts: { fail: '2', warn: '3', rootCauses: '1' } },
  ] }))
  assert.ok(linesOf(flags).includes('a@1.0.0: GREEN [eligible] · no repository — 0 fail, 0 warn, 0 root cause(s)'))
  assert.ok(linesOf(flags).includes('b@1.0.0: UNKNOWN [stale] · no repository — 0 fail, 0 warn, 0 root cause(s)'))
  assert.ok(linesOf(flags).includes('c@1.0.0: RED [inspection error] · no repository — 1 fail, 0 warn, 0 root cause(s)'))
  assert.ok(linesOf(flags).includes('d@1.0.0: YELLOW · no repository — 2 fail, 3 warn, 1 root cause(s)'))
})

test('renderStatus renders per-bundle verdict, blockers, primary reason and error lines', () => {
  const lines = linesOf(renderStatus(makeOverview()))
  const index = lines.indexOf('dsh-zgit@1.4.0: RED [eligible, stale] · zukunftsholz/dsh-zgit — 2 fail, 1 warn, 1 root cause(s)')
  assert.equal(lines[index + 1], '  verdict: both-fail')
  assert.equal(lines[index + 2], '  blockers: cause_not_correlated')
  assert.equal(lines[index + 3], '  primary reason: Runtime is outside engines.dsh')
  const other = lines.indexOf('@scope/other@2.0.0: YELLOW [inspection error] · no repository — 0 fail, 3 warn, 0 root cause(s)')
  assert.equal(lines[other + 1], '  verdict: warnings')
  assert.equal(lines[other + 2], '  primary reason: A warning finding')
  assert.equal(lines[other + 3], '  error: inspection failed hard')
  const bare = renderStatus(makeOverview({ bundles: [{ name: 'bare', version: '1.0.0', grade: 'green', counts: {} }] }))
  assert.equal(bare.includes('verdict:'), false)
  assert.equal(bare.includes('blockers:'), false)
  assert.equal(bare.includes('primary reason:'), false)
  assert.equal(bare.includes('  error:'), false)
})

test('renderStatus bundle fallbacks: unknown name/version/grade and zero counts', () => {
  const lines = linesOf(renderStatus({ bundles: [{}] }))
  assert.ok(lines.includes('unknown-plugin@unknown: UNKNOWN · no repository — 0 fail, 0 warn, 0 root cause(s)'))
  const weird = linesOf(renderStatus({ bundles: [{ name: 42, version: 7, grade: 'green', counts: 'nope', repo: 99 }] }))
  assert.ok(weird.includes('42@7: GREEN · 99 — 0 fail, 0 warn, 0 root cause(s)'))
})

test('renderStatus empty bundle list explains why nothing is listed', () => {
  assert.equal(renderStatus({}), [
    'DeepSeek Harness unknown (source: unknown) · profile unknown',
    '',
    'No third-party bundles are installed in this profile.',
  ].join('\n'))

  const noPlugins = renderStatus({ runtimeVersion: '0.3.0-rc.2', runtimeSource: 'probe', profile: 'work', bundles: [], warnings: [] })
  assert.ok(linesOf(noPlugins).includes('No third-party bundles are installed in this profile.'))

  const managerMissing = renderStatus({ runtimeVersion: '0.3.0-rc.2', runtimeSource: 'probe', profile: 'work', bundles: [], warnings: ['plugin-manager-unavailable'] })
  assert.ok(linesOf(managerMissing).includes('Warnings: plugin-manager-unavailable'))
  assert.ok(linesOf(managerMissing).includes('The plugin manager is not available in this composition, so no plugins can be inspected.'))
  assert.equal(managerMissing.includes('No third-party bundles are installed'), false)

  const failed = renderStatus({ error: 'boom happened', bundles: [] })
  assert.ok(linesOf(failed).includes('ERROR: boom happened'))
  assert.ok(linesOf(failed).includes('No bundle could be inspected because of the error above.'))
  assert.equal(failed.includes('No third-party bundles are installed'), false)

  const otherWarning = renderStatus({ bundles: [], warnings: ['profile-unknown'] })
  assert.ok(linesOf(otherWarning).includes('No bundle could be inspected; see the warnings above.'))
  assert.equal(otherWarning.includes('No third-party bundles are installed'), false)
  assert.equal(otherWarning.includes('plugin manager is not available'), false)
})

test('renderStatus with an error and bundles still lists the bundles', () => {
  const lines = linesOf(renderStatus(makeOverview({ error: 'runtime probe failed' })))
  assert.equal(lines[1], 'ERROR: runtime probe failed')
  assert.ok(lines.includes('dsh-zgit@1.4.0: RED [eligible, stale] · zukunftsholz/dsh-zgit — 2 fail, 1 warn, 1 root cause(s)'))
  assert.equal(lines.includes('No bundle could be inspected because of the error above.'), false)
})

test('renderStatus tolerates malformed overview and bundle values without throwing', () => {
  const malformed = {
    runtimeVersion: 42,
    runtimeSource: {},
    profile: [],
    error: 17,
    summary: 'x',
    bundles: 'x',
    warnings: 'x',
    storage: 'x',
    truncated: 'yes',
  }
  let output
  assert.doesNotThrow(() => { output = renderStatus(malformed) })
  assert.equal(typeof output, 'string')
  assert.ok(output.includes('No third-party bundles are installed in this profile.'))
  assert.equal(output.includes('ERROR:'), false)

  const oddBundles = [null, 7, 'x', [], {}, { name: {}, grade: [], counts: null, blockers: 'not-array', verdictReason: 5, primaryReason: 0, error: false }]
  assert.doesNotThrow(() => { output = renderStatus({ bundles: oddBundles, summary: null, warnings: null, storage: [] }) })
  assert.equal(linesOf(output).filter((line) => line.includes('— 0 fail, 0 warn, 0 root cause(s)')).length, oddBundles.length)
  assert.ok(linesOf(output).some((line) => line === 'unknown-plugin@unknown: UNKNOWN · no repository — 0 fail, 0 warn, 0 root cause(s)'))
  for (const value of [[], new Date(), Object.create(null)]) {
    assert.doesNotThrow(() => renderStatus(value))
  }
})

test('renderStatus redacts local paths and UUIDs in profile, warnings, errors and bundle text', () => {
  const windowsPath = String.raw`C:\Users\alice\profile\work`
  const output = renderStatus(makeOverview({
    profile: windowsPath,
    error: `probe failed at ${windowsPath}`,
    warnings: [`cached under /home/alice/.cache/jpj`],
    bundles: [{
      name: 'dsh-zgit',
      version: '1.4.0',
      grade: 'red',
      counts: { fail: 1, warn: 0, rootCauses: 1 },
      primaryReason: `Activation failed for session ${UUID_SAMPLE}`,
      error: 'Read \\\\server\\share\\file failed',
      verdictReason: 'both-fail',
      blockers: ['not_red'],
    }],
  }))
  assertNoLeak(output, ['alice', 'profile\\work', '.cache', '\\\\server\\share'])
  assert.ok(output.includes('<path>'))
  assert.ok(output.includes('<id>'))
  assert.ok(linesOf(output).some((line) => line.startsWith('DeepSeek Harness 0.3.0-rc.2 (source: probe) · profile <path>')))
  assert.ok(linesOf(output).some((line) => line === '  primary reason: Activation failed for session <id>'))
})

test('renderStatus never prints settings/token fields of the overview or bundles', () => {
  const output = renderStatus(makeOverview({
    settings: { token: 'ghp_SUPERSECRETTOKEN1234567890', tokenMasked: 'ghp_****', tokenRef: 'MY_REF', autoNudge: true },
    bundles: [{ name: 'pkg', version: '1.0.0', grade: 'green', counts: {}, token: 'xoxb-SENTINEL-TOKEN', confirmationToken: 'conf_secret_token_abc123' }],
  }))
  assertNoLeak(output, ['ghp_SUPERSECRETTOKEN1234567890', 'ghp_****', 'xoxb-SENTINEL-TOKEN', 'conf_secret_token_abc123', 'confirmationToken', 'tokenMasked'])
})

// ════════════════════════════════════════════════════════════════════════════
// renderPreview
// ════════════════════════════════════════════════════════════════════════════

test('renderPreview renders the canonical preview payload', () => {
  const output = renderPreview(makePreview())
  const expected = [
    'Update request preview (auto) · zukunftsholz/dsh-zgit',
    'Title: Compatibility: dsh-zgit@1.4.0 with DSH 0.3.0-rc.2',
    'Draft link: https://github.com/zukunftsholz/dsh-zgit/issues/new?title=Compatibility&body=abc',
    'Eligible: yes · Duplicate window open: no · Auto-ready: yes',
    'Blockers: not_red',
    'Automatic filing blockers: auto_disabled, token_missing',
    'Daily quota: 2/3 (allowed)',
    'Automatic filing is ready for dsh-zgit@1.4.0. Review the preview and confirm to file it on GitHub.',
    '',
    'Body:',
    '## Environment',
    '- DSH 0.3.0-rc.2',
    '- runtime 0.3.0-rc.2',
  ].join('\n')
  assert.equal(output, expected)
})

test('renderPreview returns "No preview." for nullish and primitive inputs', () => {
  for (const value of [null, undefined, 'preview', '', 42, 0, true, Symbol('p'), () => {}]) {
    assert.equal(renderPreview(value), 'No preview.', `input ${String(value)} must yield the sentinel`)
  }
})

test('renderPreview defaults: draft mode, no repository, no draft link and all gates no', () => {
  assert.equal(renderPreview({}), [
    'Update request preview (draft) · no repository',
    'Title: ',
    'Draft link: none',
    'Eligible: no · Duplicate window open: no · Auto-ready: no',
  ].join('\n'))
  assert.equal(linesOf(renderPreview(makePreview({ mode: 'auto' })))[0], 'Update request preview (auto) · zukunftsholz/dsh-zgit')
  // Any other truthy mode string is printed as supplied (only the preview
  // builder in the service normalises 'auto' vs. draft); falsy falls back to draft.
  assert.equal(linesOf(renderPreview(makePreview({ mode: 'other' })))[0], 'Update request preview (other) · zukunftsholz/dsh-zgit')
  for (const mode of ['', null, undefined, 0, false]) {
    assert.equal(linesOf(renderPreview(makePreview({ mode })))[0], 'Update request preview (draft) · zukunftsholz/dsh-zgit')
  }
  assert.equal(linesOf(renderPreview(makePreview({ mode: undefined, repo: undefined })))[0], 'Update request preview (draft) · no repository')
  assert.equal(linesOf(renderPreview(makePreview({ draftUrl: null })))[2], 'Draft link: none')
})

test('renderPreview renders the three gate flags with strict boolean semantics', () => {
  assert.equal(linesOf(renderPreview(makePreview({ eligible: true, duplicate: true, autoReady: true })))[3], 'Eligible: yes · Duplicate window open: yes · Auto-ready: yes')
  assert.equal(linesOf(renderPreview(makePreview({ eligible: false, duplicate: false, autoReady: false })))[3], 'Eligible: no · Duplicate window open: no · Auto-ready: no')
  assert.equal(linesOf(renderPreview(makePreview({ eligible: 'yes', duplicate: 1, autoReady: 'true' })))[3], 'Eligible: no · Duplicate window open: no · Auto-ready: no')
})

test('renderPreview renders blockers, automatic filing blockers, daily quota, message and body', () => {
  const lines = linesOf(renderPreview(makePreview({
    blockers: ['not_red', 'cause_not_correlated'],
    autoBlockers: ['auto_disabled', 'token_missing', 'storage_unavailable'],
    daily: { count: 0, cap: 3, allowed: false },
    message: 'Automatic filing is not available.',
    body: 'line one\nline two',
  })))
  assert.ok(lines.includes('Blockers: not_red, cause_not_correlated'))
  assert.ok(lines.includes('Automatic filing blockers: auto_disabled, token_missing, storage_unavailable'))
  assert.ok(lines.includes('Daily quota: 0/3 (not allowed)'))
  assert.ok(lines.includes('Automatic filing is not available.'))
  const bodyIndex = lines.indexOf('Body:')
  assert.ok(bodyIndex > 0)
  assert.deepEqual(lines.slice(bodyIndex + 1), ['line one', 'line two'])
})

test('renderPreview filters empty blocker codes and omits empty sections', () => {
  const lines = linesOf(renderPreview(makePreview({
    blockers: ['not_red', '', 42, null, 'repo_missing'],
    autoBlockers: ['', null, 'draft_only'],
    daily: {},
    message: '',
    body: '',
  })))
  assert.ok(lines.includes('Blockers: not_red, 42, repo_missing'))
  assert.ok(lines.includes('Automatic filing blockers: draft_only'))
  assert.equal(lines.some((line) => line.startsWith('Daily quota:')), false)
  assert.equal(lines.includes('Body:'), false)
  const noBlockers = linesOf(renderPreview(makePreview({ blockers: [], autoBlockers: [] })))
  assert.equal(noBlockers.some((line) => line.startsWith('Blockers:')), false)
  assert.equal(noBlockers.some((line) => line.startsWith('Automatic filing blockers:')), false)
})

test('renderPreview renders daily quota counts via Number() and allowed only when strictly true', () => {
  assert.ok(linesOf(renderPreview(makePreview({ daily: { count: '2', cap: '3', allowed: true } }))).includes('Daily quota: 2/3 (allowed)'))
  assert.ok(linesOf(renderPreview(makePreview({ daily: { count: 1, cap: 3, allowed: 'yes' } }))).includes('Daily quota: 1/3 (not allowed)'))
  assert.ok(linesOf(renderPreview(makePreview({ daily: { count: 'x', cap: null } }))).includes('Daily quota: 0/0 (not allowed)'))
})

test('renderPreview never prints the confirmation token, expiry or other token-like fields', () => {
  const preview = makePreview({
    confirmationToken: 'conf_secret_token_abc123',
    expiresAt: 1893456000000,
    token: 'ghp_SUPERSECRETTOKEN1234567890',
    accessToken: 'xoxb-SENTINEL-TOKEN',
  })
  const output = renderPreview(preview)
  assertNoLeak(output, ['conf_secret_token_abc123', 'ghp_SUPERSECRETTOKEN1234567890', 'xoxb-SENTINEL-TOKEN', '1893456000000', 'confirmationToken', 'expiresAt'])
  // Even when every gate is open and a token would exist, the output is the
  // same as with a null token: the human confirms from the panel, not the tool.
  assert.equal(output, renderPreview(makePreview({ confirmationToken: null, expiresAt: null })))
})

test('renderPreview redacts local paths, UUIDs and URL userinfo in title, body, message and draftUrl', () => {
  const secret = 'ghp_secret'
  const preview = makePreview({
    title: String.raw`Compatibility: C:\Users\alice\secret-project\lib\index.js fails`,
    body: `Logs from /home/alice/.ssh/id_rsa and file:///home/alice/secret\nSession ${UUID_SAMPLE}`,
    message: `Fetch https://alice:${secret}@github.com/o/r failed; cache at \\\\server\\share\\file`,
    draftUrl: `https://alice:${secret}@github.com/zukunftsholz/dsh-zgit/issues/new?title=x`,
  })
  const output = renderPreview(preview)
  assertNoLeak(output, ['alice', 'secret-project', 'id_rsa', secret, '\\server\\share', 'file:///'])
  assert.ok(output.includes('<path>'))
  assert.ok(output.includes('<id>'))
  assert.ok(output.includes('https://github.com/zukunftsholz/dsh-zgit/issues/new?title=x'))
  assert.ok(output.includes('Fetch https://github.com/o/r failed'))
})

test('renderPreview truncates over-long title, draft link, message and body', () => {
  const draftPrefix = 'https://github.com/zukunftsholz/dsh-zgit/issues/new?title='
  const output = renderPreview(makePreview({
    title: 't'.repeat(500),
    draftUrl: draftPrefix + 'q'.repeat(5000),
    message: 'm'.repeat(900),
    body: 'b'.repeat(7000),
  }))
  const lines = linesOf(output)
  assert.equal(lines[1], `Title: ${'t'.repeat(399)}…`)
  assert.equal(lines[2], `Draft link: ${(draftPrefix + 'q'.repeat(5000)).slice(0, 3999)}…`)
  assert.equal(lines[3], `Eligible: yes · Duplicate window open: no · Auto-ready: yes`)
  assert.ok(lines.includes(`${'m'.repeat(599)}…`))
  const bodyIndex = lines.indexOf('Body:')
  assert.ok(bodyIndex > 0)
  assert.equal(lines[bodyIndex + 1], `${'b'.repeat(5999)}…`)
})

test('renderPreview tolerates malformed nested values without throwing', () => {
  const malformed = {
    mode: 7,
    repo: [],
    title: {},
    draftUrl: 42,
    eligible: 'yes',
    duplicate: 1,
    autoReady: 0,
    blockers: 'x',
    autoBlockers: [null, 5, 'x', ''],
    daily: 'x',
    message: 5,
    body: ['x'],
    confirmationToken: { token: 'hidden' },
  }
  let output
  assert.doesNotThrow(() => { output = renderPreview(malformed) })
  assert.equal(typeof output, 'string')
  assert.ok(output.startsWith('Update request preview (7) · '), 'a truthy non-string mode is printed as-is')
  assert.ok(linesOf(output).includes('Eligible: no · Duplicate window open: no · Auto-ready: no'))
  assert.ok(linesOf(output).includes('Automatic filing blockers: 5, x'))
  assert.equal(output.includes('hidden'), false)
  assert.equal(output.includes('Body:'), false)
  for (const value of [[], new Date(), Object.create(null)]) {
    assert.doesNotThrow(() => renderPreview(value))
  }
})

// ════════════════════════════════════════════════════════════════════════════
// Cross-renderer privacy and robustness sweeps
// ════════════════════════════════════════════════════════════════════════════

test('none of the three renderers leak absolute paths, UUIDs or tokens for the canonical fixtures', () => {
  assertNoLeak(renderReport(makeReport()))
  assertNoLeak(renderStatus(makeOverview()))
  assertNoLeak(renderPreview(makePreview()))
})

test('renderers never throw for a broad sweep of nullish, primitive and empty-container inputs', () => {
  const values = [null, undefined, '', 'x', 0, 1, -1, NaN, true, false, [], {}, [null], { nested: { deep: [null, 1, 'x'] } }, Object.create(null)]
  for (const value of values) {
    assert.doesNotThrow(() => renderReport(value))
    assert.doesNotThrow(() => renderStatus(value))
    assert.doesNotThrow(() => renderPreview(value))
  }
})
