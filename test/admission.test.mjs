import test from 'node:test'
import assert from 'node:assert/strict'

import {
  ADMISSION_ERRORS,
  declaredRequirements,
  effectivePeerRange,
  evaluateAdmission,
  isDshPeerName,
  isExempted,
  isValidVersion,
  unmetRequirements,
} from '../lib/host/admission.js'

const RT = '0.3.0-rc.2'
const base = (extra = {}) => ({ name: 'p', version: '1.0.0', ...extra })

test('engines.dsh alone decides admission and satisfied ranges are admitted', () => {
  const result = evaluateAdmission(base({ engines: { dsh: '^0.3.0-rc.2' }, peerDependencies: { '@deepseek-ai/dsh-web': '^0.2.0' } }), RT)
  assert.equal(result.ok, true)
  assert.equal(result.compatible, true)
  assert.equal(result.admitted, true)
  assert.equal(result.denied, false)
  assert.equal(result.mode, 'engines')
  assert.deepEqual(result.requirements, {})
  assert.deepEqual(result.unmet, {})
})

test('engines.dsh rejects the previous release line', () => {
  const result = evaluateAdmission(base({ engines: { dsh: '>=0.2.0-rc.1 <0.3.0-0' } }), RT)
  assert.equal(result.compatible, false)
  assert.equal(result.denied, true)
  assert.deepEqual(result.requirements, { 'engines.dsh': '>=0.2.0-rc.1 <0.3.0-0' })
})

test('engines.dsh is present: peers are not validated or used, even a malformed peerDependencies value', () => {
  const result = evaluateAdmission(base({ engines: { dsh: '^0.3.0-rc.2' }, peerDependencies: 'invalid' }), RT)
  assert.equal(result.ok, true)
  assert.equal(result.admitted, true)
  assert.equal(result.malformed, false)
})

test('engines.dsh is present: an incompatible peer does not change admission', () => {
  const manifest = base({
    engines: { dsh: '^0.3.0-rc.2' },
    peerDependencies: { '@deepseek-ai/dsh-web': '^0.2.0', '@deepseek-ai/dsh-tools': '^0.2.0' },
  })
  assert.equal(evaluateAdmission(manifest, RT).admitted, true)
  assert.deepEqual(declaredRequirements(manifest).requirements, { 'engines.dsh': '^0.3.0-rc.2' })
})

test('engines.dsh empty, invalid, workspace:, non-string and malformed engines are refused', () => {
  for (const engines of [
    { dsh: '' },
    { dsh: '   ' },
    { dsh: 'not-a-range' },
    { dsh: 'workspace:*' },
    { dsh: 'workspace:^' },
    { dsh: '>=0.3.0-rc.2 <0.4.0-0' },
  ]) {
    const result = evaluateAdmission(base({ engines }), engines.dsh === '>=0.3.0-rc.2 <0.4.0-0' ? '0.4.0' : RT)
    assert.equal(result.admitted, false, JSON.stringify(engines))
  }
  for (const engines of [null, [], 'x', 42]) {
    const result = evaluateAdmission(base({ engines }), RT)
    assert.equal(result.malformed, true, JSON.stringify(engines))
    assert.equal(result.admitted, false)
    assert.equal(result.errorCode, ADMISSION_ERRORS.malformedManifest)
  }
  for (const value of [42, null, [], {}]) {
    const result = evaluateAdmission(base({ engines: { dsh: value } }), RT)
    assert.equal(result.malformed, true)
    assert.equal(result.denied, false)
  }
})

test('the exact prerelease runtime satisfies its own caret range and is rejected by older ranges', () => {
  assert.equal(evaluateAdmission(base({ engines: { dsh: '^0.3.0-rc.2' } }), RT).admitted, true)
  assert.equal(evaluateAdmission(base({ engines: { dsh: '>=0.3.0-rc.2 <0.4.0-0' } }), '0.3.0').admitted, true)
  assert.equal(evaluateAdmission(base({ engines: { dsh: '>=0.3.0 <0.4.0' } }), RT).admitted, false)
  assert.equal(evaluateAdmission(base({ engines: { dsh: '^0.2.0' } }), RT).admitted, false)
})

test('without engines.dsh, every DSH peer must match; non-DSH peers are ignored', () => {
  const ok = evaluateAdmission(base({
    peerDependencies: {
      '@deepseek-ai/dsh': '^0.3.0-rc.2',
      '@deepseek-ai/dsh-web': '^0.3.0-rc.2',
      react: '^18.0.0',
      '@deepseek-ai/other': '^0.1.0',
    },
  }), RT)
  assert.equal(ok.mode, 'peers')
  assert.equal(ok.admitted, true)

  const bad = evaluateAdmission(base({
    peerDependencies: { '@deepseek-ai/dsh': '^0.3.0-rc.2', '@deepseek-ai/dsh-web': '^0.2.0' },
  }), RT)
  assert.equal(bad.admitted, false)
  assert.equal(bad.denied, true)
  assert.deepEqual(bad.requirements, { '@deepseek-ai/dsh-web': '^0.2.0' })
})

test('peerDependencies absent or with no DSH peers means no DSH constraint', () => {
  assert.equal(evaluateAdmission(base(), RT).admitted, true)
  assert.equal(evaluateAdmission(base({ peerDependencies: { react: '^18.0.0' } }), RT).admitted, true)
  assert.equal(declaredRequirements(base()).mode, 'none')
  assert.equal(declaredRequirements(base({ engines: {} })).mode, 'none')
})

test('workspace:^ / workspace:~ / workspace:* peers mean the running runtime and are admitted', () => {
  for (const range of ['workspace:^', 'workspace:~', 'workspace:*']) {
    const result = evaluateAdmission(base({ peerDependencies: { '@deepseek-ai/dsh-web': range } }), RT)
    assert.equal(result.admitted, true, range)
    assert.equal(effectivePeerRange(range, RT), RT)
  }
})

test('other workspace: peer ranges are ordinary invalid/unsatisfied semver', () => {
  for (const range of ['workspace:>=0.4.0', 'workspace:0.3.0', 'workspace:^1.0.0', 'workspace:latest']) {
    const result = evaluateAdmission(base({ peerDependencies: { '@deepseek-ai/dsh-web': range } }), RT)
    assert.equal(result.admitted, false, range)
    assert.deepEqual(result.requirements, { '@deepseek-ai/dsh-web': range })
  }
})

test('malformed peerDependencies / non-string peer ranges are malformed manifests', () => {
  for (const peers of [null, [], 'x', 42]) {
    const result = evaluateAdmission(base({ peerDependencies: peers }), RT)
    assert.equal(result.malformed, true, JSON.stringify(peers))
    assert.equal(result.runtimeValid, true)
  }
  const nonstring = evaluateAdmission(base({ peerDependencies: { '@deepseek-ai/dsh-web': 42 } }), RT)
  assert.equal(nonstring.malformed, true)
  assert.match(nonstring.error, /must be a string/)
  const nonstringOther = evaluateAdmission(base({ peerDependencies: { react: null } }), RT)
  assert.equal(nonstringOther.malformed, true, 'DSH validates every peer range value in the object')
})

test('empty and invalid peer ranges are unmet', () => {
  for (const range of ['', '   ', 'nonsense', 'workspace:bad']) {
    const result = evaluateAdmission(base({ peerDependencies: { '@deepseek-ai/dsh': range } }), RT)
    assert.equal(result.admitted, false, range)
    assert.deepEqual(result.requirements, { '@deepseek-ai/dsh': range })
  }
})

test('prereleases participate in peer ranges too', () => {
  const manifest = base({ peerDependencies: { '@deepseek-ai/dsh-web': '>=0.3.0-rc.1 <0.4.0' } })
  assert.equal(evaluateAdmission(manifest, RT).admitted, true)
  assert.equal(evaluateAdmission(manifest, '0.3.0').admitted, true)
  assert.equal(evaluateAdmission(manifest, '0.4.0').admitted, false)
})

test('missing identity is reported only when requirements are unmet', () => {
  const unmet = evaluateAdmission({ engines: { dsh: '^0.2.0' } }, RT)
  assert.equal(unmet.malformed, true)
  assert.equal(unmet.errorCode, ADMISSION_ERRORS.missingIdentity)
  assert.match(unmet.error, /name must be a non-empty string/)
  const satisfied = evaluateAdmission({ engines: { dsh: '^0.3.0-rc.2' } }, RT)
  assert.equal(satisfied.admitted, true)
  assert.equal(satisfied.malformed, false)
})

test('exact-version exemptions admit only the listed runtime for the exact name@version', () => {
  const manifest = base({ engines: { dsh: '^0.2.0' } })
  const exemptions = { 'p@1.0.0': [RT], 'p@9.9.9': [RT] }
  const granted = evaluateAdmission(manifest, RT, exemptions)
  assert.equal(granted.compatible, false)
  assert.equal(granted.exempted, true)
  assert.equal(granted.admitted, true)
  assert.equal(granted.denied, false)
  const otherRuntime = evaluateAdmission(manifest, '0.3.1', exemptions)
  assert.equal(otherRuntime.exempted, false)
  assert.equal(otherRuntime.denied, true)
  const otherVersion = evaluateAdmission(base({ version: '1.0.1', engines: { dsh: '^0.2.0' } }), RT, exemptions)
  assert.equal(otherVersion.denied, true)
  const map = new Map([['p@1.0.0', new Set([RT])]])
  assert.equal(isExempted(map, 'p', '1.0.0', RT), true)
  assert.equal(isExempted(map, 'p', '1.0.0', '0.3.0'), false)
  assert.equal(isExempted(null, 'p', '1.0.0', RT), false)
})

test('exemption is not looked up when requirements already pass', () => {
  const result = evaluateAdmission(base({ engines: { dsh: '^0.3.0-rc.2' } }), RT, { 'p@1.0.0': [RT] })
  assert.equal(result.admitted, true)
  assert.equal(result.exempted, false)
  assert.equal(result.denied, false)
})

test('invalid runtime version is structured and never admits', () => {
  for (const runtime of ['', 'not-a-version', '0.3.0xyz', 42, null, undefined]) {
    const result = evaluateAdmission(base({ engines: { dsh: '^0.3.0-rc.2' } }), runtime)
    assert.equal(result.runtimeValid, false, String(runtime))
    assert.equal(result.admitted, false)
    assert.equal(result.errorCode, ADMISSION_ERRORS.invalidRuntime)
  }
})

test('isValidVersion is strict', () => {
  for (const value of [RT, '0.3.0', '1.2.3-beta.1', 'v1.2.3']) assert.equal(isValidVersion(value), true, value)
  for (const value of ['', '0.3', '0.3.0xyz', '01.2.3', '1.2.3-01', null, 42]) assert.equal(isValidVersion(value), false, String(value))
})

test('isDshPeerName covers only the dsh package and its subpackages', () => {
  for (const name of ['@deepseek-ai/dsh', '@deepseek-ai/dsh-web', '@deepseek-ai/dsh-typert-protocol']) assert.equal(isDshPeerName(name), true)
  for (const name of ['@deepseek-ai/cordis', '@deepseek-ai/schemastery', 'react', '@deepseek-ai/other', null]) assert.equal(isDshPeerName(name), false)
})

test('declaredRequirements reports mode and malformed state without throwing', () => {
  assert.deepEqual(declaredRequirements(null), {
    mode: 'none', requirements: {}, malformed: true, error: 'Plugin manifest must be an object',
  })
  assert.equal(declaredRequirements(base({ engines: { dsh: 7 } })).malformed, true)
  assert.equal(declaredRequirements(base({ engines: { dsh: 7 } })).mode, 'engines')
  assert.equal(declaredRequirements(base({ peerDependencies: { '@deepseek-ai/dsh-web': '^0.3.0' } })).mode, 'peers')
})

test('unmetRequirements exposes declared/unmet separately and never throws on junk', () => {
  const r = unmetRequirements(base({ engines: { dsh: '^0.2.0' } }), RT)
  assert.equal(r.malformed, false)
  assert.equal(r.runtimeValid, true)
  assert.deepEqual(r.requirements, { 'engines.dsh': '^0.2.0' })
  assert.deepEqual(r.unmet, { 'engines.dsh': '^0.2.0' })
  const peer = unmetRequirements(base({ peerDependencies: { '@deepseek-ai/dsh-web': '^0.2.0', '@deepseek-ai/dsh-tools': '^0.3.0-rc.2' } }), RT)
  assert.deepEqual(peer.unmet, { '@deepseek-ai/dsh-web': '^0.2.0' })
  assert.equal(unmetRequirements(null, RT).malformed, true)
})
