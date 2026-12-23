// Pure validation rules for the writable settings surface.
//
// This module is deliberately free of service-layer imports (no Cordis, no
// Typert protocol) so the rules can be unit-tested in plain Node:
//
//   node --test test/settings.test.mjs
//
// `validatePatch` is the single source of truth used by
// Service.saveSettings(); `normalisePatch` is kept as a compatibility wrapper
// that returns only the clean values ({} when anything is invalid).
//
// Policy: a patch is all-or-nothing. Every *supplied* writable field must be
// valid; unknown fields are ignored; an empty patch is an error.

import { DEFAULTS } from '../contract.js'
import { parseGithubRepo } from './github.js'
import * as semver from './semver.js'

/** Fields saveSettings() is allowed to write, in SettingsView order. */
export const WRITABLE_FIELDS = [
  'autoNudge',
  'draftOnly',
  'renudgeAfterDays',
  'maxIssuesPerDay',
  'runtimeVersionOverride',
  'tokenRef',
  'repoOverrides',
]

/** Keys that could poison a plain object prototype; never accepted in repoOverrides. */
export const FORBIDDEN_OVERRIDE_KEYS = ['__proto__', 'constructor', 'prototype']

/** Longest token the HTTP Authorization header path will accept. */
export const MAX_TOKEN_LENGTH = 4096

/** POSIX environment variable name (what a credential reference must be). */
export const TOKEN_REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/** A GitHub token must be printable ASCII with no whitespace or line breaks. */
export const TOKEN_PATTERN = /^[\x21-\x7E]+$/

/**
 * Package name: `name` or `@scope/name`, URL-safe npm-style characters.
 * Deliberately accepts uppercase (legacy packages exist) and rejects path
 * separators beyond the scope slash, whitespace and leading punctuation.
 */
export const PACKAGE_NAME_PATTERN = /^(?:@[A-Za-z0-9][A-Za-z0-9._~-]*\/)?[A-Za-z0-9][A-Za-z0-9._~-]*$/

export const MAX_PACKAGE_NAME_LENGTH = 214

export const LIMITS = Object.freeze({
  renudgeAfterDays: Object.freeze({ min: 1, max: 3650 }),
  maxIssuesPerDay: Object.freeze({ min: 1, max: 100 }),
})

/** True for `{}`-like objects from any realm, including null-prototype objects. */
export function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function ok(value) {
  return { ok: true, value }
}

function invalid(error) {
  return { ok: false, error }
}

function validateBoolean(field, value) {
  if (typeof value !== 'boolean') return invalid(`${field} must be a boolean (true or false).`)
  return ok(value)
}

function validateInteger(field, value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < min || value > max) {
    return invalid(`${field} must be a whole number between ${min} and ${max}.`)
  }
  return ok(value)
}

function validateRuntimeVersionOverride(value) {
  if (typeof value !== 'string') {
    return invalid('runtimeVersionOverride must be an empty string or a strict semantic version such as 0.3.0-rc.2.')
  }
  const trimmed = value.trim()
  if (trimmed === '') return ok('')
  const valid = typeof semver.valid === 'function' ? semver.valid(trimmed) : null
  // Strict SemVer spellings only: node-semver tolerates a leading "v", but the
  // Client validator and the API contract do not.
  if (!valid || /^v/i.test(trimmed)) {
    return invalid('runtimeVersionOverride must be an empty string or a strict semantic version such as 0.3.0-rc.2.')
  }
  return ok(trimmed)
}

function validateTokenRef(value) {
  if (typeof value !== 'string') {
    return invalid('tokenRef must be a POSIX environment variable name (letters, digits and underscores, not starting with a digit).')
  }
  const trimmed = value.trim()
  if (!trimmed || !TOKEN_REF_PATTERN.test(trimmed)) {
    return invalid('tokenRef must be a POSIX environment variable name (letters, digits and underscores, not starting with a digit).')
  }
  return ok(trimmed)
}

function validateRepoOverrides(value) {
  if (!isPlainObject(value)) {
    return invalid('repoOverrides must be an object mapping package names to GitHub repositories (owner/repo).')
  }
  const clean = {}
  for (const [key, raw] of Object.entries(value)) {
    if (FORBIDDEN_OVERRIDE_KEYS.includes(key)) {
      return invalid(`repoOverrides contains a forbidden key: ${JSON.stringify(key)}.`)
    }
    if (typeof key !== 'string' || key.length > MAX_PACKAGE_NAME_LENGTH || !PACKAGE_NAME_PATTERN.test(key)) {
      return invalid(`repoOverrides key ${JSON.stringify(key)} is not a valid package name.`)
    }
    if (typeof raw !== 'string') {
      return invalid(`repoOverrides[${JSON.stringify(key)}] must be a GitHub repository string such as owner/repo.`)
    }
    const parsed = parseGithubRepo(raw)
    if (!parsed) {
      return invalid(`repoOverrides[${JSON.stringify(key)}] must be a valid GitHub repository (owner/repo or a github.com URL).`)
    }
    // defineProperty keeps even unusual (but allowed) names as plain own data
    // properties and can never trigger a prototype setter.
    Object.defineProperty(clean, key, {
      value: `${parsed.owner}/${parsed.repo}`,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return ok(clean)
}

/** Validate one supplied writable field. */
export function validateField(key, value) {
  switch (key) {
    case 'autoNudge':
    case 'draftOnly':
      return validateBoolean(key, value)
    case 'renudgeAfterDays':
      return validateInteger(key, value, LIMITS.renudgeAfterDays.min, LIMITS.renudgeAfterDays.max)
    case 'maxIssuesPerDay':
      return validateInteger(key, value, LIMITS.maxIssuesPerDay.min, LIMITS.maxIssuesPerDay.max)
    case 'runtimeVersionOverride':
      return validateRuntimeVersionOverride(value)
    case 'tokenRef':
      return validateTokenRef(value)
    case 'repoOverrides':
      return validateRepoOverrides(value)
    default:
      return invalid(`Unknown setting: ${String(key)}.`)
  }
}

/**
 * Validate a partial settings patch (all-or-nothing).
 *
 * @param {unknown} patch
 * @returns {{ ok: true, clean: Record<string, unknown>, fieldErrors: Record<string, string> }
 *   | { ok: false, error: string, fieldErrors: Record<string, string> }}
 */
export function validatePatch(patch) {
  const fieldErrors = {}
  if (!isPlainObject(patch)) {
    return { ok: false, error: 'Settings patch must be a plain object.', fieldErrors }
  }
  const clean = {}
  let supplied = 0
  for (const key of WRITABLE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue
    supplied += 1
    const result = validateField(key, patch[key])
    if (result.ok) clean[key] = result.value
    else fieldErrors[key] = result.error
  }
  if (supplied === 0) {
    return { ok: false, error: 'No writable field was supplied.', fieldErrors }
  }
  const bad = Object.keys(fieldErrors)
  if (bad.length > 0) {
    const error = bad.length === 1
      ? fieldErrors[bad[0]]
      : `Some settings are invalid. ${bad.map((key) => fieldErrors[key]).join(' ')}`
    return { ok: false, error, fieldErrors }
  }
  return { ok: true, clean, fieldErrors }
}

/**
 * Compatibility wrapper: return the clean values, or {} when any supplied
 * field is invalid or nothing writable was supplied. Callers that need the
 * reason must use validatePatch().
 */
export function normalisePatch(patch) {
  const result = validatePatch(patch)
  return result.ok ? result.clean : {}
}

/**
 * Validate a GitHub token before it is written to the credential store.
 * Empty string is the explicit "clear the stored token" request.
 *
 * @param {unknown} token
 * @returns {{ ok: true, value: string } | { ok: false, error: string }}
 */
export function validateToken(token) {
  if (typeof token !== 'string') return invalid('Token must be a string.')
  if (token === '') return ok('')
  if (token.length > MAX_TOKEN_LENGTH) {
    return invalid(`Token is too long (maximum ${MAX_TOKEN_LENGTH} characters).`)
  }
  if (!TOKEN_PATTERN.test(token)) {
    return invalid('Token must contain only printable ASCII characters, with no spaces or line breaks.')
  }
  return ok(token)
}

/** Fallback renudge window used when a stored value is not a valid number. */
export function renudgeDaysOf(settings) {
  const value = settings && typeof settings.renudgeAfterDays === 'number' ? settings.renudgeAfterDays : NaN
  return Number.isInteger(value) && value >= 1 && value <= 3650 ? value : DEFAULTS.renudgeAfterDays
}

/** Fallback daily cap used when a stored value is not a valid number. */
export function dailyCapOf(settings) {
  const value = settings && typeof settings.maxIssuesPerDay === 'number' ? settings.maxIssuesPerDay : NaN
  return Number.isInteger(value) && value >= 1 && value <= 100 ? value : DEFAULTS.maxIssuesPerDay
}

export default {
  WRITABLE_FIELDS,
  validateField,
  validatePatch,
  normalisePatch,
  validateToken,
}
