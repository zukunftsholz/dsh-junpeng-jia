// DSH admission semantics, mirrored from @deepseek-ai/dsh-app-boot 0.3.0-rc.2
// (`evaluatePluginCompatibility` / `unmetRequirements` in
// src/plugin-compatibility.ts).
//
// Rules, in DSH's own order:
//   1. The runtime version must be a strict semantic version.
//   2. `engines`, when present, must be a non-null, non-array object.
//      `engines.dsh`, when present, must be a string. It then decides ALONE:
//      peerDependencies are not even validated (DSH returns before reading them).
//      Matching is `range.trim() !== '' && satisfies(runtime, range, {includePrerelease:true})`;
//      empty, invalid or `workspace:` ranges are incompatible.
//   3. Without `engines.dsh`, `peerDependencies` (when present) must be a
//      non-null, non-array object and every range (DSH-peer or not) must be a
//      string. Only `@deepseek-ai/dsh` and `@deepseek-ai/dsh-*` peers count.
//      `workspace:^` / `workspace:~` / `workspace:*` mean "the running runtime";
//      any other `workspace:` range is ordinary (invalid) semver.
//   4. Prereleases participate in range matching.
//   5. On unmet requirements DSH needs a non-empty string `name` and `version`
//      (own properties) and only then looks up the exact `name@version` ->
//      runtime[] exemption list.
//
// Unlike DSH, these functions never throw: malformed input is returned as a
// structured `{ malformed:true, error }` result so the inspector can turn it
// into a readable finding instead of crashing a report.

import * as semver from './semver.js'

export const DSH_PEER = '@deepseek-ai/dsh'
export const DSH_PEER_PREFIX = '@deepseek-ai/dsh-'
export const DSH_ENGINE_KEY = 'engines.dsh'
export const WORKSPACE_RUNTIME_RANGES = Object.freeze(['workspace:^', 'workspace:~', 'workspace:*'])

/** Error codes carried by an admission result. */
export const ADMISSION_ERRORS = Object.freeze({
  invalidRuntime: 'invalid-runtime',
  malformedManifest: 'malformed-manifest',
  missingIdentity: 'missing-identity',
})

/** A plain (non-null, non-array) object, exactly what DSH's objectOf accepts. */
export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** True for `@deepseek-ai/dsh` and every `@deepseek-ai/dsh-*` package. */
export function isDshPeerName(name) {
  return typeof name === 'string' && (name === DSH_PEER || name.startsWith(DSH_PEER_PREFIX))
}

function localValidVersion(value) {
  if (typeof value !== 'string') return ''
  const raw = value.trim()
  if (!raw) return ''
  const match = /^v?=?\s*(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?\s*$/.exec(raw)
  if (!match) return ''
  for (const part of (match[4] ? match[4].split('.') : [])) {
    if (/^\d+$/.test(part) && part.length > 1 && part.startsWith('0')) return ''
  }
  return `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}${match[4] ? `-${match[4]}` : ''}`
}

/**
 * Strict semver validity (`semver.valid` from the wrapper when available).
 * @param {unknown} version
 * @returns {boolean}
 */
export function isValidVersion(version) {
  if (typeof version !== 'string' || !version.trim()) return false
  try {
    if (typeof semver.valid === 'function') {
      const result = semver.valid(version)
      if (result === true) return true
      if (typeof result === 'string') return result.length > 0
      if (result === false || result === null || result === undefined) return false
    }
  } catch {
    /* fall through */
  }
  return localValidVersion(version) !== ''
}

function satisfiesRuntime(runtimeVersion, range) {
  if (typeof range !== 'string') return false
  if (range.trim() === '') return false
  try {
    if (typeof semver.satisfies === 'function') {
      return semver.satisfies(runtimeVersion, range, { includePrerelease: true }) === true
    }
  } catch {
    /* fall through */
  }
  return false
}

/**
 * What the manifest declares as its DSH runtime requirement, in DSH's terms.
 *
 * The returned shape is always present (never null):
 *   { mode: 'engines'|'peers'|'none', requirements: Record<string,string>,
 *     range?: string, malformed: boolean, error: string|null }
 *
 * `requirements` holds every declared DSH requirement (not only unmet ones).
 * `mode` is 'engines' exactly when `engines.dsh` is present (even if invalid);
 * 'peers' when DSH peers are declared; 'none' when nothing DSH-related exists.
 * Malformed `engines` / `engines.dsh` / `peerDependencies` / peer range values
 * set `malformed:true` plus a readable `error` (the first one DSH would throw).
 *
 * @param {unknown} manifest
 */
export function declaredRequirements(manifest) {
  const out = (mode, requirements, extra = {}) => ({
    mode,
    requirements,
    malformed: false,
    error: null,
    ...extra,
  })

  if (!isPlainObject(manifest)) {
    return {
      mode: 'none',
      requirements: {},
      malformed: true,
      error: 'Plugin manifest must be an object',
    }
  }

  let engines = {}
  if (Object.hasOwn(manifest, 'engines')) {
    if (!isPlainObject(manifest.engines)) {
      return {
        mode: 'none',
        requirements: {},
        malformed: true,
        error: 'Plugin manifest engines must be an object',
      }
    }
    engines = manifest.engines
  }

  if (Object.hasOwn(engines, 'dsh')) {
    if (typeof engines.dsh !== 'string') {
      return {
        mode: 'engines',
        requirements: {},
        malformed: true,
        error: 'Plugin manifest engines.dsh must be a string',
      }
    }
    return out('engines', { [DSH_ENGINE_KEY]: engines.dsh }, { range: engines.dsh })
  }

  if (Object.hasOwn(manifest, 'peerDependencies')) {
    if (!isPlainObject(manifest.peerDependencies)) {
      return {
        mode: 'peers',
        requirements: {},
        malformed: true,
        error: 'Plugin manifest peerDependencies must be an object',
      }
    }
    const requirements = {}
    for (const [name, range] of Object.entries(manifest.peerDependencies)) {
      if (typeof range !== 'string') {
        return {
          mode: 'peers',
          requirements,
          malformed: true,
          error: `Plugin manifest peerDependencies[${JSON.stringify(name)}] must be a string`,
        }
      }
      if (isDshPeerName(name)) requirements[name] = range
    }
    if (Object.keys(requirements).length === 0) return out('none', {})
    return out('peers', requirements)
  }

  return out('none', {})
}

/**
 * The peer range DSH actually matches for a declared peer range: the runtime
 * version for the three workspace shorthands, the range itself otherwise.
 */
export function effectivePeerRange(range, runtimeVersion) {
  return WORKSPACE_RUNTIME_RANGES.includes(range) ? runtimeVersion : range
}

/**
 * Compute unmet requirements only.
 *
 * @param {unknown} manifest
 * @param {string} runtimeVersion
 * @returns {{
 *   runtimeValid: boolean, malformed: boolean, error: string|null, errorCode: string|null,
 *   mode: 'engines'|'peers'|'none', requirements: Record<string,string>,
 *   unmet: Record<string,string>, declared: object,
 * }}
 */
export function unmetRequirements(manifest, runtimeVersion) {
  const declared = declaredRequirements(manifest)
  const runtimeValid = isValidVersion(runtimeVersion)
  if (!runtimeValid) {
    return {
      runtimeValid: false,
      malformed: declared.malformed,
      error: declared.malformed
        ? declared.error
        : `Invalid dsh runtime version: ${JSON.stringify(runtimeVersion)}; expected a semantic version`,
      errorCode: declared.malformed ? ADMISSION_ERRORS.malformedManifest : ADMISSION_ERRORS.invalidRuntime,
      mode: declared.mode,
      requirements: {},
      unmet: {},
      declared,
    }
  }
  if (declared.malformed) {
    return {
      runtimeValid: true,
      malformed: true,
      error: declared.error,
      errorCode: ADMISSION_ERRORS.malformedManifest,
      mode: declared.mode,
      requirements: {},
      unmet: {},
      declared,
    }
  }

  const unmet = {}
  if (declared.mode === 'engines') {
    const range = declared.range
    if (!satisfiesRuntime(runtimeVersion, range)) unmet[DSH_ENGINE_KEY] = range
  } else if (declared.mode === 'peers') {
    for (const [name, range] of Object.entries(declared.requirements)) {
      const effective = effectivePeerRange(range, runtimeVersion)
      if (!satisfiesRuntime(runtimeVersion, effective)) unmet[name] = range
    }
  }

  return {
    runtimeValid: true,
    malformed: false,
    error: null,
    errorCode: null,
    mode: declared.mode,
    requirements: { ...declared.requirements },
    unmet,
    declared,
  }
}

/** Does the exact `name@version -> runtime[]` exemption cover this runtime? */
export function isExempted(exemptions, name, version, runtimeVersion) {
  if (!runtimeVersion || typeof name !== 'string' || typeof version !== 'string') return false
  const key = `${name}@${version}`
  let listed
  if (exemptions instanceof Map) listed = exemptions.get(key)
  else if (isPlainObject(exemptions) && Object.hasOwn(exemptions, key)) listed = exemptions[key]
  else return false
  if (Array.isArray(listed) || listed instanceof Set) {
    return Array.from(listed).includes(runtimeVersion)
  }
  if (typeof listed === 'string') return listed === runtimeVersion
  return false
}

function identityOf(manifest) {
  const own = (field) => (Object.hasOwn(manifest, field) ? manifest[field] : undefined)
  const read = (field) => {
    const value = own(field)
    if (typeof value !== 'string' || value.trim() === '') return { value: '', error: `Plugin manifest ${field} must be a non-empty string when dsh requirements are unmet` }
    return { value, error: null }
  }
  return { name: read('name'), version: read('version') }
}

/**
 * The full DSH compatibility decision for one manifest/runtime pair.
 *
 * Pure and never throws. `admitted` is what DSH's preflight enforces
 * (`compatible || exempted`); `compatible:false, exempted:true` means "denied
 * unless the exact-version exemption is active".
 *
 * @param {unknown} manifest parsed package.json
 * @param {string} runtimeVersion running DSH version
 * @param {Record<string, readonly string[]>|Map<string, readonly string[]>} [exemptions]
 * @returns {{
 *   ok: boolean, runtimeValid: boolean, malformed: boolean, error: string|null, errorCode: string|null,
 *   compatible: boolean, admitted: boolean, exempted: boolean, denied: boolean,
 *   mode: 'engines'|'peers'|'none', requirements: Record<string,string>, unmet: Record<string,string>,
 *   declared: object, name: string, version: string, key: string,
 * }}
 */
export function evaluateAdmission(manifest, runtimeVersion, exemptions = {}) {
  const declared = declaredRequirements(manifest)
  const runtimeValid = isValidVersion(runtimeVersion)
  const manifestObject = isPlainObject(manifest) ? manifest : null
  const base = {
    ok: false,
    runtimeValid,
    malformed: false,
    error: null,
    errorCode: null,
    compatible: false,
    admitted: false,
    exempted: false,
    denied: false,
    mode: declared.mode,
    requirements: {},
    unmet: {},
    declared,
    name: manifestObject && typeof manifestObject.name === 'string' ? manifestObject.name : '',
    version: manifestObject && typeof manifestObject.version === 'string' ? manifestObject.version : '',
    key: manifestObject && typeof manifestObject.name === 'string' && typeof manifestObject.version === 'string'
      ? `${manifestObject.name}@${manifestObject.version}`
      : '',
  }

  if (!runtimeValid) {
    const malformed = declared.malformed
    return {
      ...base,
      malformed,
      error: malformed
        ? declared.error
        : `Invalid dsh runtime version: ${JSON.stringify(runtimeVersion)}; expected a semantic version`,
      errorCode: malformed ? ADMISSION_ERRORS.malformedManifest : ADMISSION_ERRORS.invalidRuntime,
    }
  }

  if (declared.malformed) {
    return {
      ...base,
      malformed: true,
      error: declared.error,
      errorCode: ADMISSION_ERRORS.malformedManifest,
    }
  }

  const computed = unmetRequirements(manifest, runtimeVersion)
  const unmet = computed.unmet
  if (Object.keys(unmet).length === 0) {
    return {
      ...base,
      ok: true,
      compatible: true,
      admitted: true,
      requirements: {},
      unmet: {},
    }
  }

  // Unmet requirements need the plugin's own identity before DSH looks up an
  // exemption (`identityField` uses own properties and non-empty strings).
  const identity = identityOf(manifest)
  if (identity.name.error || identity.version.error) {
    return {
      ...base,
      ok: false,
      malformed: true,
      error: identity.name.error || identity.version.error,
      errorCode: ADMISSION_ERRORS.missingIdentity,
      requirements: { ...unmet },
      unmet: { ...unmet },
    }
  }

  const name = identity.name.value
  const version = identity.version.value
  const key = `${name}@${version}`
  const exempted = isExempted(exemptions, name, version, runtimeVersion)
  return {
    ...base,
    ok: true,
    compatible: false,
    admitted: exempted,
    exempted,
    denied: !exempted,
    name,
    version,
    key,
    requirements: { ...unmet },
    unmet: { ...unmet },
  }
}

export default {
  evaluateAdmission,
  declaredRequirements,
  unmetRequirements,
  isExempted,
  isDshPeerName,
  isValidVersion,
  effectivePeerRange,
}
