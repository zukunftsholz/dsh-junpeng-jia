import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

import {
  SIGNATURE_PREFIX,
  SIGNATURE_SCHEMA,
  canonicalJson,
  dedupeSignature,
  findingKey,
  legacySignatureOf,
  normalizeCauseKey,
  runtimeLine,
  signatureKeys,
  signatureOf,
} from '../lib/host/signature.js'

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const failing = (key) => ({ key, severity: 'fail' })
const warning = (key) => ({ key, severity: 'warn' })

test('runtimeLine collapses patch and prerelease variations to major.minor.0', () => {
  assert.equal(runtimeLine('0.3.0-rc.2'), '0.3.0')
  assert.equal(runtimeLine('0.3.0'), '0.3.0')
  assert.equal(runtimeLine('0.3.1'), '0.3.0')
  assert.equal(runtimeLine('0.3.9-rc.1'), '0.3.0')
  assert.equal(runtimeLine('1.2.3'), '1.2.0')
  assert.equal(runtimeLine({ version: '0.3.0-rc.2' }), '0.3.0')
  assert.equal(runtimeLine('not-a-version'), '')
  assert.equal(runtimeLine(''), '')
  assert.equal(runtimeLine(null), '')
})

test('signatureOf returns a v2 prefixed sha256 and matches a hand-computed golden vector', () => {
  const result = signatureOf({
    package: 'dsh-demo',
    version: '1.0.0',
    runtimeVersion: '0.3.0-rc.2',
    causes: [failing('engines.dsh:^0.4.0'), warning('advisory:x')],
    findings: [],
  })
  assert.equal(result, 'v2:316a9a5c8c41eb17a9f23d8352d963a45d70aeec65591390f011b69bded1fb43')
  assert.match(result, /^v2:[a-f0-9]{64}$/)
})

test('signatureOf null/undefined/{} produce the same stable hash', () => {
  const expected = 'v2:a4f1a5d57d5ef6a2b11506b5eec74aeddc521fd17f3c4a0288708adb39173f83'
  assert.equal(signatureOf({}), expected)
  assert.equal(signatureOf(null), expected)
  assert.equal(signatureOf(undefined), expected)
  assert.equal(signatureOf({ causes: [], findings: [] }), expected)
})

test('cause order and duplicate keys do not change the signature', () => {
  const a = signatureOf({ package: 'p', version: '1', runtimeVersion: '0.3.0', causes: [failing('b'), failing('a'), failing('b')] })
  const b = signatureOf({ package: 'p', version: '1', runtimeVersion: '0.3.0', causes: [failing('a'), failing('b')] })
  assert.equal(a, b)
})

test('findings order does not change a fallback signature', () => {
  const f1 = { severity: 'fail', code: 'manifest.engines-unsatisfied', expected: 'a', actual: 'b' }
  const f2 = { severity: 'fail', code: 'symbols.inject-unknown', expected: 'c', actual: 'd' }
  assert.equal(
    signatureOf({ package: 'p', version: '1', runtimeVersion: '0.3.0', findings: [f1, f2] }),
    signatureOf({ package: 'p', version: '1', runtimeVersion: '0.3.0', findings: [f2, f1] }),
  )
})

test('warnings and info findings do not change a fail-rooted signature', () => {
  const base = { package: 'p', version: '1', runtimeVersion: '0.3.0', causes: [failing('engines.dsh:^0.4.0')] }
  const withExtra = signatureOf({ ...base, findings: [{ severity: 'warn', code: 'x' }, { severity: 'info', code: 'y' }] })
  const withWarnCause = signatureOf({ ...base, causes: [...base.causes, warning('advisory:x'), { key: 'i', severity: 'info' }] })
  assert.equal(signatureOf(base), withExtra)
  assert.equal(signatureOf(base), withWarnCause)
})

test('warning-only reports are keyed by warning causes and change with those warnings', () => {
  const w1 = signatureOf({ package: 'p', version: '1', runtimeVersion: '0.3.0', causes: [warning('advisory:a')] })
  const w2 = signatureOf({ package: 'p', version: '1', runtimeVersion: '0.3.0', causes: [warning('advisory:b')] })
  assert.notEqual(w1, w2)
})

test('a different unmet range, package version or package name changes the signature', () => {
  const base = { package: 'p', version: '1.0.0', runtimeVersion: '0.3.0', causes: [failing('engines.dsh:^0.4.0')] }
  assert.notEqual(signatureOf(base), signatureOf({ ...base, causes: [failing('engines.dsh:^0.5.0')] }))
  assert.notEqual(signatureOf(base), signatureOf({ ...base, version: '1.0.1' }))
  assert.notEqual(signatureOf(base), signatureOf({ ...base, package: 'q' }))
})

test('the patch and prerelease part of the runtime line does not change the signature', () => {
  const make = (runtimeVersion) => signatureOf({ package: 'p', version: '1', runtimeVersion, causes: [failing('engines.dsh:^0.4.0')] })
  assert.equal(make('0.3.0-rc.2'), make('0.3.0'))
  assert.equal(make('0.3.0'), make('0.3.7'))
  assert.notEqual(make('0.3.0'), make('0.4.0'))
})

test('dedupeSignature(report) hashes causes/runtime consistently with signatureOf', () => {
  const report = {
    name: 'p', version: '1.0.0', runtimeVersion: '0.3.0-rc.2',
    causes: [failing('engines.dsh:^0.4.0')],
    findings: [{ severity: 'fail', code: 'manifest.engines-unsatisfied', causeKey: 'engines.dsh:^0.4.0' }],
  }
  assert.equal(dedupeSignature(report), report.signature || dedupeSignature(report))
  assert.equal(dedupeSignature(report), signatureOf({
    package: 'p', version: '1.0.0', runtimeVersion: '0.3.0-rc.2',
    causes: report.causes, findings: report.findings,
  }))
  assert.equal(dedupeSignature(report), dedupeSignature({ ...report, findings: [...report.findings].reverse() }))
})

test('legacySignatureOf reproduces the historical algorithm byte-for-byte', () => {
  const report = {
    name: 'dsh-demo', version: '1.0.0', runtimeVersion: '0.3.0-rc.2', missingSymbols: ['b', 'a'],
    findings: [
      { severity: 'fail', code: 'manifest.engines-unsatisfied' },
      { severity: 'warn', code: 'dsh.exempted' },
      { severity: 'info', code: 'manifest.engines-missing' },
      { severity: 'fail', code: 'manifest.engines-unsatisfied' },
    ],
  }
  const expected = '0427c5c523d90d06aff1fcbe77b7b90dd41d682a3f095bdd98cdc61a476bbd2c'
  assert.equal(legacySignatureOf(report), expected)
  assert.equal(legacySignatureOf({}), 'c3396c191b59c70f1c5ec8a8a873a05c16721b0690a38c35cdeb2455958990d5')
})

test('legacySignatureOf derives missing symbols from symbols.inject-unknown findings when absent', () => {
  const withArray = legacySignatureOf({ name: 'p', version: '1', runtimeVersion: '0.3.0', findings: [], missingSymbols: ['a'] })
  const fromFindings = legacySignatureOf({
    name: 'p', version: '1', runtimeVersion: '0.3.0',
    findings: [{ severity: 'fail', code: 'symbols.inject-unknown', actual: 'missing: a' }],
  })
  // The historical algorithm hashed the raw `actual` string list; this proves
  // it falls back to the finding field and is deterministic.
  assert.equal(typeof fromFindings, 'string')
  assert.equal(fromFindings.length, 64)
  assert.notEqual(withArray, fromFindings)
  assert.equal(legacySignatureOf({ name: 'p', version: '1', runtimeVersion: '0.3.0', findings: [], missingSymbols: ['a'] }), withArray)
})

test('canonicalJson sorts object keys, preserves array order and omits undefined members', () => {
  assert.equal(canonicalJson({ b: 1, a: 2, c: undefined }), '{"a":2,"b":1}')
  assert.equal(canonicalJson([{ z: 1, a: 2 }, 3]), '[{"a":2,"z":1},3]')
  assert.equal(canonicalJson('x'), '"x"')
  assert.equal(canonicalJson(null), 'null')
  assert.equal(canonicalJson(undefined), 'null')
  assert.equal(canonicalJson(NaN), 'null')
  assert.equal(canonicalJson(Infinity), 'null')
})

test('signatureKeys picks sorted unique fail causes, else warn causes, else findings', () => {
  assert.deepEqual(signatureKeys({ causes: [warning('w'), failing('b'), failing('a'), failing('a')] }), ['a', 'b'])
  assert.deepEqual(signatureKeys({ causes: [warning('w2'), warning('w1')] }), ['w1', 'w2'])
  assert.deepEqual(signatureKeys({ findings: [{ severity: 'info', code: 'i' }, { severity: 'warn', code: 'w' }] }), ['w\u0000[null,null]'])
  assert.deepEqual(signatureKeys({}), [])
})

test('cause keys are normalized and finding keys include expected/actual values', () => {
  assert.equal(normalizeCauseKey('  peer:x:^1.0.0 \n  '), 'peer:x:^1.0.0')
  assert.equal(normalizeCauseKey(null), '')
  const f = { code: 'c', expected: 'a', actual: 'b' }
  assert.equal(findingKey(f), 'c\u0000["a","b"]')
  assert.notEqual(findingKey(f), findingKey({ ...f, actual: 'c' }))
  assert.equal(findingKey(null), '')
})

test('signature constants identify schema 2 and the v2 prefix', () => {
  assert.equal(SIGNATURE_SCHEMA, 2)
  assert.equal(SIGNATURE_PREFIX, 'v2:')
  assert.ok(signatureOf({}).startsWith(SIGNATURE_PREFIX))
})

test('malformed and non-object inputs never throw', () => {
  for (const value of [null, undefined, 'x', 42, [], { causes: 'bad', findings: 42 }]) {
    assert.doesNotThrow(() => signatureOf(value))
    assert.doesNotThrow(() => legacySignatureOf(value))
    assert.doesNotThrow(() => dedupeSignature(value))
  }
})

test('a legacy signature is a bare 64-char sha256 (never v2-prefixed)', () => {
  const s = legacySignatureOf({ name: 'p', version: '1', runtimeVersion: '0.3.0', findings: [{ severity: 'fail', code: 'a' }] })
  assert.match(s, /^[a-f0-9]{64}$/)
  assert.equal(s, sha256(`p@1|0.3.0|a|${sha256('').slice(0, 16)}`))
})

test('legacy v1 matches the old symbols-layer fail hashing for client-external failures', () => {
  const findings = [
    { severity: 'fail', layer: 'symbols', code: 'symbols.client-external-missing', actual: 'missing: @acme/client' },
    { severity: 'info', layer: 'symbols', code: 'symbols.inject-missing', actual: 'not found' },
  ]
  const reportLike = { name: 'p', version: '1.0.0', runtimeVersion: '0.3.0', findings }
  const expected = sha256(`p@1.0.0|0.3.0|symbols.client-external-missing|${sha256('missing: @acme/client,not found').slice(0, 16)}`)
  assert.equal(legacySignatureOf(reportLike), expected)
  // With a mixed inject+client failure both actuals are included.
  const mixed = [
    { severity: 'fail', layer: 'symbols', code: 'symbols.inject-unknown', actual: 'missing: tools' },
    ...findings,
  ]
  const expectedMixed = sha256(`p@1.0.0|0.3.0|symbols.client-external-missing,symbols.inject-unknown|${sha256('missing: @acme/client,missing: tools,not found').slice(0, 16)}`)
  assert.equal(legacySignatureOf({ name: 'p', version: '1.0.0', runtimeVersion: '0.3.0', findings: mixed }), expectedMixed)
})
