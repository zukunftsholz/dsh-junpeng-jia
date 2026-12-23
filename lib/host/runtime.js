// Running-DSH version resolution and package resolution.
//
// Every probe is defensive: this module is on the critical path of `overview()`
// and `inspect()`, and a thrown error here would turn every bundle's grade into
// a crash instead of `unknown`. Nothing below throws; failures collapse into
// `{ version: '', source: 'unknown' }`, which is exactly what the blueprint
// demands ("运行版本探测失败 => runtimeSource 标注 unknown").
//
// 0.3 Desktop layout:
//   <install>/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json
//   <install>/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-app-boot/package.json
//   DSH_INSTALL_DIR points at .../dsh/node_modules/@deepseek-ai/dsh
//   DSH_INSTALL_DIR/../dsh-app-boot is its sibling.
//
// Probe order (highest confidence first):
//   1. config override                — the user's explicit `runtimeVersionOverride`
//   2. DSH_INSTALL_DIR manifest       — the running installation's own dsh/dsh-app-boot
//   3. @deepseek-ai/dsh-app-boot / @deepseek-ai/dsh resolved from the profile
//   4. Electron resources: app.asar/dsh/node_modules/@deepseek-ai/{dsh,dsh-app-boot},
//      app/dsh/node_modules/..., legacy app.asar/dsh/package.json, desktop-runtime.json
//   5. runtime.json under <resources>/runtime/primary-runtime or <resources>/runtime
//   6. DSH_VERSION / DSH_DESKTOP_VERSION environment variables
//
// The plain env version variables come last on purpose: a resolved manifest is by
// definition the code that is actually running. DSH_INSTALL_DIR is different: it
// is the launcher telling us where the running installation lives, so it ranks
// right after the explicit config override.
//
// Sources reported to the UI are the literals pinned by docs/API-CONTRACT.md:
// 'env' | 'resolve' | 'asar' | 'config' | 'unknown'. The more specific probe is
// carried in the optional `provenance` field (e.g. 'DSH_INSTALL_DIR/package.json').

import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import * as semver from './semver.js'

const APP_BOOT = '@deepseek-ai/dsh-app-boot'
const DSH_PACKAGE = '@deepseek-ai/dsh'

/** Source literals; keep in sync with docs/API-CONTRACT.md. */
export const RUNTIME_SOURCES = ['env', 'resolve', 'asar', 'config', 'unknown']

/** The shape returned when nothing could be determined. */
export function unknownRuntime(reason = 'no probe succeeded') {
  return { version: '', source: 'unknown', reason }
}

function readJson(file) {
  if (typeof file !== 'string' || !file) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function localValidVersion(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  const match = /^v?=?\s*(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?\s*$/.exec(raw)
  if (!match) return ''
  for (const part of (match[4] ? match[4].split('.') : [])) {
    if (/^\d+$/.test(part) && part.length > 1 && part.startsWith('0')) return ''
  }
  return raw
}

/**
 * Validate a version strictly (semver.valid from the wrapper). Accepts a parsed
 * manifest object, a version string, or a `{ version }` / `{ desktopVersion }`
 * shaped wrapper. Returns the exact valid spelling or ''.
 *
 * @param {unknown} manifest
 * @returns {string}
 */
export function versionOf(manifest) {
  let raw = ''
  if (typeof manifest === 'string') raw = manifest
  else if (manifest && typeof manifest === 'object' && typeof manifest.version === 'string') raw = manifest.version
  const trimmed = raw.trim()
  if (!trimmed) return ''
  try {
    if (typeof semver.valid === 'function') {
      const result = semver.valid(trimmed)
      if (result === true) return trimmed
      if (typeof result === 'string' && result) return trimmed
      if (result === false || result === null || result === undefined) return ''
    }
  } catch {
    /* fall through to the local validator */
  }
  return localValidVersion(trimmed)
}

/** Best-effort Electron info without importing 'electron' (it is not resolvable here). */
function electronResourceDirs() {
  const dirs = []
  const resourcesPath = typeof process !== 'undefined' ? process.resourcesPath : undefined
  if (typeof resourcesPath === 'string' && resourcesPath) dirs.push(resourcesPath)
  const execPath = typeof process !== 'undefined' ? process.execPath : undefined
  if (typeof execPath === 'string' && execPath) {
    // <install>/DeepSeek Harness.exe -> <install>/resources
    dirs.push(path.join(path.dirname(execPath), 'resources'))
  }
  return [...new Set(dirs.filter(Boolean))]
}

/** Profile directory from the environment, never guessed from cwd. */
export function profileDirFromEnv(env = process.env) {
  const value = env && typeof env.DSH_PROFILE_DIR === 'string' ? env.DSH_PROFILE_DIR.trim() : ''
  return value || ''
}

/** Profile *name* for display; never an absolute path (the contract forbids leaking paths). */
export function profileNameFromEnv(env = process.env) {
  const explicit = env && typeof env.DSH_PROFILE === 'string' ? env.DSH_PROFILE.trim() : ''
  if (explicit) return explicit
  const dir = profileDirFromEnv(env)
  return dir ? path.basename(dir) : 'unknown'
}

function readProfileContext(ctx) {
  if (!ctx || (typeof ctx !== 'object' && typeof ctx !== 'function')) return null
  try {
    if (typeof ctx.get === 'function') {
      const value = ctx.get('profileContext')
      if (value && typeof value === 'object') return value
    }
  } catch { /* optional service; reflect may throw */ }
  try {
    const direct = ctx.profileContext
    if (direct && typeof direct === 'object') return direct
  } catch { /* ignore */ }
  return null
}

/** Display name from `ctx.get('profileContext').name`, else env/basename fallbacks. */
export function profileNameFromContext(ctx, env = process.env) {
  const profile = readProfileContext(ctx)
  try {
    const name = profile && typeof profile.name === 'string' ? profile.name.trim() : ''
    if (name) return name
  } catch { /* ignore */ }
  const explicit = env && typeof env.DSH_PROFILE === 'string' ? env.DSH_PROFILE.trim() : ''
  if (explicit) return explicit
  const dir = profileDirFromContext(ctx, env)
  return dir ? path.basename(dir) : 'unknown'
}

/**
 * Profile directory with context fallbacks.
 *
 * 0.3 Desktop: `ctx.get('profileContext').dir` is the authoritative location
 * (the launcher-owned profile facts), so it wins over everything else. Then the
 * old fallbacks apply: DSH_PROFILE_DIR, Cordis base dirs, Loader entry options,
 * the plugin manager, and DSH_HOME/DSH_PROFILE.
 *
 * @param {any} ctx Cordis context (may be undefined in tests)
 * @param {Record<string,string|undefined>} [env]
 * @returns {string} absolute profile directory, or '' when nothing is known
 */
export function profileDirFromContext(ctx, env = process.env) {
  // 1. Authoritative 0.3 source: profileContext.dir.
  const profile = readProfileContext(ctx)
  try {
    const fromContext = profile && typeof profile.dir === 'string' ? profile.dir.trim() : ''
    if (fromContext) return fromContext
  } catch { /* getter may throw */ }

  // 2. Legacy environment fallback.
  const fromEnv = profileDirFromEnv(env)
  if (fromEnv) return fromEnv

  const candidates = []
  const push = (value) => {
    if (typeof value === 'string' && value.trim()) candidates.push(value.trim())
  }
  try { push(ctx && ctx.baseDir) } catch { /* reflect may throw */ }
  try { push(ctx && ctx.baseUrl) } catch { /* ignore */ }
  try { push(ctx && ctx.root && ctx.root.baseDir) } catch { /* ignore */ }
  try { push(ctx && ctx.loader && ctx.loader.baseUrl) } catch { /* ignore */ }
  try { push(ctx && ctx.fiber && ctx.fiber.entry && ctx.fiber.entry.baseUrl) } catch { /* ignore */ }
  try { push(ctx && ctx.fiber && ctx.fiber.entry && ctx.fiber.entry.options && ctx.fiber.entry.options.baseUrl) } catch { /* ignore */ }
  try { push(ctx && ctx.fiber && ctx.fiber.entry && ctx.fiber.entry.options && ctx.fiber.entry.options.baseDir) } catch { /* ignore */ }
  try { push(ctx && ctx.fiber && ctx.fiber.entry && ctx.fiber.entry.options && ctx.fiber.entry.options.dir) } catch { /* ignore */ }

  // The plugin manager lives in the profile; some versions expose its location.
  try {
    const manager = ctx && typeof ctx.get === 'function' ? ctx.get('pluginManager') : undefined
    if (manager) {
      for (const key of ['profileDir', 'dir', 'profile', 'baseDir']) {
        try { push(manager[key]) } catch { /* getter may throw */ }
      }
      try { push(manager.ctx && manager.ctx.baseDir) } catch { /* ignore */ }
      try { push(manager.ctx && manager.ctx.baseUrl) } catch { /* ignore */ }
    }
  } catch { /* optional service */ }

  const home = env && typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  const name = env && typeof env.DSH_PROFILE === 'string' ? env.DSH_PROFILE.trim() : ''
  if (home && name) push(path.join(home, 'profiles', name))

  // `file://` URLs from loader options.
  for (const candidate of [...candidates]) {
    if (candidate.startsWith('file:')) {
      try { push(decodeURIComponent(new URL(candidate).pathname).replace(/^\/([A-Za-z]:)/, '$1')) } catch { /* ignore */ }
    }
  }

  for (const candidate of candidates) {
    try {
      if (existsSync(path.join(candidate, 'package.json'))) return candidate
    } catch { /* ignore */ }
  }
  return candidates.length ? candidates[0] : ''
}

/**
 * Display name for a resolved profile directory (never a path).
 * `ctxOrName` may be the Cordis context (to read profileContext.name), or an
 * explicit name string; `profileNameFromContext(ctx, env)` is the clearer form.
 */
export function profileNameFromDir(dir, env = process.env, ctxOrName = undefined) {
  if (typeof ctxOrName === 'string' && ctxOrName.trim()) return ctxOrName.trim()
  if (ctxOrName && typeof ctxOrName === 'object') {
    const fromContext = profileNameFromContext(ctxOrName, env)
    if (fromContext && fromContext !== 'unknown') return fromContext
  }
  const explicit = env && typeof env.DSH_PROFILE === 'string' ? env.DSH_PROFILE.trim() : ''
  if (explicit) return explicit
  return dir ? path.basename(dir) : 'unknown'
}

/**
 * Resolve a package's directory through an anchor's module resolution.
 *
 * `BundleInfo.source` is a pnpm spec (a git address, a range, a tag), never a
 * filesystem directory, so it cannot be used to read a manifest.
 *
 * @param {string} name package name
 * @param {string} profileDir directory used as the module resolution anchor
 * @returns {string} absolute package directory, or '' when unresolved
 */
export function resolvePackageDir(name, profileDir) {
  const req = makeRequire(profileDir)
  if (!req || !name) return ''
  try {
    return path.dirname(req.resolve(`${name}/package.json`))
  } catch { /* fall through to the entry walk */ }
  try {
    const entry = req.resolve(name)
    let dir = path.dirname(entry)
    for (let i = 0; i < 8; i++) {
      try {
        if (existsSync(path.join(dir, 'package.json'))) return dir
      } catch { /* ignore */ }
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  } catch { /* unresolved */ }
  return ''
}

/** Build a resolver rooted at a directory (an anchor plain `require` lacks). */
export function makeRequire(profileDir) {
  const dir = profileDir || process.cwd()
  try {
    return createRequire(path.join(dir, 'noop.js'))
  } catch {
    try {
      return createRequire(import.meta.url)
    } catch {
      return null
    }
  }
}

function resolvePackageJson(req, name) {
  if (!req || typeof req.resolve !== 'function') return ''
  try {
    // Packages without an explicit "./package.json" export still resolve via the
    // legacy package-main lookup, which is what every plugin does in practice.
    return req.resolve(`${name}/package.json`)
  } catch {
    try {
      const entry = req.resolve(name)
      // Walk up from the entry point until a package.json appears.
      let dir = path.dirname(entry)
      for (let i = 0; i < 8; i++) {
        const candidate = path.join(dir, 'package.json')
        const manifest = readJson(candidate)
        if (manifest) return candidate
        const parent = path.dirname(dir)
        if (parent === dir) break
        dir = parent
      }
    } catch {
      return ''
    }
  }
  return ''
}

function resourceDirsOf(options) {
  if (Array.isArray(options.resourceDirs)) return options.resourceDirs.filter((dir) => typeof dir === 'string' && dir)
  return electronResourceDirs()
}

function envOf(options) {
  return options.env && typeof options.env === 'object' ? options.env : process.env
}

/** Directories used as installation-resolution anchors. */
function installationAnchors(options = {}) {
  const env = envOf(options)
  const dirs = []
  const push = (value) => {
    if (typeof value === 'string' && value.trim()) dirs.push(value.trim())
  }
  const installDir = typeof options.installDir === 'string' && options.installDir.trim()
    ? options.installDir.trim()
    : env && typeof env.DSH_INSTALL_DIR === 'string' ? env.DSH_INSTALL_DIR.trim() : ''
  if (installDir) {
    const resolved = path.resolve(installDir)
    // DSH_INSTALL_DIR = <...>/dsh/node_modules/@deepseek-ai/dsh -> parent is the scope dir;
    // createRequire from there walks up to <...>/dsh/node_modules.
    push(path.dirname(resolved))
    push(resolved)
  }
  for (const resources of resourceDirsOf(options)) {
    push(path.join(resources, 'app.asar', 'dsh', 'node_modules'))
    push(path.join(resources, 'app', 'dsh', 'node_modules'))
    push(path.join(resources, 'app.asar.unpacked', 'dsh', 'node_modules'))
  }
  return [...new Set(dirs)]
}

/**
 * Resolve the installed version of one package from the running runtime's
 * point of view: the profile's own resolution first, then the DSH installation
 * anchor (DSH_INSTALL_DIR's parent plus Electron resource layouts).
 *
 * `source` is one of:
 *   'resolve'      — an explicit `options.requireFrom` resolver answered
 *   'profile'      — the profile's `createRequire` answered
 *   'installation' — the DSH installation anchor answered
 *   'unknown'
 *
 * @param {string} packageName e.g. '@deepseek-ai/dsh-typert-protocol'
 * @param {{
 *   profileDir?: string, env?: Record<string,string|undefined>,
 *   requireFrom?: (name: string) => string, installDir?: string, resourceDirs?: string[],
 * }} [options]
 * @returns {{ version: string, source: 'resolve'|'profile'|'installation'|'unknown', package?: string, path?: string }}
 */
export function resolveInstalledVersion(packageName, options = {}) {
  if (typeof packageName !== 'string' || !packageName.trim()) {
    return { version: '', source: 'unknown' }
  }
  const name = packageName.trim()
  const env = envOf(options)
  const attempts = []
  if (typeof options.requireFrom === 'function') {
    attempts.push({ source: 'resolve', req: { resolve: options.requireFrom } })
  }
  const profileDir = options.profileDir !== undefined ? options.profileDir : profileDirFromEnv(env)
  if (typeof profileDir === 'string' && profileDir.trim()) {
    const req = makeRequire(profileDir.trim())
    if (req) attempts.push({ source: 'profile', req })
  }
  for (const anchor of installationAnchors(options)) {
    const req = makeRequire(anchor)
    if (req) attempts.push({ source: 'installation', req })
  }

  for (const attempt of attempts) {
    let file = ''
    try {
      file = resolvePackageJson(attempt.req, name)
    } catch {
      file = ''
    }
    if (!file) continue
    const version = versionOf(readJson(file))
    if (!version) continue
    return { version, source: attempt.source, package: name, path: file }
  }
  return { version: '', source: 'unknown', package: name }
}

function candidateFromManifest(file, source, provenance) {
  const version = versionOf(readJson(file))
  return version ? { version, source, provenance } : null
}

/**
 * Resolve the running DSH version. Never throws.
 *
 * @param {{
 *   config?: { runtimeVersionOverride?: string },
 *   env?: NodeJS.ProcessEnv,
 *   profileDir?: string,
 *   requireFrom?: (name: string) => string,
 *   resourceDirs?: string[],
 *   installDir?: string,
 * }} [options]
 * @returns {{ version: string, source: string, reason?: string, provenance?: string }}
 */
export function resolveRuntimeVersion(options = {}) {
  const env = envOf(options)

  // 1. Explicit config override (strict semver).
  let override = ''
  try {
    override = options.config && typeof options.config.runtimeVersionOverride === 'string'
      ? options.config.runtimeVersionOverride.trim()
      : ''
  } catch { /* hostile config object */ }
  if (override) {
    const version = versionOf(override)
    if (version) return { version, source: 'config', provenance: 'config.runtimeVersionOverride' }
    return { version: '', source: 'config', reason: `invalid runtimeVersionOverride ${JSON.stringify(override)}` }
  }

  // 2. DSH_INSTALL_DIR (or an explicit installDir override).
  const installDirRaw = typeof options.installDir === 'string' && options.installDir.trim()
    ? options.installDir.trim()
    : env && typeof env.DSH_INSTALL_DIR === 'string' ? env.DSH_INSTALL_DIR.trim() : ''
  if (installDirRaw) {
    const installDir = path.resolve(installDirRaw)
    const installProbes = [
      ['DSH_INSTALL_DIR/package.json', path.join(installDir, 'package.json')],
      ['DSH_INSTALL_DIR/../dsh-app-boot/package.json', path.join(installDir, '..', 'dsh-app-boot', 'package.json')],
      ['DSH_INSTALL_DIR/node_modules/@deepseek-ai/dsh/package.json', path.join(installDir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')],
      ['DSH_INSTALL_DIR/dsh/node_modules/@deepseek-ai/dsh/package.json', path.join(installDir, 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json')],
    ]
    for (const [provenance, file] of installProbes) {
      const hit = candidateFromManifest(file, 'env', provenance)
      if (hit) return hit
    }
  }

  // 3. Resolve @deepseek-ai/dsh-app-boot / @deepseek-ai/dsh from the profile.
  const profileDir = options.profileDir !== undefined ? options.profileDir : profileDirFromEnv(env)
  let req = null
  if (typeof options.requireFrom === 'function') req = { resolve: options.requireFrom }
  else if (typeof profileDir === 'string' && profileDir.trim()) req = makeRequire(profileDir.trim())
  if (req) {
    for (const name of [APP_BOOT, DSH_PACKAGE]) {
      let file = ''
      try { file = resolvePackageJson(req, name) } catch { file = '' }
      if (!file) continue
      const hit = candidateFromManifest(file, 'resolve', `${name}/package.json`)
      if (hit) return hit
    }
  }

  // 4. Electron resources layouts (ASAR-aware fs in the Desktop app; plain node
  //    just fails every read and moves on).
  for (const dir of resourceDirsOf(options)) {
    const probes = [
      ['app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json', path.join(dir, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json')],
      ['app.asar/dsh/node_modules/@deepseek-ai/dsh-app-boot/package.json', path.join(dir, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-app-boot', 'package.json')],
      ['app/dsh/node_modules/@deepseek-ai/dsh/package.json', path.join(dir, 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json')],
      ['app/dsh/node_modules/@deepseek-ai/dsh-app-boot/package.json', path.join(dir, 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-app-boot', 'package.json')],
      ['app.asar/dsh/package.json', path.join(dir, 'app.asar', 'dsh', 'package.json')],
      ['app/dsh/package.json', path.join(dir, 'app', 'dsh', 'package.json')],
      ['app.asar.unpacked/dsh/package.json', path.join(dir, 'app.asar.unpacked', 'dsh', 'package.json')],
    ]
    for (const [provenance, file] of probes) {
      const hit = candidateFromManifest(file, 'asar', provenance)
      if (hit) return hit
    }
    // desktop-runtime.json: `{ release: { version } }`.
    const desktop = readJson(path.join(dir, 'app.asar', 'dsh', 'desktop-runtime.json'))
    const desktopVersion = versionOf(desktop && desktop.release && typeof desktop.release.version === 'string'
      ? desktop.release.version
      : '')
    if (desktopVersion) {
      return { version: desktopVersion, source: 'asar', provenance: 'app.asar/dsh/desktop-runtime.json' }
    }
    // runtime.json carries the desktop runtime release as `desktopVersion`.
    for (const rel of [
      ['runtime/primary-runtime/runtime.json', path.join('runtime', 'primary-runtime', 'runtime.json')],
      ['runtime/runtime.json', path.join('runtime', 'runtime.json')],
    ]) {
      const manifest = readJson(path.join(dir, rel[1]))
      const version = versionOf(manifest && (manifest.desktopVersion ?? manifest.dshVersion))
      if (version) return { version, source: 'asar', provenance: rel[0] }
    }
  }

  // 5. Environment version variables (lowest confidence).
  for (const key of ['DSH_VERSION', 'DSH_DESKTOP_VERSION']) {
    const raw = env && typeof env[key] === 'string' ? env[key].trim() : ''
    const version = versionOf(raw)
    if (version) return { version, source: 'env', provenance: key }
  }

  const unknown = unknownRuntime()
  return { ...unknown, provenance: 'none' }
}

/**
 * Async form: prefers the live app-boot accessor, then falls back to the
 * synchronous chain. Never rejects.
 *
 * @param {Parameters<typeof resolveRuntimeVersion>[0]} [options]
 * @returns {Promise<{ version: string, source: string, reason?: string, provenance?: string }>}
 */
export async function resolveRuntimeVersionAsync(options = {}) {
  const sync = () => resolveRuntimeVersion(options)
  // A config override beats the live accessor: it is the documented escape hatch
  // for a broken runtime.
  const override = options.config && typeof options.config.runtimeVersionOverride === 'string'
    ? options.config.runtimeVersionOverride.trim()
    : ''
  if (override) return sync()
  try {
    const mod = await import(APP_BOOT)
    const read = mod && (mod.getDshRuntimeVersion ?? mod.default?.getDshRuntimeVersion)
    if (typeof read === 'function') {
      const value = read()
      const version = typeof value === 'string' ? versionOf(value) : ''
      if (version) return { version, source: 'resolve', provenance: '@deepseek-ai/dsh-app-boot getDshRuntimeVersion()' }
    }
  } catch {
    // app-boot is not installed in a plain-node harness; fall through.
  }
  return sync()
}

export default {
  RUNTIME_SOURCES,
  resolveRuntimeVersion,
  resolveRuntimeVersionAsync,
  resolveInstalledVersion,
  resolvePackageDir,
  profileDirFromEnv,
  profileNameFromEnv,
  profileDirFromContext,
  profileNameFromDir,
  profileNameFromContext,
  makeRequire,
  unknownRuntime,
  versionOf,
}
