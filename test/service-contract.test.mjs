// Static contract tests for the Host side of the Typert Remote boundary.
//
// lib/host/service.js imports @deepseek-ai/dsh-typert-protocol and lib/index.js
// imports @deepseek-ai/schemastery; neither resolves from a plain Node process,
// so this suite never imports them. It reads the sources as text, strips
// comments, extracts the class methods / top-level functions with a small
// string-aware brace scanner, and asserts the structural contract:
//
//   (a) contract.REMOTE_METHODS / REMOTE_PARAMETERS agree with each other and
//       with the stable `@deepseek-ai/dsh-typert-protocol/remote-methods`
//       prototype marker (version 1, 10 direct methods, no decorator hack);
//   (b) every Remote method takes single-identifier positional parameters that
//       match REMOTE_PARAMETERS (the gateway SRC fallback parses names out of
//       Function.prototype.toString, so destructuring/defaults/rest are fatal);
//   (c) automatic filing is reachable only from confirmNudge(): nudge() never
//       calls fileIssue, fileIssue is called exactly once inside confirmNudge,
//       and the agent tool never mentions confirmNudge and routes nudge through
//       service.nudge;
//   (d) lib/index.js exports name/inject/Config/apply and no default export;
//   (e) saveSettings() validates first, prefers configEditor.edit() and falls
//       back to settings.update();
//   (f) package.json pins engines.dsh to ^0.3.0-rc.2.
//
// Canonical run: node --test test/service-contract.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { REMOTE_METHODS, REMOTE_PARAMETERS } from '../lib/contract.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const readText = (relative) => readFileSync(join(ROOT, relative), 'utf8')

const serviceSource = readText('lib/host/service.js')
const indexSource = readText('lib/index.js')
const pkg = JSON.parse(readText('package.json'))

const MARKER = '@deepseek-ai/dsh-typert-protocol/remote-methods'
const EXPECTED_METHODS = [
  'overview',
  'inspect',
  'recheck',
  'previewNudge',
  'nudge',
  'confirmNudge',
  'settings',
  'saveSettings',
  'setToken',
  'history',
]
const EXPECTED_PARAMETERS = {
  overview: [],
  inspect: ['name'],
  recheck: ['name'],
  previewNudge: ['name', 'mode'],
  nudge: ['name', 'mode'],
  confirmNudge: ['name', 'mode', 'confirmationToken'],
  settings: [],
  saveSettings: ['patch'],
  setToken: ['token'],
  history: [],
}
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/

// ── tiny JS scanners (strings/templates aware; the two files use no regex literals) ──

/** Remove // and /* *\/ comments while leaving string/template contents intact. */
function stripJsComments(source) {
  let out = ''
  let i = 0
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n'
        i += 1
      }
      i += 2
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const end = skipQuoted(source, i)
      out += source.slice(i, end + 1)
      i = end + 1
      continue
    }
    out += ch
    i += 1
  }
  return out
}

/** Index of the closing quote for the string/template literal starting at `start`. */
function skipQuoted(source, start) {
  const quote = source[start]
  let i = start + 1
  while (i < source.length) {
    if (source[i] === '\\') {
      i += 2
      continue
    }
    if (source[i] === quote) return i
    i += 1
  }
  return source.length - 1
}

/** Index of the `}` matching the `{` at `openIndex`, skipping strings and comments. */
function findMatchingBrace(source, openIndex) {
  assert.equal(source[openIndex], '{', `expected "{" at offset ${openIndex}`)
  let depth = 0
  let i = openIndex
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuoted(source, i) + 1
      continue
    }
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return i
    }
    i += 1
  }
  assert.fail(`unbalanced braces: no "}" matching offset ${openIndex}`)
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const collapse = (value) => value.replace(/\s+/g, ' ').trim()

const serviceCode = stripJsComments(serviceSource)
const indexCode = stripJsComments(indexSource)

/** Header + body of `class JunpengJiaService extends TypertRemoteService { … }`. */
function serviceClass(code = serviceCode) {
  const match = /class\s+JunpengJiaService\s+extends\s+TypertRemoteService\s*\{/.exec(code)
  assert.ok(match, 'class JunpengJiaService extends TypertRemoteService was not found')
  const open = match.index + match[0].length - 1
  const close = findMatchingBrace(code, open)
  return { header: match[0], body: code.slice(open + 1, close), bodyStart: open + 1, bodyEnd: close }
}

/**
 * All class-method declarations named `name` in the service class.
 * Matches `[async] name(params) {` at the start of a line (one-line signature).
 */
function findMethods(name, code = serviceCode) {
  const block = serviceClass(code)
  const re = new RegExp(`^[ \\t]*(async\\s+)?${escapeRegExp(name)}\\s*\\(([^\\n]*?)\\)[ \\t]*\\{[ \\t]*$`, 'gm')
  const found = []
  for (const match of block.body.matchAll(re)) {
    const open = block.bodyStart + match.index + match[0].lastIndexOf('{')
    const close = findMatchingBrace(code, open)
    const rawParams = match[2].trim()
    found.push({
      name,
      async: Boolean(match[1]),
      rawParams,
      params: rawParams === '' ? [] : rawParams.split(',').map((part) => part.trim()),
      body: code.slice(open + 1, close),
      bodyStart: open + 1,
      bodyEnd: close,
      open,
      close,
    })
  }
  assert.equal(found.length, 1, `expected exactly one class method ${name}(…), found ${found.length}`)
  return found[0]
}

const methodBody = (name) => findMethods(name).body

/** Body of a top-level `[export] [async] function name(params) { … }` declaration. */
function functionBody(code, name, { exported = false } = {}) {
  const prefix = exported ? 'export\\s+' : ''
  const re = new RegExp(`${prefix}(?:async\\s+)?function\\s+${escapeRegExp(name)}\\s*\\(([^)]*)\\)\\s*\\{`)
  const match = re.exec(code)
  assert.ok(match, `function ${name}(…) was not found`)
  const open = match.index + match[0].lastIndexOf('{')
  const close = findMatchingBrace(code, open)
  return { body: code.slice(open + 1, close), rawParams: match[1].trim(), bodyStart: open + 1, bodyEnd: close }
}

/** Text of the 3rd argument (descriptor) of Object.defineProperty(prototype, MARKER, {…}). */
function markerDescriptor(code = serviceCode) {
  const re = new RegExp(
    `Object\\.defineProperty\\(\\s*JunpengJiaService\\.prototype\\s*,\\s*(['"])${escapeRegExp(MARKER)}\\1\\s*,`,
  )
  const match = re.exec(code)
  assert.ok(match, `Object.defineProperty(JunpengJiaService.prototype, '${MARKER}', …) was not found`)
  const open = code.indexOf('{', match.index + match[0].length)
  assert.ok(open > 0, 'the marker descriptor object was not found')
  const close = findMatchingBrace(code, open)
  return { text: code.slice(open, close + 1), start: match.index, open, close }
}

// ════════════════════════════════════════════════════════════════════════════
// (a) contract.REMOTE_METHODS / REMOTE_PARAMETERS
// ════════════════════════════════════════════════════════════════════════════

test('contract: REMOTE_METHODS lists exactly the 10 v2 Remote methods in the locked order', () => {
  assert.equal(Array.isArray(REMOTE_METHODS), true)
  assert.equal(REMOTE_METHODS.length, 10)
  assert.deepEqual(REMOTE_METHODS, EXPECTED_METHODS)
  assert.equal(new Set(REMOTE_METHODS).size, 10, 'method names must be unique')
  for (const method of REMOTE_METHODS) assert.match(method, IDENTIFIER)
})

test('contract: REMOTE_PARAMETERS has exactly one entry per Remote method, in the same order', () => {
  assert.equal(Object.prototype.toString.call(REMOTE_PARAMETERS), '[object Object]')
  assert.deepEqual(Object.keys(REMOTE_PARAMETERS), [...REMOTE_METHODS], 'parameter map keys must follow REMOTE_METHODS order')
  for (const method of REMOTE_METHODS) {
    assert.ok(Object.prototype.hasOwnProperty.call(REMOTE_PARAMETERS, method), `missing parameters for ${method}`)
    assert.equal(Array.isArray(REMOTE_PARAMETERS[method]), true, `parameters for ${method} must be an array`)
  }
})

test('contract: every Remote parameter is a single plain identifier matching the locked signature', () => {
  assert.deepEqual(REMOTE_PARAMETERS, EXPECTED_PARAMETERS)
  for (const [method, params] of Object.entries(REMOTE_PARAMETERS)) {
    for (const parameter of params) {
      assert.equal(typeof parameter, 'string', `${method}: parameter names must be strings`)
      assert.match(parameter, IDENTIFIER, `${method}: ${JSON.stringify(parameter)} is not a single identifier`)
      assert.equal(/[{}\[\]=.]|\.\.\./.test(parameter), false, `${method}: ${parameter} looks like destructuring/default/rest`)
    }
    assert.equal(new Set(params).size, params.length, `${method}: duplicate parameter names`)
  }
  assert.deepEqual(REMOTE_PARAMETERS.confirmNudge, ['name', 'mode', 'confirmationToken'])
})

// ════════════════════════════════════════════════════════════════════════════
// (a) service marker
// ════════════════════════════════════════════════════════════════════════════

test('service: imports the contract and exports REMOTE_METHOD_NAMES as a copy of [...REMOTE_METHODS]', () => {
  assert.match(
    serviceCode,
    /import\s*\{[^}]*\bREMOTE_METHODS\b[^}]*\}\s*from\s*['"]\.\.\/contract\.js['"]/,
    'service.js must import REMOTE_METHODS from ../contract.js',
  )
  assert.match(serviceCode, /export\s+const\s+REMOTE_METHOD_NAMES\s*=\s*\[\s*\.\.\.REMOTE_METHODS\s*\]/)
  // Static evaluation of that declaration: exactly the contract methods, in order.
  const names = [...REMOTE_METHODS]
  assert.deepEqual(names, EXPECTED_METHODS)
})

test('service: declares the stable remote-methods marker on JunpengJiaService.prototype', () => {
  const descriptor = markerDescriptor()
  assert.ok(descriptor.text.startsWith('{') && descriptor.text.endsWith('}'))
  const normalized = collapse(descriptor.text)
  assert.match(normalized, /configurable:\s*true/)
  assert.match(normalized, /value:\s*\{/)
  const block = serviceClass()
  assert.equal(descriptor.start > block.bodyEnd, true, 'the marker is applied after the class declaration')
  assert.equal(descriptor.open > block.bodyEnd, true)
  // It is defined on the prototype, never on an instance.
  assert.equal(/defineProperty\(\s*JunpengJiaService\.prototype\s*,\s*['"]/.test(serviceCode), true)
  assert.equal(/defineProperty\(\s*this\s*,\s*['"]@deepseek-ai\/dsh-typert-protocol\/remote-methods/.test(serviceCode), false)
})

test('service: marker payload is { version: 1, methods: REMOTE_METHOD_NAMES.map(method => ({ method, invocation: { kind: \'direct\' } })) }', () => {
  const normalized = collapse(markerDescriptor().text)
  assert.match(
    normalized,
    /value:\s*\{\s*version:\s*1\s*,\s*methods:\s*REMOTE_METHOD_NAMES\.map\(\(\s*method\s*\)\s*=>\s*\(\{\s*method\s*,\s*invocation:\s*\{\s*kind:\s*'direct'\s*\}\s*\}\)\)/,
    'the marker must carry version 1 and a direct invocation for every method in REMOTE_METHOD_NAMES',
  )
  assert.equal(/'remote-methods'\s*,\s*\{[^}]*version:\s*(?!1\b)\d+/.test(serviceCode), false)
})

test('service: the marker expands to all 10 contract methods as direct invocations', () => {
  // Mirror of the marker expression; the regex test above proves service.js
  // uses exactly this expression over REMOTE_METHOD_NAMES (= [...REMOTE_METHODS]).
  const markerMethods = [...REMOTE_METHODS].map((method) => ({ method, invocation: { kind: 'direct' } }))
  assert.equal(markerMethods.length, 10)
  assert.deepEqual(markerMethods.map((entry) => entry.method), EXPECTED_METHODS)
  assert.deepEqual(markerMethods.map((entry) => entry.method), [...REMOTE_METHODS])
  for (const entry of markerMethods) assert.deepEqual(entry.invocation, { kind: 'direct' })
  assert.equal(new Set(markerMethods.map((entry) => entry.method)).size, 10, 'no duplicate method entries')
})

test('service: no registerRemoteMethods call/import and no @Remote decorator in executable code', () => {
  assert.equal(/\bregisterRemoteMethods\b/.test(serviceCode), false, 'registerRemoteMethods must not appear in executable code')
  assert.equal(/@Remote\b/.test(serviceCode), false, 'no @Remote decorator may remain in executable code')
  assert.equal(/__decorate\b/.test(serviceCode), false, 'no decorator transpiler helper may be used')
  // The plain source mentions @Remote only in the explanatory comment next to the marker.
  const commentOnly = serviceSource.split('\n').filter((line) => line.trim().startsWith('//')).join('\n')
  assert.match(commentOnly, /@Remote/, 'the comment explaining the marker is expected to mention @Remote')
  assert.doesNotMatch(serviceSource, /^\s*@Remote\b/m, 'no line may start with a decorator')
  // Only one Remote-service base class import, and it is the class (not a helper).
  assert.match(serviceCode, /import\s*\{\s*TypertRemoteService\s*\}\s*from\s*['"]@deepseek-ai\/dsh-typert-protocol['"]/)
})

test('service: JunpengJiaService extends TypertRemoteService and calls super with the junpengjia namespace', () => {
  const block = serviceClass()
  assert.match(block.header, /^class\s+JunpengJiaService\s+extends\s+TypertRemoteService\s*\{$/)
  assert.match(serviceCode, /export\s+const\s+SERVICE_NAMESPACE\s*=\s*NAMESPACE\b/)
  assert.match(
    block.body,
    /constructor\s*\(\s*ctx\s*,\s*config\s*\)\s*\{[\s\S]{0,200}?super\(\s*ctx\s*,\s*'junpengjia'\s*,\s*\{\s*namespace:\s*SERVICE_NAMESPACE\s*\}\s*\)/,
  )
  assert.match(block.body, /constructor\s*\(\s*ctx\s*,\s*config\s*\)\s*\{/)
})

// ════════════════════════════════════════════════════════════════════════════
// (b) Remote method signatures — one test per method
// ════════════════════════════════════════════════════════════════════════════

for (const method of EXPECTED_METHODS) {
  test(`service: ${method}() is declared once with simple positional parameters [${EXPECTED_PARAMETERS[method].join(', ')}]`, () => {
    const info = findMethods(method)
    assert.equal(info.async, true, `${method}() should be an async Remote method`)
    assert.deepEqual(info.params, REMOTE_PARAMETERS[method], `${method}() parameters must match contract.REMOTE_PARAMETERS`)
    for (const parameter of info.params) {
      assert.match(parameter, IDENTIFIER, `${method}(): ${JSON.stringify(parameter)} is not a single identifier`)
    }
    // No destructuring, default value, rest parameter or comment sneaking into the list.
    if (info.rawParams !== '') {
      assert.equal(/[{}[\]=]|\.\.\.|['"`]/.test(info.rawParams), false, `${method}(): parameter list "${info.rawParams}" is not plain identifier-only`)
      assert.equal(info.rawParams.split(',').length, REMOTE_PARAMETERS[method].length)
    } else {
      assert.deepEqual(REMOTE_PARAMETERS[method], [])
    }
    // Methods are class members at two-space indentation in the service class.
    assert.equal(info.body.length > 0, true, `${method}() must have a body`)
  })
}

test('service: every contract method resolves to exactly one class method and the union is the 10 Remote methods', () => {
  const declared = []
  for (const method of EXPECTED_METHODS) declared.push(findMethods(method).name)
  assert.deepEqual(declared, REMOTE_METHODS)
  assert.equal(declared.length, 10)
  // None of the methods is an arrow/function property instead of a method declaration.
  for (const method of EXPECTED_METHODS) {
    assert.equal(new RegExp(`\\b${method}\\s*=\\s*(async\\s*)?\\(`).test(serviceCode), false, `${method} must be a method, not an arrow-function property`)
  }
})

// ════════════════════════════════════════════════════════════════════════════
// (c) automatic filing only from confirmNudge()
// ════════════════════════════════════════════════════════════════════════════

test('service: nudge() never calls fileIssue(), fetch() or confirmNudge() and only previews or drafts', () => {
  const body = methodBody('nudge')
  assert.equal(/\bfileIssue\b/.test(body), false, 'nudge() must not call fileIssue')
  assert.equal(/\bfetch\s*\(/.test(body), false, 'nudge() must not perform network I/O itself')
  assert.equal(/\.confirmNudge\s*\(/.test(body), false, 'nudge() must not call confirmNudge')
  assert.equal(/outcome:\s*'filed'/.test(body), false, 'nudge() must never return a filed outcome')
  assert.match(body, /outcome:\s*'preview_required'/, 'mode=auto with every gate open must return preview_required')
  assert.match(body, /outcome:\s*'drafted'/, 'mode=auto without autoReady degrades to a draft')
  assert.match(body, /this\.record\(\s*report\s*,\s*'draft'\s*,\s*'drafted'/)
  // Nothing is recorded when the preview path is taken.
  const previewIndex = body.indexOf("outcome: 'preview_required'")
  const recordIndex = body.indexOf("this.record(report, 'draft', 'drafted'")
  assert.ok(previewIndex >= 0 && previewIndex < recordIndex, 'the preview_required branch must return before any draft record')
})

test('service: fileIssue() is called exactly once in executable code and only from confirmNudge()', () => {
  const confirm = findMethods('confirmNudge')
  const calls = [...serviceCode.matchAll(/\bfileIssue\s*\(/g)]
  assert.equal(calls.length, 1, `fileIssue must have exactly one call site, found ${calls.length}`)
  assert.ok(calls[0].index > confirm.bodyStart && calls[0].index < confirm.bodyEnd, 'the only fileIssue() call must sit inside confirmNudge()')
  const refs = [...serviceCode.matchAll(/\bfileIssue\b/g)]
  assert.equal(refs.length, 2, 'fileIssue appears only in the import and in the single confirmNudge() call')
  for (const method of ['overview', 'inspect', 'recheck', 'previewNudge', 'nudge', 'settings', 'saveSettings', 'setToken', 'history']) {
    const info = findMethods(method)
    assert.equal(/\bfileIssue\b/.test(info.body), false, `${method}() must not reference fileIssue`)
  }
  assert.equal(/\b(?:fetch|XMLHttpRequest|https?\.request)\s*\(/.test(serviceCode), false, 'network filing must go through github.js fileIssue, not inline HTTP calls')
})

test('service: confirmNudge() consumes the one-time token before the fileIssue() call and returns preview_required/filed only there', () => {
  const info = findMethods('confirmNudge')
  const body = info.body
  const deleteIndex = body.indexOf('this._previewTokens.delete(tokenKey)')
  const fileIndex = body.indexOf('await fileIssue(')
  assert.ok(deleteIndex >= 0, 'confirmNudge() must delete the token')
  assert.ok(fileIndex > deleteIndex, 'the token must be deleted before the issue is filed')
  assert.match(body, /this\._previewTokens\.get\(\s*tokenKey\s*\)/)
  assert.match(body, /record\.used\s*=\s*true/, 'the token is marked used even if a later gate blocks')
  assert.match(body, /settings\.autoNudge\s*!==\s*true\s*\|\|\s*settings\.draftOnly\s*!==\s*false/, 'settings are re-checked at confirmation time')
  assert.match(body, /record\.signature\s*!==\s*\(\s*report\.signature\s*\|\|\s*''\s*\)/, 'the report signature must still match')
  assert.match(body, /this\.record\(\s*report\s*,\s*'auto'\s*,\s*'filed'/, 'only confirmNudge() records a filed outcome')
  assert.match(body, /outcome:\s*'filed'/)
  assert.equal(/\bpreview_required\b/.test(body), false, 'confirmNudge never returns preview_required')
  // Only confirmNudge records the automatic outcomes.
  for (const method of ['overview', 'inspect', 'recheck', 'previewNudge', 'nudge', 'settings', 'saveSettings', 'setToken', 'history']) {
    const other = findMethods(method).body
    assert.equal(/this\.record\(\s*report\s*,\s*'auto'/.test(other), false, `${method}() must not record an automatic outcome`)
  }
})

test('service: previewNudge() and buildPreview() never file, fetch or record history', () => {
  const preview = methodBody('previewNudge')
  assert.equal(/\bfileIssue\b/.test(preview), false)
  assert.equal(/\bfetch\s*\(/.test(preview), false)
  assert.equal(/this\.record\s*\(/.test(preview), false, 'previewNudge() must not write history')
  assert.match(preview, /this\.buildPreview\(\s*report\s*,\s*requested\s*\)/)
  const build = methodBody('buildPreview')
  assert.equal(/\bfileIssue\b/.test(build), false, 'buildPreview() only builds text and tokens')
  assert.equal(/\bfetch\s*\(/.test(build), false)
  assert.equal(/this\.record\s*\(/.test(build), false)
  assert.match(build, /randomBytes\(\s*24\s*\)\.toString\(\s*'hex'\s*\)/, 'the confirmation token must be generated from cryptographic randomness')
  assert.match(build, /if\s*\(\s*autoReady\s*\)\s*\{[\s\S]*?this\._previewTokens\.set\(/, 'tokens are stored only when every auto-filing gate is open')
  assert.match(build, /expiresAt\s*=\s*now\s*\+\s*PREVIEW_TOKEN_TTL_MS/)
})

// ════════════════════════════════════════════════════════════════════════════
// (d) lib/index.js — named exports, no default, tool never confirms
// ════════════════════════════════════════════════════════════════════════════

test('index.js exports named name, inject, Config and apply — and no default export', () => {
  assert.match(indexCode, /^export\s+const\s+name\s*=\s*'dsh-junpeng-jia'\s*$/m)
  assert.match(indexCode, /^export\s+const\s+inject\s*=\s*\[[^\]]*'tools'[^\]]*\]\s*$/m)
  assert.match(indexCode, /^export\s+function\s+apply\s*\(\s*ctx\s*,\s*config\s*\)\s*\{/m)
  assert.match(indexCode, /import\s*\{\s*Config\s*\}\s*from\s*'\.\/config\.js'/)
  assert.match(indexCode, /^export\s*\{\s*Config\s*\}\s*$/m)
  assert.equal(/^export\s+default\b/m.test(indexCode), false, 'lib/index.js must not have a default export')
  assert.equal(/export\s*\{[^}]*\bas\s+default\b/.test(indexCode), false, 'lib/index.js must not re-export a default binding')
  assert.equal(/export\s*\{[^}]*\bdefault\b/.test(indexCode), false)
  assert.equal(/\bmodule\.exports\b/.test(indexCode), false)
  // The four named exports (plus the testable runToolAction helper) are the whole surface.
  const exported = [...indexCode.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm)].map((m) => m[1])
  assert.deepEqual(exported.sort(), ['apply', 'inject', 'name', 'runToolAction'].sort())
})

test('index.js: executable code never mentions confirmNudge or fileIssue and never calls fetch', () => {
  assert.equal(/\bconfirmNudge\b/.test(indexCode), false, 'the agent tool must not know about confirmNudge')
  assert.equal(/\bfileIssue\b/.test(indexCode), false, 'the agent tool must not call the filing helper')
  assert.equal(/\bpreviewNudge\b/.test(indexCode), false, 'the tool reaches previews only through service.nudge')
  assert.equal(/\bfetch\s*\(/.test(indexCode), false, 'the Host tool performs no network I/O')
  // The plain source explains the preview-only guarantee in comments.
  assert.match(indexSource, /never files an issue itself/)
})

test('index.js: the nudge branch of runToolAction calls service.nudge(target, mode) and nothing else that files', () => {
  const fn = functionBody(indexCode, 'runToolAction', { exported: true })
  const body = fn.body
  assert.deepEqual(fn.rawParams.split(',').map((part) => part.trim()), ['args', 'serviceOverride'])
  const start = body.indexOf("if (action === 'nudge')")
  const end = body.indexOf("return 'ERROR: action must be one of status, check, nudge.'")
  assert.ok(start >= 0, 'the nudge branch must exist')
  assert.ok(end > start, 'the nudge branch must end before the final unknown-action message')
  const nudgeBranch = body.slice(start, end)
  assert.match(nudgeBranch, /await\s+service\.nudge\(\s*target\s*,\s*mode\s*\)/, 'the nudge branch must call service.nudge(target, mode)')
  assert.match(nudgeBranch, /const\s+mode\s*=\s*input\.mode\s*===\s*'auto'\s*\?\s*'auto'\s*:\s*'draft'/)
  assert.equal(/\b(confirmNudge|fileIssue|previewNudge)\b/.test(nudgeBranch), false)
  assert.equal(/service\.\w+\s*\(/.test(nudgeBranch.replace(/service\.nudge\s*\(/g, '')), false, 'service.nudge is the only service call in the nudge branch')
  // status and check route through the shared service methods as well.
  assert.match(body, /await\s+service\.overview\(\)/)
  assert.match(body, /await\s+service\.inspect\(\s*target\s*\)/)
})

test('index.js: apply() mounts the Service, registers the junpengjia tool and executes through runToolAction', () => {
  const apply = functionBody(indexCode, 'apply', { exported: true }).body
  assert.match(apply, /ctx\.plugin\(\s*Service\s*,\s*config\s*\)/, 'apply must mount the Service directly (no Settings dependency)')
  assert.match(apply, /ctx\.tools\.register\(\s*\{/)
  assert.match(apply, /name:\s*'junpengjia'/)
  assert.match(apply, /async\s+execute\s*\(\s*args\s*\)\s*\{\s*return\s+runToolAction\(\s*args\s*\)\s*\}/, 'the tool execute handler must delegate to runToolAction')
  assert.equal(/\b(confirmNudge|fileIssue|previewNudge|fetch)\b/.test(apply), false, 'apply() must not wire any filing path')
  assert.match(apply, /ctx\.effect\(\s*\(\)\s*=>\s*ctx\.tools\.register\(/, 'tool registration must be tied to the fiber effect')
})

test('index.js: the tool schema exposes only status/check/nudge actions and draft/auto modes', () => {
  const declaration = /const\s+TOOL_SCHEMA\s*=\s*\{/.exec(indexCode)
  assert.ok(declaration, 'TOOL_SCHEMA must be present')
  const open = declaration.index + declaration[0].length - 1
  const schema = indexCode.slice(open, findMatchingBrace(indexCode, open) + 1)
  assert.match(schema, /action:\s*\{[\s\S]*?enum:\s*\[\s*'status'\s*,\s*'check'\s*,\s*'nudge'\s*\]/)
  assert.match(schema, /mode:\s*\{[\s\S]*?enum:\s*\[\s*'draft'\s*,\s*'auto'\s*\]/)
  assert.match(schema, /required:\s*\[\s*'action'\s*\]/)
  assert.equal(/'confirm'|\bconfirm\b/.test(schema), false, 'the tool schema must not offer a confirm action')
})

// ════════════════════════════════════════════════════════════════════════════
// (e) saveSettings() — validation, configEditor.edit() primary, settings.update() fallback
// ════════════════════════════════════════════════════════════════════════════

test('service: services() resolves configEditor and settings (plus the other optional services) via ctx.get()', () => {
  const body = methodBody('services')
  assert.match(body, /typeof\s+this\.ctx\.get\s*===\s*'function'\s*\?\s*this\.ctx\.get\(\s*name\s*\)/)
  for (const key of ['pluginManager', 'clientModules', 'credentials', 'settings', 'configEditor', 'pluginContext']) {
    assert.match(body, new RegExp(`\\b${key}:\\s*get\\(\\s*'${key}'\\s*\\)`), `services() must fetch ${key} via get('${key}')`)
  }
  // Optional services never become hard dependencies: lookups are wrapped in try/catch.
  assert.match(body, /try\s*\{[\s\S]*?this\.ctx\.get\(name\)[\s\S]*?\}\s*catch\s*\{[\s\S]*?return undefined/)
})

test('service: saveSettings() validates the entire patch before touching any configuration writer', () => {
  const body = methodBody('saveSettings')
  const validatePos = body.indexOf('validatePatch(patch)')
  const editPos = body.indexOf('configEditor.edit')
  const updatePos = body.indexOf('await settings.update(')
  assert.ok(validatePos >= 0, 'saveSettings() must call validatePatch(patch)')
  assert.ok(validatePos < editPos && validatePos < updatePos, 'validation must happen before either writer is touched')
  assert.match(body, /if\s*\(\s*!validation\.ok\s*\)\s*\{[\s\S]{0,220}?return\s*\{\s*ok:\s*false,\s*error:\s*validation\.error,\s*fieldErrors:\s*validation\.fieldErrors\s*\|\|\s*\{\s*\}\s*,?\s*\}/)
  assert.match(body, /const\s+clean\s*=\s*validation\.clean\b/)
  // Only the validated `clean` object is spread/passed to the writers.
  assert.match(body, /\.\.\.clean\b/)
  assert.match(body, /await\s+settings\.update\(\s*this\.entryId\s*,\s*clean\s*\)/)
  assert.equal(/\.\.\.patch\b/.test(body), false, 'the raw patch must never be spread into the config row')
})

test('service: saveSettings() writes through configEditor.edit() first, merging the validated values into the row', () => {
  const body = methodBody('saveSettings')
  assert.ok(body.includes('configEditor.edit'), 'saveSettings() must call configEditor.edit')
  assert.match(body, /if\s*\(\s*configEditor\s*&&\s*typeof\s+configEditor\.edit\s*===\s*'function'\s*\)\s*\{/)
  assert.match(body, /await\s+configEditor\.edit\(\s*entry\s*,\s*\(\s*current\s*\)\s*=>\s*\(\s*\{/)
  assert.match(body, /\.\.\.\(\s*current\s*&&\s*typeof\s+current\s*===\s*'object'\s*&&\s*!Array\.isArray\(\s*current\s*\)\s*\?\s*current\s*:\s*\{\s*\}\s*\)/)
  assert.match(body, /const\s+entry\s*=\s*this\.entry\s*\|\|\s*locateEntry\(\s*this\.ctx\s*\)/, 'the Loader entry is resolved defensively')
  assert.match(body, /if\s*\(\s*!entry\s*\)\s*\{[\s\S]{0,220}?return\s*\{\s*ok:\s*false/)
})

test('service: saveSettings() falls back to settings.update(entryId, clean) only when configEditor.edit is unavailable', () => {
  const body = methodBody('saveSettings')
  const editPos = body.indexOf('await configEditor.edit(')
  const updatePos = body.indexOf('await settings.update(')
  assert.ok(editPos >= 0 && updatePos > editPos, 'configEditor.edit() must be attempted before the settings.update() fallback')
  const between = body.slice(editPos, updatePos)
  assert.match(between, /\}\s*else\s+if\s*\(\s*settings\s*&&\s*typeof\s+settings\.update\s*===\s*'function'\s*\)\s*\{/, 'settings.update() must be the else-if fallback of the configEditor branch')
  assert.match(body, /this\.entryId\b/, 'the fallback keys the update by the Loader row id')
  assert.match(body, /No configuration writer is available in this composition \(neither configEditor nor settings\)\./)
  // The fallback branch comes after the configEditor branch in source order and
  // is never an unconditional second write.
  assert.equal(body.indexOf('await settings.update(') > body.indexOf('await configEditor.edit('), true)
})

test('service: saveSettings() invalidates caches after a successful write and returns the freshest SettingsView', () => {
  const body = methodBody('saveSettings')
  const editPos = body.indexOf('await configEditor.edit(')
  const invalidatePos = body.indexOf('this.invalidateAll()')
  assert.ok(editPos >= 0 && invalidatePos > editPos, 'caches must be invalidated after the write')
  assert.match(body, /this\._runtime\s*=\s*null/)
  assert.match(body, /this\._runtimeKey\s*=\s*''/)
  assert.match(body, /if\s*\(\s*beforeOverride\s*!==\s*this\.settingsSnapshot\.runtimeVersionOverride\s*\)\s*\{\s*this\._seq\s*\+=\s*1\s*\}/)
  assert.match(body, /return\s*\{\s*ok:\s*true,\s*settings:\s*await\s+active\.settingsView\(\)\s*\}/)
  assert.match(body, /catch\s*\(\s*error\s*\)\s*\{\s*return\s*\{\s*ok:\s*false,\s*error:\s*errorText\(\s*error\s*\),\s*fieldErrors:\s*\{\s*\}\s*\}\s*\}/)
})

test('service: setToken() validates first and never echoes the token', () => {
  const body = methodBody('setToken')
  assert.match(body, /const\s+check\s*=\s*validateToken\(\s*token\s*\)/)
  assert.match(body, /if\s*\(\s*!check\.ok\s*\)\s*return\s+fail\(\s*check\.error\s*\)/)
  assert.match(body, /if\s*\(\s*value\s*===\s*''\s*\)\s*\{[\s\S]*?credentials\.unset\(\s*ref\s*\)[\s\S]*?tokenConfigured:\s*false/)
  assert.match(body, /await\s+credentials\.set\(\s*ref\s*,\s*value\s*\)/)
  assert.match(body, /return\s*\{\s*ok:\s*true,\s*tokenConfigured:\s*true\s*\}/)
  assert.equal(/return\s*\{[^}]*\b(?:token|value)\s*:/.test(body), false, 'setToken() must never return the token or credential value')
  assert.equal(/\bconsole\.(?:log|error|warn|info)\s*\(/.test(serviceCode), false, 'the service must not log credentials or anything else')
})

// ════════════════════════════════════════════════════════════════════════════
// (f) package.json
// ════════════════════════════════════════════════════════════════════════════

test('package.json: engines.dsh is exactly ^0.3.0-rc.4', () => {
  assert.ok(pkg.engines && typeof pkg.engines === 'object')
  assert.equal(pkg.engines.dsh, '^0.3.0-rc.4')
})

test('package.json: the package stays a zero-build ESM Host bundle wired to lib/index.js', () => {
  assert.equal(pkg.type, 'module')
  assert.notEqual(pkg.private, true)
  assert.equal(typeof pkg.description, 'string')
  assert.ok(pkg.keywords.includes('deepseek-harness') && pkg.keywords.includes('dsh-plugin'))
  assert.ok(pkg.files.includes('README.zh.md'), 'Chinese README ships with the npm package')
  assert.equal(pkg.main, 'lib/index.js')
  assert.equal(pkg.exports['.'], './lib/index.js')
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh?.client?.platform, 'web')
  assert.ok(Array.isArray(pkg.files) && pkg.files.includes('lib'))
  assert.equal(pkg.scripts?.build, undefined, 'the Host half must stay zero-build (no build script dependency)')
})

test('package.json: peerDependencies and engines align with DeepSeek Harness 0.3.0-rc.4', () => {
  assert.equal(pkg.peerDependencies['@deepseek-ai/dsh-typert-protocol'], '>=0.3.0-rc.4 <0.4.0-0')
  assert.equal(pkg.peerDependencies['@deepseek-ai/cordis'], '~4.2.0')
  assert.equal(pkg.peerDependencies['@deepseek-ai/schemastery'], '~3.20.0')
  assert.equal(pkg.engines.node, '^24.22.3 || >=26.13.1')
})
