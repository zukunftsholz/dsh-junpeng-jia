// dsh-junpeng-jia — Host entry point.
//
// A zero-build, plain-ESM Cordis plugin. `apply(ctx, config)` does four things:
//   1. registers the `junpengjia` service (the Typert Remote backend for the
//      panel and the shared implementation behind the agent tool) directly —
//      the Service no longer depends on the Settings service and reads every
//      optional service through `ctx.get`;
//   2. registers the `junpengjia` agent tool, calling the same service methods;
//   3. invalidates cached Reports whenever the plugin composition changes;
//   4. keeps the profile-row config by reference for live reads.
//
// Why the config object is kept by reference rather than snapshotted: fields
// declared `.volatile()` in Config arrive as frozen `{ get() }` references. A
// config edit writes into those references in place and emits
// `loader/volatile-update` — `apply()` does NOT run again. Every read therefore
// goes through config.js's `readConfig()`/`snapshotConfig()`, which re-`get()`.

import { Config } from './config.js'
import { Service, currentService, setRowEntry } from './host/service.js'
import { renderPreview, renderReport, renderStatus } from './host/render.js'
import { scrubDiagnostic } from './host/redact.js'

export const name = 'dsh-junpeng-jia'

/** Hard dependencies of the Host half: the tool registry must exist. */
export const inject = ['tools']

export { Config }

/**
 * Tool parameter schema. The registry validates `arguments` against this as a
 * plain JSON Schema, so the root must be `type: 'object'`.
 */
const TOOL_SCHEMA = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['status', 'check', 'nudge'],
      description: 'status = list third-party plugins with grades and root causes; check = deep-inspect one plugin; nudge = prepare a draft or a preview-only automatic update request.',
    },
    name: {
      type: 'string',
      description: 'Plugin package name, e.g. dsh-zgit. Required for check and nudge.',
    },
    mode: {
      type: 'string',
      enum: ['draft', 'auto'],
      description: 'For nudge: draft (default) prepares a pre-filled GitHub draft link; auto only returns a preview when automatic filing is ready — nothing is ever submitted from this tool. The user confirms in Plugins → Compatibility.',
    },
  },
  required: ['action'],
}

/**
 * Execute one agent-tool action against the mounted service.
 * Kept as a named export so it can be unit-tested with a fake service.
 */
export async function runToolAction(args, serviceOverride) {
  const input = args && typeof args === 'object' ? args : {}
  const action = typeof input.action === 'string' ? input.action : ''
  const service = serviceOverride || currentService()
  if (!service) {
    return 'ERROR: the junpengjia service is not active in this composition.'
  }
  const target = typeof input.name === 'string' ? input.name.trim() : ''
  try {
    if (action === 'status') {
      return renderStatus(await service.overview())
    }
    if (action === 'check') {
      if (!target) return 'ERROR: action=check requires `name`.'
      const result = await service.inspect(target)
      if (!result || !result.ok) return `ERROR: ${(result && result.error) || 'inspection failed'}`
      return renderReport(result.report)
    }
    if (action === 'nudge') {
      if (!target) return 'ERROR: action=nudge requires `name`.'
      const mode = input.mode === 'auto' ? 'auto' : 'draft'
      const result = await service.nudge(target, mode)
      if (!result || !result.ok) return `ERROR: ${(result && result.error) || 'update request failed'}`
      if (result.outcome === 'preview_required') {
        const lines = ['PREVIEW ONLY — open Plugins → Compatibility to review and confirm. Nothing has been filed.']
        if (result.preview) lines.push('', renderPreview(result.preview))
        return lines.join('\n')
      }
      if (result.outcome === 'blocked') {
        const lines = [`BLOCKED: ${result.message || 'The update request is blocked.'}`]
        const blockers = Array.isArray(result.blockers) ? result.blockers : []
        if (blockers.length) lines.push(`Blockers: ${blockers.join(', ')}`)
        return lines.join('\n')
      }
      if (result.outcome === 'drafted') {
        const lines = [`DRAFTED: ${result.message || 'Draft prepared.'}`]
        if (result.url) lines.push('', result.url)
        if (result.issue && typeof result.issue === 'object' && result.issue.title) {
          lines.push('', 'Title:', String(result.issue.title), '', 'Body:', String(result.issue.body || ''))
        }
        return lines.join('\n')
      }
      // Defensive fallback for any other outcome a future service may return.
      const lines = [`${String(result.outcome || 'unknown').toUpperCase()}: ${result.message || ''}`.trim()]
      if (result.url) lines.push('', result.url)
      if (result.issue && typeof result.issue === 'object' && result.issue.title) {
        lines.push('', 'Title:', String(result.issue.title), '', 'Body:', String(result.issue.body || ''))
      }
      return lines.join('\n')
    }
    return 'ERROR: action must be one of status, check, nudge.'
  } catch (error) {
    return `ERROR: ${scrubDiagnostic(error && error.message ? error.message : String(error), 300)}`
  }
}

/**
 * Cordis plugin entry point.
 *
 * @param {any} ctx Cordis context of this plugin's fiber
 * @param {any} config profile-row config (may hold Volatile references)
 */
export function apply(ctx, config) {
  // ── service ─────────────────────────────────────────────────────────────
  // Mounted directly: the Service works in profiles without the Settings
  // service (the panel is simply absent) and reads optional services through
  // ctx.get(). The tool below shares the same mounted instance.
  // Hand the real Loader row entry to the Service so configEditor.edit() gets
  // the exact Entry object even when nested plugin fibers differ across
  // Cordis releases. Walking the fiber chain remains the fallback.
  try { setRowEntry(ctx.fiber && ctx.fiber.entry ? ctx.fiber.entry : null) } catch { setRowEntry(null) }
  ctx.plugin(Service, config)

  // ── agent tool ──────────────────────────────────────────────────────────
  // `ctx.tools.register` is available because of the static `inject`.
  ctx.effect(() => ctx.tools.register({
    name: 'junpengjia',
    description: 'Inspect DeepSeek Harness third-party plugin compatibility and prepare GitHub update requests. action=status lists plugins with grades, root causes and blockers; check deep-inspects one plugin; nudge prepares a draft link or, with mode=auto, returns a preview that the user must confirm in Plugins → Compatibility. This tool never files an issue itself.',
    timeoutMs: 60_000,
    // Inspection walks a handful of package.json files and one service table;
    // it never touches the network. Filing only happens from the panel's
    // explicit confirmation path, never from this tool.
    isConcurrencySafe: () => true,
    parameters: TOOL_SCHEMA,
    async execute(args) {
      return runToolAction(args)
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
  }), 'dsh-junpeng-jia: agent tool')

  // ── cache invalidation ──────────────────────────────────────────────────
  // Install/uninstall/enable/disable and composition changes all land here.
  // The cached Reports describe the *previous* composition, so bump the
  // generation and drop report caches (never nudges/signatures); the panel and
  // the next inspect/recheck then re-inspect.
  ctx.effect(() => {
    if (typeof ctx.on !== 'function') return undefined
    try {
      return ctx.on('plugin-manager/changed', () => {
        try {
          const service = currentService()
          if (service && typeof service.invalidateAll === 'function') service.invalidateAll()
        } catch { /* invalidation is best-effort */ }
      })
    } catch {
      return undefined
    }
  }, 'dsh-junpeng-jia: invalidate reports on plugin changes')
}
