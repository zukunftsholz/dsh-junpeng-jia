// Dedupe signatures for compatibility reports.
//
// v2 (this module's primary output):
//   sha256 over canonical JSON of
//     { schema: 2, package, version, runtimeLine, causes: sorted(unique fail cause keys) }
//   * `causes` carries the stable root-cause keys (e.g. `engines.dsh:<range>`,
//     `peer:<name>:<range>`, `runtime-api:service:<key>`, `packaging:manifest`,
//     `activation:row:<rowId>`). Warnings/info are only used as a fallback when
//     there is no fail cause at all, so a new warning never breaks dedupe for a
//     real incompatibility, while a warning-only report still gets its own key.
//   * `runtimeLine` collapses the runtime to its `major.minor.0` line: a 0.3.x
//     patch or prerelease bump (0.3.0-rc.2 -> 0.3.0-rc.3 -> 0.3.1) does not
//     produce a new issue.
//   * key order / finding order never matters.
//
// v1 (`legacySignatureOf`): the historical algorithm, kept verbatim so the
// service can keep honouring dedupe windows recorded before v2:
//   sha256(`${pkg}@${version}|${runtimeVersion}|${sorted unique fail/warn codes}|${sha256(sorted missingSymbols).slice(0,16)}`)
//
// Both functions are pure. Nothing here touches the filesystem.

import { createHash } from 'node:crypto'

import { CODES } from '../contract.js'
import * as semver from './semver.js'

export const SIGNATURE_SCHEMA = 2
export const SIGNATURE_PREFIX = 'v2:'

function isObject(value) {
  return value !== null && typeof value === 'object'
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

/**
 * Canonical, key-sorted JSON. Arrays keep their order; object keys are sorted;
 * `undefined` members are omitted so `{a:1,b:undefined}` and `{a:1}` agree.
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    if (value === undefined) return 'null'
    if (typeof value === 'number' && !Number.isFinite(value)) return 'null'
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`
  }
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
}

/** Strict semver validity without importing a possibly-absent wrapper export. */
function validVersion(value) {
  if (typeof value !== 'string') return ''
  const raw = value.trim()
  if (!raw) return ''
  try {
    if (typeof semver.valid === 'function') {
      const valid = semver.valid(raw)
      if (typeof valid === 'string' && valid) return valid
      if (valid === true) return raw
      if (valid === false || valid === null || valid === undefined) return ''
    }
  } catch {
    /* fall through to the local parser */
  }
  // Local fallback mirroring semver.valid: full X.Y.Z, optional prerelease and
  // build metadata (prerelease numeric identifiers must not have leading zeros).
  const match = /^v?=?\s*(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?\s*$/.exec(raw)
  if (!match) return ''
  for (const part of (match[4] ? match[4].split('.') : [])) {
    if (/^\d+$/.test(part) && part.length > 1 && part.startsWith('0')) return ''
  }
  return `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}${match[4] ? `-${match[4]}` : ''}`
}

/**
 * The dedupe runtime line: `major.minor.0`.
 *
 * `0.3.0-rc.2`, `0.3.0` and `0.3.7` all map to `0.3.0`; `1.2.3` maps to
 * `1.2.0`. An unparseable version maps to '' (unknown runtime => signatures
 * still hash, but never collide with a real line unless both are unknown).
 *
 * @param {string|{version?:string}} version
 * @returns {string}
 */
export function runtimeLine(version) {
  const raw = typeof version === 'string'
    ? version
    : version && typeof version === 'object' && typeof version.version === 'string'
      ? version.version
      : ''
  const valid = validVersion(raw)
  if (!valid) return ''
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(valid)
  if (!match) return ''
  return `${Number(match[1])}.${Number(match[2])}.0`
}

/** Trim and collapse whitespace; keys stay case-sensitive (package names are). */
export function normalizeCauseKey(value) {
  if (typeof value !== 'string') return ''
  return value.trim().replace(/\s+/g, ' ')
}

function textOrNull(value) {
  if (value === undefined || value === null) return null
  return String(value)
}

/**
 * Stable key for one finding (fallback signature input when no Cause list is
 * available). `causeKey || causeId || code` plus expected/actual, so a changed
 * code, expectation or observation changes the signature.
 * @param {object} finding
 * @returns {string}
 */
export function findingKey(finding) {
  const source = isObject(finding) ? finding : {}
  const base = normalizeCauseKey(String(source.causeKey || source.causeId || source.code || ''))
  if (!base) return ''
  return `${base}\u0000${JSON.stringify([textOrNull(source.expected), textOrNull(source.actual)])}`
}

/**
 * The stable cause keys that participate in a v2 signature.
 * Fail keys when any fail cause/finding exists, warn keys otherwise. Sorted,
 * unique, order-independent.
 *
 * @param {{causes?: object[], findings?: object[]}} input
 * @returns {string[]}
 */
export function signatureKeys(input) {
  const source = isObject(input) ? input : {}
  const causes = Array.isArray(source.causes) ? source.causes.filter(isObject) : []
  const findings = Array.isArray(source.findings) ? source.findings.filter(isObject) : []
  let keys = []
  if (causes.length) {
    const fails = causes.filter((cause) => cause.severity === 'fail')
    const chosen = fails.length ? fails : causes.filter((cause) => cause.severity === 'warn')
    keys = chosen
      .map((cause) => normalizeCauseKey(String(cause.key ?? cause.causeKey ?? cause.id ?? '')))
      .filter(Boolean)
  }
  if (!keys.length) {
    const fails = findings.filter((finding) => finding.severity === 'fail')
    const chosen = fails.length ? fails : findings.filter((finding) => finding.severity === 'warn')
    keys = chosen.map(findingKey).filter(Boolean)
  }
  return [...new Set(keys)].sort()
}

/**
 * v2 signature for a Report or a raw signature input.
 *
 * @param {{
 *   package?: string, name?: string, version?: string, runtimeVersion?: string,
 *   causes?: object[], findings?: object[], missingSymbols?: string[],
 * }} [input]
 * @returns {string} `v2:<64 hex chars>`
 */
export function signatureOf(input) {
  const source = isObject(input) ? input : {}
  const payload = {
    schema: SIGNATURE_SCHEMA,
    package: String(source.package ?? source.name ?? ''),
    version: String(source.version ?? ''),
    runtimeLine: runtimeLine(source.runtimeVersion),
    causes: signatureKeys(source),
  }
  return SIGNATURE_PREFIX + sha256(canonicalJson(payload))
}

/**
 * v2 signature for a Report (same inputs inspectBundleSync hashes).
 * @param {object} report
 * @returns {string}
 */
export function dedupeSignature(report) {
  const source = isObject(report) ? report : {}
  return signatureOf({
    package: source.package ?? source.name,
    version: source.version,
    runtimeVersion: source.runtimeVersion,
    causes: Array.isArray(source.causes) ? source.causes : undefined,
    findings: Array.isArray(source.findings) ? source.findings : undefined,
    missingSymbols: Array.isArray(source.missingSymbols) ? source.missingSymbols : undefined,
  })
}

/**
 * v1 signature, byte-for-byte the historical `store.signatureOf` algorithm.
 * Never changes; old dedupe records stay meaningful.
 *
 * @param {object} report
 * @returns {string} 64 hex chars
 */
export function legacySignatureOf(report) {
  const source = isObject(report) ? report : {}
  const pkg = String(source.package ?? source.name ?? '')
  const version = String(source.version ?? '')
  const runtimeVersion = String(source.runtimeVersion ?? '')
  const findings = Array.isArray(source.findings) ? source.findings.filter(isObject) : []
  const codes = findings
    .filter((finding) => finding.severity === 'fail' || finding.severity === 'warn')
    .map((finding) => String(finding.code || ''))
    .filter(Boolean)
    .sort()
  const codesText = [...new Set(codes)].join(',')
  let missingSource
  if (Array.isArray(source.missingSymbols)) {
    missingSource = source.missingSymbols
  } else {
    // Reconstruct exactly what v0.1's inspectBundleSync passed: if the symbols
    // layer failed (inject OR client.external), every actual value in that
    // layer was included; otherwise only the old dedupeSignature fallback
    // (symbols.inject-unknown actuals) was relevant.
    const withLayer = findings.filter((finding) => finding && finding.layer === 'symbols')
    const symbolsFailed = withLayer.some((finding) => finding.severity === 'fail')
    const pool = symbolsFailed
      ? withLayer
      : findings.filter((finding) => finding && finding.code === CODES.symbolsInjectUnknown)
    missingSource = pool.map((finding) => finding.actual || '')
  }
  const symbols = missingSource
    .map((symbol) => String(symbol || ''))
    .filter(Boolean)
    .sort()
  const symbolDigest = sha256(symbols.join(',')).slice(0, 16)
  return sha256(`${pkg}@${version}|${runtimeVersion}|${codesText}|${symbolDigest}`)
}

export default { signatureOf, dedupeSignature, legacySignatureOf, runtimeLine, signatureKeys }
