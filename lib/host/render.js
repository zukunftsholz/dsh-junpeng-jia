// Plain-text renderers for the `junpengjia` agent tool output.
//
// Pure functions over the same plain objects the Remote methods return, so the
// tool and the panel can never disagree about what was found. No service or
// protocol imports: testable with `node --test test/render.test.mjs`.
//
// Output never includes absolute local paths: every dynamic string passes
// through the canonical redactor before it is printed.

import { scrubText } from './redact.js'

const MAX_TEXT = 400

function text(value, max = MAX_TEXT) {
  if (value === null || value === undefined) return ''
  const clean = scrubText(typeof value === 'string' ? value : String(value))
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function list(value) {
  return Array.isArray(value) ? value : []
}

function objectOf(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function sideLine(label, side) {
  const info = objectOf(side)
  const status = text(info.status || 'unknown')
  const reasons = list(info.reasons).map((reason) => text(reason, 300)).filter(Boolean)
  const suffix = reasons.length ? ` — ${reasons.slice(0, 3).join('; ')}${reasons.length > 3 ? `; +${reasons.length - 3} more` : ''}` : ''
  return `${label}: ${status}${suffix}`
}

function renderCause(cause) {
  const c = objectOf(cause)
  const sides = []
  if (c.sideA === true) sides.push('A')
  if (c.sideB === true) sides.push('B')
  const sideText = sides.length ? sides.join('+') : 'none'
  const corroborated = c.corroborated === true ? ', corroborated' : ''
  const codes = list(c.findingCodes).map((code) => text(code, 80)).filter(Boolean)
  const key = text(c.key || c.id || 'cause', 160)
  const domain = text(c.domain || 'unknown', 60)
  const title = text(c.title || '', 300)
  const severity = text(c.severity || 'warn', 20)
  const lines = [`- [${severity}] ${key} (${domain}; sides ${sideText}${corroborated}): ${title || '(no summary)'}`]
  if (codes.length) lines.push(`  codes: ${codes.join(', ')}`)
  const evidence = list(c.evidence)
  for (const item of evidence.slice(0, 4)) {
    const e = objectOf(item)
    const side = text(e.side || '?', 8)
    const code = text(e.code || '', 80)
    const message = text(e.message || '', 260)
    const expected = e.expected !== undefined && e.expected !== null ? ` expected ${text(e.expected, 120)}` : ''
    const actual = e.actual !== undefined && e.actual !== null ? ` actual ${text(e.actual, 120)}` : ''
    lines.push(`  - [${side}] ${code}: ${message}${expected}${actual}`)
  }
  if (evidence.length > 4) lines.push(`  - +${evidence.length - 4} more evidence item(s)`)
  return lines
}

/**
 * Render one inspection Report.
 * @param {object|null|undefined} report
 * @returns {string}
 */
export function renderReport(report) {
  if (!report || typeof report !== 'object') return 'No report.'
  const grade = text(report.grade || 'unknown', 20)
  const verdict = typeof report.verdictReason === 'string' && report.verdictReason ? ` (${text(report.verdictReason, 60)})` : ''
  const lines = []
  lines.push(`${text(report.name || 'unknown-plugin', 160)}@${text(report.version || 'unknown', 80)} — ${grade.toUpperCase()}${verdict}`)
  const runtime = text(report.runtimeVersion || 'unknown', 80)
  const source = text(report.runtimeSource || 'unknown', 40)
  const repo = report.repo ? text(report.repo, 160) : 'none'
  const via = report.repoVia ? ` (via ${text(report.repoVia, 20)})` : ''
  lines.push(`DeepSeek Harness ${runtime} (${source}) · repo: ${repo}${via}`)
  lines.push(sideLine('Plugin side (Factor A)', report.factorA))
  lines.push(sideLine('Runtime side (Factor B)', report.factorB))
  const categories = list(report.issueCategories).map((category) => text(category && category.id ? category.id : category, 60)).filter(Boolean)
  if (categories.length) lines.push(`Issue categories: ${categories.join(', ')}`)

  const blockers = list(report.blockers).map((item) => text(item, 60)).filter(Boolean)
  if (blockers.length) lines.push(`Blockers: ${blockers.join(', ')}`)
  else if (report.eligible === true) lines.push('Blockers: none')

  const causes = list(report.causes).filter((cause) => cause && typeof cause === 'object')
  if (causes.length) {
    lines.push('', `Root causes (${causes.length}):`)
    for (const cause of causes) lines.push(...renderCause(cause))
  }

  const findings = list(report.findings).filter((item) => item && typeof item === 'object')
  const important = findings.filter((item) => item.severity !== 'info')
  lines.push('')
  if (important.length === 0) {
    lines.push('No failed or warning findings.')
  } else {
    lines.push(`Findings (${important.length}):`)
    const shown = important.slice(0, 40)
    for (const item of shown) {
      const severity = text(item.severity || 'warn', 12)
      const code = text(item.code || 'unknown', 80)
      const layer = text(item.layer || 'unknown', 40)
      const message = text(item.message || '', 400)
      const expected = item.expected !== undefined && item.expected !== null && item.expected !== '' ? ` expected ${text(item.expected, 140)}` : ''
      const actual = item.actual !== undefined && item.actual !== null && item.actual !== '' ? ` actual ${text(item.actual, 140)}` : ''
      lines.push(`- [${severity}] ${code} (${layer}): ${message}${expected}${actual}`)
    }
    if (important.length > shown.length) lines.push(`- +${important.length - shown.length} more finding(s) (see the panel)`)
  }

  lines.push('')
  if (report.eligible === true) {
    lines.push('Eligible for an issue draft.')
    if (typeof report.autoEligible === 'boolean') {
      lines.push(report.autoEligible === true
        ? 'Automatic filing: available after preview and explicit confirmation.'
        : 'Automatic filing: draft only for this evidence category.')
    }
  } else {
    lines.push('Not eligible for an issue draft.')
  }
  return lines.join('\n')
}

/**
 * Render an overview() result for the agent tool.
 * @param {object|null|undefined} overview
 * @returns {string}
 */
export function renderStatus(overview) {
  if (!overview || typeof overview !== 'object') return 'No overview.'
  const lines = []
  const runtime = text(overview.runtimeVersion || 'unknown', 80)
  const source = text(overview.runtimeSource || 'unknown', 40)
  const profile = text(overview.profile || 'unknown', 80)
  lines.push(`DeepSeek Harness ${runtime} (source: ${source}) · profile ${profile}`)

  if (typeof overview.error === 'string' && overview.error) {
    lines.push(`ERROR: ${text(overview.error, 500)}`)
  }

  const summary = objectOf(overview.summary)
  const bundles = list(overview.bundles)
  if (Object.keys(summary).length) {
    lines.push(
      `Summary: ${Number(summary.total) || bundles.length} bundle(s) listed — red ${Number(summary.red) || 0}, yellow ${Number(summary.yellow) || 0}, green ${Number(summary.green) || 0}, unknown ${Number(summary.unknown) || 0}; ready for an issue draft: ${Number(summary.eligible) || 0}`,
    )
  }
  if (overview.truncated === true) {
    lines.push('The bundle list was truncated by the maxBundles limit; not every installed plugin is listed.')
  }
  const warnings = list(overview.warnings).map((item) => text(item, 120)).filter(Boolean)
  if (warnings.length) lines.push(`Warnings: ${warnings.join(', ')}`)

  const storage = objectOf(overview.storage)
  if (Object.keys(storage).length) {
    const mode = text(storage.mode || 'unknown', 20)
    const healthy = storage.healthy === true ? 'healthy' : 'degraded'
    const degraded = typeof storage.degradedReason === 'string' && storage.degradedReason ? ` (${text(storage.degradedReason, 80)})` : ''
    lines.push(`State storage: ${mode}, ${healthy}${degraded}`)
  }

  if (bundles.length === 0) {
    lines.push('')
    if (typeof overview.error === 'string' && overview.error) {
      lines.push('No bundle could be inspected because of the error above.')
    } else if (warnings.includes('plugin-manager-unavailable')) {
      lines.push('The plugin manager is not available in this composition, so no plugins can be inspected.')
    } else if (warnings.length) {
      lines.push('No bundle could be inspected; see the warnings above.')
    } else {
      lines.push('No third-party bundles are installed in this profile.')
    }
    return lines.join('\n')
  }

  lines.push('')
  for (const raw of bundles) {
    const bundle = objectOf(raw)
    const name = text(bundle.name || 'unknown-plugin', 160)
    const version = text(bundle.version || 'unknown', 80)
    const grade = text(bundle.grade || 'unknown', 20)
    const counts = objectOf(bundle.counts)
    const fail = Number(counts.fail) || 0
    const warn = Number(counts.warn) || 0
    const rootCauses = Number(counts.rootCauses) || 0
    const flags = []
    if (bundle.eligible === true) flags.push('eligible')
    if (bundle.eligible === true && bundle.autoEligible === true) flags.push('auto')
    if (bundle.eligible === true && bundle.autoEligible === false) flags.push('draft-only')
    if (bundle.stale === true) flags.push('stale')
    if (bundle.error) flags.push('inspection error')
    const flagText = flags.length ? ` [${flags.join(', ')}]` : ''
    const repo = bundle.repo ? text(bundle.repo, 160) : 'no repository'
    lines.push(`${name}@${version}: ${grade.toUpperCase()}${flagText} · ${repo} — ${fail} fail, ${warn} warn, ${rootCauses} root cause(s)`)
    if (typeof bundle.verdictReason === 'string' && bundle.verdictReason) {
      lines.push(`  verdict: ${text(bundle.verdictReason, 60)}`)
    }
    const blockers = list(bundle.blockers).map((item) => text(item, 60)).filter(Boolean)
    if (blockers.length) lines.push(`  blockers: ${blockers.join(', ')}`)
    if (bundle.primaryReason) lines.push(`  primary reason: ${text(bundle.primaryReason, 300)}`)
    if (bundle.error) lines.push(`  error: ${text(bundle.error, 300)}`)
  }
  return lines.join('\n')
}

/**
 * Render a previewNudge() payload (also embedded in nudge()'s
 * `preview_required` result). The confirmation token is intentionally never
 * printed: only the human in the panel may confirm a filing.
 * @param {object|null|undefined} preview
 * @returns {string}
 */
export function renderPreview(preview) {
  if (!preview || typeof preview !== 'object') return 'No preview.'
  const mode = text(preview.mode || 'draft', 20)
  const repo = preview.repo ? text(preview.repo, 160) : 'no repository'
  const lines = []
  lines.push(`Update request preview (${mode}) · ${repo}`)
  lines.push(`Title: ${text(preview.title || '', 400)}`)
  lines.push(`Draft link: ${preview.draftUrl ? text(preview.draftUrl, 4000) : 'none'}`)
  lines.push(`Eligible: ${preview.eligible === true ? 'yes' : 'no'} · Duplicate window open: ${preview.duplicate === true ? 'yes' : 'no'} · Auto-ready: ${preview.autoReady === true ? 'yes' : 'no'}`)
  const blockers = list(preview.blockers).map((item) => text(item, 60)).filter(Boolean)
  if (blockers.length) lines.push(`Blockers: ${blockers.join(', ')}`)
  const autoBlockers = list(preview.autoBlockers).map((item) => text(item, 60)).filter(Boolean)
  if (autoBlockers.length) lines.push(`Automatic filing blockers: ${autoBlockers.join(', ')}`)
  const daily = objectOf(preview.daily)
  if (Object.keys(daily).length) {
    lines.push(`Daily quota: ${Number(daily.count) || 0}/${Number(daily.cap) || 0} (${daily.allowed === true ? 'allowed' : 'not allowed'})`)
  }
  if (typeof preview.message === 'string' && preview.message) lines.push(text(preview.message, 600))
  if (typeof preview.body === 'string' && preview.body) {
    lines.push('', 'Body:', text(preview.body, 6000))
  }
  return lines.join('\n')
}

export default { renderReport, renderStatus, renderPreview }
