// GitHub repository resolution, issue drafting, and filing.
//
// Two hard rules drive this module:
//   1. A nudge must never leak the local machine. The body is built from the
//      Report only — no absolute paths, no usernames, no session ids — and every
//      free-text field that could carry one passes through `scrubText` first.
//      As a last line of defence `fileIssue` refuses to transmit (fail-closed,
//      outcome `unsafe`) any title/body that still trips `containsSensitivePath`.
//   2. Nothing here throws at the caller: `fileIssue` resolves to a discriminated
//      result for every HTTP status we care about, and network failures carry
//      status 0 (the draft link still works offline).
//
// `fetch` is assumed to exist globally (Node 20+) but is injectable so the tests
// never touch the network.

import { GENERATOR, ISSUE_CATEGORIES, ISSUE_LABEL_HINT } from '../contract.js'
import { scrubText, containsSensitivePath, containsLocalPath } from './redact.js'

export { scrubText, containsSensitivePath, containsLocalPath, scrubDiagnostic, scrubDeep } from './redact.js'

const GITHUB_HOSTS = new Set(['github.com', 'www.github.com'])
const ALLOWED_URL_PROTOCOLS = new Set([
  'http:',
  'https:',
  'git:',
  'ssh:',
  'git+https:',
  'git+http:',
  'git+ssh:',
])
const API_BASE = 'https://api.github.com'
const USER_AGENT = 'dsh-junpeng-jia'
const DEFAULT_TIMEOUT_MS = 10_000

// Conservative owner/repo grammar. The same rules gate every repository that is
// parsed, resolved, drafted against, or sent to the API, so no user-controlled
// string can smuggle `../`, a query, or an extra path segment into a URL.
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38})$/
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// ── repository parsing ───────────────────────────────────────────────────────

/**
 * Extract `owner/repo` from any of the URL forms GitHub's docs produce.
 * Pure; returns null for anything that is not a github.com repository URL.
 *
 * Accepted: `https://github.com/o/r(.git)`, scheme-less `github.com/o/r`,
 * scp-like `git@github.com:o/r.git`, bare `o/r`, and npm's `github:o/r`.
 *
 * @param {unknown} value
 * @returns {{ owner: string, repo: string, url: string }|null}
 */
export function parseGithubRepo(value) {
  if (value === null || value === undefined) return null
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return null

  // npm shorthand: github:owner/repo(#ref) — not a URL, handle before URL().
  const shorthand = /^github:(.*)$/i.exec(text)
  if (shorthand) {
    const rest = shorthand[1].replace(/^\/+/, '').split(/[?#]/)[0]
    const parts = rest.split('/').filter(Boolean)
    if (parts.length < 2) return null
    return normalise(parts[0], parts[1].replace(/\.git$/i, ''))
  }

  // scp-like shorthand: git@github.com:owner/repo.git (an optional #ref is ignored)
  const scp = /^(?:[A-Za-z0-9._-]+@)?([^/:\s]+):([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?(?:#.*)?$/.exec(text)
  if (scp && GITHUB_HOSTS.has(scp[1].toLowerCase())) {
    return normalise(scp[2], scp[3])
  }

  let parsed
  try {
    parsed = new URL(text)
  } catch {
    // Scheme-less host form, e.g. "github.com/owner/repo" (common in manifests).
    const hosted = /^(?:www\.)?github\.com\/([^?#\s]+)/i.exec(text)
    if (hosted) {
      const parts = hosted[1].split('/').filter(Boolean)
      if (parts.length < 2) return null
      return normalise(parts[0], parts[1].replace(/\.git$/i, ''))
    }
    // Not a URL: accept the bare "owner/repo" form the config uses.
    const bare = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(text)
    return bare ? normalise(bare[1], bare[2]) : null
  }
  if (!ALLOWED_URL_PROTOCOLS.has(parsed.protocol.toLowerCase())) return null
  if (!GITHUB_HOSTS.has(parsed.hostname.toLowerCase())) return null
  const parts = parsed.pathname.split('/').filter(Boolean)
  if (parts.length < 2) return null
  return normalise(parts[0], parts[1].replace(/\.git$/i, ''))
}

function normalise(owner, repo) {
  const cleanOwner = String(owner ?? '').trim()
  const cleanRepo = String(repo ?? '').trim().replace(/\.git$/i, '')
  if (!cleanOwner || !cleanRepo) return null
  if (!OWNER_RE.test(cleanOwner)) return null
  if (!REPO_RE.test(cleanRepo)) return null
  if (cleanRepo === '.' || cleanRepo === '..') return null
  return { owner: cleanOwner, repo: cleanRepo, url: `https://github.com/${cleanOwner}/${cleanRepo}` }
}

/** True for an owner segment that is safe to interpolate into a GitHub URL. */
function isValidOwner(owner) {
  return typeof owner === 'string' && OWNER_RE.test(owner)
}

/** True for a repository segment that is safe to interpolate into a GitHub URL. */
function isValidRepo(repo) {
  return typeof repo === 'string' && REPO_RE.test(repo) && repo !== '.' && repo !== '..'
}

function urlOf(value) {
  if (typeof value === 'string') return value.trim()
  if (value && typeof value === 'object' && typeof value.url === 'string') return value.url.trim()
  return ''
}

/**
 * Resolve the public repository from a package manifest.
 * Order: repository.url, repository (string), bugs.url, homepage.
 *
 * @param {object|string|null|undefined} manifest parsed package.json
 * @returns {{ owner: string, repo: string, url: string }|null}
 */
export function resolveRepo(manifest) {
  if (!manifest || typeof manifest !== 'object') return null
  const candidates = [
    urlOf(manifest.repository),
    typeof manifest.repository === 'string' ? manifest.repository : '',
    urlOf(manifest.bugs),
    typeof manifest.bugs === 'string' ? manifest.bugs : '',
    typeof manifest.homepage === 'string' ? manifest.homepage : '',
  ]
  for (const candidate of candidates) {
    const parsed = parseGithubRepo(candidate)
    if (parsed) return parsed
  }
  return null
}

/**
 * Resolve a GitHub repository from the spec a plugin was installed from.
 *
 * Handles `github:owner/repo`, `git+https://github.com/owner/repo.git#ref`,
 * `git+ssh://git@github.com/owner/repo.git`, `https://github.com/owner/repo`,
 * `github.com/owner/repo`, scp-like `git@github.com:owner/repo.git`, and bare
 * `owner/repo`. Anything else (local directories, tarballs, other forges, npm
 * aliases) returns null.
 *
 * @param {unknown} spec
 * @returns {{ owner: string, repo: string, url: string }|null}
 */
export function resolveRepoFromSource(spec) {
  if (typeof spec !== 'string') return null
  const text = spec.trim().replace(/[?#].*$/, '')
  if (!text) return null
  // `github:o/r` may carry a leading `//` in some manifests.
  const parsed = parseGithubRepo(text.replace(/^github:\/\/+/i, 'github:'))
  if (!parsed) return null
  return { owner: parsed.owner, repo: parsed.repo, url: parsed.url }
}

/**
 * Resolve the repository for one package.
 *
 * Priority: explicit user override > manifest (repository/bugs/homepage) >
 * the spec the plugin was installed from. An override that is not a valid
 * GitHub repository is ignored (falls through) rather than blocking the
 * manifest/source fallbacks.
 *
 * @param {string} packageName
 * @param {object|string|null|undefined} manifest
 * @param {Record<string,string>} [repoOverrides] `{ 'dsh-x': 'owner/repo' }`
 * @param {string|{source?:string,spec?:string}|null} [source] install source
 * @returns {{ owner: string, repo: string, url: string, via: 'override'|'manifest'|'source' }|null}
 */
export function resolveRepoFor(packageName, manifest, repoOverrides = {}, source = undefined) {
  const overrides = isPlainObject(repoOverrides) ? repoOverrides : {}
  const override = typeof packageName === 'string' ? overrides[packageName] : undefined
  if (typeof override === 'string' && override.trim()) {
    const parsed = parseGithubRepo(override)
    if (parsed) return { ...parsed, via: 'override' }
  }
  const fromManifest = resolveRepo(manifest)
  if (fromManifest) return { ...fromManifest, via: 'manifest' }
  const sourceSpec = typeof source === 'string'
    ? source
    : (isPlainObject(source)
        ? (typeof source.source === 'string'
            ? source.source
            : (typeof source.spec === 'string'
                ? source.spec
                : (typeof source.url === 'string' ? source.url : '')))
        : '')
  const fromSource = resolveRepoFromSource(sourceSpec)
  if (fromSource) return { ...fromSource, via: 'source' }
  return null
}

/** Short display label (`owner/repo`) for a resolved repository. */
export function repoLabel(repo) {
  if (typeof repo === 'string') {
    const parsed = parseGithubRepo(repo)
    return parsed ? `${parsed.owner}/${parsed.repo}` : repo.trim()
  }
  if (isPlainObject(repo) && typeof repo.owner === 'string' && typeof repo.repo === 'string') {
    return `${repo.owner}/${repo.repo}`
  }
  return ''
}

// ── issue construction ───────────────────────────────────────────────────────

function asVersion(value) {
  return typeof value === 'string' ? scrubText(value.trim()) : ''
}

/** Markdown table cell: single line, pipes escaped. Always scrubbed. */
function cell(value) {
  return scrubText(value === null || value === undefined ? '' : value)
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .trim()
}

/** Table cell rendered as inline code; backticks cannot nest in code spans. */
function codeCell(value) {
  return cell(value).replace(/`/g, "'")
}

function findingRow(finding) {
  const code = cell(finding.code || 'unknown').replace(/`/g, "'")
  const severity = finding.severity === 'warn' ? 'warn' : 'fail'
  const message = cell(finding.message || '')
  const expected = cell(finding.expected === undefined || finding.expected === null ? '' : finding.expected)
  const actual = cell(finding.actual === undefined || finding.actual === null ? '' : finding.actual)
  return `| \`${code}\` | ${severity} | ${message || '—'} | ${expected || '—'} | ${actual || '—'} |`
}

function domainOfCode(code) {
  const text = String(code || '')
  if (text.startsWith('manifest.')) return 'manifest'
  if (text.startsWith('symbols.')) return 'runtime-api'
  if (text.startsWith('activation.')) return 'activation'
  if (text.startsWith('dsh.')) return 'version-admission'
  if (text.startsWith('repo.')) return 'advisory'
  return 'advisory'
}

function sidesOfFinding(item) {
  if (item.side === 'A' || item.side === 'B') return [item.side]
  if (Array.isArray(item.sides)) {
    return item.sides.filter((side) => side === 'A' || side === 'B')
  }
  const code = String(item.code || '')
  if (code.startsWith('dsh.') || code.startsWith('activation.')) return ['B']
  if (code.startsWith('manifest.') || code.startsWith('symbols.')) return ['A']
  return []
}

/**
 * Build cause rows when a Report predates the `causes[]` field: group failed
 * findings by `causeId`, falling back to the finding code.
 */
function synthesiseCauses(findings) {
  const failed = findings.filter((item) => item.severity === 'fail')
  const relevant = failed.length ? failed : findings.filter((item) => item.severity === 'warn')
  const groups = new Map()
  for (const finding of relevant) {
    const key = String(finding.causeId || finding.code || 'unknown').trim()
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        domain: typeof finding.domain === 'string' && finding.domain ? finding.domain : domainOfCode(finding.code),
        severity: finding.severity === 'warn' ? 'warn' : 'fail',
        title: '',
        sideA: false,
        sideB: false,
        sides: new Set(),
        corroborated: false,
        findingCodes: [],
        messages: [],
      })
    }
    const group = groups.get(key)
    for (const side of sidesOfFinding(finding)) {
      group.sides.add(side)
      if (side === 'A') group.sideA = true
      if (side === 'B') group.sideB = true
    }
    const code = String(finding.code || '').trim()
    if (code && !group.findingCodes.includes(code)) group.findingCodes.push(code)
    const message = String(finding.message || '').trim()
    if (message && !group.messages.includes(message)) group.messages.push(message)
  }
  const out = []
  for (const group of groups.values()) {
    out.push({
      key: group.key,
      domain: group.domain,
      severity: group.severity,
      title: group.messages[0] || group.findingCodes.join(', '),
      sideA: group.sideA,
      sideB: group.sideB,
      corroborated: group.sideA && group.sideB,
      findingCodes: group.findingCodes,
      evidence: [],
      summary: group.messages.join('; '),
    })
  }
  return out
}

function sidesTextOf(cause) {
  const sides = []
  if (cause.sideA === true) sides.push('A')
  if (cause.sideB === true) sides.push('B')
  if (sides.length === 0 && typeof cause.sides === 'string' && cause.sides.trim()) return cause.sides.trim()
  if (sides.length === 0 && Array.isArray(cause.sides)) {
    for (const side of cause.sides) {
      if (side === 'A' || side === 'B') sides.push(side)
    }
  }
  return sides.length ? sides.join(' + ') : '—'
}

function summaryTextOf(cause) {
  if (typeof cause.title === 'string' && cause.title.trim()) return cause.title
  if (typeof cause.summary === 'string' && cause.summary.trim()) return cause.summary
  if (Array.isArray(cause.evidence) && cause.evidence.length) {
    for (const item of cause.evidence) {
      if (isPlainObject(item) && typeof item.message === 'string' && item.message.trim()) return item.message
    }
  }
  if (Array.isArray(cause.findingCodes) && cause.findingCodes.length) return cause.findingCodes.join(', ')
  return '—'
}

function rootCauseRow(cause) {
  const key = cause.key || cause.id || 'unknown'
  const domain = cause.domain || 'unknown'
  const sides = sidesTextOf(cause)
  const corroborated = cause.corroborated === true ? 'yes' : 'no'
  const summary = summaryTextOf(cause)
  return `| \`${codeCell(key)}\` | ${cell(domain)} | ${cell(sides)} | ${corroborated} | ${cell(summary)} |`
}

/**
 * Collect the de-duplicated evidence rows for `## Failed checks`.
 * With `causes[]` present only the evidence attached to the selected causes is
 * listed (so five findings corroborating one root cause collapse into at most
 * one row per distinct evidence item). Without causes, failed findings are
 * grouped by identity and de-duplicated.
 */
function collectEvidence(causes, failCauses, warnCauses, findings) {
  const raw = []
  if (causes.length) {
    const selected = failCauses.length ? failCauses : (warnCauses.length ? warnCauses : causes)
    for (const cause of selected) {
      const severity = cause.severity === 'warn' ? 'warn' : 'fail'
      const evidence = Array.isArray(cause.evidence) ? cause.evidence.filter(isPlainObject) : []
      let added = 0
      for (const item of evidence) {
        raw.push({
          side: item.side === 'A' || item.side === 'B' ? item.side : null,
          code: String(item.code || '').trim() || String((cause.findingCodes && cause.findingCodes[0]) || cause.key || 'unknown'),
          message: item.message ?? '',
          expected: item.expected ?? '',
          actual: item.actual ?? '',
          severity,
        })
        added += 1
      }
      if (added > 0) continue
      // Causes without inline evidence: recover rows from matching findings.
      const codes = Array.isArray(cause.findingCodes) ? cause.findingCodes.map(String) : []
      const key = String(cause.key || cause.id || '')
      const matched = findings.filter((finding) => {
        if (finding.severity !== 'fail' && finding.severity !== 'warn') return false
        if (severity === 'fail' && finding.severity !== 'fail') return false
        return codes.includes(String(finding.code || '')) || (key && String(finding.causeId || '') === key)
      })
      for (const finding of matched) {
        raw.push({
          side: finding.side === 'A' || finding.side === 'B' ? finding.side : null,
          code: String(finding.code || 'unknown'),
          message: finding.message ?? '',
          expected: finding.expected ?? '',
          actual: finding.actual ?? '',
          severity,
        })
      }
      if (matched.length === 0) {
        raw.push({
          side: null,
          code: codes[0] || String(cause.key || cause.id || 'unknown'),
          message: summaryTextOf(cause),
          expected: '',
          actual: '',
          severity,
        })
      }
    }
  } else {
    const failed = findings.filter((finding) => finding.severity === 'fail')
    const selected = failed.length ? failed : findings.filter((finding) => finding.severity === 'warn')
    for (const finding of selected) {
      raw.push({
        side: finding.side === 'A' || finding.side === 'B' ? finding.side : null,
        code: String(finding.code || 'unknown'),
        message: finding.message ?? '',
        expected: finding.expected ?? '',
        actual: finding.actual ?? '',
        severity: finding.severity === 'warn' ? 'warn' : 'fail',
      })
    }
  }

  const seen = new Set()
  const unique = []
  for (const item of raw) {
    const key = [item.code, item.message, item.expected, item.actual]
      .map((part) => String(part ?? '').replace(/\s+/g, ' ').trim())
      .join('\u0001')
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(item)
  }
  return unique
}

function suggestedFix({ codes, causeKeys, runtimeVersion }) {
  const tips = []
  const push = (tip) => {
    if (!tips.includes(tip)) tips.push(tip)
  }
  const hasCode = (...wanted) => wanted.some((code) => codes.has(code))
  const hasCodePrefix = (...prefixes) => [...codes].some((code) => prefixes.some((prefix) => code.startsWith(prefix)))
  const hasKey = (...prefixes) => [...causeKeys].some((key) => prefixes.some((prefix) => key.startsWith(prefix)))

  if (hasCode('manifest.engines-unsatisfied', 'manifest.engines-missing', 'dsh.denied') || hasKey('engines.dsh:')) {
    push(`- Update \`engines.dsh\` to the range you actually support, e.g. \`>=${runtimeVersion} <next-minor\`, or widen it to accept the current line. When \`engines.dsh\` is present it alone decides admission, so it must be accurate.`)
  }
  if (hasCode('manifest.peer-unsatisfied', 'manifest.peer-missing', 'manifest.peer-invalid') || hasKey('peer:')) {
    push('- Align the `@deepseek-ai/*` peer dependency ranges with the versions the Harness ships, and declare peers you import directly.')
  }
  if (hasCode('symbols.inject-missing', 'symbols.inject-unknown') || hasKey('runtime-api:service:')) {
    push('- Every service listed in `export const inject = [...]` must be provided by the running composition; add a declared dependency or make the lookup optional via `ctx.get(name)`.')
  } else if (hasKey('runtime-api:') || hasCodePrefix('symbols.')) {
    push('- A runtime API the plugin relies on is missing or has changed in this Harness line; update the call to the current API or feature-detect it before use.')
  }
  if (hasCodePrefix('manifest.bundle', 'manifest.malformed', 'manifest.unreadable', 'manifest.entry', 'manifest.client-platform') || hasKey('packaging:manifest')) {
    push('- The package manifest does not describe a loadable bundle. Check `package.json` (bundle patch, platform, client entry points) against the current plugin packaging contract.')
  }
  if (hasKey('packaging:bundle-patch')) {
    push('- The bundle patch (`dsh.bundle.patch` / `cordis.patch.yml`) could not be applied. Verify the file is published with the package and the row it references exists.')
  }
  if (hasCode('manifest.client-inject-missing')) {
    push('- `dsh.client.inject` names a browser module that is not part of the composed web graph; add it to the profile or drop the entry.')
  }
  if (hasCode('manifest.client-external-invalid', 'manifest.client-export-missing', 'symbols.client-external-missing')) {
    push('- The client half does not match what the composed web graph provides. Check the client entry export and the shared modules it imports.')
  }
  if (hasCodePrefix('activation.') || hasKey('activation:')) {
    push('- The plugin row failed to activate. Check the Loader diagnostic for that entry (a throw during `apply()` is the usual cause).')
  }
  if (hasCode('dsh.exempted')) {
    push('- The plugin currently loads only through a version exemption. Publish a release whose declared ranges admit the running Harness line.')
  }
  if (hasCode('probe.timeout')) {
    push('- The inspection ran out of time before every probe completed; re-run it on an idle profile before treating the missing evidence as a failure.')
  }
  if (tips.length === 0) {
    push('- Republish with requirement ranges that match the current Harness release line, then re-run the inspection.')
  }
  return tips.join('\n')
}

function runtimePlatform() {
  try {
    return `${process.platform}-${process.arch}`
  } catch {
    return 'unknown'
  }
}

function runtimeNodeVersion() {
  try {
    return typeof process.version === 'string' ? process.version : ''
  } catch {
    return ''
  }
}

/**
 * Build the issue title and body from a Report.
 *
 * The body is formal and machine-friendly: provenance (root causes with sides
 * and corroboration), the environment, de-duplicated failing evidence, DSH's
 * admission verdict, declared requirements, reproduction steps and a suggested
 * fix keyed by finding codes and cause keys. Every dynamic field is scrubbed;
 * the returned title and body are scrubbed again as a whole.
 *
 * @param {object} report a Report from host/inspect.js
 * @param {{ dshVersion?: string, nodeVersion?: string, platform?: string }} [options]
 * @returns {{ title: string, body: string }}
 */
function issueCategoryOfReport(source) {
  if (typeof source.issueCategory === 'string' && ISSUE_CATEGORIES.includes(source.issueCategory)) return source.issueCategory
  if (Array.isArray(source.issueCategories) && source.issueCategories.length > 0) {
    const first = source.issueCategories[0]
    if (first && ISSUE_CATEGORIES.includes(first.id)) return first.id
  }
  const failCauses = (Array.isArray(source.causes) ? source.causes : []).filter((cause) => isPlainObject(cause) && cause.severity === 'fail')
  const domains = new Set(failCauses.map((cause) => cause.domain))
  if (domains.has('version-admission')) return 'admission-incompatible'
  if (domains.has('activation')) return 'runtime-failure'
  if (domains.has('runtime-api')) return 'api-defect'
  if (domains.has('packaging') || domains.has('manifest')) return 'packaging-defect'
  return 'admission-incompatible'
}

export function buildIssue(report, options = {}) {
  const source = isPlainObject(report) ? report : {}
  const opts = isPlainObject(options) ? options : {}
  const name = scrubText(source.name || 'unknown-plugin')
  const version = asVersion(source.version) || 'unknown'
  const runtimeVersion = asVersion(opts.dshVersion || source.runtimeVersion) || 'unknown'
  const runtimeSource = scrubText(source.runtimeSource || 'unknown')
  const platform = scrubText(opts.platform || runtimePlatform())
  const nodeVersion = asVersion(opts.nodeVersion || runtimeNodeVersion()) || 'unknown'
  const repo = typeof source.repo === 'string' ? scrubText(source.repo) : ''
  const issueCategory = issueCategoryOfReport(source)
  const categoryRecord = (Array.isArray(source.issueCategories) ? source.issueCategories : [])
    .find((category) => isPlainObject(category) && category.id === issueCategory)
  const policyConfirmed = categoryRecord ? categoryRecord.policyConfirmed === true : undefined
  const allCategories = (Array.isArray(source.issueCategories) ? source.issueCategories : [])
    .map((category) => category && category.id)
    .filter((id) => ISSUE_CATEGORIES.includes(id))

  const findings = (Array.isArray(source.findings) ? source.findings : []).filter(isPlainObject)
  const failedFindings = findings.filter((item) => item.severity === 'fail')
  const warnedFindings = findings.filter((item) => item.severity === 'warn')

  const causes = (Array.isArray(source.causes) ? source.causes : []).filter(isPlainObject)
  const failCauses = causes.filter((cause) => cause.severity === 'fail')
  const warnCauses = causes.filter((cause) => cause.severity === 'warn')
  const rootCauses = failCauses.length ? failCauses : (causes.length ? causes : synthesiseCauses(findings))
  const evidence = collectEvidence(causes, failCauses, warnCauses, findings)

  const factorA = isPlainObject(source.factorA) ? source.factorA : { status: 'unknown', reasons: [] }
  const factorB = isPlainObject(source.factorB) ? source.factorB : { status: 'unknown', reasons: [] }
  const reasons = (side) => (Array.isArray(side.reasons) ? side.reasons : [])
    .map((item) => scrubText(typeof item === 'string' ? item : (item && item.message ? item.message : '')))
    .filter(Boolean)

  const title = scrubText(issueCategory === 'runtime-failure'
    ? `[runtime] ${name}@${version} failed to activate on DeepSeek Harness ${runtimeVersion}`
    : issueCategory === 'packaging-defect'
      ? `[packaging] ${name}@${version} has an invalid bundle/client contract on DeepSeek Harness ${runtimeVersion}`
      : issueCategory === 'api-defect'
        ? `[api] ${name}@${version} declares unavailable runtime APIs on DeepSeek Harness ${runtimeVersion}`
        : `[compat] ${name}@${version} fails on DeepSeek Harness ${runtimeVersion}`)

  const lines = []
  lines.push('## Summary')
  lines.push('')
  if (issueCategory === 'runtime-failure') {
    lines.push(`\`${name.replace(/`/g, "'")}@${version.replace(/`/g, "'")}\` was installed on DeepSeek Harness \`${runtimeVersion}\`, but DSH observed a **runtime activation failure**.`)
  } else if (issueCategory === 'packaging-defect') {
    lines.push(`\`${name.replace(/`/g, "'")}@${version.replace(/`/g, "'")}\` declares an invalid **bundle/client packaging contract** for DeepSeek Harness \`${runtimeVersion}\`. Static evidence only — eligible for a manual draft, not automatic filing.`)
  } else if (issueCategory === 'api-defect') {
    lines.push(`\`${name.replace(/`/g, "'")}@${version.replace(/`/g, "'")}\` declares **runtime APIs the running composition does not provide** on DeepSeek Harness \`${runtimeVersion}\`. Static evidence only — eligible for a manual draft, not automatic filing.`)
  } else {
    const qualifier = policyConfirmed === true ? ' and DSH refused its admission' : ''
    lines.push(`\`${name.replace(/`/g, "'")}@${version.replace(/`/g, "'")}\` is reported as **${scrubText(source.grade || 'unknown')}** against DeepSeek Harness \`${runtimeVersion}\`: the declared requirements do not admit this version${qualifier}.`)
  }
  if (failCauses.length) {
    const matchedCount = failCauses.filter((cause) => cause.corroborated === true).length
    lines.push('')
    lines.push(issueCategory === 'admission-incompatible'
      ? `${failCauses.length} failing root cause(s); ${matchedCount} matched on both the declaration and DSH's policy refusal (same rule, not independent runtime evidence).`
      : `${failCauses.length} failing root cause(s) in this category.`)
  } else if (failedFindings.length) {
    lines.push('')
    lines.push(`${failedFindings.length} requirement check(s) failed${warnedFindings.length ? `, plus ${warnedFindings.length} warning(s)` : ''}.`)
  }
  if (allCategories.length > 1) {
    lines.push('')
    lines.push(`Issue categories: ${allCategories.map((id) => `\`${id}\``).join(', ')}.`)
  }
  lines.push('')

  lines.push('## Root causes')
  lines.push('')
  if (rootCauses.length === 0) {
    lines.push('_No root cause was recorded; see the failed checks below._')
  } else {
    lines.push('| Key | Domain | Sides | Corroborated | Summary |')
    lines.push('| --- | --- | --- | --- | --- |')
    const shown = rootCauses.slice(0, 30)
    for (const cause of shown) lines.push(rootCauseRow(cause))
    if (rootCauses.length > shown.length) {
      lines.push('')
      lines.push(`_${rootCauses.length - shown.length} further cause(s) omitted from this table._`)
    }
  }
  lines.push('')

  lines.push('## Environment')
  lines.push('')
  lines.push('| Item | Value |')
  lines.push('| --- | --- |')
  lines.push(`| DeepSeek Harness | \`${cell(runtimeVersion)}\` (resolved via \`${cell(runtimeSource)}\`) |`)
  lines.push(`| Node.js | \`${cell(nodeVersion)}\` |`)
  lines.push(`| Platform | \`${cell(platform)}\` |`)
  lines.push(`| Plugin | \`${cell(`${name}@${version}`)}\` |`)
  if (repo) lines.push(`| Plugin repository | \`${cell(repo)}\` |`)
  lines.push('')

  lines.push('## Failed checks')
  lines.push('')
  if (evidence.length === 0) {
    lines.push('_No failed finding was recorded; see the verdict below._')
  } else {
    lines.push('| Code | Severity | Detail | Expected | Actual |')
    lines.push('| --- | --- | --- | --- | --- |')
    const shown = evidence.slice(0, 80)
    for (const item of shown) lines.push(findingRow(item))
    if (evidence.length > shown.length) {
      lines.push('')
      lines.push(`_${evidence.length - shown.length} further evidence row(s) omitted._`)
    }
  }
  lines.push('')

  lines.push('## DeepSeek Harness admission verdict')
  lines.push('')
  lines.push(`- Plugin side (manifest + resolution + symbols): **${scrubText(factorA.status || 'unknown')}**${reasons(factorA).length ? ` — ${reasons(factorA).join('; ')}` : ''}`)
  lines.push(`- Runtime side (version admission + loader state): **${scrubText(factorB.status || 'unknown')}**${reasons(factorB).length ? ` — ${reasons(factorB).join('; ')}` : ''}`)
  lines.push('')

  const requirements = isPlainObject(source.requirements) ? source.requirements : null
  if (requirements && Object.keys(requirements).length) {
    lines.push('## Declared requirements')
    lines.push('')
    lines.push('| Requirement | Range |')
    lines.push('| --- | --- |')
    for (const [key, value] of Object.entries(requirements)) {
      lines.push(`| \`${codeCell(key)}\` | \`${codeCell(String(value))}\` |`)
    }
    lines.push('')
  }

  lines.push('## Steps to reproduce')
  lines.push('')
  lines.push('1. Install DeepSeek Harness Desktop at the version above.')
  lines.push(`2. Install \`${name.replace(/`/g, "'")}@${version.replace(/`/g, "'")}\` into a profile (\`dsh plugin install\` / Plugins page).`)
  if (issueCategory === 'runtime-failure') {
    lines.push('3. Enable the plugin and let DSH compose the profile; observe the failed Loader row or plugin-manager error.')
    lines.push('4. Open Plugins → Compatibility and compare the runtime failure evidence above.')
  } else if (issueCategory === 'packaging-defect' || issueCategory === 'api-defect') {
    lines.push('3. Inspect the package manifest and entry module on the DSH version above.')
    lines.push('4. Open Plugins → Compatibility and compare the static evidence above.')
  } else {
    lines.push('3. Enable the plugin and load the Plugins page.')
    lines.push('4. Run the compatibility inspection and compare against the tables above.')
  }
  lines.push('')

  const codes = new Set()
  for (const item of evidence) if (item.code) codes.add(String(item.code))
  for (const cause of rootCauses) {
    if (Array.isArray(cause.findingCodes)) for (const code of cause.findingCodes) if (code) codes.add(String(code))
  }
  for (const finding of failedFindings) if (finding.code) codes.add(String(finding.code))
  const causeKeys = new Set()
  for (const cause of rootCauses) {
    const key = String(cause.key || cause.id || '').trim()
    if (key) causeKeys.add(key)
  }

  lines.push('## Suggested fix')
  lines.push('')
  lines.push(suggestedFix({ codes, causeKeys, runtimeVersion }))
  lines.push('')

  lines.push('## Notes')
  lines.push('')
  lines.push(`- Generated by ${GENERATOR}; the environment table was read from the running Harness process.`)
  lines.push('- No local filesystem paths, user names, credentials, or session content are included in this report.')
  lines.push(`- Suggested label: \`${ISSUE_LABEL_HINT}\`.`)
  lines.push('')

  return { title, body: scrubText(lines.join('\n')) }
}

/**
 * Pre-filled "new issue" URL for the draft flow.
 *
 * Uses encodeURIComponent semantics for both query values, per the contract.
 *
 * Returns `null` when there is no addressable repository: `owner` or `repo`
 * empty, missing, not a string, or not a simple GitHub owner/repo segment.
 *
 * @param {string} owner
 * @param {string} repo
 * @param {{ title?: string, body?: string }} issue
 * @returns {string|null}
 */
export const MAX_DRAFT_URL_LENGTH = 6000
const DRAFT_URL_TRUNCATION_NOTE = '\n\n---\n_Draft link shortened to fit URL length limits. Copy the full report from dsh-junpeng-jia and paste it before submitting._'

/**
 * Build a URL-safe draft and report whether the body had to be shortened.
 * GitHub/browser request lines commonly cap around 8 KB; this keeps a
 * conservative 6000-character budget so the prefilled link remains usable.
 *
 * @param {string} owner
 * @param {string} repo
 * @param {{ title?: string, body?: string }} issue
 * @returns {{ url: string|null, truncated: boolean, fullBodyLength: number, includedBodyLength: number }}
 */
export function draftUrlInfo(owner, repo, issue) {
  const invalid = { url: null, truncated: false, fullBodyLength: 0, includedBodyLength: 0 }
  const cleanOwner = typeof owner === 'string' ? owner.trim() : ''
  const cleanRepo = typeof repo === 'string' ? repo.trim() : ''
  if (!isValidOwner(cleanOwner) || !isValidRepo(cleanRepo)) return invalid
  const base = `https://github.com/${encodeURIComponent(cleanOwner)}/${encodeURIComponent(cleanRepo)}/issues/new`
  const title = encodeURIComponent(String(issue && issue.title ? issue.title : ''))
  const rawBody = String(issue && issue.body ? issue.body : '')
  const fullBody = encodeURIComponent(rawBody)
  const prefix = `${base}?title=${title}&body=`
  const fullUrl = `${prefix}${fullBody}`
  if (fullUrl.length <= MAX_DRAFT_URL_LENGTH) {
    return { url: fullUrl, truncated: false, fullBodyLength: rawBody.length, includedBodyLength: rawBody.length }
  }

  // Largest prefix of the raw body whose encoded URL still fits, then prefer a
  // clean line boundary when possible. Never slice a percent escape because the
  // prefix is re-encoded as a whole.
  const chars = Array.from(rawBody)
  const make = (count) => `${prefix}${encodeURIComponent(chars.slice(0, count).join('') + DRAFT_URL_TRUNCATION_NOTE)}`
  let low = 0
  let high = chars.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (make(mid).length <= MAX_DRAFT_URL_LENGTH) low = mid
    else high = mid - 1
  }
  let count = low
  if (count > 0) {
    const candidate = chars.slice(0, count).join('')
    const newline = candidate.lastIndexOf('\n')
    if (newline > Math.floor(count * 0.75)) count = Array.from(candidate.slice(0, newline)).length
  }
  const included = chars.slice(0, count).join('')
  const url = `${prefix}${encodeURIComponent(included + DRAFT_URL_TRUNCATION_NOTE)}`
  if (url.length > MAX_DRAFT_URL_LENGTH) {
    // Pathologically long title: fall back to a title-only draft.
    const titleOnly = `${base}?title=${title}`
    return titleOnly.length <= MAX_DRAFT_URL_LENGTH
      ? { url: titleOnly, truncated: true, fullBodyLength: rawBody.length, includedBodyLength: 0 }
      : invalid
  }
  return { url, truncated: true, fullBodyLength: rawBody.length, includedBodyLength: included.length }
}

/**
 * Backwards-compatible string form of {@link draftUrlInfo}.
 * @param {string} owner
 * @param {string} repo
 * @param {{ title?: string, body?: string }} issue
 * @returns {string|null}
 */
export function draftUrl(owner, repo, issue) {
  return draftUrlInfo(owner, repo, issue).url
}

// ── filing ───────────────────────────────────────────────────────────────────

/** HTTP status -> machine outcome + human message. */
export const FILING_OUTCOMES = {
  201: ['created', 'Issue created.'],
  401: ['unauthorized', 'GitHub rejected the token (401). Re-enter the token; it may be expired or revoked.'],
  403: ['forbidden', 'GitHub refused the request (403). The token may lack `public_repo`/`repo` scope, or a rate limit applies.'],
  404: ['not-found', 'The repository was not found (404). Check the resolved owner/repo, or the token may not see it.'],
  410: ['gone', 'Issues are disabled for this repository (410 gone).'],
  422: ['invalid', 'GitHub rejected the issue payload (422): a required field is missing or a label/assignee does not exist.'],
  429: ['rate-limited', 'GitHub rate limit reached (429). Retry later; nothing was filed.'],
}

function payloadDetail(payload) {
  if (!payload || typeof payload !== 'object') return ''
  const message = payload.message
  if (typeof message !== 'string' || !message.trim()) return ''
  return scrubText(message).replace(/\s+/g, ' ').slice(0, 200)
}

function resultForStatus(status, payload) {
  const known = FILING_OUTCOMES[status]
  if (known) {
    const [outcome, base] = known
    if (outcome === 'created') {
      // 2xx without a JSON body: the issue may exist, but we have no number/url.
      return { ok: true, outcome, status, number: null, url: null, message: base }
    }
    const detail = payloadDetail(payload)
    return { ok: false, outcome, status, message: `${base}${detail ? ` (${detail})` : ''}` }
  }
  const detail = payloadDetail(payload)
  return { ok: false, outcome: 'error', status, message: `GitHub returned HTTP ${status}${detail ? `: ${detail}` : ''}` }
}

/**
 * POST the issue through api.github.com.
 *
 * Never rejects. The status mapping is intentionally explicit: the UI shows a
 * different sentence for auth failure vs. missing permission vs. disabled issues,
 * because those need different user actions.
 *
 * Fail-closed rules (no request is made):
 *   - owner/repo must be simple GitHub segments (`owner`, `repo`);
 *   - a title or body that still trips `containsSensitivePath` -> outcome `unsafe`;
 *   - missing issue / token -> `invalid` / `unauthorized`.
 *
 * Outcomes: `created` (201), `unauthorized` (401), `forbidden` (403),
 * `not-found` (404), `gone` (410), `invalid` (422 / validation), `rate-limited`
 * (429), `unsafe` (privacy guard), `timeout` (client-side timeout),
 * `error` (network failure or any other HTTP status, including 5xx).
 *
 * @param {{
 *   owner: string,
 *   repo: string,
 *   issue: { title: string, body: string },
 *   token: string,
 *   fetch?: typeof fetch,
 *   timeoutMs?: number,
 *   userAgent?: string,
 *   labels?: string[],
 * }} opts
 * @returns {Promise<
 *   { ok: true, outcome: 'created', number: number|null, url: string|null, message: string, status: number }
 *   | { ok: false, outcome: string, status: number, message: string }
 * >}
 */
export async function fileIssue(opts) {
  const options = isPlainObject(opts) ? opts : {}
  const owner = typeof options.owner === 'string' ? options.owner.trim() : ''
  const repo = typeof options.repo === 'string' ? options.repo.trim() : ''
  const token = typeof options.token === 'string' ? options.token.trim() : ''
  const issue = isPlainObject(options.issue) ? options.issue : null

  if (!owner || !repo) {
    return { ok: false, outcome: 'invalid', status: 0, message: 'No GitHub repository is known for this plugin.' }
  }
  if (!isValidOwner(owner) || !isValidRepo(repo)) {
    return { ok: false, outcome: 'invalid', status: 0, message: 'The GitHub repository must be a simple owner/repo pair; refusing to build an API URL from it.' }
  }
  if (!issue || typeof issue.title !== 'string' || !issue.title.trim()) {
    return { ok: false, outcome: 'invalid', status: 0, message: 'The issue draft is empty.' }
  }

  const rawBody = typeof issue.body === 'string' ? issue.body : ''
  const payloadTitle = scrubText(issue.title)
  const payloadBody = rawBody
  // Fail closed on the raw text *and* on the title we would actually send: if
  // anything still looks like a local path, file: URL, ~ path or URL userinfo,
  // do not transmit. A draft link remains available to the user.
  const sensitive = !payloadTitle
    || containsSensitivePath(issue.title)
    || containsSensitivePath(rawBody)
    || containsSensitivePath(payloadTitle)
    || containsSensitivePath(payloadBody)
  if (sensitive) {
    return {
      ok: false,
      outcome: 'unsafe',
      status: 0,
      message: 'Refusing to file the issue: the title or body still appears to contain a local path or credentials (privacy guard). Review the draft and remove it before filing.',
    }
  }

  if (!token) {
    return { ok: false, outcome: 'unauthorized', status: 0, message: 'No GitHub token is configured; use the draft flow instead.' }
  }

  const doFetch = typeof options.fetch === 'function' ? options.fetch : globalThis.fetch
  if (typeof doFetch !== 'function') {
    return { ok: false, outcome: 'error', status: 0, message: 'This runtime has no fetch implementation.' }
  }

  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS
  const controller = new AbortController()
  let timer = null
  // The timer both aborts the request signal and rejects a race, so even a
  // fetch implementation that ignores `signal` cannot hang the caller.
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      let reason
      try {
        reason = new DOMException('timeout', 'TimeoutError')
      } catch {
        reason = Object.assign(new Error('timeout'), { name: 'TimeoutError' })
      }
      controller.abort(reason)
      reject(reason)
    }, timeoutMs)
  })
  // Avoid an unhandled rejection if the request settles first and the timer is
  // cleared before firing (the race below already observes the promise).
  timeoutPromise.catch(() => {})

  const payload = { title: payloadTitle, body: payloadBody }
  if (Array.isArray(options.labels) && options.labels.length) {
    const labels = options.labels.map((label) => scrubText(label)).filter(Boolean)
    if (labels.length) payload.labels = labels
  }

  try {
    const request = Promise.resolve().then(() => doFetch(`${API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`, {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'user-agent': options.userAgent || USER_AGENT,
        'x-github-api-version': '2022-11-28',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
      redirect: 'error',
    }))
    const response = await Promise.race([request, timeoutPromise])
    const status = response && typeof response.status === 'number' ? response.status : 0
    let parsed = null
    try {
      if (response && typeof response.json === 'function') parsed = await response.json()
    } catch {
      parsed = null
    }
    if (status === 201) {
      const number = parsed && typeof parsed === 'object' && typeof parsed.number === 'number' ? parsed.number : null
      const url = parsed && typeof parsed === 'object' && typeof parsed.html_url === 'string' ? parsed.html_url : null
      return {
        ok: true,
        outcome: 'created',
        status,
        number,
        url,
        message: 'Issue created.',
      }
    }
    return resultForStatus(status, parsed)
  } catch (error) {
    const aborted = controller.signal.aborted
    const reason = aborted
      ? `timed out after ${timeoutMs} ms`
      : scrubText(error && error.message ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 200)
    return {
      ok: false,
      outcome: aborted ? 'timeout' : 'error',
      status: 0,
      message: `Could not reach GitHub (${reason}). The draft link still works offline.`,
    }
  } finally {
    clearTimeout(timer)
  }
}

export default {
  parseGithubRepo,
  resolveRepo,
  resolveRepoFromSource,
  resolveRepoFor,
  repoLabel,
  buildIssue,
  draftUrl,
  draftUrlInfo,
  MAX_DRAFT_URL_LENGTH,
  fileIssue,
  scrubText,
  containsLocalPath,
  containsSensitivePath,
  FILING_OUTCOMES,
}
