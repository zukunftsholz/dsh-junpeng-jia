import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  makeRequire,
  profileDirFromContext,
  profileDirFromEnv,
  profileNameFromContext,
  profileNameFromDir,
  profileNameFromEnv,
  resolveInstalledVersion,
  resolvePackageDir,
  resolveRuntimeVersion,
  resolveRuntimeVersionAsync,
  unknownRuntime,
  versionOf,
} from '../lib/host/runtime.js'

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'junpengjia-runtime-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value), 'utf8')
}

test('versionOf accepts only strict semantic versions', () => {
  assert.equal(versionOf('1.2.3'), '1.2.3')
  assert.equal(versionOf(' 0.3.0-rc.2 '), '0.3.0-rc.2')
  assert.equal(versionOf('v1.2.3'), 'v1.2.3')
  assert.equal(versionOf('1.2.3+build.5'), '1.2.3+build.5')
  assert.equal(versionOf({ version: '0.3.0-rc.2' }), '0.3.0-rc.2')
  assert.equal(versionOf('0.3.0xyz'), '')
  assert.equal(versionOf('=1.2.3'), '')
  assert.equal(versionOf('0.3'), '')
  assert.equal(versionOf(''), '')
  assert.equal(versionOf(null), '')
  assert.equal(versionOf({ version: 42 }), '')
  assert.equal(versionOf({ desktopVersion: '0.4.0' }), '')
})

test('unknownRuntime is explicit and never throws', () => {
  const r = unknownRuntime('nothing here')
  assert.equal(r.version, '')
  assert.equal(r.source, 'unknown')
  assert.equal(r.reason, 'nothing here')
  assert.equal(unknownRuntime().version, '')
})

test('config override wins and returns source config', () => {
  const r = resolveRuntimeVersion({ config: { runtimeVersionOverride: '0.3.0-rc.2' }, env: {}, requireFrom: () => { throw new Error('no') }, resourceDirs: [] })
  assert.equal(r.version, '0.3.0-rc.2')
  assert.equal(r.source, 'config')
})

test('invalid config override is reported with an empty version and does not fall through', () => {
  const r = resolveRuntimeVersion({ config: { runtimeVersionOverride: '0.3.0xyz' }, env: { DSH_VERSION: '1.0.0' }, requireFrom: () => { throw new Error('no') }, resourceDirs: [] })
  assert.equal(r.version, '')
  assert.equal(r.source, 'config')
  assert.match(r.reason, /invalid runtimeVersionOverride/)
})

test('DSH_INSTALL_DIR manifest is probed first after the override', (t) => {
  const dir = tempDir(t)
  const dsh = path.join(dir, 'dsh')
  writeJson(path.join(dsh, 'package.json'), { name: '@deepseek-ai/dsh', version: '0.3.0-rc.2' })
  const r = resolveRuntimeVersion({ env: { DSH_INSTALL_DIR: dsh, DSH_VERSION: '9.9.9' }, requireFrom: () => { throw new Error('no') }, resourceDirs: [] })
  assert.equal(r.version, '0.3.0-rc.2')
  assert.equal(r.source, 'env')
  assert.equal(r.provenance, 'DSH_INSTALL_DIR/package.json')
})

test('sibling dsh-app-boot manifest is the second DSH_INSTALL_DIR probe', (t) => {
  const dir = tempDir(t)
  const dsh = path.join(dir, '@deepseek-ai', 'dsh')
  mkdirSync(dsh, { recursive: true })
  writeJson(path.join(dir, '@deepseek-ai', 'dsh-app-boot', 'package.json'), { name: '@deepseek-ai/dsh-app-boot', version: '0.3.1' })
  const r = resolveRuntimeVersion({ installDir: dsh, env: {}, requireFrom: () => { throw new Error('no') }, resourceDirs: [] })
  assert.equal(r.version, '0.3.1')
  assert.equal(r.source, 'env')
  assert.match(r.provenance, /dsh-app-boot/)
})

test('profile resolution of app-boot/dsh is source resolve', (t) => {
  const dir = tempDir(t)
  const bootDir = path.join(dir, 'dsh-app-boot')
  writeJson(path.join(bootDir, 'package.json'), { name: '@deepseek-ai/dsh-app-boot', version: '0.3.0-rc.2' })
  const r = resolveRuntimeVersion({
    env: {}, resourceDirs: [],
    profileDir: dir,
    requireFrom: (name) => { if (name === '@deepseek-ai/dsh-app-boot/package.json') return path.join(bootDir, 'package.json'); throw new Error('not found') },
  })
  assert.equal(r.version, '0.3.0-rc.2')
  assert.equal(r.source, 'resolve')
  assert.match(r.provenance, /dsh-app-boot/)
})

test('Electron resources: app.asar/dsh/node_modules/@deepseek-ai/dsh is source asar', (t) => {
  const resources = tempDir(t)
  writeJson(path.join(resources, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), { version: '0.3.0-rc.2' })
  const r = resolveRuntimeVersion({ env: {}, resourceDirs: [resources], requireFrom: () => { throw new Error('no') } })
  assert.equal(r.version, '0.3.0-rc.2')
  assert.equal(r.source, 'asar')
  assert.equal(r.provenance, 'app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json')
})

test('Electron resources: unpacked app/dsh layout is supported', (t) => {
  const resources = tempDir(t)
  writeJson(path.join(resources, 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-app-boot', 'package.json'), { version: '0.3.0-rc.3' })
  const r = resolveRuntimeVersion({ env: {}, resourceDirs: [resources], requireFrom: () => { throw new Error('no') } })
  assert.equal(r.version, '0.3.0-rc.3')
  assert.equal(r.source, 'asar')
  assert.match(r.provenance, /^app\/dsh\//)
})

test('legacy resources layouts (app.asar/dsh/package.json, desktop-runtime.json, runtime.json) work', (t) => {
  const a = tempDir(t)
  writeJson(path.join(a, 'app.asar', 'dsh', 'package.json'), { version: '0.3.0-rc.1' })
  assert.equal(resolveRuntimeVersion({ env: {}, resourceDirs: [a], requireFrom: () => { throw new Error('no') } }).version, '0.3.0-rc.1')

  const b = tempDir(t)
  writeJson(path.join(b, 'app.asar', 'dsh', 'desktop-runtime.json'), { release: { version: '0.3.0-rc.2' } })
  const rb = resolveRuntimeVersion({ env: {}, resourceDirs: [b], requireFrom: () => { throw new Error('no') } })
  assert.equal(rb.version, '0.3.0-rc.2')
  assert.match(rb.provenance, /desktop-runtime\.json/)

  const c = tempDir(t)
  writeJson(path.join(c, 'runtime', 'primary-runtime', 'runtime.json'), { desktopVersion: '0.3.0-rc.2' })
  const rc = resolveRuntimeVersion({ env: {}, resourceDirs: [c], requireFrom: () => { throw new Error('no') } })
  assert.equal(rc.version, '0.3.0-rc.2')
  assert.equal(rc.source, 'asar')
})

test('runtime/primary-runtime/runtime.json is a last-resort resources probe', (t) => {
  const resources = tempDir(t)
  writeJson(path.join(resources, 'runtime', 'primary-runtime', 'runtime.json'), { desktopVersion: '0.3.0-rc.5' })
  const r = resolveRuntimeVersion({ env: {}, resourceDirs: [resources], requireFrom: () => { throw new Error('no') } })
  assert.equal(r.version, '0.3.0-rc.5')
  assert.equal(r.source, 'asar')
})

test('environment variables are the lowest-confidence fallback', () => {
  const a = resolveRuntimeVersion({ env: { DSH_VERSION: '0.3.0-rc.2' }, resourceDirs: [], requireFrom: () => { throw new Error('no') } })
  assert.equal(a.version, '0.3.0-rc.2')
  assert.equal(a.source, 'env')
  const b = resolveRuntimeVersion({ env: { DSH_DESKTOP_VERSION: '0.3.4' }, resourceDirs: [], requireFrom: () => { throw new Error('no') } })
  assert.equal(b.version, '0.3.4')
  assert.equal(b.source, 'env')
})

test('invalid environment versions are ignored and nothing found yields unknown', () => {
  const r = resolveRuntimeVersion({ env: { DSH_VERSION: 'latest', DSH_DESKTOP_VERSION: '0.3' }, resourceDirs: [], requireFrom: () => { throw new Error('no') } })
  assert.equal(r.version, '')
  assert.equal(r.source, 'unknown')
})

test('resolveRuntimeVersionAsync returns the override without probing', async () => {
  const r = await resolveRuntimeVersionAsync({ config: { runtimeVersionOverride: '0.3.0-rc.2' }, env: {}, resourceDirs: [] })
  assert.equal(r.version, '0.3.0-rc.2')
  assert.equal(r.source, 'config')
})

test('profileDirFromEnv/profileNameFromEnv read the DSH variables only', () => {
  assert.equal(profileDirFromEnv({ DSH_PROFILE_DIR: ' C:\\profiles\\desktop ' }), 'C:\\profiles\\desktop')
  assert.equal(profileDirFromEnv({}), '')
  assert.equal(profileNameFromEnv({ DSH_PROFILE: 'desktop', DSH_PROFILE_DIR: 'x\\other' }), 'desktop')
  assert.equal(profileNameFromEnv({ DSH_PROFILE_DIR: 'C:\\profiles\\desktop' }), 'desktop')
  assert.equal(profileNameFromEnv({}), 'unknown')
})

test('profileDirFromContext prefers profileContext.dir over env and paths', (t) => {
  const dir = tempDir(t)
  writeJson(path.join(dir, 'package.json'), { name: 'profile' })
  const ctx = {
    baseDir: 'C:\\should-not-win',
    get(name) { return name === 'profileContext' ? { dir, name: 'desktop-ctx' } : undefined },
  }
  assert.equal(profileDirFromContext(ctx, { DSH_PROFILE_DIR: 'C:\\env-should-lose' }), dir)
  assert.equal(profileNameFromContext(ctx, { DSH_PROFILE: 'env-name' }), 'desktop-ctx')
})

test('profileDirFromContext falls back to env, ctx.baseDir and DSH_HOME+DSH_PROFILE', (t) => {
  const envDir = tempDir(t)
  writeJson(path.join(envDir, 'package.json'), {})
  assert.equal(profileDirFromContext({ get() { return undefined } }, { DSH_PROFILE_DIR: envDir }), envDir)
  assert.equal(profileDirFromContext({ baseDir: envDir, get() { return undefined } }, {}), envDir)
  const home = tempDir(t)
  const named = path.join(home, 'profiles', 'web')
  writeJson(path.join(named, 'package.json'), {})
  assert.equal(profileDirFromContext({ get() { return undefined } }, { DSH_HOME: home, DSH_PROFILE: 'web' }), named)
  assert.equal(profileDirFromContext(undefined, {}), '')
})

test('profileDirFromContext handles pluginManager directory hints and file URLs', (t) => {
  const dir = tempDir(t)
  writeJson(path.join(dir, 'package.json'), {})
  const ctx = { get(name) { return name === 'pluginManager' ? { profileDir: dir } : undefined } }
  assert.equal(profileDirFromContext(ctx, {}), dir)
  const url = new URL('file:///' + dir.replace(/\\/g, '/') + '/').href
  const fromUrl = profileDirFromContext({ baseUrl: url, get() { return undefined } }, {})
  // A file: URL keeps forward slashes; resolve() normalises separators/trailing slash.
  assert.equal(path.resolve(fromUrl), path.resolve(dir))
})

test('profileNameFromDir prefers explicit env/name then basename', (t) => {
  const dir = tempDir(t)
  assert.equal(profileNameFromDir(dir, { DSH_PROFILE: 'desktop' }), 'desktop')
  assert.equal(profileNameFromDir(dir, {}), path.basename(dir))
  assert.equal(profileNameFromDir(dir, {}, 'named'), 'named')
  assert.equal(profileNameFromDir('', {}), 'unknown')
})

test('makeRequire returns a require-like resolver anchored at the directory', (t) => {
  const dir = tempDir(t)
  const req = makeRequire(dir)
  assert.equal(typeof req.resolve, 'function')
  writeJson(path.join(dir, 'node_modules', 'mini-pkg', 'package.json'), { name: 'mini-pkg', version: '1.2.3', main: 'index.js' })
  writeFileSync(path.join(dir, 'node_modules', 'mini-pkg', 'index.js'), 'module.exports = 1\n')
  const pkgFile = req.resolve('mini-pkg/package.json')
  assert.equal(JSON.parse(readFileSync(pkgFile, 'utf8')).version, '1.2.3')
})

test('resolvePackageDir resolves a package directory and returns empty for unknown packages', (t) => {
  const dir = tempDir(t)
  const pkgDir = path.join(dir, 'node_modules', 'demo-plugin')
  writeJson(path.join(pkgDir, 'package.json'), { name: 'demo-plugin', version: '1.0.0', main: 'index.js' })
  writeFileSync(path.join(pkgDir, 'index.js'), 'module.exports = 1\n')
  assert.equal(path.normalize(resolvePackageDir('demo-plugin', dir)), path.normalize(pkgDir))
  assert.equal(resolvePackageDir('no-such-package-xyz', dir), '')
  assert.equal(resolvePackageDir('', dir), '')
  assert.equal(resolvePackageDir('demo-plugin', ''), '')
})

test('resolveInstalledVersion uses an injected requireFrom resolver and reports source resolve', (t) => {
  const dir = tempDir(t)
  const pkg = path.join(dir, 'demo')
  const file = path.join(pkg, 'package.json')
  writeJson(file, { name: 'demo', version: '2.3.4' })
  const r = resolveInstalledVersion('demo', { env: {}, profileDir: '', requireFrom: (name) => { if (name === 'demo/package.json') return file; throw new Error('no') } })
  assert.equal(r.version, '2.3.4')
  assert.equal(r.source, 'resolve')
  assert.equal(r.package, 'demo')
})

test('resolveInstalledVersion resolves from the profile node_modules and reports source profile', (t) => {
  const dir = tempDir(t)
  const pkg = path.join(dir, 'node_modules', '@deepseek-ai', 'dsh-web')
  writeJson(path.join(pkg, 'package.json'), { name: '@deepseek-ai/dsh-web', version: '0.3.0-rc.2' })
  const r = resolveInstalledVersion('@deepseek-ai/dsh-web', { profileDir: dir, env: {}, resourceDirs: [] })
  assert.equal(r.version, '0.3.0-rc.2')
  assert.equal(r.source, 'profile')
})

test('resolveInstalledVersion falls back to the DSH installation anchor', (t) => {
  const root = tempDir(t)
  const scope = path.join(root, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai')
  const pkg = path.join(scope, 'dsh-tools')
  writeJson(path.join(pkg, 'package.json'), { name: '@deepseek-ai/dsh-tools', version: '0.3.0-rc.2' })
  const r = resolveInstalledVersion('@deepseek-ai/dsh-tools', {
    env: {}, profileDir: path.join(root, 'empty-profile'),
    installDir: path.join(scope, 'dsh'),
  })
  assert.equal(r.version, '0.3.0-rc.2')
  assert.equal(r.source, 'installation')
})

test('resolveInstalledVersion returns unknown for missing/invalid packages without throwing', () => {
  for (const name of ['', 'no-such-pkg', null, undefined]) {
    const r = resolveInstalledVersion(name, { env: {}, profileDir: '', requireFrom: () => { throw new Error('no') } })
    assert.equal(r.version, '')
    assert.equal(r.source, 'unknown')
  }
})
