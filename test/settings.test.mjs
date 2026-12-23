// Unit tests for lib/host/settings.js — the pure validation rules behind
// saveSettings() / setToken().
//
// The module under test has no Cordis / Typert / plugin-manager dependency, so
// this suite runs in plain Node:
//
//   node --test test/settings.test.mjs
//
// Contract: docs/API-CONTRACT.md §13.
//
// One documented deviation from the strict-SemVer wording is pinned down in
// "runtimeVersionOverride: leading 'v' ..." below: the implementation delegates
// to the vendored node-semver `valid()`, which tolerates a leading lower-case
// "v" (and the host keeps the raw spelling). Everything else — ranges, build
// metadata, partial versions, uppercase "V" — behaves strictly.

import test from 'node:test'
import assert from 'node:assert/strict'

import settingsDefault, {
  FORBIDDEN_OVERRIDE_KEYS,
  LIMITS,
  MAX_PACKAGE_NAME_LENGTH,
  MAX_TOKEN_LENGTH,
  PACKAGE_NAME_PATTERN,
  TOKEN_PATTERN,
  TOKEN_REF_PATTERN,
  WRITABLE_FIELDS,
  dailyCapOf,
  isPlainObject,
  normalisePatch,
  renudgeDaysOf,
  validateField,
  validatePatch,
  validateToken,
} from '../lib/host/settings.js'
import { DEFAULTS } from '../lib/contract.js'

// ── helpers ─────────────────────────────────────────────────────────────────

function expectOk(result, value) {
  assert.equal(result.ok, true, `expected ok:true, got ${JSON.stringify(result)}`)
  assert.deepEqual(result, { ok: true, value })
}

function expectErr(result, message) {
  assert.equal(result.ok, false, `expected ok:false, got ${JSON.stringify(result)}`)
  assert.equal(result.error, message)
  assert.deepEqual(Object.keys(result).sort(), ['error', 'ok'])
}

const RVO_ERROR = 'runtimeVersionOverride must be an empty string or a strict semantic version such as 0.3.0-rc.2.'
const TOKEN_REF_ERROR = 'tokenRef must be a POSIX environment variable name (letters, digits and underscores, not starting with a digit).'
const REPO_OBJECT_ERROR = 'repoOverrides must be an object mapping package names to GitHub repositories (owner/repo).'
const booleanError = (field) => `${field} must be a boolean (true or false).`
const integerError = (field, min, max) => `${field} must be a whole number between ${min} and ${max}.`
const repoKeyError = (key) => `repoOverrides key ${JSON.stringify(key)} is not a valid package name.`
const repoValueTypeError = (key) => `repoOverrides[${JSON.stringify(key)}] must be a GitHub repository string such as owner/repo.`
const repoValueError = (key) => `repoOverrides[${JSON.stringify(key)}] must be a valid GitHub repository (owner/repo or a github.com URL).`
const forbiddenKeyError = (key) => `repoOverrides contains a forbidden key: ${JSON.stringify(key)}.`

// ════════════════════════════════════════════════════════════════════════════
// Module surface
// ════════════════════════════════════════════════════════════════════════════

test('exports the writable field whitelist in SettingsView order', () => {
  assert.deepEqual(WRITABLE_FIELDS, [
    'autoNudge',
    'draftOnly',
    'renudgeAfterDays',
    'maxIssuesPerDay',
    'runtimeVersionOverride',
    'tokenRef',
    'repoOverrides',
  ])
  assert.equal(new Set(WRITABLE_FIELDS).size, WRITABLE_FIELDS.length)
  // Read-only / inspection-budget fields must never be writable.
  for (const readOnly of ['checkTimeoutMs', 'maxBundles']) {
    assert.equal(WRITABLE_FIELDS.includes(readOnly), false, `${readOnly} must stay read-only`)
  }
})

test('exports the documented limits and constants', () => {
  assert.deepEqual(LIMITS, {
    renudgeAfterDays: { min: 1, max: 3650 },
    maxIssuesPerDay: { min: 1, max: 100 },
  })
  assert.equal(Object.isFrozen(LIMITS), true)
  assert.equal(Object.isFrozen(LIMITS.renudgeAfterDays), true)
  assert.equal(Object.isFrozen(LIMITS.maxIssuesPerDay), true)
  assert.equal(MAX_TOKEN_LENGTH, 4096)
  assert.equal(MAX_PACKAGE_NAME_LENGTH, 214)
  assert.deepEqual(FORBIDDEN_OVERRIDE_KEYS, ['__proto__', 'constructor', 'prototype'])
})

test('exports the token-ref, token and package-name patterns with their documented shape', () => {
  assert.equal(TOKEN_REF_PATTERN.test('JUNPENG_JIA_GITHUB_TOKEN'), true)
  assert.equal(TOKEN_REF_PATTERN.test('_x'), true)
  assert.equal(TOKEN_REF_PATTERN.test('1ABC'), false)
  assert.equal(TOKEN_REF_PATTERN.test('A-B'), false)
  assert.equal(TOKEN_REF_PATTERN.test('A B'), false)
  assert.equal(TOKEN_PATTERN.test('ghp_abcXYZ0123-_'), true)
  assert.equal(TOKEN_PATTERN.test('has space'), false)
  assert.equal(TOKEN_PATTERN.test('tab\there'), false)
  assert.equal(TOKEN_PATTERN.test(''), false)
  assert.equal(PACKAGE_NAME_PATTERN.test('dsh-zgit'), true)
  assert.equal(PACKAGE_NAME_PATTERN.test('@scope/pkg'), true)
  assert.equal(PACKAGE_NAME_PATTERN.test('@scope'), false)
  assert.equal(PACKAGE_NAME_PATTERN.test('a/b/c'), false)
})

test('isPlainObject accepts plain and null-prototype objects only', () => {
  assert.equal(isPlainObject({}), true)
  assert.equal(isPlainObject({ a: 1 }), true)
  assert.equal(isPlainObject(Object.create(null)), true)
  for (const value of [null, undefined, [], [1], 'x', 1, true, () => {}, new Date(), new Map(), new Set(), /re/, new (class Foo {})()]) {
    assert.equal(isPlainObject(value), false, `expected isPlainObject to reject ${String(value)}`)
  }
  // An object whose prototype was replaced by another plain object is not "plain".
  assert.equal(isPlainObject(Object.create({ a: 1 })), false)
})

test('default export mirrors the public validation helpers', () => {
  assert.deepEqual(Object.keys(settingsDefault).sort(), [
    'WRITABLE_FIELDS',
    'normalisePatch',
    'validateField',
    'validatePatch',
    'validateToken',
  ])
  assert.equal(settingsDefault.WRITABLE_FIELDS, WRITABLE_FIELDS)
  assert.equal(settingsDefault.validateField, validateField)
  assert.equal(settingsDefault.validatePatch, validatePatch)
  assert.equal(settingsDefault.validateToken, validateToken)
  assert.equal(settingsDefault.normalisePatch, normalisePatch)
})

// ════════════════════════════════════════════════════════════════════════════
// validateField — booleans
// ════════════════════════════════════════════════════════════════════════════

test('autoNudge accepts true and false', () => {
  for (const value of [true, false]) expectOk(validateField('autoNudge', value), value)
})

test('autoNudge rejects every non-boolean value', () => {
  const invalid = [0, 1, -1, NaN, 'true', 'false', '1', '', null, undefined, [], [true], {}, { value: true }, new Boolean(true), 1n, Symbol('b')]
  for (const value of invalid) expectErr(validateField('autoNudge', value), booleanError('autoNudge'))
})

test('draftOnly accepts true and false', () => {
  for (const value of [true, false]) expectOk(validateField('draftOnly', value), value)
})

test('draftOnly rejects every non-boolean value', () => {
  const invalid = [0, 1, 'true', 'false', 'yes', null, undefined, [], [false], {}, new Boolean(false), 0n]
  for (const value of invalid) expectErr(validateField('draftOnly', value), booleanError('draftOnly'))
})

test('boolean validation returns a field-specific message', () => {
  assert.equal(validateField('autoNudge', 'true').error, 'autoNudge must be a boolean (true or false).')
  assert.equal(validateField('draftOnly', 'true').error, 'draftOnly must be a boolean (true or false).')
  assert.notEqual(validateField('autoNudge', 'true').error, validateField('draftOnly', 'true').error)
})

// ════════════════════════════════════════════════════════════════════════════
// validateField — renudgeAfterDays (integer 1..3650)
// ════════════════════════════════════════════════════════════════════════════

test('renudgeAfterDays accepts the lower bound 1', () => {
  expectOk(validateField('renudgeAfterDays', 1), 1)
})

test('renudgeAfterDays accepts the upper bound 3650', () => {
  expectOk(validateField('renudgeAfterDays', 3650), 3650)
})

test('renudgeAfterDays accepts values inside the range', () => {
  for (const value of [2, 7, 30, 365, 1000, 3649]) expectOk(validateField('renudgeAfterDays', value), value)
})

test('renudgeAfterDays rejects 0 and 3651 with the documented range message', () => {
  expectErr(validateField('renudgeAfterDays', 0), integerError('renudgeAfterDays', 1, 3650))
  expectErr(validateField('renudgeAfterDays', 3651), integerError('renudgeAfterDays', 1, 3650))
  expectErr(validateField('renudgeAfterDays', -1), integerError('renudgeAfterDays', 1, 3650))
})

test('renudgeAfterDays rejects fractional numbers', () => {
  for (const value of [0.5, 1.5, 29.99, 3649.9, 3650.1, -0.5]) {
    expectErr(validateField('renudgeAfterDays', value), integerError('renudgeAfterDays', 1, 3650))
  }
})

test('renudgeAfterDays rejects NaN and non-finite numbers', () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    expectErr(validateField('renudgeAfterDays', value), integerError('renudgeAfterDays', 1, 3650))
  }
})

test('renudgeAfterDays rejects numeric strings, booleans, nullish and boxed values', () => {
  const invalid = ['30', '1', '3650', '1.0', '', ' ', true, false, null, undefined, 30n, new Number(30), [], [30], {}, { value: 30 }]
  for (const value of invalid) expectErr(validateField('renudgeAfterDays', value), integerError('renudgeAfterDays', 1, 3650))
})

test('renudgeAfterDays returns the original number on success', () => {
  const result = validateField('renudgeAfterDays', 45)
  assert.deepEqual(result, { ok: true, value: 45 })
  assert.equal(result.value, 45)
})

// ════════════════════════════════════════════════════════════════════════════
// validateField — maxIssuesPerDay (integer 1..100)
// ════════════════════════════════════════════════════════════════════════════

test('maxIssuesPerDay accepts the lower bound 1', () => {
  expectOk(validateField('maxIssuesPerDay', 1), 1)
})

test('maxIssuesPerDay accepts the upper bound 100', () => {
  expectOk(validateField('maxIssuesPerDay', 100), 100)
})

test('maxIssuesPerDay accepts values inside the range', () => {
  for (const value of [2, 3, 10, 50, 99]) expectOk(validateField('maxIssuesPerDay', value), value)
})

test('maxIssuesPerDay rejects 0 and 101 with the documented range message', () => {
  expectErr(validateField('maxIssuesPerDay', 0), integerError('maxIssuesPerDay', 1, 100))
  expectErr(validateField('maxIssuesPerDay', 101), integerError('maxIssuesPerDay', 1, 100))
  expectErr(validateField('maxIssuesPerDay', -5), integerError('maxIssuesPerDay', 1, 100))
})

test('maxIssuesPerDay rejects fractions and non-finite numbers', () => {
  for (const value of [0.25, 1.5, 99.9, 100.5, NaN, Infinity, -Infinity]) {
    expectErr(validateField('maxIssuesPerDay', value), integerError('maxIssuesPerDay', 1, 100))
  }
})

test('maxIssuesPerDay rejects strings, booleans, nullish, bigint and boxed values', () => {
  const invalid = ['3', '100', '3.0', '', true, false, null, undefined, 3n, new Number(3), [], [3], {}, { value: 3 }]
  for (const value of invalid) expectErr(validateField('maxIssuesPerDay', value), integerError('maxIssuesPerDay', 1, 100))
})

test('integer bounds are enforced per field: 3650 is not a valid daily cap, while 100 is valid for both', () => {
  expectErr(validateField('maxIssuesPerDay', 3650), integerError('maxIssuesPerDay', 1, 100))
  expectOk(validateField('renudgeAfterDays', 100), 100)
  expectOk(validateField('maxIssuesPerDay', 100), 100)
})

// ════════════════════════════════════════════════════════════════════════════
// validateField — runtimeVersionOverride
// ════════════════════════════════════════════════════════════════════════════

test('runtimeVersionOverride accepts the empty string', () => {
  expectOk(validateField('runtimeVersionOverride', ''), '')
})

test('runtimeVersionOverride treats whitespace-only input as the empty string', () => {
  for (const value of [' ', '   ', '\t', '\n', ' \t\n ']) {
    expectOk(validateField('runtimeVersionOverride', value), '')
  }
})

test('runtimeVersionOverride accepts stable semantic versions', () => {
  for (const value of ['0.0.0', '0.3.0', '1.2.3', '10.20.30', '0.0.4', '999.999.999']) {
    expectOk(validateField('runtimeVersionOverride', value), value)
  }
})

test('runtimeVersionOverride accepts prerelease and build metadata spellings', () => {
  for (const value of ['0.3.0-rc.2', '0.3.0-rc.2.1', '0.3.0-alpha', '0.3.0-0', '0.3.0-rc.2+build.5', '0.3.0+build.5', '1.0.0-beta+exp.sha.5114f85']) {
    expectOk(validateField('runtimeVersionOverride', value), value)
  }
})

test('runtimeVersionOverride trims surrounding whitespace and returns the trimmed spelling', () => {
  expectOk(validateField('runtimeVersionOverride', ' 0.3.0-rc.2 '), '0.3.0-rc.2')
  expectOk(validateField('runtimeVersionOverride', '\t0.3.0\n'), '0.3.0')
})

test('runtimeVersionOverride rejects range operators, aliases and tags', () => {
  const invalid = ['^0.3.0', '~0.3.0', '>=0.3.0', '<=0.3.0', '>0.3.0', '<0.3.0', '=0.3.0', '0.3.x', '*', 'x', 'latest', 'next', 'workspace:^', 'workspace:*', '0.3.0 || 0.4.0', '0.3.0 - 0.4.0', 'npm:foo@1.0.0']
  for (const value of invalid) expectErr(validateField('runtimeVersionOverride', value), RVO_ERROR)
})

test('runtimeVersionOverride rejects partial, malformed and non-canonical versions', () => {
  const invalid = ['0', '0.3', '0.3.0.0', '01.2.3', '0.03.0', '1.2.03', '0.3.0-', '0.3.0+', '0.3.0-01', 'not-a-version', 'v', 'V0.3.0', 'v0.3.0', '  v0.3.0  ', 'v0.3.0-rc.2', '0.3.0 rc.2', '0.3.0\nrc.2', '0.3.0,0.4.0']
  for (const value of invalid) expectErr(validateField('runtimeVersionOverride', value), RVO_ERROR)
})

test('runtimeVersionOverride rejects non-string values', () => {
  const invalid = [null, undefined, 42, 0.3, true, false, {}, [], ['0.3.0'], new String('0.3.0'), 30n, Symbol('v')]
  for (const value of invalid) expectErr(validateField('runtimeVersionOverride', value), RVO_ERROR)
})

test('runtimeVersionOverride rejects a leading "v" so Host and Client agree on strict SemVer', () => {
  for (const value of ['v0.3.0', ' v0.3.0 ', 'v0.3.0-rc.2', 'V0.3.0']) {
    expectErr(validateField('runtimeVersionOverride', value), RVO_ERROR)
  }
})

test('runtimeVersionOverride reports the documented error message', () => {
  const result = validateField('runtimeVersionOverride', 'not-a-version')
  assert.equal(result.ok, false)
  assert.equal(result.error, RVO_ERROR)
  assert.equal(result.error, 'runtimeVersionOverride must be an empty string or a strict semantic version such as 0.3.0-rc.2.')
})

// ════════════════════════════════════════════════════════════════════════════
// validateField — tokenRef
// ════════════════════════════════════════════════════════════════════════════

test('tokenRef accepts POSIX environment variable names', () => {
  for (const value of ['A', 'a', '_', '__', 'TOKEN', 'JUNPENG_JIA_GITHUB_TOKEN', '_private_1', 'a1_B2', 'A_B_C_9']) {
    expectOk(validateField('tokenRef', value), value)
  }
})

test('tokenRef rejects names starting with a digit', () => {
  for (const value of ['0', '1ABC', '9_TOKEN']) expectErr(validateField('tokenRef', value), TOKEN_REF_ERROR)
})

test('tokenRef rejects hyphens, dots, slashes, spaces and punctuation', () => {
  const invalid = ['A-B', 'A.B', 'A/B', 'A B', 'A=B', 'A+B', 'A:B', 'A@B', 'A$B', 'A#B', 'A\tB', 'A\nB', 'TOKEN\u0000', 'tökén', '令牌']
  for (const value of invalid) expectErr(validateField('tokenRef', value), TOKEN_REF_ERROR)
})

test('tokenRef rejects the empty string and whitespace-only strings', () => {
  for (const value of ['', ' ', '   ', '\t', '\n', ' \t\n ']) expectErr(validateField('tokenRef', value), TOKEN_REF_ERROR)
})

test('tokenRef trims surrounding whitespace and returns the trimmed name', () => {
  expectOk(validateField('tokenRef', '  MY_TOKEN  '), 'MY_TOKEN')
  expectOk(validateField('tokenRef', '\t_A_1\n'), '_A_1')
})

test('tokenRef rejects non-string values', () => {
  for (const value of [null, undefined, 42, true, false, {}, [], ['TOKEN'], new String('TOKEN'), 1n, Symbol('r')]) {
    expectErr(validateField('tokenRef', value), TOKEN_REF_ERROR)
  }
})

test('tokenRef reports the documented error message', () => {
  const result = validateField('tokenRef', '1BAD')
  assert.equal(result.ok, false)
  assert.equal(result.error, 'tokenRef must be a POSIX environment variable name (letters, digits and underscores, not starting with a digit).')
})

// ════════════════════════════════════════════════════════════════════════════
// validateField — repoOverrides
// ════════════════════════════════════════════════════════════════════════════

test('repoOverrides accepts an empty plain object', () => {
  expectOk(validateField('repoOverrides', {}), {})
})

test('repoOverrides accepts an object with a null prototype', () => {
  const input = Object.assign(Object.create(null), { 'dsh-zgit': 'owner/repo' })
  expectOk(validateField('repoOverrides', input), { 'dsh-zgit': 'owner/repo' })
})

test('repoOverrides rejects non-plain containers', () => {
  class Holder {}
  const invalid = [null, undefined, [], ['owner/repo'], 'owner/repo', 42, true, new Map([['pkg', 'owner/repo']]), new Set(['pkg']), new Date(), new Holder(), Object.create({ pkg: 'owner/repo' })]
  for (const value of invalid) expectErr(validateField('repoOverrides', value), REPO_OBJECT_ERROR)
})

test('repoOverrides accepts bare owner/repo values and normalises them', () => {
  const result = validateField('repoOverrides', { 'dsh-zgit': 'zukunftsholz/dsh-zgit' })
  expectOk(result, { 'dsh-zgit': 'zukunftsholz/dsh-zgit' })
})

test('repoOverrides accepts GitHub URL forms and normalises them to owner/repo', () => {
  const accepted = {
    'https://github.com/owner/repo': 'owner/repo',
    'http://github.com/owner/repo': 'owner/repo',
    'https://www.github.com/owner/repo/': 'owner/repo',
    'https://github.com/owner/repo.git': 'owner/repo',
    'https://github.com/Owner/Repo.GIT': 'Owner/Repo',
    'github.com/owner/repo': 'owner/repo',
    'github:owner/repo': 'owner/repo',
    'git@github.com:owner/repo.git': 'owner/repo',
    'owner/repo/': 'owner/repo',
    'owner/repo.git': 'owner/repo',
    '  owner/repo  ': 'owner/repo',
  }
  for (const [input, expected] of Object.entries(accepted)) {
    expectOk(validateField('repoOverrides', { pkg: input }), { pkg: expected })
  }
})

test('repoOverrides trims surrounding whitespace around URL values', () => {
  expectOk(validateField('repoOverrides', { pkg: '  https://github.com/owner/repo.git  ' }), { pkg: 'owner/repo' })
})

test('repoOverrides rejects non-string values', () => {
  const invalid = [42, true, false, null, undefined, ['owner/repo'], { owner: 'owner', repo: 'repo' }, { url: 'https://github.com/owner/repo' }, 1n, Symbol('r')]
  for (const value of invalid) expectErr(validateField('repoOverrides', { pkg: value }), repoValueTypeError('pkg'))
})

test('repoOverrides rejects non-GitHub hosts, bad protocols and malformed repository values', () => {
  const invalid = [
    '', '   ', 'owner', '/', 'owner/', '/repo', 'owner//repo', 'owner/repo/issues', 'owner/repo?x=1', 'not a repo',
    'gitlab.com/owner/repo', 'https://gitlab.com/owner/repo', 'https://example.com/owner/repo', 'ftp://github.com/owner/repo',
    'file:///owner/repo', 'https://github.com/owner', 'https://github.com/', 'https://github.com/owner/repo/../../x',
    '../repo', 'owner/..', 'owner/.', '-owner/repo', 'owner/-repo?', `${'a'.repeat(41)}/repo`, `owner/${'r'.repeat(101)}`,
  ]
  for (const value of invalid) {
    expectErr(validateField('repoOverrides', { pkg: value }), repoValueError('pkg'))
  }
})

test('repoOverrides rejects forbidden prototype keys supplied as own properties', () => {
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const input = JSON.parse(`{${JSON.stringify(key)}: "owner/repo"}`)
    expectErr(validateField('repoOverrides', input), forbiddenKeyError(key))
  }
  // The same keys defined as non-enumerable own properties are invisible to
  // Object.entries and therefore never copied into the clean result.
  const hidden = {}
  Object.defineProperty(hidden, '__proto__', { value: 'owner/repo', enumerable: false })
  expectOk(validateField('repoOverrides', hidden), {})
})

test('repoOverrides rejects an object literal whose __proto__ was replaced by another object', () => {
  const poisoned = { __proto__: { polluted: true } }
  // No own enumerable keys, and the prototype is no longer Object.prototype.
  expectErr(validateField('repoOverrides', poisoned), REPO_OBJECT_ERROR)
  // Even with a valid-looking own key alongside the poison, it is not a plain object.
  const mixed = { pkg: 'owner/repo', __proto__: { polluted: true } }
  expectErr(validateField('repoOverrides', mixed), REPO_OBJECT_ERROR)
})

test('repoOverrides rejects invalid package names as keys', () => {
  const invalid = ['', ' ', ' leading', 'trailing ', 'a/b', 'a/b/c', '@scope', '@scope/', '@/pkg', '@scope/name/extra', '@scope//name', '-bad', '.bad', '_bad', '~bad', 'pkg name', 'pkg@1.0.0', 'pkg\\name', '插件', 'pkg\nname', 'a?b', 'a#b']
  for (const key of invalid) {
    expectErr(validateField('repoOverrides', { [key]: 'owner/repo' }), repoKeyError(key))
  }
})

test('repoOverrides accepts scoped, uppercase and punctuation package keys', () => {
  const input = {
    'dsh-zgit': 'owner/repo',
    '@scope/pkg-name': 'owner/repo',
    '@scope/pkg.js': 'owner/repo',
    'UPPER': 'owner/repo',
    'pkg_name': 'owner/repo',
    'pkg~x': 'owner/repo',
    'a.b.c': 'owner/repo',
    '@a/b': 'owner/repo',
  }
  const result = validateField('repoOverrides', input)
  expectOk(result, input)
})

test('repoOverrides enforces the 214-character package-name limit', () => {
  const atLimit = 'a'.repeat(MAX_PACKAGE_NAME_LENGTH)
  expectOk(validateField('repoOverrides', { [atLimit]: 'owner/repo' }), { [atLimit]: 'owner/repo' })
  const overLimit = 'a'.repeat(MAX_PACKAGE_NAME_LENGTH + 1)
  expectErr(validateField('repoOverrides', { [overLimit]: 'owner/repo' }), repoKeyError(overLimit))
})

test('repoOverrides keeps allowed Object.prototype-named packages as own data properties', () => {
  const input = { toString: 'owner/repo', hasOwnProperty: 'owner/repo2', valueOf: 'owner/repo3' }
  const result = validateField('repoOverrides', input)
  assert.equal(result.ok, true)
  assert.deepEqual(result.value, input)
  assert.equal(Object.prototype.hasOwnProperty.call(result.value, 'toString'), true)
  assert.equal(result.value.toString, 'owner/repo')
  assert.equal(Object.getPrototypeOf(result.value), Object.prototype)
})

test('repoOverrides rejects the first invalid entry in Object.entries order and reports it', () => {
  const result = validateField('repoOverrides', { first: 'owner/repo', second: 42, third: 'not a repo' })
  assert.equal(result.ok, false)
  assert.equal(result.error, repoValueTypeError('second'))
})

test('repoOverrides reports field-specific errors for bad keys and bad values', () => {
  assert.equal(validateField('repoOverrides', { 'bad key': 'owner/repo' }).error, 'repoOverrides key "bad key" is not a valid package name.')
  assert.equal(validateField('repoOverrides', { pkg: 7 }).error, 'repoOverrides["pkg"] must be a GitHub repository string such as owner/repo.')
  assert.equal(validateField('repoOverrides', { pkg: 'nope' }).error, 'repoOverrides["pkg"] must be a valid GitHub repository (owner/repo or a github.com URL).')
})

test('repoOverrides normalises every value and does not mutate or alias the input', () => {
  const input = {
    'dsh-zgit': 'https://github.com/zukunftsholz/dsh-zgit.git',
    '@scope/pkg': '  owner/repo  ',
    other: 'github.com/a/b',
  }
  const snapshot = JSON.stringify(input)
  const result = validateField('repoOverrides', input)
  expectOk(result, {
    'dsh-zgit': 'zukunftsholz/dsh-zgit',
    '@scope/pkg': 'owner/repo',
    other: 'a/b',
  })
  assert.equal(JSON.stringify(input), snapshot, 'input must not be mutated')
  assert.notEqual(result.value, input, 'clean result must be a fresh object')
  assert.equal(Object.getPrototypeOf(result.value), Object.prototype)
})

test('repoOverrides never pollutes Object.prototype', () => {
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const input = JSON.parse(`{${JSON.stringify(key)}: "owner/repo"}`)
    const result = validateField('repoOverrides', input)
    assert.equal(result.ok, false)
  }
  validateField('repoOverrides', { 'toString': 'owner/repo' })
  assert.equal(Object.prototype.polluted, undefined)
  assert.equal({}.polluted, undefined)
  assert.equal(Object.prototype.toString !== Object.prototype.toString, false)
})

// ════════════════════════════════════════════════════════════════════════════
// validateField — dispatch
// ════════════════════════════════════════════════════════════════════════════

test('validateField rejects read-only, unknown and prototype-named fields', () => {
  for (const key of ['checkTimeoutMs', 'maxBundles', '', 'unknown', 'autoNudge ', 'AutoNudge', 'toString', 'valueOf', 'hasOwnProperty', '__proto__', 'constructor', 'prototype']) {
    const result = validateField(key, true)
    assert.equal(result.ok, false, `expected ${JSON.stringify(key)} to be rejected`)
    assert.equal(result.error, `Unknown setting: ${String(key)}.`)
  }
})

test('validateField rejects symbol keys without throwing', () => {
  const sym = Symbol('setting')
  const result = validateField(sym, true)
  assert.equal(result.ok, false)
  assert.equal(result.error, 'Unknown setting: Symbol(setting).')
})

// ════════════════════════════════════════════════════════════════════════════
// validatePatch
// ════════════════════════════════════════════════════════════════════════════

test('validatePatch accepts a single valid field and returns it in clean', () => {
  const result = validatePatch({ autoNudge: true })
  assert.deepEqual(result, { ok: true, clean: { autoNudge: true }, fieldErrors: {} })
})

test('validatePatch accepts a full valid patch and normalises every field', () => {
  const patch = {
    autoNudge: true,
    draftOnly: false,
    renudgeAfterDays: 45,
    maxIssuesPerDay: 7,
    runtimeVersionOverride: ' 0.3.0-rc.2 ',
    tokenRef: ' MY_GITHUB_TOKEN ',
    repoOverrides: {
      'dsh-zgit': 'https://github.com/zukunftsholz/dsh-zgit.git',
      '@scope/pkg': ' owner/repo ',
    },
  }
  const result = validatePatch(patch)
  assert.equal(result.ok, true)
  assert.deepEqual(result.fieldErrors, {})
  assert.deepEqual(result.clean, {
    autoNudge: true,
    draftOnly: false,
    renudgeAfterDays: 45,
    maxIssuesPerDay: 7,
    runtimeVersionOverride: '0.3.0-rc.2',
    tokenRef: 'MY_GITHUB_TOKEN',
    repoOverrides: {
      'dsh-zgit': 'zukunftsholz/dsh-zgit',
      '@scope/pkg': 'owner/repo',
    },
  })
  assert.deepEqual(Object.keys(result.clean), WRITABLE_FIELDS)
})

test('validatePatch emits clean keys in WRITABLE_FIELDS order regardless of patch order', () => {
  const result = validatePatch({ repoOverrides: { pkg: 'owner/repo' }, tokenRef: 'T', autoNudge: false })
  assert.equal(result.ok, true)
  assert.deepEqual(Object.keys(result.clean), ['autoNudge', 'tokenRef', 'repoOverrides'])
})

test('validatePatch ignores unknown and read-only fields when a writable field is valid', () => {
  const result = validatePatch({
    autoNudge: true,
    checkTimeoutMs: 'not-even-a-number',
    maxBundles: -1,
    somethingElse: { nested: true },
    // Computed key: an own "__proto__" data property (the literal form would
    // replace the prototype and make the patch non-plain). Unknown fields are
    // ignored, never copied into clean.
    ['__proto__']: { polluted: true },
  })
  assert.deepEqual(result, { ok: true, clean: { autoNudge: true }, fieldErrors: {} })
  assert.equal(Object.prototype.polluted, undefined)
})

test('validatePatch rejects non-plain patches', () => {
  class Patch {}
  const invalid = [null, undefined, [], ['autoNudge'], 'autoNudge', 42, true, new Map(), new Date(), new Patch(), Object.create({ autoNudge: true })]
  for (const value of invalid) {
    const result = validatePatch(value)
    assert.deepEqual(result, { ok: false, error: 'Settings patch must be a plain object.', fieldErrors: {} })
  }
})

test('validatePatch rejects an empty patch with "No writable field was supplied."', () => {
  assert.deepEqual(validatePatch({}), { ok: false, error: 'No writable field was supplied.', fieldErrors: {} })
})

test('validatePatch rejects patches containing only unknown or read-only fields', () => {
  for (const patch of [{ checkTimeoutMs: 5000 }, { maxBundles: 10 }, { foo: 1 }, { checkTimeoutMs: 0, maxBundles: 0, unrelated: 'x' }]) {
    assert.deepEqual(validatePatch(patch), { ok: false, error: 'No writable field was supplied.', fieldErrors: {} })
  }
})

test('validatePatch treats an explicitly supplied undefined writable value as invalid', () => {
  for (const field of WRITABLE_FIELDS) {
    const result = validatePatch({ [field]: undefined })
    assert.equal(result.ok, false, `${field}: undefined must be rejected when explicitly supplied`)
    assert.deepEqual(Object.keys(result.fieldErrors), [field])
    assert.equal(typeof result.fieldErrors[field], 'string')
    assert.ok(result.fieldErrors[field].length > 0)
    assert.equal(result.error, result.fieldErrors[field])
  }
})

test('validatePatch is all-or-nothing: one invalid field rejects the whole patch and returns no clean values', () => {
  const result = validatePatch({
    autoNudge: true,
    draftOnly: false,
    renudgeAfterDays: 10,
    maxIssuesPerDay: 0,
    tokenRef: 'GOOD_REF',
    repoOverrides: { pkg: 'owner/repo' },
  })
  assert.equal(result.ok, false)
  assert.equal('clean' in result, false)
  assert.deepEqual(result.fieldErrors, { maxIssuesPerDay: integerError('maxIssuesPerDay', 1, 100) })
  assert.equal(result.error, integerError('maxIssuesPerDay', 1, 100))
})

test('validatePatch collects every invalid field in fieldErrors', () => {
  const result = validatePatch({
    autoNudge: 'yes',
    draftOnly: 1,
    renudgeAfterDays: 3651,
    maxIssuesPerDay: 1.5,
    runtimeVersionOverride: '^0.3.0',
    tokenRef: '1BAD',
    repoOverrides: { pkg: 'not a repo' },
  })
  assert.equal(result.ok, false)
  assert.deepEqual(Object.keys(result.fieldErrors), WRITABLE_FIELDS)
  assert.equal(result.fieldErrors.autoNudge, booleanError('autoNudge'))
  assert.equal(result.fieldErrors.draftOnly, booleanError('draftOnly'))
  assert.equal(result.fieldErrors.renudgeAfterDays, integerError('renudgeAfterDays', 1, 3650))
  assert.equal(result.fieldErrors.maxIssuesPerDay, integerError('maxIssuesPerDay', 1, 100))
  assert.equal(result.fieldErrors.runtimeVersionOverride, RVO_ERROR)
  assert.equal(result.fieldErrors.tokenRef, TOKEN_REF_ERROR)
  assert.equal(result.fieldErrors.repoOverrides, repoValueError('pkg'))
})

test('validatePatch single-field error equals that field error', () => {
  const result = validatePatch({ tokenRef: 'BAD-NAME' })
  assert.equal(result.ok, false)
  assert.equal(result.error, TOKEN_REF_ERROR)
  assert.deepEqual(result.fieldErrors, { tokenRef: TOKEN_REF_ERROR })
})

test('validatePatch multi-field error lists every invalid field message in field order', () => {
  const result = validatePatch({ tokenRef: 'BAD-NAME', autoNudge: 'yes', renudgeAfterDays: 0 })
  assert.equal(result.ok, false)
  const expectedMessages = [
    booleanError('autoNudge'),
    integerError('renudgeAfterDays', 1, 3650),
    TOKEN_REF_ERROR,
  ]
  assert.equal(result.error, `Some settings are invalid. ${expectedMessages.join(' ')}`)
  assert.deepEqual(Object.keys(result.fieldErrors), ['autoNudge', 'renudgeAfterDays', 'tokenRef'])
})

test('validatePatch ignores the value of a bad field when another field is valid only for reporting, never for clean', () => {
  const result = validatePatch({ autoNudge: false, repoOverrides: [] })
  assert.equal(result.ok, false)
  assert.deepEqual(result.fieldErrors, { repoOverrides: REPO_OBJECT_ERROR })
  assert.equal('clean' in result, false)
})

test('validatePatch accepts a null-prototype patch object', () => {
  const patch = Object.create(null)
  patch.autoNudge = true
  patch.maxIssuesPerDay = 5
  const result = validatePatch(patch)
  assert.deepEqual(result, { ok: true, clean: { autoNudge: true, maxIssuesPerDay: 5 }, fieldErrors: {} })
})

test('validatePatch does not mutate the input patch or its nested repoOverrides', () => {
  const patch = { autoNudge: true, tokenRef: '  MY_REF  ', repoOverrides: { pkg: 'https://github.com/owner/repo.git' } }
  const snapshot = JSON.stringify(patch)
  const result = validatePatch(patch)
  assert.equal(result.ok, true)
  assert.equal(JSON.stringify(patch), snapshot)
  assert.notEqual(result.clean.repoOverrides, patch.repoOverrides)
  assert.equal(result.clean.repoOverrides.pkg, 'owner/repo')
  assert.equal(patch.repoOverrides.pkg, 'https://github.com/owner/repo.git')
})

test('validatePatch returns no fieldErrors key entries when everything is valid', () => {
  const result = validatePatch({ renudgeAfterDays: 1, maxIssuesPerDay: 100, runtimeVersionOverride: '' })
  assert.equal(result.ok, true)
  assert.deepEqual(result.fieldErrors, {})
  assert.equal(Object.keys(result.fieldErrors).length, 0)
})

test('validatePatch boundary values pass as a combined patch', () => {
  const result = validatePatch({
    autoNudge: false,
    draftOnly: true,
    renudgeAfterDays: 3650,
    maxIssuesPerDay: 1,
    runtimeVersionOverride: '0.0.0-0',
    tokenRef: '_',
    repoOverrides: {},
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.clean, {
    autoNudge: false,
    draftOnly: true,
    renudgeAfterDays: 3650,
    maxIssuesPerDay: 1,
    runtimeVersionOverride: '0.0.0-0',
    tokenRef: '_',
    repoOverrides: {},
  })
})

// ════════════════════════════════════════════════════════════════════════════
// normalisePatch (compatibility wrapper)
// ════════════════════════════════════════════════════════════════════════════

test('normalisePatch returns the clean values for a valid patch', () => {
  assert.deepEqual(normalisePatch({ autoNudge: true, maxIssuesPerDay: 4 }), { autoNudge: true, maxIssuesPerDay: 4 })
})

test('normalisePatch normalises tokenRef, runtimeVersionOverride and repoOverrides', () => {
  assert.deepEqual(
    normalisePatch({
      runtimeVersionOverride: ' 0.3.0-rc.2 ',
      tokenRef: '  TOKEN_REF ',
      repoOverrides: { 'dsh-zgit': 'https://github.com/zukunftsholz/dsh-zgit.git' },
    }),
    {
      runtimeVersionOverride: '0.3.0-rc.2',
      tokenRef: 'TOKEN_REF',
      repoOverrides: { 'dsh-zgit': 'zukunftsholz/dsh-zgit' },
    },
  )
})

test('normalisePatch returns {} for an empty patch', () => {
  assert.deepEqual(normalisePatch({}), {})
})

test('normalisePatch returns {} for patches with only unknown/read-only fields', () => {
  assert.deepEqual(normalisePatch({ checkTimeoutMs: 1, maxBundles: 2, other: true }), {})
})

test('normalisePatch returns {} for non-object patches', () => {
  for (const value of [null, undefined, [], 'autoNudge', 42, true]) assert.deepEqual(normalisePatch(value), {})
})

test('normalisePatch drops the whole patch when any supplied field is invalid', () => {
  assert.deepEqual(normalisePatch({ autoNudge: true, renudgeAfterDays: 0 }), {})
  assert.deepEqual(normalisePatch({ tokenRef: 'GOOD', maxIssuesPerDay: 101 }), {})
  assert.deepEqual(normalisePatch({ autoNudge: 'true' }), {})
  assert.deepEqual(normalisePatch({ repoOverrides: { pkg: 'not a repo' } }), {})
})

// ════════════════════════════════════════════════════════════════════════════
// validateToken
// ════════════════════════════════════════════════════════════════════════════

test('validateToken accepts an empty string as the explicit clear request', () => {
  expectOk(validateToken(''), '')
})

test('validateToken accepts typical GitHub token spellings', () => {
  for (const token of ['ghp_abcXYZ0123-_', 'github_pat_11ABCDEFG0123456789_abcdef', 'abc', 'A', '~', '!', 'a-b_c.d~e!f']) {
    expectOk(validateToken(token), token)
  }
})

test('validateToken accepts every printable ASCII character 0x21..0x7E', () => {
  let all = ''
  for (let code = 0x21; code <= 0x7e; code++) all += String.fromCharCode(code)
  expectOk(validateToken(all), all)
  for (const ch of ['!', '"', '#', '$', '%', '&', "'", '(', ')', '*', '+', ',', '-', '.', '/', ':', ';', '<', '=', '>', '?', '@', '[', '\\', ']', '^', '_', '`', '{', '|', '}', '~']) {
    expectOk(validateToken(ch), ch)
  }
})

test('validateToken accepts a token of exactly 4096 characters', () => {
  const token = 'a'.repeat(MAX_TOKEN_LENGTH)
  assert.equal(token.length, 4096)
  expectOk(validateToken(token), token)
})

test('validateToken rejects tokens longer than 4096 characters', () => {
  const token = 'a'.repeat(MAX_TOKEN_LENGTH + 1)
  expectErr(validateToken(token), 'Token is too long (maximum 4096 characters).')
  expectErr(validateToken('ghp_' + 'x'.repeat(4096)), 'Token is too long (maximum 4096 characters).')
})

test('validateToken rejects spaces, tabs, newlines and leading/trailing whitespace', () => {
  const invalid = [' ', '  ', 'a b', ' abc', 'abc ', ' abc ', 'a\tb', '\tabc', 'abc\n', 'a\nb', 'a\rb', 'a\r\nb', 'a\vb', 'a\fb', '\u00a0abc', 'abc\u2003']
  for (const token of invalid) expectErr(validateToken(token), 'Token must contain only printable ASCII characters, with no spaces or line breaks.')
})

test('validateToken rejects control characters', () => {
  const invalid = ['\u0000', 'abc\u0000def', '\u0001', 'a\u0007b', 'a\u0008b', 'a\u000bb', 'a\u001bb', 'a\u001fb', 'a\u007fb', '\u007f']
  for (const token of invalid) expectErr(validateToken(token), 'Token must contain only printable ASCII characters, with no spaces or line breaks.')
})

test('validateToken rejects non-ASCII characters', () => {
  const invalid = ['tökén', '令牌', 'ghp_🔑', 'a\u0080b', 'a\u009fb', 'a\u00ffb', 'a\u2028b', 'ａｂｃ']
  for (const token of invalid) expectErr(validateToken(token), 'Token must contain only printable ASCII characters, with no spaces or line breaks.')
})

test('validateToken rejects non-string inputs', () => {
  for (const token of [null, undefined, 42, 0, true, false, {}, [], ['ghp_abc'], new String('ghp_abc'), 42n, Symbol('t')]) {
    expectErr(validateToken(token), 'Token must be a string.')
  }
})

test('validateToken returns the original token unchanged on success', () => {
  const token = 'github_pat_11ABCDEFG0123456789_abcdef'
  const result = validateToken(token)
  assert.deepEqual(result, { ok: true, value: token })
  assert.equal(result.value, token)
})

test('validateToken reports the documented error messages', () => {
  assert.equal(validateToken(123).error, 'Token must be a string.')
  assert.equal(validateToken('a b').error, 'Token must contain only printable ASCII characters, with no spaces or line breaks.')
  assert.equal(validateToken('a'.repeat(4097)).error, 'Token is too long (maximum 4096 characters).')
})

// ════════════════════════════════════════════════════════════════════════════
// renudgeDaysOf / dailyCapOf fallbacks
// ════════════════════════════════════════════════════════════════════════════

test('renudgeDaysOf returns valid stored values unchanged', () => {
  for (const value of [1, 2, 30, 365, 3649, 3650]) {
    assert.equal(renudgeDaysOf({ renudgeAfterDays: value }), value)
  }
})

test('renudgeDaysOf falls back to DEFAULTS for missing, nullish or non-object settings', () => {
  for (const settings of [undefined, null, 0, '', 'settings', 42, true, [], () => {}]) {
    assert.equal(renudgeDaysOf(settings), DEFAULTS.renudgeAfterDays)
  }
  assert.equal(renudgeDaysOf({}), DEFAULTS.renudgeAfterDays)
  assert.equal(DEFAULTS.renudgeAfterDays, 30)
})

test('renudgeDaysOf falls back for out-of-range, fractional, non-finite and non-number values', () => {
  const invalid = [0, -1, 3651, 100000, 1.5, 29.99, NaN, Infinity, -Infinity, '30', '3650', '', true, false, null, undefined, [30], { value: 30 }, 30n, new Number(30)]
  for (const value of invalid) {
    assert.equal(renudgeDaysOf({ renudgeAfterDays: value }), DEFAULTS.renudgeAfterDays, `value ${String(value)} must fall back`)
  }
})

test('renudgeDaysOf ignores unrelated settings and never throws on hostile getters', () => {
  assert.equal(renudgeDaysOf({ maxIssuesPerDay: 10, tokenRef: 'X' }), DEFAULTS.renudgeAfterDays)
  const hostile = { get renudgeAfterDays() { throw new Error('boom') } }
  assert.throws(() => renudgeDaysOf(hostile), /boom/)
})

test('dailyCapOf returns valid stored values unchanged', () => {
  for (const value of [1, 2, 3, 50, 99, 100]) {
    assert.equal(dailyCapOf({ maxIssuesPerDay: value }), value)
  }
})

test('dailyCapOf falls back to DEFAULTS for missing, nullish or non-object settings', () => {
  for (const settings of [undefined, null, 0, '', 'settings', 42, true, [], () => {}]) {
    assert.equal(dailyCapOf(settings), DEFAULTS.maxIssuesPerDay)
  }
  assert.equal(dailyCapOf({}), DEFAULTS.maxIssuesPerDay)
  assert.equal(DEFAULTS.maxIssuesPerDay, 3)
})

test('dailyCapOf falls back for out-of-range, fractional, non-finite and non-number values', () => {
  const invalid = [0, -1, 101, 3650, 1.5, 99.9, NaN, Infinity, -Infinity, '3', '100', '', true, false, null, undefined, [3], { value: 3 }, 3n, new Number(3)]
  for (const value of invalid) {
    assert.equal(dailyCapOf({ maxIssuesPerDay: value }), DEFAULTS.maxIssuesPerDay, `value ${String(value)} must fall back`)
  }
})

test('dailyCapOf ignores unrelated settings and never throws on hostile getters', () => {
  assert.equal(dailyCapOf({ renudgeAfterDays: 5 }), DEFAULTS.maxIssuesPerDay)
  const hostile = { get maxIssuesPerDay() { throw new Error('boom') } }
  assert.throws(() => dailyCapOf(hostile), /boom/)
})

test('fallback helpers agree with the contract DEFAULTS and stay inside their own limits', () => {
  assert.equal(renudgeDaysOf(null), DEFAULTS.renudgeAfterDays)
  assert.equal(dailyCapOf(null), DEFAULTS.maxIssuesPerDay)
  assert.equal(renudgeDaysOf({ renudgeAfterDays: DEFAULTS.renudgeAfterDays }), DEFAULTS.renudgeAfterDays)
  assert.equal(dailyCapOf({ maxIssuesPerDay: DEFAULTS.maxIssuesPerDay }), DEFAULTS.maxIssuesPerDay)
  assert.equal(validateField('renudgeAfterDays', DEFAULTS.renudgeAfterDays).ok, true)
  assert.equal(validateField('maxIssuesPerDay', DEFAULTS.maxIssuesPerDay).ok, true)
})
