// Thin ESM facade over the node-semver build that DeepSeek Harness 0.3.0-rc.2
// itself resolves for plugin admission.
//
// Why vendor instead of a dependency: the Host half of this plugin is a
// zero-build, zero-install bundle. The profile's node_modules does not
// guarantee a semver package, and a second hand-written range engine drifts
// from the runtime. `lib/host/vendor/semver` is therefore a verbatim copy of
// the runtime files of semver@7.8.6 (ISC, see VENDOR.md and LICENSE there)
// from `resources/app.asar/dsh/node_modules/semver` in the installed DSH.
// This is the copy @deepseek-ai/dsh-app-boot resolves; the Electron-owned
// `app.asar/node_modules/semver` (7.8.5) is NOT the admission oracle.
//
// DSH's admission rule (dsh-app-boot `unmetRequirements` / compatibility
// preflight) is, for engines.dsh or a DSH peer range:
//
//   range.trim() !== '' && semver.satisfies(runtimeVersion, range, { includePrerelease: true })
//
// with `workspace:^` / `workspace:~` / `workspace:*` peer aliases rewritten to
// the runtime version before this check (that rewrite belongs to the admission
// layer, not here). Passing { includePrerelease: true } is what makes
// 0.3.0-rc.2 satisfy '^0.3.0-rc.2', lets prereleases take part in every range,
// and also makes node-semver desugar partial ranges (~1.2, 1.x, 1.2 - 2.3,
// <=1.2, >1) with prerelease-aware -0 bounds.
//
// Deliberate differences from raw node-semver, all at edges DSH pins down or
// that keep the old never-throw facade:
//   * An empty or whitespace-only range is rejected, never treated as '*':
//     satisfies -> false, validRange -> false, isWildcardRange -> false,
//     maxSatisfying -> null. DSH checks range.trim() !== '' before satisfies;
//     raw node-semver alone would normalize '' to '*'.
//   * satisfies() and maxSatisfying() always pass { includePrerelease: true }.
//   * validRange() returns node-semver's normalized range string, or false
//     when the range is invalid (raw node-semver returns null for invalid and
//     '*' for empty). isWildcardRange() is true exactly when a non-empty
//     range normalizes to '*', e.g. '*' / 'x' / '>=0.0.0' / '1.x || >=0.0.0'.
//   * satisfies() never throws: non-string versions, non-string ranges and
//     unparseable input yield false. maxSatisfying() returns null (not a
//     throw) for a non-array versions argument, ignores non-string candidates
//     (the former engine's isValid() filter did the same), and returns null
//     for an empty range. compare()/rcompare() still throw TypeError for
//     invalid versions, as node-semver and the former engine did.
//
// Everything else is delegated verbatim: strict version syntax (leading-zero
// rejection, MAX_SAFE_INTEGER component limits, full prerelease grammar),
// build metadata handling, whitespace between an operator and its operand,
// hyphen-range spacing, '--foo' handling, invalid OR alternatives invalidating
// the whole range, normalization, ordering, and maxSatisfying tie-breaking.

import semver from './vendor/semver/index.js'

const INCLUDE_PRERELEASE = Object.freeze({ includePrerelease: true })

/** DSH's non-empty range gate: only a string with a non-whitespace character can be a range. */
const isNonEmptyRange = (range) => typeof range === 'string' && range.trim() !== ''

/**
 * Parse a full version string with node-semver's strict (non-loose) parser.
 * A leading `v` and surrounding whitespace are tolerated; `=1.2.3` is not a
 * version. Never throws.
 * @param {unknown} version
 * @returns {object|null} node-semver SemVer instance, or null
 */
export function parse(version) {
  return semver.parse(version)
}

/**
 * Strict semver normalization: the canonical version string without build
 * metadata (e.g. 'v1.2.3+build.5' -> '1.2.3'), or null when invalid.
 * @param {unknown} version
 * @returns {string|null}
 */
export function valid(version) {
  return semver.valid(version)
}

/**
 * True when `version` is a full, parseable semver version.
 * @param {unknown} version
 * @returns {boolean}
 */
export function isValid(version) {
  return semver.valid(version) !== null
}

/**
 * Compare two full versions using semver precedence; build metadata is ignored.
 * Throws TypeError on an invalid version (programmer error).
 * @param {string} a
 * @param {string} b
 * @returns {-1|0|1}
 */
export function compare(a, b) {
  return semver.compare(a, b)
}

/**
 * Reverse of compare(), for descending Array.prototype.sort.
 * Throws TypeError on an invalid version.
 * @param {string} a
 * @param {string} b
 * @returns {-1|0|1}
 */
export function rcompare(a, b) {
  return semver.rcompare(a, b)
}

/**
 * Does `version` satisfy `range` under DSH's admission semantics?
 * Uses node-semver with { includePrerelease: true }, rejects empty or
 * whitespace-only ranges, and never throws.
 * @param {unknown} version
 * @param {unknown} range
 * @returns {boolean}
 */
export function satisfies(version, range) {
  if (typeof version !== 'string' || !isNonEmptyRange(range)) return false
  try {
    return semver.satisfies(version, range, INCLUDE_PRERELEASE) === true
  } catch {
    return false
  }
}

/**
 * Validate and normalize a range expression with node-semver.
 * Returns the normalized range string (e.g. '^0.3.0-rc.2' ->
 * '>=0.3.0-rc.2 <0.4.0-0', '*' / '>=0.0.0' -> '*'), or false when invalid.
 * An empty/whitespace-only range or a non-string is always false.
 * @param {unknown} range
 * @returns {string|false}
 */
export function validRange(range) {
  if (!isNonEmptyRange(range)) return false
  try {
    return semver.validRange(range) || false
  } catch {
    return false
  }
}

/**
 * True when a non-empty range admits every version: its node-semver
 * normalization is exactly '*'. Empty/whitespace-only ranges are false, even
 * though raw node-semver would normalize them to '*'.
 * @param {unknown} range
 * @returns {boolean}
 */
export function isWildcardRange(range) {
  if (!isNonEmptyRange(range)) return false
  return validRange(range) === '*'
}

/**
 * Highest version in `versions` satisfying `range`, with prereleases taking
 * part (includePrerelease: true). Returns null for an empty range, invalid
 * range, non-array versions, empty list, or no match. Non-string candidates
 * are ignored; ties keep the first candidate, as node-semver does.
 * @param {unknown} versions
 * @param {unknown} range
 * @returns {string|null}
 */
export function maxSatisfying(versions, range) {
  if (!Array.isArray(versions) || !isNonEmptyRange(range)) return null
  try {
    const candidates = versions.filter((version) => typeof version === 'string')
    return semver.maxSatisfying(candidates, range, INCLUDE_PRERELEASE) ?? null
  } catch {
    return null
  }
}

/**
 * Release line used in signatures and caches: major.minor.patch of a valid
 * version, dropping prerelease and build metadata ('0.3.0-rc.2' -> '0.3.0').
 * Returns '' for an invalid version.
 * @param {unknown} version
 * @returns {string}
 */
export function runtimeLine(version) {
  const parsed = semver.parse(version)
  if (!parsed) return ''
  return `${parsed.major}.${parsed.minor}.${parsed.patch}`
}

export default {
  parse,
  valid,
  isValid,
  compare,
  rcompare,
  satisfies,
  validRange,
  isWildcardRange,
  maxSatisfying,
  runtimeLine,
}
