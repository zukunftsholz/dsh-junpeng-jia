// Evidence-based compatibility inspection (schema 3, DSH 0.3.0-rc.4).
//
// Factor A and Factor B remain diagnostic axes: static plugin-side facts and
// observed runtime facts. They are NOT a universal eligibility gate.
// Schema 3 reports issue categories instead:
//   admission-incompatible — declared requirements exclude the runtime and/or
//     DSH itself refused admission (same-source policy confirmation);
//   runtime-failure — a Loader row failed or the plugin manager reported a
//     current management/activation error (B-side evidence alone is enough);
//   packaging-defect — a deterministic bundle/client packaging rule failed;
//   api-defect — a required static inject service or client module is absent.
// Every category can prepare a manual draft; automatic filing is limited to
// policy-confirmed admission refusals and observed runtime failures. Static
// categories remain draft-only. Correlation is only via explicit cause keys —
// no heuristic linking. Everything here is read-only: manifests, entry text
// and live service tables are read; no third-party code is ever evaluated.

import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import {
  BLOCKERS,
  CODES,
  INSPECT_BUDGET_MS,
  ISSUE_CATEGORIES,
  LAYERS,
  REPORT_SCHEMA_VERSION,
  SERVICE_KEY,
} from '../contract.js'
import {
  declaredRequirements as admissionDeclaredRequirements,
  effectivePeerRange,
  evaluateAdmission,
  isDshPeerName,
  isExempted,
  isPlainObject,
  unmetRequirements,
} from './admission.js'
import { satisfies, validRange, isWildcardRange, isValid as isValidVersion } from './semver.js'
import { resolveInstalledVersion, resolveRuntimeVersion } from './runtime.js'
import { legacySignatureOf, signatureOf } from './signature.js'
import { scrubDiagnostic, scrubText } from './redact.js'

const LAYER_LABELS = {
  manifest: 'Manifest',
  resolution: 'Dependency resolution',
  symbols: 'Runtime symbols',
  activation: 'Activation',
}

const MAX_ENTRY_BYTES = 2 * 1024 * 1024

const NODE_PLATFORMS = new Set([
  'aix', 'android', 'darwin', 'freebsd', 'haiku', 'linux', 'openbsd',
  'sunos', 'win32', 'cygwin', 'netbsd', 'wsl',
])

// Module ids the Web shell or the immediately-tier packages provide; a
// `dsh.client.external` request for one of these is not answered by a graph
// entry and must not be reported as missing.
const BASELINE_CLIENT_MODULES = new Set([
  'react', 'react-dom', 'react/jsx-runtime', 'react-dom/client',
  '@deepseek-ai/cordis', 'zod', '@deepseek-ai/dsh-client-store',
  '@tanstack/react-virtual',
])

const ADVISORY_CODES = new Set([
  CODES.manifestPeerMissing,
  CODES.manifestPeerUnsatisfied,
  CODES.manifestEnginesMissing,
  CODES.activationDisabled,
  CODES.dshUnobserved,
  CODES.dshRuntimeUnknown,
  CODES.probeTimeout,
  CODES.manifestEntryUnreadable,
  CODES.symbolsInjectMissing,
  CODES.repoMissing,
  CODES.repoInvalid,
  CODES.repoNotGithub,
])

function list(value) {
  if (value instanceof Set) return [...value]
  if (value instanceof Map) return [...value.keys()]
  if (Array.isArray(value)) return value
  return []
}

function asSet(value) {
  if (value instanceof Set) return value
  if (value instanceof Map) return new Set(value.keys())
  if (Array.isArray(value)) return new Set(value)
  return new Set()
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function messageOf(error) {
  return error && typeof error.message === 'string' ? error.message : String(error)
}

function layerStatus(findings) {
  if (findings.some((item) => item.severity === 'fail')) return 'fail'
  if (findings.some((item) => item.severity === 'warn')) return 'warn'
  return 'pass'
}

function countsOf(findings) {
  const counts = { fail: 0, warn: 0, info: 0 }
  for (const item of list(findings)) {
    if (item && (item.severity === 'fail' || item.severity === 'warn' || item.severity === 'info')) {
      counts[item.severity] += 1
    }
  }
  return counts
}

function makeLayer(id, findings, probe = 'probed', note = '') {
  const layer = {
    id,
    label: LAYER_LABELS[id] || id,
    status: layerStatus(findings),
    probe,
    counts: countsOf(findings),
    findings,
  }
  if (note) layer.note = note
  return layer
}

function skippedLayer(id, reason) {
  return {
    id,
    label: LAYER_LABELS[id] || id,
    status: 'skip',
    probe: 'skipped',
    counts: { fail: 0, warn: 0, info: 0 },
    findings: [],
    note: reason,
  }
}

function defaultDomain(code) {
  if (code === CODES.manifestEnginesUnsatisfied || code === CODES.manifestEnginesMissing ||
      code === CODES.manifestPeerUnsatisfied || code === CODES.manifestPeerInvalid ||
      code === CODES.manifestPeerMissing || code === CODES.dshDenied || code === CODES.dshExempted) {
    return code === CODES.manifestEnginesMissing || code === CODES.manifestPeerMissing ? 'advisory' : 'version-admission'
  }
  if (code === CODES.manifestMalformed || code === CODES.manifestUnreadable) return 'manifest'
  if (code.startsWith('manifest.bundle-') || code.startsWith('manifest.client-')) return 'packaging'
  if (code.startsWith('symbols.')) return 'runtime-api'
  if (code.startsWith('activation.')) return code === CODES.activationBundleError ? 'packaging' : 'activation'
  if (code === CODES.probeTimeout) return 'advisory'
  return 'advisory'
}

function finding(layer, code, severity, message, extra = {}) {
  const out = {
    id: '',
    code,
    layer,
    severity,
    message: scrubText(message).slice(0, 700),
    causeId: '',
    causeKey: '',
    domain: extra.domain || defaultDomain(code),
    provenance: extra.provenance || (layer === 'activation' ? 'loader' : layer === 'resolution' ? 'resolver' : layer === 'symbols' ? 'service-table' : 'manifest'),
    observed: extra.observed === true,
    admissionInput: extra.admissionInput === true && extra.observed !== true,
  }
  if (extra.expected !== undefined && extra.expected !== null) out.expected = scrubText(extra.expected).slice(0, 500)
  if (extra.actual !== undefined && extra.actual !== null) out.actual = scrubText(extra.actual).slice(0, 500)
  if (extra.hint) out.hint = scrubText(extra.hint).slice(0, 500)
  // Codes that are usually advisory (manifest.peer-unsatisfied appears both as
  // an informational note and as a hard peers-only admission input) must defer
  // to an explicit `admissionInput:true` on the finding that creates them.
  if (ADVISORY_CODES.has(code) && extra.admissionInput !== true) out.admissionInput = false
  out.causeKey = scrubText(extra.causeKey || `${out.domain}:${code}`).slice(0, 500)
  out.causeId = out.causeKey
  return out
}

function addFinding(target, item) {
  const duplicate = target.some((existing) =>
    existing.code === item.code && existing.severity === item.severity &&
    existing.causeKey === item.causeKey && existing.message === item.message &&
    existing.expected === item.expected && existing.actual === item.actual)
  if (!duplicate) target.push(item)
}

// ── injection / runtime-symbol scanner (pure, never executes code) ──────────

function stripComments(source) {
  let out = ''
  let i = 0
  let quote = null
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (quote) {
      out += ch
      if (ch === '\\') { out += source[i + 1] || ''; i += 2; continue }
      if (ch === quote) quote = null
      i += 1
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; out += ch; i += 1; continue }
    if (ch === '/' && next === '/') {
      const nl = source.indexOf('\n', i)
      if (nl === -1) break
      out += '\n'
      i = nl + 1
      continue
    }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      if (end === -1) break
      out += ' '
      i = end + 2
      continue
    }
    out += ch
    i += 1
  }
  return out
}

function sliceBalanced(text, start) {
  const open = text[start]
  const close = open === '[' ? ']' : open === '{' ? '}' : null
  if (!close) return null
  let depth = 0
  let quote = null
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (quote) {
      if (ch === '\\') { i += 1; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue }
    if (ch === open) depth += 1
    else if (ch === close) {
      depth -= 1
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

function stringsInArrayBody(body) {
  const out = []
  const re = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g
  let match
  while ((match = re.exec(body)) !== null) {
    const value = match[2].trim()
    if (value && !out.includes(value)) out.push(value)
  }
  return out
}

/**
 * Parse a static `export const inject = [...]` or
 * `export const inject = { required?: [...], optional?: [...] }` declaration.
 * @param {string} sourceText
 */
export function extractInjectDeclaration(sourceText) {
  const empty = { declared: false, required: [], optional: [] }
  if (typeof sourceText !== 'string' || !sourceText) return empty
  const cleaned = stripComments(sourceText)
  const match = /\bexport\s+(?:const|let|var)\s+inject\s*=\s*/.exec(cleaned)
  if (!match) return empty
  let i = match.index + match[0].length
  while (i < cleaned.length && /\s/.test(cleaned[i])) i += 1
  if (cleaned[i] === '[') {
    const body = sliceBalanced(cleaned, i)
    if (body === null) return empty
    return { declared: true, required: stringsInArrayBody(body.slice(1, -1)), optional: [] }
  }
  if (cleaned[i] === '{') {
    const body = sliceBalanced(cleaned, i)
    if (body === null) return empty
    const required = []
    const optional = []
    const re = /\b(required|optional)\s*:\s*/g
    let m
    while ((m = re.exec(body)) !== null) {
      let j = m.index + m[0].length
      while (j < body.length && /\s/.test(body[j])) j += 1
      if (body[j] !== '[') continue
      const arr = sliceBalanced(body, j)
      if (arr === null) continue
      const values = stringsInArrayBody(arr.slice(1, -1))
      for (const key of values) {
        if (m[1] === 'required') { if (!required.includes(key)) required.push(key) }
        else if (!optional.includes(key)) optional.push(key)
      }
    }
    return { declared: true, required, optional }
  }
  return empty
}

/**
 * Statically extract required service keys (backward-compatible helper).
 * Returns null when the entry declares no statically readable inject.
 */
export function extractInjectSymbols(sourceText) {
  const decl = extractInjectDeclaration(sourceText)
  return decl.declared ? decl.required : null
}

/** Which injected keys are absent from an available collection (array/Set/Map). */
export function missingSymbols(injectKeys, availableKeys) {
  const available = asSet(availableKeys)
  return list(injectKeys).map(String).filter((key) => key && !available.has(key))
}

// ── grading ──────────────────────────────────────────────────────────────────

/**
 * Grading (schema 3): a confirmed issue category -> red. Without one, an
 * unclassified fail or a warning -> yellow; an unknown side -> unknown; both
 * pass -> green. Unknown runtime is always unknown. `warn` never promotes to
 * red and unknown never becomes green.
 *
 * Passing the category list is what makes a single-sided confirmed defect
 * (e.g. an observed Loader failure with no static fail) count as red.
 */
export function computeGrade(factorA, factorB, runtimeVersion, issueCategories = []) {
  if (typeof runtimeVersion !== 'string' || !isValidVersion(runtimeVersion.trim())) return 'unknown'
  const a = factorA && typeof factorA === 'object' ? factorA.status : factorA
  const b = factorB && typeof factorB === 'object' ? factorB.status : factorB
  const sa = a || 'pass'
  const sb = b || 'pass'
  const confirmed = Array.isArray(issueCategories)
    ? issueCategories.filter((category) => category && category.draftEligible === true && category.coverageComplete !== false)
    : []
  if (confirmed.length > 0) return 'red'
  if (sa === 'fail' || sb === 'fail') return 'yellow'
  if (sa === 'warn' || sb === 'warn') return 'yellow'
  if (sa === 'unknown' || sb === 'unknown') return 'unknown'
  return 'green'
}

export function sideVerdict(status, reasons) {
  return { status: status || 'pass', reasons: list(reasons).map(String).filter(Boolean) }
}

// ── manifest / admission (Factor A layer 1) ──────────────────────────────────

function peerDependenciesOf(manifest) {
  if (!isPlainObject(manifest) || !isPlainObject(manifest.peerDependencies)) return []
  return Object.entries(manifest.peerDependencies).filter(([name, range]) => typeof name === 'string' && typeof range === 'string')
}

function dshPeers(manifest) {
  return peerDependenciesOf(manifest).filter(([name]) => isDshPeerName(name))
}

function otherPeers(manifest) {
  return peerDependenciesOf(manifest).filter(([name]) => !isDshPeerName(name))
}

/** Declared DSH requirements (always an object; see host/admission.js). */
export function declaredRequirements(manifest) {
  return admissionDeclaredRequirements(manifest)
}

/** Read a package.json from disk without throwing. */
export function readManifest(dir) {
  if (typeof dir !== 'string' || !dir) return null
  try {
    const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
    return isPlainObject(manifest) ? manifest : null
  } catch {
    return null
  }
}

function isInsideDir(dir, candidate) {
  try {
    const root = path.resolve(dir)
    const file = path.resolve(root, candidate)
    const rel = path.relative(root, file)
    return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel)
  } catch {
    return false
  }
}

function hasClientExport(manifest) {
  const exp = manifest && manifest.exports
  if (!exp || typeof exp !== 'object' || Array.isArray(exp)) return false
  if (!Object.prototype.hasOwnProperty.call(exp, './client')) return false
  const target = exp['./client']
  if (typeof target === 'string') return target.trim() !== ''
  if (isPlainObject(target)) {
    return ['default', 'import', 'require', 'browser'].some((key) => typeof target[key] === 'string' && target[key].trim() !== '')
  }
  return false
}

function entryCandidates(manifest) {
  const out = []
  const push = (value) => { if (nonEmptyString(value) && !out.includes(value.trim())) out.push(value.trim()) }
  if (manifest) {
    push(manifest.main)
    const exp = manifest.exports
    if (typeof exp === 'string') push(exp)
    else if (isPlainObject(exp) && Object.prototype.hasOwnProperty.call(exp, '.')) {
      const dot = exp['.']
      if (typeof dot === 'string') push(dot)
      else if (isPlainObject(dot)) for (const key of ['default', 'import', 'require']) push(dot[key])
    }
  }
  for (const fallback of ['lib/index.js', 'index.js', 'dist/index.js', 'lib/index.mjs', 'index.mjs']) push(fallback)
  return out
}

/** Locate and read the entry file text; '' when it cannot be read safely. */
export function readEntrySource(dir, manifest) {
  if (typeof dir !== 'string' || !dir || !manifest) return ''
  for (const candidate of entryCandidates(manifest)) {
    if (!isInsideDir(dir, candidate)) continue
    try {
      const file = path.resolve(dir, candidate)
      const stat = statSync(file)
      if (!stat.isFile() || stat.size > MAX_ENTRY_BYTES) continue
      return readFileSync(file, 'utf8')
    } catch { continue }
  }
  return ''
}

function manifestFindings(manifest, runtimeVersion, resolves, dir, runtimeValid) {
  const findings = []
  if (!manifest) {
    findings.push(finding('manifest', CODES.manifestUnreadable, 'fail',
      'The plugin has no readable package.json, so no compatibility claim can be checked.',
      { domain: 'packaging', causeKey: 'packaging:manifest', admissionInput: true, provenance: 'manifest', expected: 'readable package.json', actual: 'missing or invalid JSON' }))
    return findings
  }

  const declared = admissionDeclaredRequirements(manifest)

  if (declared.malformed) {
    findings.push(finding('manifest', CODES.manifestMalformed, 'fail',
      `The manifest is malformed for DSH admission: ${declared.error || 'invalid engines/peerDependencies fields'}.`,
      { domain: 'manifest', causeKey: `manifest:malformed:${declared.mode}`, admissionInput: true, provenance: 'manifest', expected: 'valid engines and peerDependencies fields', actual: declared.error || 'malformed' }))
  } else if (declared.mode === 'engines') {
    const range = declared.range
    if (range.trim() === '' || !validRange(range)) {
      findings.push(finding('manifest', CODES.manifestEnginesUnsatisfied, 'fail',
        range.trim() === ''
          ? 'engines.dsh is empty; an empty range is treated as incompatible by the runtime.'
          : `engines.dsh is not a valid semver range: ${JSON.stringify(range)}.`,
        { domain: 'version-admission', causeKey: `engines.dsh:${range}`, admissionInput: true, provenance: 'manifest', expected: 'a valid non-empty semver range', actual: JSON.stringify(range) }))
    } else if (runtimeValid && !satisfies(runtimeVersion, range)) {
      findings.push(finding('manifest', CODES.manifestEnginesUnsatisfied, 'fail',
        `engines.dsh does not admit the running DeepSeek Harness ${runtimeVersion}.`,
        { domain: 'version-admission', causeKey: `engines.dsh:${range}`, admissionInput: true, provenance: 'manifest', expected: range, actual: runtimeVersion }))
    }
  } else if (declared.mode === 'peers') {
    if (runtimeValid) {
      for (const [name, range] of Object.entries(declared.requirements)) {
        const effective = effectivePeerRange(range, runtimeVersion)
        const valid = effective.trim() !== '' && Boolean(validRange(effective))
        if (!valid || !satisfies(runtimeVersion, effective)) {
          findings.push(finding('manifest', CODES.manifestPeerUnsatisfied, 'fail',
            `Peer ${name} requires ${JSON.stringify(range)}, which does not admit DeepSeek Harness ${runtimeVersion}.`,
            { domain: 'version-admission', causeKey: `peer:${name}:${range}`, admissionInput: true, provenance: 'manifest', expected: range, actual: runtimeVersion }))
        }
      }
    }
  } else if (declared.mode === 'none') {
    findings.push(finding('manifest', CODES.manifestEnginesMissing, 'info',
      'The manifest declares neither engines.dsh nor any @deepseek-ai/dsh peer, so it imposes no version requirement.',
      { domain: 'advisory', causeKey: 'advisory:engines-missing', provenance: 'manifest', expected: 'engines.dsh or an @deepseek-ai/dsh* peer range', actual: 'none' }))
  }

  // Peer observations are advisory. With engines.dsh present they must never
  // change the verdict; without it, admission itself is still judged by the
  // manifest requirement above.
  for (const [name, range] of peerDependenciesOf(manifest)) {
    const resolved = resolves instanceof Map ? resolves.get(name) : undefined
    const version = resolved && resolved.version ? resolved.version : ''
    if (!version || isWildcardRange(range)) continue
    if (!validRange(range)) {
      if (isDshPeerName(name) && declared.mode === 'engines') {
        findings.push(finding('manifest', CODES.manifestPeerInvalid, 'info',
          `Peer ${name} has an invalid range ${JSON.stringify(range)}; engines.dsh alone decides admission.`,
          { domain: 'advisory', causeKey: `advisory:peer:${name}`, provenance: 'manifest', expected: 'valid semver range', actual: JSON.stringify(range) }))
      }
      continue
    }
    if (!satisfies(version, range)) {
      const dsh = isDshPeerName(name)
      findings.push(finding('manifest', CODES.manifestPeerUnsatisfied, 'info',
        dsh && declared.mode === 'engines'
          ? `Peer ${name} ${range} does not match the resolved ${version}; engines.dsh still decides admission, so this is informational.`
          : `Peer ${name} ${range} differs from the resolved ${version}; this is not a DSH admission input, so it is informational.`,
        { domain: 'advisory', causeKey: `advisory:peer:${name}`, provenance: 'manifest', expected: range, actual: version }))
    }
  }

  const dsh = isPlainObject(manifest.dsh) ? manifest.dsh : {}
  const bundle = isPlainObject(dsh.bundle) ? dsh.bundle : null
  if (bundle) {
    const patch = bundle.patch
    let files = null
    if (typeof patch === 'string' && patch.trim()) files = [patch.trim()]
    else if (Array.isArray(patch) && patch.length > 0 && patch.every((item) => nonEmptyString(item))) files = patch.map((item) => item.trim())
    if (files === null) {
      findings.push(finding('manifest', CODES.manifestBundlePatchMissing, 'fail',
        'dsh.bundle is declared without a valid patch file (expected a non-empty path or ordered list of paths).',
        { domain: 'packaging', causeKey: 'packaging:bundle-patch', admissionInput: true, provenance: 'manifest', expected: 'dsh.bundle.patch: string | string[]', actual: JSON.stringify(patch) }))
    } else if (typeof dir === 'string' && dir) {
      const missing = files.filter((rel) => !isInsideDir(dir, rel) || !existsSync(path.resolve(dir, rel)))
      if (missing.length) {
        findings.push(finding('manifest', CODES.manifestBundlePatchMissing, 'fail',
          `The declared bundle patch file(s) cannot be read: ${missing.join(', ')}.`,
          { domain: 'packaging', causeKey: 'packaging:bundle-patch', admissionInput: true, provenance: 'manifest', expected: files.join(', '), actual: `missing: ${missing.join(', ')}` }))
      }
    }
    if (bundle.platforms !== undefined) {
      const platforms = bundle.platforms
      const valid = Array.isArray(platforms) && platforms.length > 0 && platforms.every((value) => typeof value === 'string' && NODE_PLATFORMS.has(value))
      const host = typeof process !== 'undefined' && process.platform ? process.platform : 'unknown'
      const supported = valid && (platforms.includes(host) || (host === 'linux' && platforms.includes('wsl')))
      if (!valid) {
        findings.push(finding('manifest', CODES.manifestBundlePlatform, 'fail',
          'dsh.bundle.platforms must be a non-empty list of Node platform names or "wsl".',
          { domain: 'packaging', causeKey: 'packaging:bundle-platform', admissionInput: true, provenance: 'manifest', expected: 'nonempty platform list', actual: JSON.stringify(platforms) }))
      } else if (!supported) {
        findings.push(finding('manifest', CODES.manifestBundlePlatform, 'fail',
          `This bundle supports Host platforms ${platforms.join(', ')}; the DSH Host is running ${host}.`,
          { domain: 'packaging', causeKey: 'packaging:bundle-platform', admissionInput: true, provenance: 'manifest', expected: platforms.join(', '), actual: host }))
      }
    }
  }

  if (dsh.client !== undefined) {
    const client = dsh.client
    if (!isPlainObject(client)) {
      findings.push(finding('manifest', CODES.manifestMalformed, 'fail',
        'dsh.client must be an object with a platform field.',
        { domain: 'packaging', causeKey: 'packaging:client-manifest', admissionInput: true, provenance: 'manifest', expected: 'dsh.client object', actual: typeof client }))
    } else {
      if (typeof client.platform !== 'string' || !client.platform.trim()) {
        findings.push(finding('manifest', CODES.manifestClientPlatform, 'fail',
          'dsh.client is declared without a platform; the browser half will not be served.',
          { domain: 'packaging', causeKey: 'packaging:client-platform', admissionInput: true, provenance: 'manifest', expected: 'web', actual: String(client.platform) }))
      } else if (client.platform !== 'web') {
        findings.push(finding('manifest', CODES.manifestClientPlatform, 'fail',
          `dsh.client.platform is ${JSON.stringify(client.platform)}, which this Harness does not serve.`,
          { domain: 'packaging', causeKey: 'packaging:client-platform', admissionInput: true, provenance: 'manifest', expected: 'web', actual: client.platform }))
      }
      if (client.inject !== undefined && !(Array.isArray(client.inject) && client.inject.every((item) => typeof item === 'string'))) {
        findings.push(finding('manifest', CODES.manifestClientInjectMissing, 'fail',
          'dsh.client.inject must be an array of browser module ids.',
          { domain: 'packaging', causeKey: 'packaging:client-inject', admissionInput: true, provenance: 'manifest', expected: 'string[]', actual: JSON.stringify(client.inject) }))
      }
      if (client.external !== undefined && !(Array.isArray(client.external) && client.external.every((item) => typeof item === 'string'))) {
        findings.push(finding('manifest', CODES.manifestClientExternalInvalid, 'fail',
          'dsh.client.external must be an array of module ids.',
          { domain: 'packaging', causeKey: 'packaging:client-external', admissionInput: true, provenance: 'manifest', expected: 'string[]', actual: JSON.stringify(client.external) }))
      }
      if (client.immediately !== undefined && typeof client.immediately !== 'boolean') {
        findings.push(finding('manifest', CODES.manifestMalformed, 'fail',
          'dsh.client.immediately must be a boolean.',
          { domain: 'packaging', causeKey: 'packaging:client-manifest', admissionInput: true, provenance: 'manifest', expected: 'boolean', actual: typeof client.immediately }))
      }
      if (!hasClientExport(manifest)) {
        findings.push(finding('manifest', CODES.manifestClientExportMissing, 'fail',
          'dsh.client is declared, but the package exports no "./client" bundle.',
          { domain: 'packaging', causeKey: 'packaging:client-export', admissionInput: true, provenance: 'manifest', expected: 'exports["./client"]', actual: 'missing' }))
      }
    }
  }

  return findings
}

// ── resolution (Factor A layer 2; advisory because the runtime supplies peers)

function resolutionFindings(manifest, resolves) {
  const findings = []
  const peers = peerDependenciesOf(manifest)
  if (!manifest || peers.length === 0) return { findings, probe: 'not_applicable', note: '' }
  if (!(resolves instanceof Map)) return { findings, probe: 'unavailable', note: 'peer resolution was not probed' }
  let missing = 0
  for (const [name, range] of peers) {
    const resolved = resolves.get(name)
    const version = resolved && resolved.version ? resolved.version : ''
    if (!version) {
      missing += 1
      findings.push(finding('resolution', CODES.manifestPeerMissing, 'info',
        `Peer ${name} ${range} was not found in the resolved profile/installation graph; the running composition may supply it.`,
        { domain: 'advisory', causeKey: `advisory:peer:${name}`, provenance: 'resolver', expected: range, actual: resolved && resolved.source ? `not present (${resolved.source})` : 'not present' }))
      continue
    }
    if (isWildcardRange(range) || !validRange(range)) continue
    if (!satisfies(version, range)) {
      findings.push(finding('resolution', CODES.manifestPeerUnsatisfied, 'info',
        `Peer ${name} ${range} differs from the resolved ${version}; this is advisory only and does not decide DSH admission.`,
        { domain: 'advisory', causeKey: `advisory:peer:${name}`, provenance: 'resolver', expected: range, actual: version }))
    }
  }
  return { findings, probe: 'probed', note: missing ? `${missing} peer(s) not present in the resolved graph` : '' }
}

// ── runtime symbols (Factor A layer 3) ──────────────────────────────────────

function symbolFindings(manifest, options) {
  const findings = []
  const notes = []
  let incomplete = false
  const required = options.injectSymbols
  const optional = Array.isArray(options.injectOptional) ? options.injectOptional : []

  if (options.entryUnreadable === true) {
    findings.push(finding('symbols', CODES.manifestEntryUnreadable, 'info',
      'The entry module could not be read safely (missing, too large, or outside the package), so static runtime-symbol checks were skipped.',
      { domain: 'advisory', causeKey: 'advisory:entry', provenance: 'manifest', expected: 'readable entry module', actual: 'not read' }))
    notes.push('entry source unavailable')
  }
  if (required === null || required === undefined) {
    if (options.entryUnreadable !== true) {
      findings.push(finding('symbols', CODES.symbolsInjectMissing, 'info',
        'No static `export const inject = [...]` declaration was found in the entry file; the service table was not verified for this plugin.',
        { domain: 'advisory', causeKey: 'advisory:inject', provenance: 'service-table', expected: 'a static inject declaration', actual: 'not found' }))
      notes.push('static inject declaration not found')
    }
  } else if (Array.isArray(required) && required.length > 0) {
    let missing = null
    if (typeof options.hasService === 'function') {
      missing = required.map(String).filter((key) => key && !options.hasService(key))
    } else if (options.serviceKeys) {
      missing = missingSymbols(required, options.serviceKeys)
    }
    if (missing === null) {
      notes.push('service availability probe unavailable')
      incomplete = true
    } else if (missing.length > 0) {
      const sorted = [...missing].sort()
      findings.push(finding('symbols', CODES.symbolsInjectUnknown, 'fail',
        `inject declares ${sorted.length} service(s) the running composition does not provide: ${sorted.join(', ')}.`,
        { domain: 'runtime-api', causeKey: `runtime-api:service:${sorted.join(',')}`, admissionInput: true, provenance: 'service-table', expected: `services: ${required.join(', ')}`, actual: `missing: ${sorted.join(', ')}` }))
    }
  }
  if (optional.length > 0 && typeof options.hasService === 'function') {
    const absent = optional.filter((key) => key && !options.hasService(key))
    if (absent.length) notes.push(`optional services absent: ${absent.join(', ')}`)
  }

  const client = manifest && isPlainObject(manifest.dsh) && isPlainObject(manifest.dsh.client) ? manifest.dsh.client : null
  const external = client && Array.isArray(client.external) ? client.external.filter((id) => typeof id === 'string') : []
  if (external.length > 0) {
    if (!options.clientGraph) {
      notes.push('client module graph unavailable')
      incomplete = true
    } else {
      const graph = asSet(options.clientGraph)
      const hasModule = (id) => graph.has(id) || graph.has(id.replace(/\/client$/, '')) || BASELINE_CLIENT_MODULES.has(id)
      const missing = external.filter((id) => !hasModule(id))
      if (missing.length > 0) {
        const sorted = [...missing].sort()
        findings.push(finding('symbols', CODES.symbolsClientExternalMissing, 'fail',
          `dsh.client.external references ${sorted.length} module(s) absent from the composed web graph: ${sorted.join(', ')}.`,
          { domain: 'runtime-api', causeKey: `runtime-api:client-module:${sorted.join(',')}`, admissionInput: true, provenance: 'client-graph', expected: `modules: ${external.join(', ')}`, actual: `missing: ${sorted.join(', ')}` }))
      }
    }
  }
  // A readable entry was scanned successfully even when it declared no static
  // inject list. An unreadable/missing entry means the symbols probe did not
  // complete, so the layer is marked unavailable and coverage stays incomplete.
  return { findings, notes, probe: options.entryUnreadable === true || incomplete ? 'unavailable' : 'probed' }
}

// ── observed activation / admission (Factor B) ──────────────────────────────

function bundleErrorInfo(error) {
  if (!error) return null
  if (typeof error === 'string') return { code: error, diagnostic: '' }
  if (typeof error === 'object') {
    return {
      code: typeof error.code === 'string' && error.code ? error.code : 'unknown-plugin',
      diagnostic: typeof error.diagnostic === 'string' ? scrubDiagnostic(error.diagnostic, 300) : '',
      raw: error,
    }
  }
  return { code: String(error), diagnostic: '' }
}

function observedRequirements(manifest, runtimeVersion, admission, computed) {
  const out = {}
  const incompatible = admission && Array.isArray(admission.incompatible) ? admission.incompatible : []
  for (const item of incompatible) {
    if (!item || !isPlainObject(item.requirements)) continue
    for (const [key, range] of Object.entries(item.requirements)) {
      if (typeof range === 'string') out[key] = range
    }
  }
  if (Object.keys(out).length === 0 && runtimeVersion && computed && !computed.malformed) {
    for (const [key, range] of Object.entries(computed.unmet || {})) out[key] = typeof range === 'string' ? range : String(range)
  }
  return out
}

function keyForRequirement(name, range) {
  return name === 'engines.dsh' ? `engines.dsh:${range}` : `peer:${name}:${range}`
}

function buildActivationEvidence(manifest, runtimeVersion, admission, identity, computed) {
  const findings = []
  const rows = []
  const rowFindings = []
  const admissionFindings = []
  const input = isPlainObject(admission) ? admission : {}
  const errorInfo = bundleErrorInfo(input.bundleError)
  const disabled = input.enabled === false || input.available === false

  for (const row of list(input.rows)) {
    if (!row || typeof row !== 'object') continue
    const entry = {
      rowId: String(row.rowId !== undefined ? row.rowId : (row.entryId !== undefined ? row.entryId : '')),
      entryId: String(row.entryId !== undefined ? row.entryId : ''),
      moduleName: String(row.moduleName !== undefined ? row.moduleName : ''),
      fiberPhase: row.fiberPhase !== undefined ? row.fiberPhase : null,
      enabled: row.enabled !== false,
    }
    rows.push(entry)
    if (entry.fiberPhase === 'failed' && !disabled) {
      // A failed row is real runtime evidence, but it does not prove *which*
      // static service declaration (if any) caused the failure. Keep its own
      // cause instead of heuristically corroborating the first runtime-api
      // finding; only an explicit, matching diagnostic may link the two.
      const key = `activation:row:${entry.rowId || entry.moduleName}`
      addFinding(rowFindings, finding('activation', CODES.activationRowFailed, 'fail',
        `Loader row ${entry.rowId || entry.moduleName} failed to activate.`,
        { domain: 'activation', causeKey: key, observed: true, provenance: 'loader', expected: 'fiberPhase active', actual: 'failed' }))
    }
    if (entry.enabled === false) {
      addFinding(rowFindings, finding('activation', CODES.activationDisabled, 'info',
        `Loader row ${entry.rowId || entry.moduleName} is disabled in this profile.`,
        { domain: 'advisory', causeKey: `advisory:row-disabled:${entry.rowId || entry.moduleName}`, provenance: 'loader', expected: 'enabled', actual: 'disabled' }))
    }
  }
  if (input.enabled === false) {
    addFinding(rowFindings, finding('activation', CODES.activationDisabled, 'info',
      'This bundle is switched off in the profile, so its runtime admission was not observed.',
      { domain: 'advisory', causeKey: 'advisory:bundle-disabled', provenance: 'plugin-manager', expected: 'enabled', actual: 'disabled' }))
  }

  // ── actual admission refusal / management error ──────────────────────────
  // A bundle error returned by the current plugin-manager listing is an
  // observed admission/management refusal even when the bundle is not
  // selected in this profile (DSH evaluates compatibility while listing and
  // attaches `incompatible-version` to disabled installed bundles too).
  // Stale Loader rows of a disabled bundle are still ignored above.
  if (errorInfo) {
    const { code, diagnostic } = errorInfo
    if (code === 'incompatible-version') {
      let reqs = observedRequirements(manifest, runtimeVersion, input, computed)
      // Only requirements DSH actually refused should be listed when present.
      const explicit = input.incompatible
      if (Array.isArray(explicit) && explicit.length > 0) {
        const fromExplicit = {}
        for (const item of explicit) {
          if (item && isPlainObject(item.requirements)) {
            for (const [k, v] of Object.entries(item.requirements)) if (typeof v === 'string') fromExplicit[k] = v
          }
        }
        if (Object.keys(fromExplicit).length > 0) reqs = fromExplicit
      }
      const entries = Object.entries(reqs)
      if (entries.length > 0) {
        for (const [req, range] of entries) {
          const key = keyForRequirement(req, range)
          addFinding(admissionFindings, finding('activation', CODES.dshDenied, 'fail',
            `DeepSeek Harness ${runtimeVersion || 'the runtime'} refuses ${identity.name}@${identity.version}: ${req} requires ${JSON.stringify(range)}.`,
            { domain: 'version-admission', causeKey: key, observed: true, provenance: 'plugin-manager', expected: range, actual: runtimeVersion || 'unknown' }))
        }
      } else {
        addFinding(admissionFindings, finding('activation', CODES.dshDenied, 'fail',
          `The plugin manager reports incompatible-version for ${identity.name}@${identity.version}.`,
          { domain: 'version-admission', causeKey: 'admission:bundle:incompatible-version', observed: true, provenance: 'plugin-manager', expected: 'admitted', actual: 'incompatible-version' }))
      }
    } else {
      let key = `activation:bundle:${code}`
      let domain = 'activation'
      if (code === 'unsupported-platform') { key = 'packaging:bundle-platform'; domain = 'packaging' }
      addFinding(admissionFindings, finding('activation', CODES.activationBundleError, 'fail',
        `The plugin manager reports ${code} for this bundle${diagnostic ? `: ${diagnostic}` : ''}.`,
        { domain, causeKey: key, observed: true, provenance: 'plugin-manager', expected: 'applied', actual: code }))
    }
  } else if (input.denied === true) {
    // Backward-compatible explicit denial flag (old callers/tests).
    const reqs = observedRequirements(manifest, runtimeVersion, input, computed)
    const entries = Object.entries(reqs)
    if (entries.length) {
      for (const [req, range] of entries) {
        addFinding(admissionFindings, finding('activation', CODES.dshDenied, 'fail',
          `DeepSeek Harness ${runtimeVersion || 'the runtime'} refuses ${identity.name}@${identity.version}: ${req} requires ${JSON.stringify(range)}.`,
          { domain: 'version-admission', causeKey: keyForRequirement(req, range), observed: true, provenance: 'plugin-manager', expected: range, actual: runtimeVersion || 'unknown' }))
      }
    } else {
      addFinding(admissionFindings, finding('activation', CODES.dshDenied, 'fail',
        `The plugin manager reports an incompatible-version rejection for ${identity.name}@${identity.version}.`,
        { domain: 'version-admission', causeKey: 'admission:bundle:incompatible-version', observed: true, provenance: 'plugin-manager', expected: 'admitted', actual: 'incompatible-version' }))
    }
  }

  const exempted = input.exempted === true || isExempted(input.exempted, identity.name, identity.version, runtimeVersion)
  const hasUnmet = computed && isPlainObject(computed.unmet) && Object.keys(computed.unmet).length > 0
  if (!disabled && exempted && (hasUnmet || !errorInfo)) {
    addFinding(admissionFindings, finding('activation', CODES.dshExempted, 'warn',
      `The runtime admits ${identity.name}@${identity.version} on ${runtimeVersion} only because an explicit exact-version exemption was granted.`,
      { domain: 'version-admission', causeKey: 'admission:exempted', observed: true, provenance: 'plugin-manager', expected: computed && computed.unmet && Object.values(computed.unmet)[0] ? Object.values(computed.unmet)[0] : 'declared requirement', actual: runtimeVersion, hint: 'Granted at the user\'s own risk; automatic update requests are blocked for exempted versions.' }))
  }

  const readOnlyReason = input.readOnlyReason || (isPlainObject(input) ? input.readOnlyReason : undefined)
  if (!disabled && readOnlyReason === 'unaddressable') {
    addFinding(admissionFindings, finding('activation', CODES.activationUnaddressable, 'warn',
      'The bundle row cannot be addressed through the profile patch, so its settings cannot be applied.',
      { domain: 'activation', causeKey: 'activation:unaddressable', observed: true, provenance: 'plugin-manager', expected: 'addressable', actual: 'unaddressable' }))
  }

  // Observation is explicit in 0.3's plugin manager. For older/test callers that
  // omit `observed`, infer it only when real evidence exists (never from static
  // requirements alone).
  let observed = Boolean(errorInfo) || input.denied === true || (!disabled && input.observed === true)
  if (input.observed === undefined && !errorInfo && input.denied !== true && !disabled) {
    observed = Boolean(errorInfo) || input.denied === true || rows.some((row) => row.fiberPhase === 'active' || row.fiberPhase === 'failed')
  }
  if (disabled && !errorInfo && input.denied !== true) observed = false

  if (!observed) {
    addFinding(admissionFindings, finding('activation', CODES.dshUnobserved, 'info',
      'DeepSeek Harness admission/activation was not observed for this bundle (disabled, unavailable, or the plugin manager is unavailable).',
      { domain: 'advisory', causeKey: 'advisory:unobserved', provenance: 'plugin-manager', expected: 'observed admission and Loader state', actual: 'not observed' }))
  }

  for (const f of [...rowFindings, ...admissionFindings]) addFinding(findings, f)

  let errorText = null
  if (errorInfo) {
    errorText = errorInfo.diagnostic ? `${errorInfo.code}: ${errorInfo.diagnostic}` : errorInfo.code
    errorText = scrubDiagnostic(errorText, 300)
  }
  return { findings, rows, errorText, observed, exempted, hasError: Boolean(errorInfo) }
}

// ── causes ──────────────────────────────────────────────────────────────────

function collectCauses(findings) {
  const map = new Map()
  for (const item of findings) {
    if (!item || (item.severity !== 'fail' && item.severity !== 'warn')) continue
    const key = item.causeKey || item.causeId || item.code
    let cause = map.get(key)
    if (!cause) {
      cause = {
        id: key,
        key,
        domain: item.domain || defaultDomain(item.code),
        severity: item.severity,
        title: item.message,
        sideA: false,
        sideB: false,
        corroborated: false,
        findingCodes: [],
        evidence: [],
      }
      map.set(key, cause)
    }
    if (item.severity === 'fail') cause.severity = 'fail'
    const side = item.admissionInput === true ? 'A' : (item.observed === true ? 'B' : null)
    // Side flags describe who supplied evidence (for badges); corroboration is
    // reserved for a FAIL cause with FAIL evidence on both sides.
    if (side === 'A') cause.sideA = true
    if (side === 'B') cause.sideB = true
    if (!cause.findingCodes.includes(item.code)) cause.findingCodes.push(item.code)
    cause.evidence.push({
      side: side || 'A',
      code: item.code,
      message: item.message,
      ...(item.expected !== undefined ? { expected: item.expected } : {}),
      ...(item.actual !== undefined ? { actual: item.actual } : {}),
      severity: item.severity,
      observed: item.observed === true,
    })
  }
  const causes = [...map.values()]
  for (const cause of causes) {
    if (cause.severity !== 'fail') continue
    const failA = cause.evidence.some((e) => e.side === 'A' && e.severity === 'fail')
    const failB = cause.evidence.some((e) => e.side === 'B' && e.severity === 'fail')
    cause.sideA = failA || cause.sideA
    cause.sideB = failB || cause.sideB
    cause.corroborated = failA && failB
  }
  // Order: fail causes first (corroborated first), then warn causes; stable by
  // key within a group.
  causes.sort((a, b) => {
    const rank = (c) => (c.severity === 'fail' ? (c.corroborated ? 0 : 1) : 2)
    return rank(a) - rank(b) || a.key.localeCompare(b.key)
  })
  return causes
}

// ── issue categories (schema 3 evidence model) ─────────────────────────────

const CATEGORY_TEXT = {
  'admission-incompatible': 'The plugin declaration does not admit this DeepSeek Harness version, or DSH refused its admission.',
  'runtime-failure': 'DSH observed a runtime activation or management failure for this plugin.',
  'packaging-defect': 'The plugin manifest or bundle/client packaging contract is invalid for this DeepSeek Harness.',
  'api-defect': 'The plugin requires runtime services or client modules that the composition does not provide.',
}

/** Classify one fail finding into the schema-3 issue categories. */
function categoryOfChallenge(item) {
  if (!item || item.severity !== 'fail') return null
  const code = String(item.code || '')
  if (code === CODES.dshDenied) return { id: 'admission-incompatible', policyConfirmed: true }
  if (code === CODES.activationRowFailed) return { id: 'runtime-failure', runtimeObserved: true }
  if (code === CODES.activationBundleError) {
    return item.domain === 'packaging'
      ? { id: 'packaging-defect', policyConfirmed: true, runtimeObserved: true }
      : { id: 'runtime-failure', policyConfirmed: true, runtimeObserved: true }
  }
  if (item.domain === 'version-admission') return { id: 'admission-incompatible' }
  if (item.domain === 'packaging' || item.domain === 'manifest') return { id: 'packaging-defect' }
  if (item.domain === 'runtime-api') return { id: 'api-defect' }
  if (item.domain === 'activation') return { id: 'runtime-failure' }
  return null
}

/**
 * Derive the reportable categories from fail evidence.
 *
 * `draftEligible` is true for every category because the finding itself is
 * concrete evidence. `autoEligible` is narrower: only a DSH admission /
 * management refusal (policy-confirmed) or a real Loader failure (observed at
 * runtime) may reach automatic filing. Static-only categories stay draft-only.
 * `corroborated` remains a diagnostic (A+B found the same cause key), not a
 * gate.
 */
function buildIssueCategories(findings) {
  const map = new Map()
  for (const item of findings) {
    const hit = categoryOfChallenge(item)
    if (!hit) continue
    let category = map.get(hit.id)
    if (!category) {
      category = {
        id: hit.id,
        severity: 'fail',
        summary: CATEGORY_TEXT[hit.id],
        policyConfirmed: false,
        runtimeObserved: false,
        autoEligible: false,
        draftEligible: true,
        coverageComplete: true,
        causeKeys: [],
        findingCodes: [],
      }
      map.set(hit.id, category)
    }
    category.policyConfirmed = category.policyConfirmed || hit.policyConfirmed === true
    category.runtimeObserved = category.runtimeObserved || hit.runtimeObserved === true
    const key = item.causeKey || item.causeId
    if (key && !category.causeKeys.includes(key)) category.causeKeys.push(key)
    if (item.code && !category.findingCodes.includes(item.code)) category.findingCodes.push(item.code)
  }
  const categories = [...map.values()]
  for (const category of categories) {
    category.autoEligible = category.draftEligible === true && (category.policyConfirmed || category.runtimeObserved)
    category.confidence = category.policyConfirmed
      ? 'policy-confirmed'
      : category.runtimeObserved
        ? 'runtime-observed'
        : 'static'
  }
  const order = new Map(ISSUE_CATEGORIES.map((id, index) => [id, index]))
  categories.sort((a, b) => Number(b.autoEligible) - Number(a.autoEligible)
    || (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99)
    || a.id.localeCompare(b.id))
  return categories
}

// ── report assembly ─────────────────────────────────────────────────────────

function repoOf(input) {
  if (typeof input === 'string') {
    const text = input.trim()
    if (!text) return { repo: null, via: null }
    const urlMatch = /github\.com[/:]([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?(?:[/?#]|$)/i.exec(text)
    if (urlMatch) return { repo: `${urlMatch[1]}/${urlMatch[2]}`, via: 'manifest' }
    const bare = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/.exec(text)
    if (bare) return { repo: `${bare[1]}/${bare[2]}`, via: 'manifest' }
    return { repo: null, via: null }
  }
  if (isPlainObject(input)) {
    const via = typeof input.via === 'string' ? input.via : 'manifest'
    if (nonEmptyString(input.owner) && nonEmptyString(input.repo)) return { repo: `${input.owner.trim()}/${input.repo.trim()}`, via }
    if (nonEmptyString(input.repo) && input.repo.includes('/')) return { repo: input.repo.trim(), via }
    if (nonEmptyString(input.url)) {
      const parsed = repoOf(input.url)
      return { repo: parsed.repo, via }
    }
  }
  return { repo: null, via: null }
}

function titleOf(manifest, fallback) {
  const meta = manifest && isPlainObject(manifest.dsh) && isPlainObject(manifest.dsh.meta) ? manifest.dsh.meta : null
  const title = meta ? meta.title : undefined
  if (typeof title === 'string' && title.trim()) return title.trim()
  if (isPlainObject(title)) {
    if (typeof title.en === 'string' && title.en.trim()) return title.en.trim()
    const first = Object.values(title).find((value) => typeof value === 'string' && value.trim())
    if (first) return first.trim()
  }
  return fallback
}

function uniq(items) {
  return [...new Set(items.filter(Boolean))]
}

function verdictReasonFor({ runtimeVersion, grade, factorA, factorB, issueCategories, admissionObserved, coverageComplete }) {
  if (typeof runtimeVersion !== 'string' || !isValidVersion(runtimeVersion.trim())) return 'runtime-unknown'
  if (Array.isArray(issueCategories) && issueCategories.length > 1) return 'multiple-issues'
  if (Array.isArray(issueCategories) && issueCategories.length === 1) return issueCategories[0].id
  if (grade === 'green') return 'clear'
  if (factorA.status === 'warn' || factorB.status === 'warn') return 'warnings'
  if (grade === 'red' || grade === 'yellow') return 'unclassified-failure'
  if (!admissionObserved) return 'unobserved'
  if (!coverageComplete || factorA.status === 'unknown' || factorB.status === 'unknown') return 'incomplete-coverage'
  return 'warnings'
}

/**
 * Build a Report from facts already gathered. Pure and synchronous: no fs, no
 * services. This is the function the unit tests drive directly.
 */
export function inspectBundleSync(input = {}) {
  const started = Date.now()
  const startedPerf = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : started
  const pkg = isPlainObject(input.pkg) ? input.pkg : {}
  const manifest = isPlainObject(pkg.manifest) ? pkg.manifest : null
  const runtime = isPlainObject(input.runtime) ? input.runtime : {}
  const runtimeVersion = typeof runtime.version === 'string' ? runtime.version.trim() : ''
  const runtimeSource = typeof runtime.source === 'string' && runtime.source ? runtime.source : 'unknown'
  const budgetMs = Number.isFinite(input.budgetMs) && input.budgetMs > 0 ? input.budgetMs : INSPECT_BUDGET_MS
  const checkedAt = Number.isFinite(input.now) ? input.now : Date.now()
  const runtimeValid = runtimeVersion !== '' && isValidVersion(runtimeVersion)

  const name = String(pkg.name || (manifest && manifest.name) || 'unknown-plugin')
  const version = String(pkg.version || (manifest && manifest.version) || '')
  const resolves = input.resolves instanceof Map ? input.resolves : null
  const admission = isPlainObject(input.admission) ? input.admission : {}
  const dir = typeof pkg.dir === 'string' ? pkg.dir : ''
  const declared = admissionDeclaredRequirements(manifest)
  const computed = manifest ? unmetRequirements(manifest, runtimeVersion) : null
  // High-resolution clock so a tiny test budget (or a genuinely slow probe)
  // exhausts deterministically instead of depending on millisecond rounding.
  const budgetLeft = () => budgetMs - ((typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()) - startedPerf)

  // L1 manifest (always evaluated first: it is the cheapest hard evidence).
  const manifestFindingsList = manifestFindings(manifest, runtimeVersion, resolves, dir, runtimeValid)
  if (!runtimeValid) {
    addFinding(manifestFindingsList, finding('manifest', CODES.dshRuntimeUnknown, 'info',
      'The running DeepSeek Harness version could not be determined, so no version verdict is possible.',
      { domain: 'advisory', causeKey: 'advisory:runtime-unknown', provenance: 'runtime' }))
  }
  const manifestLayer = makeLayer('manifest', manifestFindingsList, 'probed')

  let resolutionLayer
  let symbolsLayer
  let activationData
  let activationLayer
  let budgetExhausted = false

  if (budgetLeft() <= 0) {
    budgetExhausted = true
    resolutionLayer = skippedLayer('resolution', 'inspection budget exhausted')
    symbolsLayer = skippedLayer('symbols', 'inspection budget exhausted')
    activationData = { findings: [], rows: [], errorText: null, observed: false, exempted: false, hasError: false }
    activationLayer = skippedLayer('activation', 'inspection budget exhausted')
  } else {
    const resolution = resolutionFindings(manifest, resolves)
    resolutionLayer = makeLayer('resolution', resolution.findings, resolution.probe, resolution.note)
    if (budgetLeft() <= 0) {
      budgetExhausted = true
      symbolsLayer = skippedLayer('symbols', 'inspection budget exhausted')
      activationData = { findings: [], rows: [], errorText: null, observed: false, exempted: false, hasError: false }
      activationLayer = skippedLayer('activation', 'inspection budget exhausted')
    } else {
      const injectDeclared = input.injectSymbols !== null && input.injectSymbols !== undefined
      const symbols = symbolFindings(manifest, {
        injectSymbols: injectDeclared ? input.injectSymbols : null,
        injectOptional: input.injectOptional,
        serviceKeys: input.serviceKeys,
        hasService: input.hasService,
        clientGraph: input.clientGraph,
        entryUnreadable: input.entryUnreadable === true,
      })
      symbolsLayer = makeLayer('symbols', symbols.findings, symbols.probe, symbols.notes.join('; '))
      if (budgetLeft() <= 0) {
        budgetExhausted = true
        activationData = { findings: [], rows: [], errorText: null, observed: false, exempted: false, hasError: false }
        activationLayer = skippedLayer('activation', 'inspection budget exhausted')
      } else {
        activationData = buildActivationEvidence(manifest, runtimeVersion, admission, { name, version }, computed)
        // The activation probe itself ran even when a disabled/unavailable
        // bundle left admission unobserved; that is a B=unknown outcome, not a
        // skipped probe. Coverage completeness only tracks probe execution.
        activationLayer = makeLayer('activation', activationData.findings, 'probed')
      }
    }
  }

  if (budgetExhausted) {
    addFinding(manifestLayer.findings, finding('manifest', CODES.probeTimeout, 'info',
      `The inspection budget (${budgetMs} ms) was exhausted before all required probes completed; the verdict cannot be green.`,
      { domain: 'advisory', causeKey: 'advisory:probe-timeout', provenance: 'runtime', expected: `completion within ${budgetMs} ms`, actual: 'budget exhausted' }))
    manifestLayer.counts = countsOf(manifestLayer.findings)
    manifestLayer.status = layerStatus(manifestLayer.findings)
    manifestLayer.note = 'inspection budget exhausted'
  }

  const layers = [manifestLayer, resolutionLayer, symbolsLayer, activationLayer]
  for (const layer of layers) {
    if (!layer.counts) layer.counts = countsOf(layer.findings)
    if (!layer.probe) layer.probe = layer.status === 'skip' ? 'skipped' : 'probed'
  }

  const coverageComplete = layers.every((layer) => layer.probe === 'probed' || layer.probe === 'not_applicable')
  const coverage = {
    complete: coverageComplete,
    layers: layers.map((layer) => ({ id: layer.id, status: layer.status, probe: layer.probe, ...(layer.note ? { note: layer.note } : {}) })),
    notes: layers.filter((layer) => layer.note).map((layer) => `${layer.id}: ${layer.note}`),
  }

  // Flatten, assign IDs, and build root causes.
  const findings = []
  for (const layer of layers) {
    for (const item of layer.findings) {
      item.layer = layer.id
      item.id = `f${findings.length + 1}`
      findings.push(item)
    }
  }
  const causes = collectCauses(findings)
  const issueCategories = buildIssueCategories(findings)
  const primaryCategory = issueCategories[0] || null
  const primaryCause = (primaryCategory
    ? causes.find((c) => c.severity === 'fail' && primaryCategory.causeKeys.includes(c.key))
    : null) || causes.find((c) => c.severity === 'fail' && c.corroborated) || causes.find((c) => c.severity === 'fail') || causes.find((c) => c.severity === 'warn') || null
  coverage.sufficient = issueCategories.length > 0

  const aScored = findings.filter((f) => f.admissionInput === true && (f.severity === 'fail' || f.severity === 'warn'))
  const aFail = aScored.some((f) => f.severity === 'fail')
  const aWarn = aScored.some((f) => f.severity === 'warn')
  const factorAStatus = aFail ? 'fail' : aWarn ? 'warn' : (coverageComplete ? 'pass' : 'unknown')
  const aReasons = uniq(aScored.map((f) => f.message))
  if (factorAStatus === 'unknown' && aReasons.length === 0) aReasons.push('Inspection coverage is incomplete; required probes were skipped or unavailable.')

  const admissionObserved = activationData.observed === true || admission.observed === true
  const bScored = findings.filter((f) => f.observed === true && (f.severity === 'fail' || f.severity === 'warn'))
  const bFail = bScored.some((f) => f.severity === 'fail')
  const bWarn = bScored.some((f) => f.severity === 'warn')
  let factorBStatus
  if (bFail) factorBStatus = 'fail'
  else if (bWarn) factorBStatus = 'warn'
  else if (!admissionObserved || activationLayer.probe !== 'probed') factorBStatus = 'unknown'
  else factorBStatus = 'pass'
  const bReasons = uniq(bScored.map((f) => f.message))
  if (factorBStatus === 'unknown' && bReasons.length === 0) {
    bReasons.push(admissionObserved ? 'Activation coverage is incomplete.' : 'DSH admission/activation was not observed for this bundle (disabled, unavailable, or plugin manager unavailable).')
  }

  const factorA = {
    status: factorAStatus,
    reasons: aReasons,
  }
  const factorB = {
    status: factorBStatus,
    reasons: bReasons,
    observed: admissionObserved,
    observedFails: bScored.filter((f) => f.severity === 'fail' && f.observed === true).length,
  }

  const grade = computeGrade(factorA, factorB, runtimeVersion, issueCategories)
  const verdictReason = verdictReasonFor({ runtimeVersion, grade, factorA, factorB, issueCategories, admissionObserved, coverageComplete })

  const repoInfo = repoOf(input.repo)
  const repo = repoInfo.repo
  const repoVia = repo ? (input.repoVia || repoInfo.via || 'manifest') : null
  if (!repo) {
    addFinding(manifestLayer.findings, finding('manifest', CODES.repoMissing, 'info',
      'The plugin declares no GitHub repository, so no update request can be addressed.',
      { domain: 'advisory', causeKey: 'advisory:repo-missing', provenance: 'manifest', expected: 'repository.url on github.com', actual: 'none' }))
    manifestLayer.counts = countsOf(manifestLayer.findings)
    manifestLayer.status = layerStatus(manifestLayer.findings)
    // Rebuild flattened findings so the repo info is present in `findings`.
    findings.length = 0
    for (const layer of layers) {
      for (const item of layer.findings) {
        item.id = `f${findings.length + 1}`
        findings.push(item)
      }
    }
  }

  const runtimeOverrideActive = input.runtimeOverrideActive === true || runtimeSource === 'config'
  const blockers = []
  if (grade !== 'red') blockers.push('not_red')
  if (!repo) blockers.push('repo_missing')
  // A category derived from a concrete fail finding is already positive
  // evidence: unrelated skipped probes do not invalidate it. Coverage only
  // blocks a non-confirmed (yellow/unknown) report from being mistaken for
  // a healthy one.
  if (grade !== 'red' && !coverageComplete) blockers.push('evidence_incomplete')
  if (runtimeOverrideActive) blockers.push('runtime_override')
  if (activationData.exempted) blockers.push('exempted')
  if (grade !== 'red' && (!admissionObserved || factorB.status === 'unknown')) blockers.push('unobserved_runtime')
  // Keep only known blocker literals and a deterministic order.
  const knownBlockers = blockers.filter((code) => BLOCKERS.includes(code))
  const eligible = knownBlockers.length === 0
  const confirmedCategories = issueCategories.filter((category) => category.draftEligible === true && category.coverageComplete !== false)
  const autoEligible = eligible && confirmedCategories.some((category) => category.autoEligible === true)
  const issueCategory = primaryCategory ? primaryCategory.id : null

  const requirements = observedRequirements(manifest, runtimeVersion, admission, computed)
  const signature = signatureOf({ package: name, version, runtimeVersion, causes, findings })
  const legacySignature = legacySignatureOf({ name, version, runtimeVersion, findings })

  const dedupeInput = isPlainObject(input.dedupe) ? input.dedupe : {}
  const dedupe = {
    key: typeof dedupeInput.key === 'string' && dedupeInput.key ? dedupeInput.key : signature,
    lastNudgedAt: Number.isFinite(dedupeInput.lastNudgedAt) ? dedupeInput.lastNudgedAt : null,
    allowedAt: Number.isFinite(dedupeInput.allowedAt) ? dedupeInput.allowedAt : null,
    duplicate: dedupeInput.duplicate === true,
  }

  const declaredOut = {
    mode: declared.mode,
    requirements: { ...(declared.requirements || {}) },
  }
  if (declared.range !== undefined) declaredOut.range = declared.range
  if (declared.malformed) declaredOut.malformed = true
  if (declared.error) declaredOut.error = declared.error

  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    engineVersion: 3,
    name,
    version,
    title: titleOf(manifest, name),
    repo,
    repoVia,
    runtimeVersion,
    runtimeSource,
    runtimeOverrideActive,
    checkedAt,
    grade,
    verdictReason,
    verdict: {
      grade,
      reason: verdictReason,
      complete: issueCategories.length > 0 || (coverageComplete && admissionObserved && factorA.status !== 'unknown' && factorB.status !== 'unknown'),
      blockers: knownBlockers,
      issueCategory,
      autoEligible,
      categories: issueCategories.map((category) => ({
        id: category.id,
        confidence: category.confidence,
        policyConfirmed: category.policyConfirmed,
        runtimeObserved: category.runtimeObserved,
        autoEligible: category.autoEligible,
      })),
      causes: causes.map((c) => ({ key: c.key, severity: c.severity, corroborated: c.corroborated })),
    },
    eligible,
    autoEligible,
    issueCategory,
    issueCategories,
    blockers: knownBlockers,
    exempted: activationData.exempted === true,
    factorA,
    factorB,
    layers,
    findings,
    causes,
    primaryCause,
    coverage,
    activation: {
      rows: activationData.rows,
      error: activationData.errorText,
      observed: admissionObserved,
      enabled: admission.enabled !== false,
    },
    requirements,
    declaredRequirements: declaredOut,
    signature,
    legacySignature,
    dedupe,
    elapsedMs: Date.now() - started,
    budgetMs,
  }
}

// ── async gathering ─────────────────────────────────────────────────────────

/** Resolve every declared peer against the profile + installation anchors. */
export function resolvePeers(manifest, options = {}) {
  const map = new Map()
  if (!manifest) return map
  for (const [name] of peerDependenciesOf(manifest)) {
    const resolved = resolveInstalledVersion(name, options)
    map.set(name, { version: resolved.version || '', source: resolved.source || 'unknown' })
  }
  return map
}

async function bounded(promise, remainingMs) {
  if (!(remainingMs > 0)) return { timedOut: true, value: undefined }
  let timer
  try {
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ __timedOut: true }), remainingMs)
      if (timer && typeof timer.unref === 'function') timer.unref()
    })
    const value = await Promise.race([Promise.resolve(promise), timeout])
    if (value && typeof value === 'object' && value.__timedOut === true) return { timedOut: true, value: undefined }
    return { timedOut: false, value }
  } catch {
    return { timedOut: false, value: undefined }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Full inspection: gathers manifests, entry text, peer versions and live facts,
 * then defers to inspectBundleSync. All optional loaders are bounded by the
 * inspection budget; a slow loader yields missing evidence, never a fabricated
 * failure.
 */
export async function inspectBundle(input = {}) {
  const started = Date.now()
  const budgetMs = Number.isFinite(input.budgetMs) && input.budgetMs > 0 ? input.budgetMs : INSPECT_BUDGET_MS
  const remaining = () => Math.max(1, budgetMs - (Date.now() - started))
  const pkg = { ...(isPlainObject(input.pkg) ? input.pkg : {}) }
  const loaders = isPlainObject(input.loaders) ? input.loaders : {}

  let manifest = isPlainObject(pkg.manifest) ? pkg.manifest : null
  if (!manifest && typeof pkg.dir === 'string' && pkg.dir) manifest = readManifest(pkg.dir)
  if (manifest) pkg.manifest = manifest

  let injectSymbols = input.injectSymbols
  let injectOptional = input.injectOptional
  let entryUnreadable = input.entryUnreadable === true
  if (injectSymbols === undefined && input.readEntry !== false && typeof pkg.dir === 'string' && pkg.dir) {
    const source = readEntrySource(pkg.dir, manifest)
    if (!source) {
      entryUnreadable = true
      injectSymbols = null
    } else {
      const declaration = extractInjectDeclaration(source)
      injectSymbols = declaration.declared ? declaration.required : null
      injectOptional = declaration.optional
      if (!declaration.declared) entryUnreadable = false
    }
  }

  let runtime = input.runtime
  if (!isPlainObject(runtime)) {
    try {
      runtime = resolveRuntimeVersion({ config: input.config, profileDir: input.profileDir })
    } catch {
      runtime = { version: '', source: 'unknown' }
    }
  }

  let resolves = input.resolves instanceof Map ? input.resolves : null
  if (!resolves && manifest) {
    try { resolves = resolvePeers(manifest, { profileDir: input.profileDir }) } catch { resolves = new Map() }
  }

  let admission = input.admission
  if (admission === undefined && typeof loaders.admission === 'function') {
    const result = await bounded(loaders.admission(), remaining())
    admission = result.timedOut ? { available: false, observed: false, enabled: false, rows: [], bundleError: null } : result.value
  }
  let clientGraph = input.clientGraph
  if (!clientGraph && typeof loaders.clientGraph === 'function') {
    const result = await bounded(loaders.clientGraph(), remaining())
    clientGraph = result.timedOut ? undefined : result.value
  }
  let serviceKeys = input.serviceKeys
  if (!serviceKeys && typeof loaders.serviceKeys === 'function') {
    const result = await bounded(loaders.serviceKeys(), remaining())
    serviceKeys = result.timedOut ? undefined : result.value
  }
  let hasService = input.hasService
  if (!hasService && typeof loaders.hasService === 'function') hasService = loaders.hasService

  let repo = input.repo
  if (repo === undefined && typeof loaders.repo === 'function') {
    const result = await bounded(loaders.repo(manifest), remaining())
    repo = result.timedOut ? undefined : result.value
  }

  const syncStarted = Date.now()
  const report = inspectBundleSync({
    ...input,
    pkg,
    manifest,
    runtime,
    resolves,
    admission,
    clientGraph,
    serviceKeys,
    hasService,
    injectSymbols,
    injectOptional,
    entryUnreadable,
    repo,
    budgetMs: Math.max(0.001, budgetMs - (syncStarted - started)),
  })
  return report
}

/**
 * sha256 dedupe signature for a Report; stable across key order and re-runs.
 * Kept as a named export for callers that imported it from this module.
 */
export function dedupeSignature(report) {
  const source = isPlainObject(report) ? report : {}
  return signatureOf({
    package: source.name,
    version: source.version,
    runtimeVersion: source.runtimeVersion,
    causes: Array.isArray(source.causes) ? source.causes : undefined,
    findings: Array.isArray(source.findings) ? source.findings : undefined,
    missingSymbols: (Array.isArray(source.findings) ? source.findings : [])
      .filter((item) => item && item.code === CODES.symbolsInjectUnknown)
      .map((item) => item.actual || '')
      .filter(Boolean),
  })
}

export const LAYER_IDS = [...LAYERS]
export { SERVICE_KEY }
export default inspectBundle
