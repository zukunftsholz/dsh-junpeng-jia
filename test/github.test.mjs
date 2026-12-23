// GitHub nudge v2: privacy scrubbing, repository/source resolution, root-cause
// issue construction and fail-closed filing (injected fetch stub — no network).
//
// Pure node:test; no shared helpers. Run:
//   node --test test/store.test.mjs test/github.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'

import * as redact from '../lib/host/redact.js'
import * as github from '../lib/host/github.js'

const RUNTIME = '0.3.0-rc.2'
const HOSTILE_PATHS = [
  'C:\\Users\\Jane Doe\\My Documents\\report.txt',
  'C:/Users/Jane Doe/AppData/Local/Temp/tool.log',
  '\\\\fileserver\\team share\\secret\\file.txt',
  '/Users/jane doe/My Documents/secret.txt',
  '/home/jane/secret.txt',
  'file:///C:/Users/Jane/secret.txt',
  '~/.ssh/id_rsa',
  'https://alice:s3cr3t-pass-123@example.com/private',
  '123e4567-e89b-12d3-a456-426614174000',
]

function reportFixture(overrides = {}) {
  return {
    name: 'dsh-fake-third-party',
    version: '0.9.0',
    title: 'Third Party Plugin',
    repo: 'example-owner/dsh-fake-third-party',
    runtimeVersion: RUNTIME,
    runtimeSource: 'env',
    checkedAt: 1_700_000_000_000,
    grade: 'red',
    eligible: true,
    signature: `v2:${'b'.repeat(64)}`,
    legacySignature: 'a'.repeat(64),
    causes: [
      {
        key: 'engines.dsh:>=0.4.0',
        domain: 'version-admission',
        severity: 'fail',
        title: 'engines.dsh excludes the running DeepSeek Harness line',
        sideA: true,
        sideB: true,
        corroborated: true,
        findingCodes: ['manifest.engines-unsatisfied', 'dsh.denied'],
        evidence: [
          {
            side: 'A',
            code: 'manifest.engines-unsatisfied',
            message: 'engines.dsh does not accept the running runtime',
            expected: '>=0.4.0',
            actual: RUNTIME,
            observed: true,
          },
          {
            side: 'B',
            code: 'dsh.denied',
            message: 'DSH refused to admit this plugin version',
            expected: 'admitted',
            actual: 'incompatible-version',
            observed: true,
          },
        ],
      },
      {
        key: 'peer:@deepseek-ai/dsh:^0.2.0',
        domain: 'version-admission',
        severity: 'fail',
        title: 'peer range excludes the installed runtime',
        sideA: true,
        sideB: false,
        corroborated: false,
        findingCodes: ['manifest.peer-unsatisfied'],
        evidence: [
          {
            side: 'A',
            code: 'manifest.peer-unsatisfied',
            message: 'peer range does not accept the running runtime',
            expected: '^0.2.0',
            actual: RUNTIME,
            observed: true,
          },
        ],
      },
      {
        key: 'activation:row:junpengjia-other',
        domain: 'activation',
        severity: 'warn',
        title: 'optional row is disabled by the user',
        sideA: false,
        sideB: true,
        corroborated: false,
        findingCodes: ['activation.disabled'],
        evidence: [
          {
            side: 'B',
            code: 'activation.disabled',
            message: 'the row is disabled by the user',
            observed: true,
          },
        ],
      },
    ],
    findings: [
      {
        code: 'manifest.engines-unsatisfied',
        severity: 'fail',
        domain: 'manifest',
        causeId: 'engines.dsh:>=0.4.0',
        message: 'engines.dsh does not accept the running runtime',
        expected: '>=0.4.0',
        actual: RUNTIME,
      },
      {
        code: 'symbols.inject-missing',
        severity: 'fail',
        domain: 'runtime-api',
        causeId: 'runtime-api:service:webServer',
        message: 'the entry declares a service the live context does not provide',
        expected: 'ctx.webServer',
        actual: 'missing',
        hint: `loaded from C:\\Users\\Alice\\.dsh\\profiles\\desktop\\node_modules\\dsh-fake\\lib\\index.js`,
      },
      {
        code: 'dsh.denied',
        severity: 'fail',
        domain: 'version-admission',
        causeId: 'engines.dsh:>=0.4.0',
        message: 'DSH refused to admit this plugin version',
        expected: 'admitted',
        actual: 'incompatible-version',
      },
    ],
    factorA: { status: 'fail', reasons: ['engines.dsh does not match the running runtime'] },
    factorB: { status: 'fail', reasons: ['admission denied: incompatible-version'] },
    layers: [],
    activation: { rows: [], error: null },
    requirements: { 'engines.dsh': '>=0.4.0', '@deepseek-ai/dsh': '^0.2.0' },
    ...overrides,
  }
}

function legacyReportFixture(overrides = {}) {
  const { causes, ...rest } = reportFixture(overrides)
  return { ...rest, ...overrides }
}

// ---------------------------------------------------------------------------
// redact.js
// ---------------------------------------------------------------------------

test('redact exports scrubText, containsSensitivePath, scrubDiagnostic and scrubDeep', () => {
  assert.equal(typeof redact.scrubText, 'function')
  assert.equal(typeof redact.containsSensitivePath, 'function')
  assert.equal(typeof redact.scrubDiagnostic, 'function')
  assert.equal(typeof redact.scrubDeep, 'function')
})

test('github re-exports the redact helpers as the same functions', () => {
  assert.equal(github.scrubText, redact.scrubText)
  assert.equal(github.containsSensitivePath, redact.containsSensitivePath)
  assert.equal(github.containsLocalPath, redact.containsSensitivePath)
  assert.equal(typeof github.resolveRepoFromSource, 'function')
})

test('scrubText handles nullish and non-string input without throwing', () => {
  assert.equal(redact.scrubText(null), '')
  assert.equal(redact.scrubText(undefined), '')
  assert.equal(redact.scrubText(''), '')
  assert.equal(redact.scrubText(12345), '12345')
  assert.equal(redact.scrubText({ toString: () => 'abc' }), 'abc')
})

test('scrubText removes a plain Windows backslash path and keeps the meaningful words', () => {
  const scrubbed = redact.scrubText(
    'while loading C:\\Users\\Alice\\.dsh\\profiles\\desktop\\node_modules\\dsh-fake\\lib\\index.js the export was missing',
  )
  assert.equal(scrubbed, 'while loading <path> the export was missing')
  assert.ok(!scrubbed.includes('C:\\'))
  assert.ok(!/Users\\/.test(scrubbed))
})

test('scrubText removes Windows paths written with forward slashes', () => {
  const scrubbed = redact.scrubText('failed to read C:/Users/Jane/AppData/Local/Temp/tool.log after startup')
  assert.equal(scrubbed, 'failed to read <path> after startup')
  assert.ok(!scrubbed.includes('C:/'))
  assert.ok(!scrubbed.includes('AppData'))
})

test('scrubText removes an unquoted Windows path containing spaces (user profile)', () => {
  const scrubbed = redact.scrubText('user C:\\Users\\Jane Doe\\Documents\\report.txt was missing')
  assert.equal(scrubbed, 'user <path> was missing')
  assert.ok(!scrubbed.includes('Jane'))
  assert.ok(!scrubbed.includes('Doe'))
})

test('scrubText removes an unquoted Windows path with spaces under Program Files', () => {
  const scrubbed = redact.scrubText('at C:\\Program Files\\My App\\bin\\tool.exe failed to start')
  assert.equal(scrubbed, 'at <path> failed to start')
  assert.ok(!/Program Files/i.test(scrubbed))
})

test('scrubText keeps a multi-word sentence tail after an unquoted Windows path with spaces', () => {
  const scrubbed = redact.scrubText('error loading C:\\Users\\Jane Doe\\My Documents\\file.txt because the export was missing')
  assert.match(scrubbed, /because the export was missing$/)
  assert.ok(!scrubbed.includes('C:\\'))
  assert.ok(!scrubbed.includes('Jane Doe'))
})

test('scrubText removes a double-quoted Windows path containing spaces and keeps the surrounding prose', () => {
  const scrubbed = redact.scrubText('failed at "C:\\Program Files\\My App\\data file.dat" while loading')
  assert.equal(scrubbed, 'failed at "<path>" while loading')
})

test('scrubText removes a backtick-quoted Windows path containing spaces', () => {
  const scrubbed = redact.scrubText('see `C:\\Users\\Jane Doe\\My Documents\\nested folder\\file.txt` for details')
  assert.equal(scrubbed, 'see `<path>` for details')
  assert.ok(!scrubbed.includes('Jane Doe'))
})

test('scrubText removes a single-quoted Windows path containing spaces', () => {
  const scrubbed = redact.scrubText("opened 'C:\\Users\\Jane Doe\\My Documents\\file.txt' before failing")
  assert.equal(scrubbed, "opened '<path>' before failing")
})

test('scrubText removes plain UNC paths', () => {
  const scrubbed = redact.scrubText('cannot open \\\\fileserver\\share\\team\\secret.txt because access was denied')
  assert.equal(scrubbed, 'cannot open <path> because access was denied')
  assert.ok(!scrubbed.includes('fileserver'))
})

test('scrubText removes UNC paths whose share name contains spaces', () => {
  const quoted = redact.scrubText('mapped "\\\\fileserver\\team share\\secret\\file.txt" while loading')
  assert.equal(quoted, 'mapped "<path>" while loading')
  const unquoted = redact.scrubText('mapped \\\\fileserver\\team share\\secret\\file.txt')
  assert.ok(!unquoted.includes('fileserver'))
  assert.ok(!unquoted.includes('share'))
})

test('scrubText removes extended-length Windows paths', () => {
  const scrubbed = redact.scrubText('opened \\\\?\\C:\\Users\\Alice\\very long path\\file.txt while loading')
  assert.ok(!scrubbed.includes('C:\\'))
  assert.ok(!scrubbed.includes('Alice'))
  assert.match(scrubbed, /while loading/)
})

test('scrubText removes bare Windows profile-relative paths such as Users\\Bob\\secret', () => {
  const scrubbed = redact.scrubText('found Users\\Bob\\secret while scanning')
  assert.equal(scrubbed, 'found <path> while scanning')
})

test('scrubText removes every supported POSIX local root', () => {
  const roots = [
    '/Users/alice/projects/app/index.js',
    '/home/alice/app/index.js',
    '/root/.ssh/id_rsa',
    '/private/var/folders/ab/cd/T/temp.log',
    '/var/folders/ab/cd/T/temp.log',
    '/var/tmp/build.log',
    '/var/log/system.log',
    '/Volumes/Data/backup/file.tar',
    '/tmp/build/output.txt',
    '/opt/homebrew/bin/node',
    '/srv/app/data.json',
    '/mnt/c/Users/Alice/file.txt',
  ]
  for (const root of roots) {
    const scrubbed = redact.scrubText(`failed reading ${root} during the check`)
    assert.equal(scrubbed, 'failed reading <path> during the check', `root not scrubbed: ${root} -> ${scrubbed}`)
  }
})

test('scrubText removes quoted POSIX paths containing spaces', () => {
  const scrubbed = redact.scrubText('failed reading "/Users/Jane Doe/My Documents/file.txt" during the check')
  assert.equal(scrubbed, 'failed reading "<path>" during the check')
  assert.ok(!scrubbed.includes('Jane Doe'))
})

test('scrubText removes home-relative tilde paths on POSIX and Windows', () => {
  assert.equal(redact.scrubText('read ~/.ssh/id_rsa before continuing'), 'read <path> before continuing')
  assert.equal(redact.scrubText('read ~\\AppData\\Local\\secret.txt before continuing'), 'read <path> before continuing')
  assert.equal(redact.scrubText('read "~/.config/app/settings with space.json" now'), 'read "<path>" now')
})

test('scrubText removes file URLs in their Windows, POSIX and server forms', () => {
  assert.equal(redact.scrubText('opened file:///C:/Users/Alice/.dsh/state.json while loading'), 'opened <path> while loading')
  assert.equal(redact.scrubText('opened file:///home/alice/.dsh/state.json while loading'), 'opened <path> while loading')
  assert.equal(redact.scrubText('opened file://fileserver/share/state.json while loading'), 'opened <path> while loading')
})

test('scrubText replaces UUIDs with <id> and leaves ordinary hex alone', () => {
  const lower = redact.scrubText('session 123e4567-e89b-12d3-a456-426614174000 ended')
  assert.equal(lower, 'session <id> ended')
  const upper = redact.scrubText('session 123E4567-E89B-12D3-A456-426614174000 ended')
  assert.equal(upper, 'session <id> ended')
  assert.equal(redact.scrubText('commit abcdef0123456789 is unrelated'), 'commit abcdef0123456789 is unrelated')
})

test('scrubText strips URL userinfo so credentials and user names never survive', () => {
  const scrubbed = redact.scrubText('see https://alice:s3cr3t-pass-123@example.com/private/path?x=1#frag now')
  assert.equal(scrubbed, 'see https://example.com/private/path?x=1#frag now')
  assert.ok(!scrubbed.includes('alice'))
  assert.ok(!scrubbed.includes('s3cr3t-pass-123'))
  const tokenOnly = redact.scrubText('remote https://ghp_faketoken123@github.com/owner/repo.git')
  assert.equal(tokenOnly, 'remote https://github.com/owner/repo.git')
})

test('scrubText leaves normal https URLs untouched', () => {
  const urls = [
    'https://github.com/owner/repo/issues/123?tab=1#top',
    'https://example.com/home/docs/getting-started',
    'https://example.com/@user/post/123',
    'https://example.com/search?q=a@b.com&lang=en',
    'https://raw.githubusercontent.com/owner/repo/main/lib/index.js',
  ]
  for (const url of urls) {
    assert.equal(redact.scrubText(`see ${url} for details`), `see ${url} for details`, `URL was modified: ${url}`)
  }
})

test('scrubText preserves markdown tables, version ranges and relative paths', () => {
  const table = '| `manifest.engines-unsatisfied` | fail | requires >=0.4.0 <next-minor | >=0.4.0 | 0.3.0-rc.2 |'
  assert.equal(redact.scrubText(table), table)
  const prose = 'read/write access to lib/index.js and pkg/lib/utils.js; see and/or docs/home/page.html'
  assert.equal(redact.scrubText(prose), prose)
  assert.equal(redact.scrubText('repo example/home/repo is fine'), 'repo example/home/repo is fine')
})

test('scrubText is idempotent and every scrubbed hostile sample passes containsSensitivePath', () => {
  for (const sample of HOSTILE_PATHS) {
    const once = redact.scrubText(`value ${sample} tail words here`)
    const twice = redact.scrubText(once)
    assert.equal(twice, once, `not idempotent for ${sample}`)
    assert.equal(redact.containsSensitivePath(once), false, `scrubbed sample still flagged: ${sample} -> ${once}`)
  }
})

test('containsSensitivePath flags every class of local path and credential URL', () => {
  const positives = [
    'C:\\Users\\Bob\\file.txt',
    'C:/Users/Bob/file.txt',
    'C:\\Program Files\\My App\\x.exe',
    '\\\\server\\share\\file',
    '\\\\?\\C:\\Users\\Bob\\x',
    '/Users/bob/x',
    '/home/bob/x',
    '/root/.ssh/id_rsa',
    '/private/var/folders/x',
    '/var/folders/x',
    '/Volumes/Data/x',
    '/tmp/x/y',
    'file:///C:/Users/Bob/x',
    'file:///home/bob/x',
    '~/.ssh/id_rsa',
    'Users\\Bob\\secret',
    'https://alice:s3cr3t@example.com/path',
    'https://token@github.com/owner/repo.git',
  ]
  for (const sample of positives) {
    assert.equal(redact.containsSensitivePath(sample), true, `missed: ${sample}`)
  }
})

test('containsSensitivePath does not flag ordinary prose, tables, relative paths or normal URLs', () => {
  const negatives = [
    '',
    'plain prose with a mention of home and Users and root',
    'https://github.com/owner/repo/issues/123?tab=1#top',
    'https://example.com/home/docs/getting-started',
    'https://example.com/@user/post',
    'mail me at alice@example.com',
    '| `manifest.engines-unsatisfied` | fail | requires >=0.4.0 |',
    'read/write and/or lib/index.js pkg/util.js',
    'repo example-owner/dsh-fake-third-party',
    'engines.dsh >=0.3.0-rc.2 <0.4.0-0',
    '123e4567-e89b-12d3-a456-426614174000',
    'a ratio of 3:4/5 is fine',
  ]
  for (const sample of negatives) {
    assert.equal(redact.containsSensitivePath(sample), false, `false positive: ${sample}`)
  }
})

test('scrubText removes Windows paths whose user name contains an apostrophe', () => {
  assert.equal(redact.scrubText("cache C:\\Users\\O'Brien\\AppData\\Local\\Temp\\x.log warmed"), 'cache <path> warmed')
  assert.equal(redact.scrubText('see "C:\\Users\\O\'Brien\\My Documents\\notes.txt" now'), 'see "<path>" now')
})

test('scrubText removes paths with parenthesised components and paths inside brackets', () => {
  assert.equal(redact.scrubText('open (C:\\Program Files (x86)\\Vendor\\App\\tool.exe) now'), 'open (<path>) now')
  assert.equal(redact.scrubText('at (C:\\Program Files\\My App) and (C:\\Users\\Me\\file.txt)'), 'at (<path>) and (<path>)')
  assert.equal(redact.scrubText('log [C:\\Users\\Bob\\My Documents\\log.txt] loaded'), 'log [<path>] loaded')
})

test('scrubText scrubs a quoted path embedded in quoted prose and keeps the rest of the sentence', () => {
  assert.equal(
    redact.scrubText('"the file C:\\Users\\Jane Doe\\My Documents\\file.txt is broken"'),
    '"the file <path> is broken"',
  )
})

test('scrubText scrubs POSIX paths that follow a colon prefix', () => {
  assert.equal(redact.scrubText('prefix:/Users/bob/secret/data.txt'), 'prefix:<path>')
  assert.equal(redact.containsSensitivePath('prefix:/Users/bob/secret/data.txt'), true)
})

test('containsSensitivePath flags absolute local paths without treating relative module paths as leaks', () => {
  assert.equal(redact.scrubText('docs/home/page.md and pkg/home/util.js'), 'docs/home/page.md and pkg/home/util.js')
  // Relative module specifiers are not local absolute paths; they must not
  // cause a normally generated issue to be withheld as privacy-unsafe.
  for (const benign of [
    'docs/home/page.md', 'pkg/home/util.js', './home/index.js', 'lib/home/x.js',
    'src/usr/local.js', 'docs/tmp/a.md', 'Cannot find module \'./home/index.js\'',
  ]) assert.equal(redact.containsSensitivePath(redact.scrubText(benign)), false, benign)
  // Real absolute POSIX paths remain fail-closed.
  for (const local of ['/home/jane/project/a.js', ' /tmp/report.log', 'path=/Users/jane/x', '"/var/tmp/x"']) {
    assert.equal(redact.containsSensitivePath(local), true, local)
  }
  // Normal https URLs are stripped before the check, so their path segments do not count.
  assert.equal(redact.containsSensitivePath('see https://example.com/home/docs and https://github.com/owner/home/issues'), false)
})

test('scrubText preserves a single prose word after a path ending in a file name', () => {
  assert.equal(redact.scrubText('failed reading C:\\Users\\Jane Doe\\My Documents\\report.txt failed'), 'failed reading <path> failed')
  assert.equal(redact.scrubText('failed reading \\\\server\\team share\\secret\\report.txt failed'), 'failed reading <path> failed')
  assert.equal(redact.scrubText('failed reading /Users/jane doe/My Documents/report.txt failed'), 'failed reading <path> failed')
})

test('scrubText removes an unquoted Windows path ending in a space-containing file name', () => {
  const scrubbed = redact.scrubText('opened C:\\Users\\Jane Doe\\My Documents\\final report')
  assert.equal(scrubbed, 'opened <path>')
})

test('containsSensitivePath is false for non-string values', () => {
  assert.equal(redact.containsSensitivePath(null), false)
  assert.equal(redact.containsSensitivePath(undefined), false)
  assert.equal(redact.containsSensitivePath(42), false)
  assert.equal(redact.containsSensitivePath({ path: 'C:\\Users\\x' }), false)
})

test('scrubDiagnostic scrubs paths, flattens control characters and bounds length', () => {
  assert.equal(redact.scrubDiagnostic(null), '')
  assert.equal(redact.scrubDiagnostic(undefined), '')
  assert.equal(redact.scrubDiagnostic('plain message'), 'plain message')
  const scrubbed = redact.scrubDiagnostic('failed at C:\\Users\\Jane Doe\\My Documents\\secret.txt\u0007 while loading', 500)
  assert.equal(scrubbed, 'failed at <path> while loading')
  const bounded = redact.scrubDiagnostic(`diagnostic ${'y'.repeat(100)} at /home/bob/secret`, 30)
  assert.ok(bounded.length <= 30, `length ${bounded.length}`)
  assert.ok(bounded.endsWith('…'))
  assert.ok(!bounded.includes('/home/bob'))
  const fallback = redact.scrubDiagnostic('y'.repeat(600))
  assert.ok(fallback.length <= 500)
  assert.equal(redact.scrubDiagnostic(new Error('boom at /home/bob/x')), 'boom at <path>')
})

test('scrubDeep scrubs nested strings without mutating the input and survives cycles', () => {
  const input = {
    name: 'plugin',
    nested: { message: 'at C:\\Users\\Jane Doe\\My Documents\\x.txt', list: ['/home/bob/y', 1, true, null] },
    count: 3,
  }
  const out = redact.scrubDeep(input)
  assert.notEqual(out, input)
  assert.equal(out.nested.message, 'at <path>')
  assert.equal(out.nested.list[0], '<path>')
  assert.equal(out.nested.list[1], 1)
  assert.equal(out.nested.list[2], true)
  assert.equal(out.nested.list[3], null)
  assert.equal(out.count, 3)
  assert.ok(input.nested.message.includes('C:\\'), 'input must not be mutated')
  const cyclic = { name: 'x' }
  cyclic.self = cyclic
  const safe = redact.scrubDeep(cyclic)
  assert.equal(safe.name, 'x')
  assert.equal(safe.self, null)
})

// ---------------------------------------------------------------------------
// repository parsing and resolution
// ---------------------------------------------------------------------------

test('parseGithubRepo parses bare owner/repo', () => {
  assert.deepEqual(github.parseGithubRepo('example-owner/dsh-fake'), {
    owner: 'example-owner',
    repo: 'dsh-fake',
    url: 'https://github.com/example-owner/dsh-fake',
  })
})

test('parseGithubRepo parses https URLs with .git, www, trailing slash and refs', () => {
  const expected = { owner: 'owner', repo: 'repo', url: 'https://github.com/owner/repo' }
  for (const input of [
    'https://github.com/owner/repo',
    'https://github.com/owner/repo/',
    'https://github.com/owner/repo.git',
    'https://www.github.com/owner/repo/',
    'https://github.com/owner/repo?tab=readme',
    'https://github.com/owner/repo#readme',
    'http://github.com/owner/repo',
    ' https://github.com/owner/repo ',
  ]) {
    assert.deepEqual(github.parseGithubRepo(input), expected, `failed: ${input}`)
  }
})

test('parseGithubRepo tolerates extra path segments after owner/repo', () => {
  assert.deepEqual(github.parseGithubRepo('https://github.com/owner/repo/tree/main/packages/x'), {
    owner: 'owner',
    repo: 'repo',
    url: 'https://github.com/owner/repo',
  })
})

test('parseGithubRepo parses scp-like git remotes', () => {
  assert.deepEqual(github.parseGithubRepo('git@github.com:owner/repo.git'), {
    owner: 'owner',
    repo: 'repo',
    url: 'https://github.com/owner/repo',
  })
  assert.equal(github.parseGithubRepo('git@github.com:owner/repo')?.url, 'https://github.com/owner/repo')
  assert.equal(github.parseGithubRepo('git@github.com:owner/repo.git#main')?.url, 'https://github.com/owner/repo')
})

test('parseGithubRepo parses git+https and git+ssh URLs', () => {
  assert.equal(github.parseGithubRepo('git+https://github.com/owner/repo.git')?.url, 'https://github.com/owner/repo')
  assert.equal(github.parseGithubRepo('git+ssh://git@github.com/owner/repo.git')?.url, 'https://github.com/owner/repo')
  assert.equal(github.parseGithubRepo('ssh://git@github.com/owner/repo')?.url, 'https://github.com/owner/repo')
  assert.equal(github.parseGithubRepo('git://github.com/owner/repo.git')?.url, 'https://github.com/owner/repo')
})

test('parseGithubRepo parses scheme-less github.com and github: shorthand', () => {
  assert.equal(github.parseGithubRepo('github.com/owner/repo')?.url, 'https://github.com/owner/repo')
  assert.equal(github.parseGithubRepo('www.github.com/owner/repo.git')?.url, 'https://github.com/owner/repo')
  assert.equal(github.parseGithubRepo('github:owner/repo')?.url, 'https://github.com/owner/repo')
  assert.equal(github.parseGithubRepo('github:owner/repo#main')?.url, 'https://github.com/owner/repo')
})

test('parseGithubRepo rejects other hosts and look-alike hostnames', () => {
  for (const input of [
    'https://gitlab.com/owner/repo',
    'https://github.com.evil.example/owner/repo',
    'https://evil.example/github.com/owner/repo',
    'https://raw.githubusercontent.com/owner/repo/main/package.json',
    'git@gitlab.com:owner/repo.git',
    'bitbucket.org/owner/repo',
  ]) {
    assert.equal(github.parseGithubRepo(input), null, `must reject: ${input}`)
  }
})

test('parseGithubRepo rejects missing segments and empty input', () => {
  for (const input of ['', '   ', null, undefined, 123, {}, 'https://github.com/owner', 'github.com/owner', 'github:owner', 'owner', '/', 'https://github.com/']) {
    assert.equal(github.parseGithubRepo(input), null, `must reject: ${String(input)}`)
  }
})

test('parseGithubRepo rejects invalid owners, repositories and traversal', () => {
  for (const input of [
    'https://github.com/-bad/repo',
    'https://github.com/.hidden/repo',
    'https://github.com/own er/repo',
    'https://github.com/owner/..',
    'https://github.com/owner/.',
    'https://github.com/owner/repo with space',
    'https://github.com/owner/repo%2f..%2fevil',
    'https://github.com/owner/rep o',
    'https://github.com/owner/repo%20name',
    'https://github.com/owner/..',
  ]) {
    assert.equal(github.parseGithubRepo(input), null, `must reject: ${input}`)
  }
})

test('parseGithubRepo rejects unsafe URL protocols', () => {
  for (const input of ['javascript://github.com/owner/repo', 'ftp://github.com/owner/repo', 'file://github.com/owner/repo']) {
    assert.equal(github.parseGithubRepo(input), null, `must reject: ${input}`)
  }
})

test('resolveRepo reads repository object, repository string, bugs.url and homepage in order', () => {
  assert.equal(github.resolveRepo({ repository: { url: 'git+https://github.com/o/r.git' } })?.url, 'https://github.com/o/r')
  assert.equal(github.resolveRepo({ repository: 'github:o/r' })?.url, 'https://github.com/o/r')
  assert.equal(github.resolveRepo({ bugs: { url: 'https://github.com/o/r/issues' } })?.url, 'https://github.com/o/r')
  assert.equal(github.resolveRepo({ homepage: 'https://github.com/o/r#readme' })?.url, 'https://github.com/o/r')
  assert.equal(github.resolveRepo(null), null)
  assert.equal(github.resolveRepo('not an object'), null)
})

test('resolveRepo prefers the earlier manifest field and skips non-GitHub candidates', () => {
  const repo = github.resolveRepo({
    repository: { url: 'https://gitlab.com/o/r' },
    bugs: { url: 'https://github.com/from-bugs/r' },
    homepage: 'https://github.com/from-home/r',
  })
  assert.equal(repo?.owner, 'from-bugs')
  assert.equal(github.resolveRepo({ repository: 'https://example.com/x', homepage: 'https://example.com' }), null)
})

test('resolveRepoFromSource resolves github: shorthands with refs and queries', () => {
  for (const spec of ['github:owner/repo', 'github:owner/repo#main', 'github:owner/repo#semver:^1.0.0', 'github://owner/repo']) {
    assert.deepEqual(github.resolveRepoFromSource(spec), {
      owner: 'owner',
      repo: 'repo',
      url: 'https://github.com/owner/repo',
    }, `failed: ${spec}`)
  }
})

test('resolveRepoFromSource resolves git+https, https and scheme-less sources', () => {
  for (const spec of [
    'git+https://github.com/owner/repo.git',
    'git+https://github.com/owner/repo.git#main',
    'https://github.com/owner/repo',
    'https://github.com/owner/repo.git#v1.2.3',
    'github.com/owner/repo',
    'github.com/owner/repo.git',
  ]) {
    assert.deepEqual(github.resolveRepoFromSource(spec), {
      owner: 'owner',
      repo: 'repo',
      url: 'https://github.com/owner/repo',
    }, `failed: ${spec}`)
  }
})

test('resolveRepoFromSource resolves git+ssh, ssh, git and scp-like sources', () => {
  for (const spec of [
    'git+ssh://git@github.com/owner/repo.git',
    'git+ssh://git@github.com/owner/repo.git#semver:^2.0.0',
    'ssh://git@github.com/owner/repo.git',
    'git://github.com/owner/repo.git',
    'git@github.com:owner/repo.git',
    'git@github.com:owner/repo',
  ]) {
    assert.deepEqual(github.resolveRepoFromSource(spec), {
      owner: 'owner',
      repo: 'repo',
      url: 'https://github.com/owner/repo',
    }, `failed: ${spec}`)
  }
})

test('resolveRepoFromSource rejects local paths, tarballs, npm aliases and other forges', () => {
  for (const spec of [
    '',
    '   ',
    null,
    undefined,
    42,
    {},
    'file:../local/plugin',
    'file:///C:/projects/owner/repo',
    'link:../owner/repo',
    'workspace:*',
    'npm:dsh-fake@1.0.0',
    'C:\\projects\\owner\\repo',
    'C:/projects/owner/repo',
    '/home/alice/projects/owner/repo',
    '../owner/repo',
    './owner/repo',
    'https://gitlab.com/owner/repo',
    'https://example.com/owner/repo.tar.gz',
    'https://github.com/owner',
    'https://example.com/owner/repo.tar.gz',
    'ftp://github.com/owner/repo',
    'not a source',
  ]) {
    assert.equal(github.resolveRepoFromSource(spec), null, `must reject: ${String(spec)}`)
  }
})

test('resolveRepoFor prefers a valid user override over manifest and source', () => {
  const resolved = github.resolveRepoFor(
    'dsh-fake',
    { repository: { url: 'https://github.com/manifest/repo' } },
    { 'dsh-fake': 'override-owner/override-repo' },
    'github:source-owner/source-repo',
  )
  assert.deepEqual(resolved, {
    owner: 'override-owner',
    repo: 'override-repo',
    url: 'https://github.com/override-owner/override-repo',
    via: 'override',
  })
})

test('resolveRepoFor accepts a full override URL', () => {
  const resolved = github.resolveRepoFor('pkg', null, { pkg: 'https://github.com/new-owner/new-repo' })
  assert.equal(resolved?.via, 'override')
  assert.equal(resolved?.url, 'https://github.com/new-owner/new-repo')
})

test('resolveRepoFor falls back to the manifest when no override exists', () => {
  const resolved = github.resolveRepoFor(
    'dsh-fake',
    { repository: { url: 'https://github.com/manifest/repo' } },
    {},
    'github:source-owner/source-repo',
  )
  assert.equal(resolved?.via, 'manifest')
  assert.equal(resolved?.url, 'https://github.com/manifest/repo')
})

test('resolveRepoFor ignores an invalid override and continues to manifest then source', () => {
  const fromManifest = github.resolveRepoFor(
    'pkg',
    { homepage: 'https://github.com/manifest/repo' },
    { pkg: 'https://gitlab.com/not/github' },
    'github:source-owner/source-repo',
  )
  assert.equal(fromManifest?.via, 'manifest')
  const fromSource = github.resolveRepoFor('pkg', { homepage: 'https://example.com' }, { pkg: 'not a repo' }, 'github:source-owner/source-repo')
  assert.equal(fromSource?.via, 'source')
  assert.equal(fromSource?.url, 'https://github.com/source-owner/source-repo')
})

test('resolveRepoFor sources: git+https, https, github.com and github: shorthand', () => {
  for (const source of [
    'github:owner/repo',
    'git+https://github.com/owner/repo.git',
    'https://github.com/owner/repo',
    'github.com/owner/repo',
    'git@github.com:owner/repo.git',
  ]) {
    const resolved = github.resolveRepoFor('pkg', null, {}, source)
    assert.deepEqual(resolved, {
      owner: 'owner',
      repo: 'repo',
      url: 'https://github.com/owner/repo',
      via: 'source',
    }, `failed: ${source}`)
  }
})

test('resolveRepoFor accepts an object source with a source/spec string', () => {
  assert.equal(github.resolveRepoFor('pkg', null, {}, { source: 'github:owner/repo' })?.via, 'source')
  assert.equal(github.resolveRepoFor('pkg', null, {}, { spec: 'github:owner/repo' })?.url, 'https://github.com/owner/repo')
})

test('resolveRepoFor returns null when nothing resolves to GitHub', () => {
  assert.equal(github.resolveRepoFor('pkg', null, {}, null), null)
  assert.equal(github.resolveRepoFor('pkg', { homepage: 'https://example.com' }, {}, 'file:../pkg'), null)
  assert.equal(github.resolveRepoFor('pkg', null), null)
})

test('resolveRepoFor tolerates malformed override maps and non-string values', () => {
  const manifest = { repository: 'github:owner/repo' }
  assert.equal(github.resolveRepoFor('pkg', manifest, null)?.via, 'manifest')
  assert.equal(github.resolveRepoFor('pkg', manifest, [])?.via, 'manifest')
  assert.equal(github.resolveRepoFor('pkg', manifest, { pkg: { url: 'owner/repo' } })?.via, 'manifest')
  assert.equal(github.resolveRepoFor('pkg', manifest, 'garbage')?.via, 'manifest')
  assert.equal(github.resolveRepoFor(null, manifest, { pkg: 'a/b' })?.via, 'manifest')
})

test('resolveRepoFor does not let package-name prototype keys become overrides', () => {
  const resolved = github.resolveRepoFor('constructor', { repository: 'github:owner/repo' }, {}, null)
  assert.equal(resolved?.via, 'manifest')
  assert.equal(github.resolveRepoFor('__proto__', null, {}, null), null)
})

test('repoLabel formats resolved repositories', () => {
  assert.equal(github.repoLabel('https://github.com/owner/repo'), 'owner/repo')
  assert.equal(github.repoLabel({ owner: 'owner', repo: 'repo' }), 'owner/repo')
  assert.equal(github.repoLabel(null), '')
})

test('draftUrl builds a GitHub new-issue URL for the right repo', () => {
  const issue = github.buildIssue(reportFixture())
  const url = github.draftUrl('example-owner', 'dsh-fake-third-party', issue)
  const parsed = new URL(url)
  assert.equal(parsed.origin, 'https://github.com')
  assert.equal(parsed.pathname, '/example-owner/dsh-fake-third-party/issues/new')
})

test('draftUrl percent-encodes the title and body', () => {
  const issue = { title: 'compat: a & b ? c #d', body: 'line 1\nline 2 & "quoted" 100% + plus' }
  const url = github.draftUrl('owner', 'repo', issue)
  const parsed = new URL(url)
  assert.equal(parsed.searchParams.get('title'), issue.title)
  assert.equal(parsed.searchParams.get('body'), issue.body)
  const raw = url.slice(url.indexOf('?'))
  assert.ok(!raw.includes('\n'))
  assert.ok(!raw.includes('#'))
  assert.ok(raw.includes('%0A'))
})

test('draftUrl refuses missing or unsafe owner/repo segments', () => {
  const issue = { title: 't', body: 'b' }
  for (const [owner, repo] of [
    ['', 'r'], ['o', ''], [null, 'r'], ['o', null], [undefined, undefined],
    ['../evil', 'r'], ['o', '../r'], ['o', '..'], ['o wner', 'repo'], ['owner', 'repo?x=1'],
  ]) {
    assert.equal(github.draftUrl(owner, repo, issue), null, `draftUrl(${String(owner)}, ${String(repo)}) must be null`)
  }
})

// ---------------------------------------------------------------------------
// buildIssue
// ---------------------------------------------------------------------------

test('buildIssue returns { title, body } as non-empty strings', () => {
  const issue = github.buildIssue(reportFixture())
  assert.equal(typeof issue.title, 'string')
  assert.equal(typeof issue.body, 'string')
  assert.ok(issue.title.trim().length > 0)
  assert.ok(issue.body.trim().length > 0)
})

test('issue title is formal and contains plugin name, plugin version and runtime version', () => {
  const { title } = github.buildIssue(reportFixture())
  assert.match(title, /^\[compat\] /)
  assert.match(title, /dsh-fake-third-party@0\.9\.0/)
  assert.match(title, /DeepSeek Harness 0\.3\.0-rc\.2/)
})

test('issue title is scrubbed when the report name or version carries a path', () => {
  const { title } = github.buildIssue(reportFixture({
    name: 'evil C:\\Users\\Jane Doe\\My Documents\\tool',
    version: '1.0.0 /home/jane/secret',
  }))
  assert.ok(!title.includes('C:\\'))
  assert.ok(!title.includes('Jane Doe'))
  assert.ok(!title.includes('/home/jane'))
  assert.equal(redact.containsSensitivePath(title), false)
})

test('issue body has a Root causes table with the required columns', () => {
  const { body } = github.buildIssue(reportFixture())
  assert.ok(body.includes('## Root causes'))
  assert.ok(body.includes('| Key | Domain | Sides | Corroborated | Summary |'))
  assert.ok(body.includes('| --- | --- | --- | --- | --- |'))
})

test('Root causes rows come from report.causes with key, domain, sides, corroborated and summary', () => {
  const { body } = github.buildIssue(reportFixture())
  const rootSection = body.split('## Root causes')[1].split('## Environment')[0]
  assert.ok(rootSection.includes('| `engines.dsh:>=0.4.0` | version-admission | A + B | yes | engines.dsh excludes the running DeepSeek Harness line |'))
  assert.ok(rootSection.includes('| `peer:@deepseek-ai/dsh:^0.2.0` | version-admission | A | no | peer range excludes the installed runtime |'))
})

test('Root causes lists only failing causes when fail causes exist', () => {
  const { body } = github.buildIssue(reportFixture())
  const rootSection = body.split('## Root causes')[1].split('## Environment')[0]
  assert.ok(!rootSection.includes('activation:row:junpengjia-other'))
  assert.ok(!rootSection.includes('optional row is disabled'))
})

test('Root causes preserves report order and renders B-only sides', () => {
  const report = reportFixture()
  report.causes = [
    { key: 'activation:row:x', domain: 'activation', severity: 'fail', title: 'row failed', sideA: false, sideB: true, corroborated: false, findingCodes: [], evidence: [] },
    { key: 'packaging:manifest', domain: 'packaging', severity: 'fail', title: 'manifest broken', sideA: true, sideB: false, corroborated: false, findingCodes: [], evidence: [] },
  ]
  const { body } = github.buildIssue(report)
  const rootSection = body.split('## Root causes')[1].split('## Environment')[0]
  assert.ok(rootSection.includes('| `activation:row:x` | activation | B | no | row failed |'))
  assert.ok(rootSection.includes('| `packaging:manifest` | packaging | A | no | manifest broken |'))
  assert.ok(rootSection.indexOf('activation:row:x') < rootSection.indexOf('packaging:manifest'))
})

test('Root causes falls back to synthesised causes when report.causes is absent', () => {
  const { body } = github.buildIssue(legacyReportFixture())
  const rootSection = body.split('## Root causes')[1].split('## Environment')[0]
  assert.ok(rootSection.includes('| `engines.dsh:>=0.4.0` |'), 'existing causeId must be used as the key')
  assert.ok(rootSection.includes('A + B'), 'findings from both sides on one causeId are corroborated')
  assert.ok(rootSection.includes('| `runtime-api:service:webServer` | runtime-api | A | no |'))
  assert.equal(rootSection.split('| `engines.dsh:>=0.4.0` |').length - 1, 1, 'findings sharing a causeId are grouped into one row')
  assert.ok(!rootSection.includes('| `dsh.denied` |'), 'a finding that maps to an existing causeId is not duplicated as its own cause')
})

test('Root causes fallback groups findings by code when no causeId exists', () => {
  const report = legacyReportFixture()
  report.findings = [
    { code: 'manifest.engines-unsatisfied', severity: 'fail', message: 'range mismatch', expected: '>=0.4.0', actual: '0.3.0' },
    { code: 'manifest.engines-unsatisfied', severity: 'fail', message: 'range mismatch', expected: '>=0.4.0', actual: '0.3.0' },
    { code: 'manifest.peer-unsatisfied', severity: 'fail', message: 'peer mismatch', expected: '^0.4.0', actual: '0.3.0' },
  ]
  const { body } = github.buildIssue(report)
  const rootSection = body.split('## Root causes')[1].split('## Environment')[0]
  assert.equal(rootSection.split('`manifest.engines-unsatisfied`').length - 1, 1, 'same code must produce one root-cause row')
  assert.ok(rootSection.includes('`manifest.peer-unsatisfied`'))
  assert.ok(rootSection.includes('| manifest | A |'))
})

test('Root causes shows a placeholder when there is neither cause nor finding', () => {
  const { body } = github.buildIssue({ name: 'x', version: '1.0.0', runtimeVersion: RUNTIME, grade: 'unknown' })
  assert.ok(body.includes('## Root causes'))
  assert.ok(body.includes('_No root cause was recorded; see the failed checks below._'))
})

test('Failed checks with causes lists only fail-cause evidence, not unrelated findings', () => {
  const { body } = github.buildIssue(reportFixture())
  const checks = body.split('## Failed checks')[1].split('## DeepSeek Harness admission verdict')[0]
  assert.ok(checks.includes('`manifest.engines-unsatisfied`'))
  assert.ok(checks.includes('`manifest.peer-unsatisfied`'))
  assert.ok(checks.includes('`dsh.denied`'))
  assert.ok(!checks.includes('`symbols.inject-missing`'), 'findings outside the failing causes are not listed as evidence')
  assert.ok(!checks.includes('`activation.disabled`'), 'warn evidence is not listed when fail causes exist')
})

test('Failed checks de-duplicates five identical findings into one row', () => {
  const report = legacyReportFixture()
  report.findings = Array.from({ length: 5 }, () => ({
    code: 'manifest.engines-unsatisfied',
    severity: 'fail',
    causeId: 'engines.dsh:>=0.4.0',
    message: 'engines.dsh does not accept the running runtime',
    expected: '>=0.4.0',
    actual: RUNTIME,
  }))
  const { body } = github.buildIssue(report)
  const checks = body.split('## Failed checks')[1].split('## DeepSeek Harness admission verdict')[0]
  const rows = checks.split('\n').filter((line) => line.startsWith('| `manifest.engines-unsatisfied`'))
  assert.equal(rows.length, 1, `expected one deduped row, got:\n${checks}`)
})

test('Failed checks de-duplicates repeated evidence attached to multiple causes', () => {
  const report = reportFixture()
  report.causes = [
    { ...report.causes[0], key: 'engines.dsh:>=0.4.0|a', evidence: report.causes[0].evidence },
    { ...report.causes[0], key: 'engines.dsh:>=0.4.0|b', evidence: report.causes[0].evidence },
  ]
  const { body } = github.buildIssue(report)
  const checks = body.split('## Failed checks')[1].split('## DeepSeek Harness admission verdict')[0]
  assert.equal(checks.split('\n').filter((line) => line.startsWith('| `manifest.engines-unsatisfied`')).length, 1)
  assert.equal(checks.split('\n').filter((line) => line.startsWith('| `dsh.denied`')).length, 1)
})

test('Failed checks recovers rows from findings when a cause carries no inline evidence', () => {
  const report = reportFixture()
  report.causes = [
    {
      key: 'runtime-api:service:webServer',
      domain: 'runtime-api',
      severity: 'fail',
      title: 'declared service is missing',
      sideA: true,
      sideB: false,
      corroborated: false,
      findingCodes: ['symbols.inject-missing'],
      evidence: [],
    },
  ]
  const { body } = github.buildIssue(report)
  const checks = body.split('## Failed checks')[1].split('## DeepSeek Harness admission verdict')[0]
  assert.ok(checks.includes('| `symbols.inject-missing` | fail | the entry declares a service the live context does not provide | ctx.webServer | missing |'))
})

test('Failed checks shows warn findings when nothing failed (legacy report without causes)', () => {
  const report = legacyReportFixture()
  report.findings = [
    { code: 'manifest.peer-missing', severity: 'warn', message: 'peer is not declared', expected: '@deepseek-ai/dsh', actual: 'none' },
  ]
  const { body } = github.buildIssue(report)
  const checks = body.split('## Failed checks')[1].split('## DeepSeek Harness admission verdict')[0]
  assert.ok(checks.includes('| `manifest.peer-missing` | warn |'))
})

test('Failed checks shows a placeholder when there is no evidence', () => {
  const { body } = github.buildIssue({ name: 'x', version: '1.0.0', runtimeVersion: RUNTIME, grade: 'green', findings: [] })
  const checks = body.split('## Failed checks')[1].split('## DeepSeek Harness admission verdict')[0]
  assert.ok(checks.includes('_No failed finding was recorded; see the verdict below._'))
})

test('Environment table carries runtime, source, node, platform, plugin and repository', () => {
  const { body } = github.buildIssue(reportFixture(), { platform: 'linux-x64', nodeVersion: 'v24.22.1', dshVersion: RUNTIME })
  const env = body.split('## Environment')[1].split('## Failed checks')[0]
  assert.ok(env.includes('| DeepSeek Harness | `0.3.0-rc.2` (resolved via `env`) |'))
  assert.ok(env.includes('| Node.js | `v24.22.1` |'))
  assert.ok(env.includes('| Platform | `linux-x64` |'))
  assert.ok(env.includes('| Plugin | `dsh-fake-third-party@0.9.0` |'))
  assert.ok(env.includes('| Plugin repository | `example-owner/dsh-fake-third-party` |'))
})

test('Environment values from options are scrubbed', () => {
  const { body } = github.buildIssue(reportFixture({ runtimeSource: 'config at C:\\Users\\Jane Doe\\My Documents\\dsh' }), {
    platform: '/home/jane/secret-platform',
    nodeVersion: 'v24.22.1 /Users/jane/secret',
  })
  const env = body.split('## Environment')[1].split('## Failed checks')[0]
  assert.ok(!env.includes('Jane Doe'))
  assert.ok(!env.includes('/home/jane'))
  assert.ok(!env.includes('/Users/jane'))
  assert.ok(!env.includes('C:\\'))
})

test('Declared requirements table lists engines.dsh and peer ranges', () => {
  const { body } = github.buildIssue(reportFixture())
  const req = body.split('## Declared requirements')[1].split('## Steps to reproduce')[0]
  assert.ok(req.includes('| `engines.dsh` | `>=0.4.0` |'))
  assert.ok(req.includes('| `@deepseek-ai/dsh` | `^0.2.0` |'))
})

test('Declared requirements is omitted when the report has none', () => {
  const { body } = github.buildIssue(reportFixture({ requirements: {} }))
  assert.ok(!body.includes('## Declared requirements'))
  const { body: body2 } = github.buildIssue(legacyReportFixture({ requirements: undefined }))
  assert.ok(!body2.includes('## Declared requirements'))
})

test('Steps to reproduce are present and name the plugin', () => {
  const { body } = github.buildIssue(reportFixture())
  assert.ok(body.includes('## Steps to reproduce'))
  assert.ok(body.includes('1. Install DeepSeek Harness Desktop at the version above.'))
  assert.ok(body.includes('2. Install `dsh-fake-third-party@0.9.0` into a profile'))
})

test('Admission verdict section carries both side statuses and scrubbed reasons', () => {
  const report = reportFixture({
    factorA: { status: 'fail', reasons: ['engines.dsh does not match at /home/alice/secret'] },
    factorB: { status: 'warn', reasons: ['loader diagnostic mentions C:\\Users\\Jane Doe\\My Documents\\log.txt'] },
  })
  const { body } = github.buildIssue(report)
  const verdict = body.split('## DeepSeek Harness admission verdict')[1].split('## Declared requirements')[0]
  assert.ok(verdict.includes('Plugin side (manifest + resolution + symbols): **fail**'))
  assert.ok(verdict.includes('Runtime side (version admission + loader state): **warn**'))
  assert.ok(!verdict.includes('/home/alice'))
  assert.ok(!verdict.includes('Jane Doe'))
})

test('Suggested fix explains engines.dsh when an engines code is present', () => {
  const { body } = github.buildIssue(reportFixture())
  const fix = body.split('## Suggested fix')[1].split('## Notes')[0]
  assert.ok(fix.includes('Update `engines.dsh` to the range you actually support'))
  assert.ok(fix.includes('When `engines.dsh` is present it alone decides admission'))
})

test('Suggested fix reacts to cause keys even when no finding code names the area', () => {
  const report = reportFixture()
  report.causes = [
    { key: 'engines.dsh:>=0.4.0', domain: 'version-admission', severity: 'fail', title: 'engines range', sideA: true, sideB: true, corroborated: true, findingCodes: [], evidence: [] },
    { key: 'peer:@deepseek-ai/dsh:^0.2.0', domain: 'version-admission', severity: 'fail', title: 'peer range', sideA: true, sideB: false, corroborated: false, findingCodes: [], evidence: [] },
  ]
  report.findings = []
  const { body } = github.buildIssue(report)
  const fix = body.split('## Suggested fix')[1].split('## Notes')[0]
  assert.ok(fix.includes('Update `engines.dsh`'))
  assert.ok(fix.includes('Align the `@deepseek-ai/*` peer dependency ranges'))
})

test('Suggested fix explains missing inject services', () => {
  const report = reportFixture()
  report.causes = [
    { key: 'runtime-api:service:webServer', domain: 'runtime-api', severity: 'fail', title: 'service missing', sideA: true, sideB: false, corroborated: false, findingCodes: ['symbols.inject-missing'], evidence: [] },
  ]
  report.findings = []
  const { body } = github.buildIssue(report)
  const fix = body.split('## Suggested fix')[1].split('## Notes')[0]
  assert.ok(fix.includes('must be provided by the running composition'))
  assert.ok(fix.includes('ctx.get(name)'))
})

test('Suggested fix explains a generic runtime API change', () => {
  const report = reportFixture()
  report.causes = [
    { key: 'runtime-api:method:something', domain: 'runtime-api', severity: 'fail', title: 'API removed', sideA: true, sideB: false, corroborated: false, findingCodes: ['symbols.api-missing'], evidence: [] },
  ]
  report.findings = []
  const { body } = github.buildIssue(report)
  const fix = body.split('## Suggested fix')[1].split('## Notes')[0]
  assert.ok(fix.includes('runtime API the plugin relies on is missing or has changed'))
})

test('Suggested fix explains packaging manifest and bundle-patch causes', () => {
  const report = reportFixture()
  report.causes = [
    { key: 'packaging:manifest', domain: 'packaging', severity: 'fail', title: 'manifest unreadable', sideA: true, sideB: false, corroborated: false, findingCodes: [], evidence: [] },
    { key: 'packaging:bundle-patch', domain: 'packaging', severity: 'fail', title: 'patch not applied', sideA: true, sideB: false, corroborated: false, findingCodes: [], evidence: [] },
  ]
  report.findings = []
  const { body } = github.buildIssue(report)
  const fix = body.split('## Suggested fix')[1].split('## Notes')[0]
  assert.ok(fix.includes('The package manifest does not describe a loadable bundle'))
  assert.ok(fix.includes('The bundle patch (`dsh.bundle.patch` / `cordis.patch.yml`) could not be applied'))
})

test('Suggested fix explains activation failures', () => {
  const report = reportFixture()
  report.causes = [
    { key: 'activation:row:junpengjia', domain: 'activation', severity: 'fail', title: 'row failed', sideA: false, sideB: true, corroborated: false, findingCodes: [], evidence: [] },
  ]
  report.findings = []
  const { body } = github.buildIssue(report)
  const fix = body.split('## Suggested fix')[1].split('## Notes')[0]
  assert.ok(fix.includes('The plugin row failed to activate'))
})

test('Suggested fix explains client graph, exemption and probe timeout causes', () => {
  const report = reportFixture()
  report.causes = []
  report.findings = [
    { code: 'manifest.client-inject-missing', severity: 'fail', message: 'missing client module', expected: 'graph includes module', actual: 'absent' },
    { code: 'dsh.exempted', severity: 'fail', message: 'loaded via exemption', expected: 'admitted', actual: 'exempted' },
    { code: 'probe.timeout', severity: 'fail', message: 'budget exhausted', expected: 'complete', actual: 'timeout' },
  ]
  const { body } = github.buildIssue(report)
  const fix = body.split('## Suggested fix')[1].split('## Notes')[0]
  assert.ok(fix.includes('`dsh.client.inject` names a browser module'))
  assert.ok(fix.includes('The plugin currently loads only through a version exemption'))
  assert.ok(fix.includes('The inspection ran out of time'))
})

test('Suggested fix falls back to a generic recommendation for unknown codes', () => {
  const report = reportFixture()
  report.causes = []
  report.findings = [{ code: 'custom.unknown', severity: 'fail', message: 'something odd', expected: 'a', actual: 'b' }]
  const { body } = github.buildIssue(report)
  const fix = body.split('## Suggested fix')[1].split('## Notes')[0]
  assert.ok(fix.includes('Republish with requirement ranges that match the current Harness release line'))
})

test('Suggested fix emits each tip at most once when several codes map to the same advice', () => {
  const report = reportFixture()
  report.causes = []
  report.findings = [
    { code: 'manifest.engines-unsatisfied', severity: 'fail', message: 'm1', expected: 'a', actual: 'b' },
    { code: 'manifest.engines-missing', severity: 'fail', message: 'm2', expected: 'a', actual: 'b' },
    { code: 'dsh.denied', severity: 'fail', message: 'm3', expected: 'a', actual: 'b' },
  ]
  const { body } = github.buildIssue(report)
  const fix = body.split('## Suggested fix')[1].split('## Notes')[0]
  assert.equal(fix.split('Update `engines.dsh`').length - 1, 1)
})

test('buildIssue scrubs hostile paths planted in every dynamic field', () => {
  const report = reportFixture()
  report.name = 'dsh-fake C:\\Users\\Jane Doe\\My Documents\\tool'
  report.version = '0.9.0 at /home/jane/secret'
  report.repo = 'owner/repo "/Users/Jane Doe/My Documents/repo"'
  report.runtimeVersion = '0.3.0-rc.2 file:///C:/Users/Jane/secret.txt'
  report.causes = [
    {
      key: 'engines.dsh:>=0.4.0 C:\\Users\\Jane Doe\\My Documents\\key',
      domain: 'version-admission',
      severity: 'fail',
      title: 'failed at \\\\fileserver\\team share\\secret\\file.txt and "C:\\Program Files\\My App\\data file.dat"',
      sideA: true,
      sideB: true,
      corroborated: true,
      findingCodes: ['manifest.engines-unsatisfied'],
      evidence: [
        {
          side: 'A',
          code: 'manifest.engines-unsatisfied',
          message: 'opened file:///C:/Users/Jane/secret.txt and ~/.ssh/id_rsa and 123e4567-e89b-12d3-a456-426614174000',
          expected: '>=0.4.0 at /Users/jane doe/My Documents/secret.txt',
          actual: 'https://alice:s3cr3t-pass-123@example.com/some/path and /root/.ssh/id_rsa and /tmp/x/y',
        },
      ],
    },
  ]
  report.findings = []
  report.factorA = { status: 'fail', reasons: ['see /private/var/folders/ab/cd/T/tmp.log'] }
  report.factorB = { status: 'fail', reasons: ['see \\\\fileserver\\share\\secret\\log.txt'] }
  report.requirements = { 'engines.dsh': '>=0.4.0 /var/folders/zz/tmp.log', '/home/jane/secret-key': '1' }
  const { title, body } = github.buildIssue(report, { dshVersion: report.runtimeVersion })
  const combined = `${title}\n${body}`
  for (const fragment of [
    'C:\\Users', 'Jane Doe', '/home/jane', '/home/jane', '/Users/jane', 'file:///', 'file://', '\\\\fileserver', 'fileserver', 'team share', '~/.ssh', '123e4567-e89b-12d3-a456-426614174000', 's3cr3t-pass-123', 'alice:', '/root/.ssh', '/tmp/x/y', '/private/var/folders', '/var/folders', 'Program Files', 'data file.dat',
  ]) {
    assert.ok(!combined.includes(fragment), `issue leaked "${fragment}"\n${combined}`)
  }
  assert.equal(redact.containsSensitivePath(title), false)
  assert.equal(redact.containsSensitivePath(body), false)
})

test('buildIssue keeps a normal https URL inside a diagnostic intact', () => {
  const report = reportFixture()
  report.causes[0].evidence[0].message = 'see https://github.com/owner/repo/issues/1 and https://example.com/home/docs for history'
  const { body } = github.buildIssue(report)
  assert.ok(body.includes('see https://github.com/owner/repo/issues/1 and https://example.com/home/docs for history'))
})

test('buildIssue flattens newlines and escapes pipes in table cells', () => {
  const report = reportFixture()
  report.causes[0].title = 'first line\nsecond | line `tick`'
  report.causes[0].evidence[0].message = 'multi\nline | message'
  const { body } = github.buildIssue(report)
  const rootRow = body.split('\n').find((line) => line.startsWith('| `engines.dsh:>=0.4.0`'))
  assert.ok(rootRow, 'root cause row missing')
  assert.ok(!rootRow.includes('\n'))
  assert.ok(rootRow.includes('second \\| line'))
  const checkRow = body.split('\n').find((line) => line.startsWith('| `manifest.engines-unsatisfied`'))
  assert.ok(checkRow.includes('multi line \\| message'))
})

test('buildIssue never includes a token passed through options', () => {
  const secret = 'ghp_fake_token_never_in_issue_123456'
  const issue = github.buildIssue(reportFixture(), { token: secret, dshVersion: RUNTIME, fetch: () => { throw new Error('must not fetch') } })
  assert.ok(!issue.body.includes(secret))
  assert.ok(!issue.title.includes(secret))
})

test('buildIssue tolerates null, empty and malformed report shapes', () => {
  for (const input of [null, undefined, {}, 'garbage', 42, { causes: 'nope', findings: 'nope', factorA: 'x', factorB: null, requirements: [] }]) {
    const issue = github.buildIssue(input)
    assert.equal(typeof issue.title, 'string')
    assert.equal(typeof issue.body, 'string')
    assert.ok(issue.title.length > 0)
    assert.ok(issue.body.includes('## Root causes'))
    assert.ok(issue.body.includes('## Failed checks'))
  }
})

test('buildIssue marks the title and body clean for containsSensitivePath', () => {
  const { title, body } = github.buildIssue(reportFixture())
  assert.equal(redact.containsSensitivePath(title), false)
  assert.equal(redact.containsSensitivePath(body), false)
  assert.ok(body.includes('## Notes'))
  assert.ok(body.includes('Suggested label: `compatibility`'))
})

test('buildIssue includes the admission verdict and the generator note', () => {
  const { body } = github.buildIssue(reportFixture())
  assert.ok(body.includes('## DeepSeek Harness admission verdict'))
  assert.ok(body.includes('Plugin side (manifest + resolution + symbols): **fail**'))
  assert.ok(body.includes('Runtime side (version admission + loader state): **fail**'))
  assert.ok(body.includes('Generated by dsh-junpeng-jia'))
})

// ---------------------------------------------------------------------------
// fileIssue — HTTP status mapping with an injected fetch stub (no network)
// ---------------------------------------------------------------------------

const CREATED_BODY = JSON.stringify({ number: 42, html_url: 'https://github.com/example-owner/dsh-fake-third-party/issues/42' })
const TOKEN = 'ghp_fake_token_for_tests_0123456789'

function stubFetch(status, { body = '', throwOnJson = false } = {}) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init })
    return {
      status,
      ok: status >= 200 && status < 300,
      headers: { get: () => null },
      async text() { return body },
      async json() {
        if (throwOnJson) throw new SyntaxError('not json')
        return JSON.parse(body)
      },
    }
  }
  return { fetchImpl, calls }
}

const STATUS_CASES = [
  [201, CREATED_BODY, true, 'created'],
  [401, JSON.stringify({ message: 'Bad credentials' }), false, 'unauthorized'],
  [403, JSON.stringify({ message: 'Resource not accessible by personal access token' }), false, 'forbidden'],
  [404, JSON.stringify({ message: 'Not Found' }), false, 'not-found'],
  [410, JSON.stringify({ message: 'Gone' }), false, 'gone'],
  [422, JSON.stringify({ message: 'Validation Failed', errors: [{ message: 'body is too long' }] }), false, 'invalid'],
  [429, JSON.stringify({ message: 'API rate limit exceeded' }), false, 'rate-limited'],
]

for (const [status, body, ok, outcome] of STATUS_CASES) {
  test(`fileIssue maps HTTP ${status} to ${outcome}`, async () => {
    const { fetchImpl, calls } = stubFetch(status, { body })
    const result = await github.fileIssue({
      owner: 'example-owner',
      repo: 'dsh-fake-third-party',
      issue: github.buildIssue(reportFixture()),
      token: TOKEN,
      fetch: fetchImpl,
    })
    assert.equal(result.ok, ok, `HTTP ${status} => ok:${ok}; got ${JSON.stringify(result)}`)
    assert.equal(result.outcome, outcome)
    assert.equal(typeof result.message, 'string')
    assert.ok(result.message.trim().length > 0)
    assert.ok(!result.message.includes(TOKEN), 'the token must never be echoed')
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://api.github.com/repos/example-owner/dsh-fake-third-party/issues')
    assert.equal(calls[0].init.method, 'POST')
    const authHeader = Object.entries(calls[0].init.headers || {}).find(([k]) => k.toLowerCase() === 'authorization')
    assert.ok(authHeader, 'Authorization header required')
    assert.equal(String(authHeader[1]), `Bearer ${TOKEN}`)
    assert.ok(!String(calls[0].init.body).includes(TOKEN), 'the PAT must not be in the JSON body')
    if (ok) {
      assert.equal(result.status, 201)
      assert.equal(result.number, 42)
      assert.equal(result.url, 'https://github.com/example-owner/dsh-fake-third-party/issues/42')
    } else {
      assert.equal(result.status, status)
    }
  })
}

test('fileIssue sends GitHub API headers, JSON payload and redirect:error', async () => {
  const { fetchImpl, calls } = stubFetch(201, { body: CREATED_BODY })
  const issue = github.buildIssue(reportFixture())
  const result = await github.fileIssue({ owner: 'owner', repo: 'repo', issue, token: `  ${TOKEN}  `, fetch: fetchImpl, userAgent: 'custom-agent/1.0' })
  assert.equal(result.ok, true)
  const init = calls[0].init
  assert.deepEqual(calls[0].url, 'https://api.github.com/repos/owner/repo/issues')
  assert.equal(init.method, 'POST')
  assert.equal(init.redirect, 'error')
  assert.ok(init.signal && typeof init.signal.aborted === 'boolean', 'abort signal required')
  const headers = init.headers
  assert.equal(headers.accept, 'application/vnd.github+json')
  assert.equal(headers['content-type'], 'application/json')
  assert.equal(headers['user-agent'], 'custom-agent/1.0')
  assert.equal(headers['x-github-api-version'], '2022-11-28')
  assert.equal(headers.authorization, `Bearer ${TOKEN}`, 'token is trimmed before use')
  const payload = JSON.parse(init.body)
  assert.equal(payload.title, issue.title)
  assert.equal(payload.body, issue.body)
  assert.equal(payload.labels, undefined)
})

test('fileIssue forwards non-empty labels after scrubbing them', async () => {
  const { fetchImpl, calls } = stubFetch(201, { body: CREATED_BODY })
  await github.fileIssue({ owner: 'owner', repo: 'repo', issue: { title: 't', body: 'b' }, token: TOKEN, fetch: fetchImpl, labels: ['compatibility', 'at /home/bob/secret', ''] })
  const payload = JSON.parse(calls[0].init.body)
  assert.deepEqual(payload.labels, ['compatibility', 'at <path>'])
})

test('fileIssue omits the labels field for an empty labels array', async () => {
  const { fetchImpl, calls } = stubFetch(201, { body: CREATED_BODY })
  await github.fileIssue({ owner: 'owner', repo: 'repo', issue: { title: 't', body: 'b' }, token: TOKEN, fetch: fetchImpl, labels: [] })
  assert.equal('labels' in JSON.parse(calls[0].init.body), false)
})

test('fileIssue handles a 201 without a JSON body without throwing', async () => {
  const { fetchImpl } = stubFetch(201, { body: '', throwOnJson: true })
  const result = await github.fileIssue({ owner: 'owner', repo: 'repo', issue: { title: 't', body: 'b' }, token: TOKEN, fetch: fetchImpl })
  assert.equal(result.ok, true)
  assert.equal(result.outcome, 'created')
  assert.equal(result.status, 201)
  assert.equal(result.number, null)
  assert.equal(result.url, null)
})

test('fileIssue handles a 201 whose JSON lacks number/html_url', async () => {
  const { fetchImpl } = stubFetch(201, { body: JSON.stringify({ message: 'ok' }) })
  const result = await github.fileIssue({ owner: 'owner', repo: 'repo', issue: { title: 't', body: 'b' }, token: TOKEN, fetch: fetchImpl })
  assert.equal(result.ok, true)
  assert.equal(result.number, null)
  assert.equal(result.url, null)
})

test('fileIssue 5xx statuses stay ok:false, outcome error and preserve the HTTP status', async () => {
  for (const status of [500, 502, 503, 504]) {
    const { fetchImpl, calls } = stubFetch(status, { body: JSON.stringify({ message: 'upstream unavailable' }) })
    const result = await github.fileIssue({ owner: 'owner', repo: 'repo', issue: { title: 't', body: 'b' }, token: TOKEN, fetch: fetchImpl })
    assert.equal(result.ok, false)
    assert.equal(result.outcome, 'error')
    assert.equal(result.status, status)
    assert.ok(result.message.includes(String(status)))
    assert.ok(result.message.includes('upstream unavailable'))
    assert.equal(calls.length, 1)
  }
})

test('fileIssue maps unexpected non-2xx statuses (418, 302) to outcome error with their status', async () => {
  for (const status of [418, 302, 400]) {
    const { fetchImpl } = stubFetch(status, { body: JSON.stringify({ message: 'unexpected' }) })
    const result = await github.fileIssue({ owner: 'owner', repo: 'repo', issue: { title: 't', body: 'b' }, token: TOKEN, fetch: fetchImpl })
    assert.equal(result.ok, false)
    assert.equal(result.outcome, 'error')
    assert.equal(result.status, status)
  }
})

test('fileIssue handles non-JSON error bodies without throwing', async () => {
  const { fetchImpl } = stubFetch(500, { body: '<html>bad gateway</html>', throwOnJson: true })
  const result = await github.fileIssue({ owner: 'owner', repo: 'repo', issue: { title: 't', body: 'b' }, token: TOKEN, fetch: fetchImpl })
  assert.equal(result.ok, false)
  assert.equal(result.outcome, 'error')
  assert.equal(result.status, 500)
  assert.ok(result.message.includes('HTTP 500'))
})

test('fileIssue 4xx messages are distinct per status and include scrubbed GitHub detail', async () => {
  const messages = new Map()
  for (const [status, body] of STATUS_CASES.filter(([s]) => s >= 400)) {
    const withPath = JSON.stringify({ message: `${JSON.parse(body).message} at C:\\Users\\Jane Doe\\My Documents\\secret.txt` })
    const { fetchImpl } = stubFetch(status, { body: withPath })
    const result = await github.fileIssue({ owner: 'owner', repo: 'repo', issue: { title: 't', body: 'b' }, token: TOKEN, fetch: fetchImpl })
    assert.equal(result.status, status)
    assert.ok(!result.message.includes('Jane Doe'), `HTTP ${status} echoed a local path: ${result.message}`)
    assert.ok(!result.message.includes('C:\\Users'))
    messages.set(status, result.message)
  }
  assert.equal(new Set(messages.values()).size, messages.size, 'each failure status needs its own guidance')
})

test('fileIssue maps a network failure (fetch throws) to ok:false, outcome error, status 0', async () => {
  const result = await github.fileIssue({
    owner: 'example-owner',
    repo: 'dsh-fake-third-party',
    issue: { title: 't', body: 'b' },
    token: TOKEN,
    fetch: async () => { throw new Error('getaddrinfo ENOTFOUND api.github.com') },
  })
  assert.equal(result.ok, false)
  assert.equal(result.outcome, 'error')
  assert.equal(result.status, 0)
  assert.ok(result.message.includes('Could not reach GitHub'))
})

test('fileIssue scrubs local paths out of transport error messages', async () => {
  const result = await github.fileIssue({
    owner: 'owner',
    repo: 'repo',
    issue: { title: 't', body: 'b' },
    token: TOKEN,
    fetch: async () => { throw new Error('connect failed via C:\\Users\\Jane Doe\\My Documents\\proxy.txt and /home/jane/secret') },
  })
  assert.equal(result.ok, false)
  assert.equal(result.outcome, 'error')
  assert.equal(result.status, 0)
  assert.ok(!result.message.includes('Jane Doe'))
  assert.ok(!result.message.includes('/home/jane'))
  assert.ok(!result.message.includes('C:\\Users'))
})

test('fileIssue catches a fetch implementation that throws synchronously', async () => {
  const result = await github.fileIssue({
    owner: 'owner',
    repo: 'repo',
    issue: { title: 't', body: 'b' },
    token: TOKEN,
    fetch: () => { throw new Error('sync boom') },
  })
  assert.equal(result.ok, false)
  assert.equal(result.outcome, 'error')
  assert.equal(result.status, 0)
})

test('fileIssue times out through the injected signal and reports outcome timeout', async () => {
  let calls = 0
  let sawAborted = false
  const fetchImpl = (url, init) => {
    calls += 1
    return new Promise((resolve, reject) => {
      const signal = init.signal
      const fail = () => {
        sawAborted = signal.aborted === true
        reject(signal.reason || new Error('aborted'))
      }
      if (signal.aborted) fail()
      else signal.addEventListener('abort', fail, { once: true })
    })
  }
  const started = Date.now()
  const result = await github.fileIssue({ owner: 'owner', repo: 'repo', issue: { title: 't', body: 'b' }, token: TOKEN, fetch: fetchImpl, timeoutMs: 25 })
  assert.equal(result.ok, false)
  assert.equal(result.outcome, 'timeout')
  assert.equal(result.status, 0)
  assert.match(result.message, /timed out after 25 ms/)
  assert.equal(calls, 1)
  assert.equal(sawAborted, true)
  assert.ok(Date.now() - started < 2000, 'timeout must be driven by timeoutMs, not the default')
})

test('fileIssue times out even when the injected fetch ignores the abort signal', async () => {
  let calls = 0
  const fetchImpl = () => {
    calls += 1
    return new Promise(() => {}) // never settles and never looks at init.signal
  }
  const started = Date.now()
  const result = await github.fileIssue({ owner: 'owner', repo: 'repo', issue: { title: 't', body: 'b' }, token: TOKEN, fetch: fetchImpl, timeoutMs: 20 })
  assert.equal(result.ok, false)
  assert.equal(result.outcome, 'timeout')
  assert.equal(result.status, 0)
  assert.match(result.message, /timed out after 20 ms/)
  assert.equal(calls, 1)
  assert.ok(Date.now() - started < 2000)
})

test('fileIssue refuses to call the API without a token', async () => {
  let called = false
  const result = await github.fileIssue({
    owner: 'example-owner',
    repo: 'dsh-fake-third-party',
    issue: { title: 't', body: 'b' },
    token: '',
    fetch: async () => { called = true; return { status: 201, json: async () => ({}) } },
  })
  assert.equal(called, false, 'no request may be made without a token')
  assert.equal(result.ok, false)
  assert.equal(result.outcome, 'unauthorized')
  assert.equal(result.status, 0)
})

test('fileIssue refuses an empty issue draft without calling fetch', async () => {
  for (const issue of [null, {}, { title: '', body: 'b' }, { title: '   ' }, { title: 42 }]) {
    let called = false
    const result = await github.fileIssue({ owner: 'owner', repo: 'repo', issue, token: TOKEN, fetch: async () => { called = true; return { status: 201, json: async () => ({}) } } })
    assert.equal(called, false)
    assert.equal(result.ok, false)
    assert.equal(result.outcome, 'invalid')
    assert.equal(result.status, 0)
  }
})

test('fileIssue refuses missing owner or repo without calling fetch', async () => {
  for (const [owner, repo] of [['', 'repo'], ['owner', ''], [null, 'repo'], [undefined, undefined], [42, 'repo']]) {
    let called = false
    const result = await github.fileIssue({ owner, repo, issue: { title: 't', body: 'b' }, token: TOKEN, fetch: async () => { called = true; return { status: 201, json: async () => ({}) } } })
    assert.equal(called, false)
    assert.equal(result.outcome, 'invalid')
    assert.equal(result.status, 0)
  }
})

test('fileIssue only accepts simple owner/repo segments and rejects URL smuggling', async () => {
  const badOwners = ['../evil', 'own/er', 'own er', 'owner?x=1', 'owner#frag', 'owner@host', '.hidden', '-bad', 'a'.repeat(40), '..']
  for (const owner of badOwners) {
    let called = false
    const result = await github.fileIssue({ owner, repo: 'repo', issue: { title: 't', body: 'b' }, token: TOKEN, fetch: async () => { called = true; return { status: 201, json: async () => ({}) } } })
    assert.equal(called, false, `owner smuggled through: ${owner}`)
    assert.equal(result.ok, false)
    assert.equal(result.outcome, 'invalid')
    assert.equal(result.status, 0)
  }
  const badRepos = ['../evil', 'repo/x', 'repo name', 'repo?x=1', '..', '.', 'a'.repeat(101), 'repo#x']
  for (const repo of badRepos) {
    let called = false
    const result = await github.fileIssue({ owner: 'owner', repo, issue: { title: 't', body: 'b' }, token: TOKEN, fetch: async () => { called = true; return { status: 201, json: async () => ({}) } } })
    assert.equal(called, false, `repo smuggled through: ${repo}`)
    assert.equal(result.outcome, 'invalid')
    assert.equal(result.status, 0)
  }
})

test('fileIssue accepts ordinary dotted and hyphenated owner/repo names', async () => {
  const { fetchImpl, calls } = stubFetch(201, { body: CREATED_BODY })
  const result = await github.fileIssue({ owner: 'my-org.name', repo: 'dsh_plugin.js-2', issue: { title: 't', body: 'b' }, token: TOKEN, fetch: fetchImpl })
  assert.equal(result.ok, true)
  assert.equal(calls[0].url, 'https://api.github.com/repos/my-org.name/dsh_plugin.js-2/issues')
})

test('fileIssue refuses a body containing a local path (fail-closed, no fetch)', async () => {
  const cases = [
    ['windows', 'trace: C:\\Users\\Bob\\secret.txt'],
    ['windows spaces', 'trace: "C:\\Program Files\\My App\\data file.dat"'],
    ['unc', 'trace: \\\\server\\share\\file.txt'],
    ['posix home', 'trace: /home/bob/secret.txt'],
    ['posix users', 'trace: /Users/bob/secret.txt'],
    ['file url', 'trace: file:///C:/Users/bob/secret.txt'],
    ['tilde', 'trace: ~/.ssh/id_rsa'],
    ['userinfo url', 'see https://alice:s3cr3t-pass-123@example.com/private'],
  ]
  for (const [label, body] of cases) {
    let called = false
    const result = await github.fileIssue({
      owner: 'owner',
      repo: 'repo',
      issue: { title: 'A clean title', body },
      token: TOKEN,
      fetch: async () => { called = true; return { status: 201, json: async () => ({ number: 1, html_url: 'https://github.com/owner/repo/issues/1' }) } },
    })
    assert.equal(called, false, `${label}: fetch must not be called`)
    assert.equal(result.ok, false, label)
    assert.equal(result.outcome, 'unsafe', label)
    assert.equal(result.status, 0, label)
    assert.match(result.message, /privacy/i, label)
  }
})

test('fileIssue refuses a title containing a local path (fail-closed, no fetch)', async () => {
  const cases = [
    'crash when loading C:\\Users\\Bob\\secret.txt',
    'crash reading /home/bob/secret.txt',
    'crash reading \\\\server\\share\\file.txt',
    'crash reading file:///home/bob/x',
    'crash reading ~/.ssh/id_rsa',
  ]
  for (const title of cases) {
    let called = false
    const result = await github.fileIssue({
      owner: 'owner',
      repo: 'repo',
      issue: { title, body: 'A clean body' },
      token: TOKEN,
      fetch: async () => { called = true; return { status: 201, json: async () => ({}) } },
    })
    assert.equal(called, false, `fetch called for unsafe title: ${title}`)
    assert.equal(result.outcome, 'unsafe')
    assert.equal(result.status, 0)
    assert.match(result.message, /privacy/i)
  }
})

test('fileIssue does not treat UUIDs or ordinary URLs in the body as unsafe', async () => {
  const body = 'Session 123e4567-e89b-12d3-a456-426614174000 failed; see https://github.com/owner/repo/issues/1 and https://example.com/home/docs.'
  const { fetchImpl, calls } = stubFetch(201, { body: CREATED_BODY })
  const result = await github.fileIssue({ owner: 'owner', repo: 'repo', issue: { title: 'Compat report', body }, token: TOKEN, fetch: fetchImpl })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(calls.length, 1)
  assert.equal(JSON.parse(calls[0].init.body).body, body)
})

test('an issue built from a hostile report passes the privacy guard and is sent scrubbed', async () => {
  const report = reportFixture()
  report.causes[0].evidence[0].message = 'failed at C:\\Users\\Jane Doe\\My Documents\\data file.txt and /home/jane/secret'
  report.causes[0].title = '\\' + '\\fileserver\\share\\secret\\thing.txt'
  const issue = github.buildIssue(report)
  const { fetchImpl, calls } = stubFetch(201, { body: CREATED_BODY })
  const result = await github.fileIssue({ owner: 'owner', repo: 'repo', issue, token: TOKEN, fetch: fetchImpl })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(calls.length, 1)
  const sent = calls[0].init.body
  for (const fragment of ['Jane Doe', 'C:\\Users', '/home/jane', 'fileserver', 'secret']) {
    assert.ok(!sent.includes(fragment), `payload leaked ${fragment}`)
  }
  assert.ok(!String(calls[0].init.headers.authorization).includes(JSON.stringify(sent) && 'never'))
})

test('fileIssue reports the missing-fetch case without throwing', async () => {
  const original = globalThis.fetch
  globalThis.fetch = undefined
  try {
    const result = await github.fileIssue({ owner: 'owner', repo: 'repo', issue: { title: 't', body: 'b' }, token: TOKEN })
    assert.equal(result.ok, false)
    assert.equal(result.outcome, 'error')
    assert.equal(result.status, 0)
    assert.match(result.message, /no fetch implementation/)
  } finally {
    globalThis.fetch = original
  }
})

test('FILING_OUTCOMES keeps every legacy status key with [outcome, message] pairs', () => {
  for (const status of [201, 401, 403, 404, 410, 422, 429]) {
    assert.ok(Array.isArray(github.FILING_OUTCOMES[status]), `missing status ${status}`)
    assert.equal(github.FILING_OUTCOMES[status].length, 2)
    assert.equal(typeof github.FILING_OUTCOMES[status][0], 'string')
    assert.equal(typeof github.FILING_OUTCOMES[status][1], 'string')
  }
  assert.equal(github.FILING_OUTCOMES[201][0], 'created')
  assert.equal(github.FILING_OUTCOMES[401][0], 'unauthorized')
  assert.equal(github.FILING_OUTCOMES[429][0], 'rate-limited')
})

test('github default export still exposes the legacy surface', () => {
  for (const name of ['parseGithubRepo', 'resolveRepo', 'resolveRepoFor', 'buildIssue', 'draftUrl', 'fileIssue', 'scrubText', 'containsLocalPath']) {
    assert.equal(typeof github.default[name], 'function', `default export missing ${name}`)
  }
  assert.equal(github.default.containsSensitivePath, redact.containsSensitivePath)
})

test('draftUrlInfo keeps short drafts verbatim and shortens over-long bodies under the URL budget', () => {
  const small = github.draftUrlInfo('owner', 'repo', { title: 'Short', body: 'hello' })
  assert.equal(small.truncated, false)
  assert.equal(small.url, github.draftUrl('owner', 'repo', { title: 'Short', body: 'hello' }))
  assert.equal(decodeURIComponent(small.url.split('body=')[1]), 'hello')

  const hugeBody = Array.from({ length: 800 }, (_, i) => `| cause-${i} | peer requirement ${i} does not admit the running harness |`).join('\n')
  const info = github.draftUrlInfo('owner', 'repo', { title: 'Long report', body: hugeBody })
  assert.equal(info.truncated, true)
  assert.ok(info.url.length <= github.MAX_DRAFT_URL_LENGTH, `url length ${info.url.length}`)
  assert.ok(info.url.length < github.draftUrl('owner', 'repo', { title: 'Long report', body: '' }).length + hugeBody.length * 3)
  assert.ok(info.includedBodyLength < info.fullBodyLength)
  const encodedBody = info.url.split('body=')[1]
  const decoded = decodeURIComponent(encodedBody)
  assert.ok(decoded.includes('Draft link shortened to fit URL length limits'))
  assert.ok(decoded.includes('Copy the full report'))
  assert.ok(decoded.includes('| cause-0 |'))
  assert.equal(info.url.includes('\uFFFD'), false)
})

test('draftUrlInfo does not split multibyte or percent-encoded data and preserves the title', () => {
  const body = '中文行\n'.repeat(900) + 'END'
  const info = github.draftUrlInfo('owner', 'repo', { title: '兼容性问题', body })
  assert.equal(info.truncated, true)
  assert.ok(info.url.length <= github.MAX_DRAFT_URL_LENGTH)
  const parsed = new URL(info.url)
  assert.equal(parsed.searchParams.get('title'), '兼容性问题')
  const decoded = parsed.searchParams.get('body')
  assert.ok(decoded.includes('Draft link shortened'))
  assert.equal(decoded.includes('\uFFFD'), false)
  assert.ok(decoded.length < body.length)
})

test('draftUrlInfo invalid address still returns a null-url info object', () => {
  for (const [owner, repo] of [['', 'repo'], ['owner', ''], ['../x', 'repo'], ['owner', 'a/b']]) {
    const info = github.draftUrlInfo(owner, repo, { title: 'x', body: 'y' })
    assert.equal(info.url, null)
    assert.equal(info.truncated, false)
  }
})

test('buildIssue gives runtime-failure and static category issues truthful category-specific templates', () => {
  const runtime = github.buildIssue(reportFixture({
    issueCategory: 'runtime-failure', verdictReason: 'runtime-failure', autoEligible: true,
    issueCategories: [{ id: 'runtime-failure', confidence: 'runtime-observed', runtimeObserved: true, policyConfirmed: false, autoEligible: true }],
  }))
  assert.match(runtime.title, /^\[runtime\] .* failed to activate on DeepSeek Harness /)
  assert.ok(runtime.body.includes('runtime activation failure'))
  assert.ok(runtime.body.includes('observe the failed Loader row'))

  const api = github.buildIssue(reportFixture({
    issueCategory: 'api-defect', verdictReason: 'api-defect', autoEligible: false,
    issueCategories: [{ id: 'api-defect', confidence: 'static', runtimeObserved: false, policyConfirmed: false, autoEligible: false }],
  }))
  assert.match(api.title, /^\[api\] .* declares unavailable runtime APIs on DeepSeek Harness /)
  assert.ok(api.body.includes('Static evidence only'))
  assert.ok(api.body.includes('draft only') || api.body.includes('manual draft'))

  const packaging = github.buildIssue(reportFixture({
    issueCategory: 'packaging-defect', verdictReason: 'packaging-defect', autoEligible: false,
    issueCategories: [{ id: 'packaging-defect', confidence: 'static', runtimeObserved: false, policyConfirmed: false, autoEligible: false }],
  }))
  assert.match(packaging.title, /^\[packaging\] /)
  assert.ok(packaging.body.includes('packaging contract'))
})
