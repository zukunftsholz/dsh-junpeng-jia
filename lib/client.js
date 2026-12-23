// dsh-junpeng-jia — browser half (v0.2.0): compatibility badge, detail section
// and the Plugins-page "Compatibility" workbench for third-party bundles.
//
// Mechanics (verified against DSH 0.3.0-rc.2 Desktop, React 19.3.1):
//   - window.__ModuleLoader__.load({ id, factory(require) }) is the zero-build
//     Client entry. Only require('react') is used; no Harness client package is
//     imported, so nothing can drift when the Host UI changes.
//   - The Host service is reached through a hand-written TYPERT_REMOTE
//     contribution mounted with ctx.remote.$mount(). Parameters use placeholder
//     strict codecs (the Client never runs them; the Host validates the SRC
//     boundary itself). Results use the same strict placeholder shape as the
//     working 0.3 plugin dsh-full-throttle; the gateway returns values raw.
//   - ctx.get('remote.junpengjia') resolves the mounted namespace at call time.
//     Every Remote call is flattened to {ok:true,value}|{ok:false,error} and
//     never rejects into a component render.
//   - One <style> element is installed and removed by a ctx.effect; class names
//     are plugin-prefixed and only the 14 sanctioned theme tokens are used, so
//     light, dark and high-contrast themes all work without hard-coded colours.
//   - Slot components never touch ctx: the shared cache store and the Host
//     bridge stay in the apply() closure and reach components through the
//     registration `inject` factory.
window.__ModuleLoader__.load({
  id: 'dsh-junpeng-jia',
  factory: function (require) {
    'use strict'
    var module = { exports: {} }
    var exports = module.exports

    const React = require('react')
    const h = React.createElement

    /* ------------------------------- constants ------------------------------ */

    const NS = 'junpengjia'
    const PKG = 'dsh-junpeng-jia'
    const NAMESPACE = 'junpengjia'
    const SERVICE = 'junpengjia'

    // Slot keys and registration ids. List slots key their entries by `id`.
    const SLOT_BADGE = 'plugins.detail.badge'
    const SLOT_SECTION = 'plugins.detail.section'
    const SLOT_TAB = 'plugins.tab'
    const ID_BADGE = 'junpengjia-badge'
    const ID_SECTION = 'junpengjia-section'
    const ID_TAB = 'junpengjia-tab'

    // Duplicated from lib/contract.js on purpose: the Client module loader cannot
    // resolve relative imports and lib/contract.js is an ESM module for the Host.
    const LAYERS = ['manifest', 'resolution', 'symbols', 'activation']
    const GRADES = ['green', 'yellow', 'red', 'unknown']
    const SIDE_STATUSES = ['pass', 'warn', 'fail', 'unknown']
    const SEVERITIES = ['info', 'warn', 'fail']
    const ISSUE_CATEGORIES = ['admission-incompatible', 'runtime-failure', 'packaging-defect', 'api-defect']
    const VERDICT_REASONS = [
      'runtime-unknown', 'clear', 'warnings', 'unobserved', 'incomplete-coverage',
      'admission-incompatible', 'runtime-failure', 'packaging-defect', 'api-defect',
      'multiple-issues', 'unclassified-failure',
    ]
    const OUTCOMES = ['drafted', 'filed', 'duplicate', 'blocked', 'failed', 'uncertain', 'preview_required', 'none']

    // Client-side freshness windows. The Host owns the authoritative caches;
    // these only stop the three slots from hammering it with identical reads.
    const OVERVIEW_TTL_MS = 15000
    const HISTORY_TTL_MS = 15000
    const SETTINGS_TTL_MS = 30000
    const REPORT_TTL_MS = 30000

    const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/
    const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38})$/
    const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/
    const TOKEN_REF_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
    const PACKAGE_NAME_RE = /^(?:@[A-Za-z0-9][A-Za-z0-9._~-]*\/)?[A-Za-z0-9][A-Za-z0-9._~-]*$/
    const MAX_PACKAGE_NAME_LENGTH = 214

    /* ------------------------- TYPERT_REMOTE contribution ------------------- */

    /**
     * Strict codec placeholder. The Client registry only checks that every
     * input codec is strict with a non-empty typeSymbol and a create() factory;
     * the gateway never calls this parse(). The Host validates the SRC boundary
     * with its own generated descriptors.
     */
    const codec = (typeSymbol) => ({
      mode: 'strict',
      typeSymbol,
      create: () => ({ parse: (value) => value }),
    })
    const param = (name, typeSymbol) => ({
      name,
      wire: name,
      source: 'json',
      codec: codec(typeSymbol),
    })
    const descriptor = (method, parameters) => ({
      id: PKG + '#' + NAMESPACE + '/' + method,
      service: SERVICE,
      namespace: NAMESPACE,
      method,
      invocation: { kind: 'direct' },
      parameters,
      result: codec(PKG + '#' + NAMESPACE + '/' + method + ':result'),
    })

    /**
     * Hand-written Typert Remote contribution for the 10 Host methods. Parameter
     * names and order must stay single identifiers matching the Host method
     * signatures exactly (the gateway's SRC fallback parses parameter names):
     *   overview(), inspect(name), recheck(name), previewNudge(name, mode),
     *   nudge(name, mode), confirmNudge(name, mode, confirmationToken),
     *   settings(), saveSettings(patch), setToken(token), history()
     */
    const TYPERT_REMOTE = {
      package: PKG,
      descriptors: [
        descriptor('overview', []),
        descriptor('inspect', [param('name', PKG + '#' + NAMESPACE + '/inspect:name')]),
        descriptor('recheck', [param('name', PKG + '#' + NAMESPACE + '/recheck:name')]),
        descriptor('previewNudge', [
          param('name', PKG + '#' + NAMESPACE + '/previewNudge:name'),
          param('mode', PKG + '#' + NAMESPACE + '/previewNudge:mode'),
        ]),
        descriptor('nudge', [
          param('name', PKG + '#' + NAMESPACE + '/nudge:name'),
          param('mode', PKG + '#' + NAMESPACE + '/nudge:mode'),
        ]),
        descriptor('confirmNudge', [
          param('name', PKG + '#' + NAMESPACE + '/confirmNudge:name'),
          param('mode', PKG + '#' + NAMESPACE + '/confirmNudge:mode'),
          param('confirmationToken', PKG + '#' + NAMESPACE + '/confirmNudge:confirmationToken'),
        ]),
        descriptor('settings', []),
        descriptor('saveSettings', [param('patch', PKG + '#' + NAMESPACE + '/saveSettings:patch')]),
        descriptor('setToken', [param('token', PKG + '#' + NAMESPACE + '/setToken:token')]),
        descriptor('history', []),
      ],
    }

    /* --------------------------------- CSS ---------------------------------- */

    // Self-contained stylesheet. Colours come exclusively from the sanctioned
    // Client Theme tokens (mixed with transparent via color-mix when a tint is
    // needed); there are no literal colour values in this sheet. Native controls
    // keep their semantics; focus-visible always paints a 2px brand outline.
    const CSS = `
.jpj-page,.jpj-page *,.jpj-section,.jpj-section *,.jpj-badge,.jpj-badge *{box-sizing:border-box}
.jpj-page,.jpj-section{container-type:inline-size}
.jpj-page{display:flex;flex-direction:column;gap:16px;min-width:0;color:var(--dsw-alias-label-primary);font:inherit;line-height:1.5;text-align:left}
.jpj-section{display:flex;flex-direction:column;gap:12px;min-width:0;margin-top:4px;color:var(--dsw-alias-label-primary);font:inherit;line-height:1.5;text-align:left}
.jpj-icon{display:block;flex:none}
.jpj-sr-only{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important}
.jpj-mono{font-family:ui-monospace,"SF Mono","JetBrains Mono","Fira Code",Consolas,Menlo,monospace;font-size:11.5px;letter-spacing:0;overflow-wrap:anywhere}
.jpj-muted{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary);margin:0}
.jpj-sub{margin:0;font-size:12.5px;line-height:1.65;color:var(--dsw-alias-label-secondary);max-width:78ch}
.jpj-h2{margin:0;font-size:20px;line-height:1.3;font-weight:650;letter-spacing:-.01em;color:var(--dsw-alias-label-primary)}
.jpj-h3{margin:0;font-size:15px;line-height:1.4;font-weight:650;color:var(--dsw-alias-label-primary)}
.jpj-h4{margin:0;font-size:12.5px;line-height:1.45;font-weight:650;letter-spacing:.01em;color:var(--dsw-alias-label-primary)}
.jpj-eyebrow{font-size:11px;line-height:1.4;font-weight:650;letter-spacing:.06em;text-transform:uppercase;color:var(--dsw-alias-label-secondary)}
.jpj-stack{display:flex;flex-direction:column;gap:10px;min-width:0}
.jpj-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.jpj-grow{flex:1 1 auto;min-width:0}
.jpj-card{display:flex;flex-direction:column;gap:14px;min-width:0;padding:16px 18px;border:1px solid var(--dsw-alias-border-l1);border-radius:16px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.jpj-card-tight{padding:12px 14px;gap:10px;border-radius:12px}
.jpj-subblock{display:flex;flex-direction:column;gap:8px;min-width:0}
.jpj-divider{height:1px;border:0;margin:2px 0;background:var(--dsw-alias-border-l1)}

.jpj-link{color:var(--dsw-alias-brand-primary);text-decoration:underline;text-underline-offset:2px;text-decoration-thickness:1px;overflow-wrap:anywhere;cursor:pointer}
.jpj-link:hover{text-decoration-thickness:2px}
.jpj-link-inline{display:inline-flex;align-items:center;gap:4px;vertical-align:baseline}
.jpj-time{font-variant-numeric:tabular-nums;white-space:nowrap}

.jpj-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;box-sizing:border-box;min-height:32px;padding:5px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;font-weight:550;line-height:1.35;white-space:nowrap;cursor:pointer;text-decoration:none;transition:background-color .14s ease,border-color .14s ease,color .14s ease}
.jpj-btn:hover:not(:disabled){border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,var(--dsw-alias-bg-layer-2))}
.jpj-btn:active:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,var(--dsw-alias-bg-layer-2))}
.jpj-btn:disabled{opacity:.5;cursor:not-allowed}
.jpj-btn-primary{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);font-weight:650}
.jpj-btn-primary:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 86%,var(--dsw-alias-bg-base))}
.jpj-btn-primary:active:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 78%,var(--dsw-alias-bg-base))}
.jpj-btn-ghost{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary)}
.jpj-btn-ghost:hover:not(:disabled){border-color:var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 6%,transparent);color:var(--dsw-alias-label-primary)}
.jpj-btn-sm{min-height:32px;padding:4px 10px;font-size:12px}
.jpj-btn-wrap{white-space:normal;text-align:left;height:auto}
.jpj-btn-link{display:inline-flex;align-items:center;justify-content:center;gap:6px;box-sizing:border-box;min-height:32px;padding:5px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;font-weight:550;line-height:1.35;text-decoration:none;cursor:pointer;white-space:nowrap;transition:background-color .14s ease,border-color .14s ease}
.jpj-btn-link:hover{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,var(--dsw-alias-bg-layer-2))}

.jpj-btn:focus-visible,.jpj-btn-link:focus-visible,.jpj-link:focus-visible,.jpj-input:focus-visible,.jpj-textarea:focus-visible,.jpj-select:focus-visible,.jpj-summary:focus-visible,.jpj-stat:focus-visible,.jpj-radio:focus-within,.jpj-preview:focus-visible,.jpj-pre:focus-visible,.jpj-copy-fallback:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}

.jpj-input,.jpj-textarea,.jpj-select{box-sizing:border-box;width:100%;min-height:34px;padding:6px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;line-height:1.5;transition:border-color .14s ease}
.jpj-input::placeholder,.jpj-textarea::placeholder{color:var(--dsw-alias-label-secondary);opacity:.72}
.jpj-input:hover,.jpj-textarea:hover,.jpj-select:hover{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,var(--dsw-alias-border-l2))}
.jpj-input[aria-invalid="true"],.jpj-textarea[aria-invalid="true"]{border-color:var(--dsw-alias-state-error-primary);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent)}
.jpj-input:disabled,.jpj-textarea:disabled,.jpj-select:disabled{opacity:.55;cursor:not-allowed}
.jpj-textarea{min-height:96px;resize:vertical;font-family:ui-monospace,"SF Mono","JetBrains Mono","Fira Code",Consolas,Menlo,monospace;font-size:12px;line-height:1.6}
.jpj-input-mono{font-family:ui-monospace,"SF Mono","JetBrains Mono","Fira Code",Consolas,Menlo,monospace;font-size:12px}
.jpj-input-sm{width:auto;max-width:220px;min-width:140px;min-height:32px;padding:4px 8px}
.jpj-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.jpj-field-label{font-size:11.5px;line-height:1.45;font-weight:650;letter-spacing:.01em;color:var(--dsw-alias-label-secondary)}
.jpj-hint{margin:0;font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.jpj-error-text{display:flex;align-items:flex-start;gap:4px;margin:0;font-size:12px;line-height:1.5;font-weight:550;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}
.jpj-toolbar{display:flex;align-items:flex-end;gap:10px 12px;flex-wrap:wrap;min-width:0}
.jpj-toolbar-search{flex:1 1 240px;min-width:0}
.jpj-toolbar-sort{flex:0 1 190px;min-width:0}
.jpj-toolbar-filter{flex:0 1 180px;min-width:0}

.jpj-tag{display:inline-flex;align-items:center;gap:4px;max-width:100%;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:19px;font-weight:600;white-space:nowrap;vertical-align:middle}
.jpj-tag-green{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 45%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
.jpj-tag-yellow{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 45%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 10%,transparent)}
.jpj-tag-red{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.jpj-tag-brand{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 34%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,transparent)}
.jpj-tag-neutral{color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.jpj-tag-plain{border-color:transparent;background:transparent;padding:0 2px;line-height:19px}

.jpj-chip{display:inline-flex;align-items:center;gap:4px;max-width:100%;padding:1px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:18px;font-weight:550;white-space:nowrap;vertical-align:middle}
.jpj-chip-warn{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 9%,transparent)}
.jpj-chip-err{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent)}
.jpj-chip-ok{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 9%,transparent)}
.jpj-chip-brand{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 6%,transparent)}
.jpj-chip-idle{color:var(--dsw-alias-state-idle-primary);border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}

.jpj-grade{display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:2px 11px 2px 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-secondary) 8%,transparent);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:21px;font-weight:650;white-space:nowrap;vertical-align:middle}
.jpj-grade-lg{padding:4px 14px 4px 11px;font-size:13px;line-height:24px}
.jpj-grade-green{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 48%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.jpj-grade-yellow{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 48%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent)}
.jpj-grade-red{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 48%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.jpj-grade-unknown{color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2);background:color-mix(in srgb,var(--dsw-alias-label-secondary) 8%,transparent)}
.jpj-dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}

.jpj-badge{display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:1px 9px 1px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:20px;font-weight:600;white-space:nowrap;vertical-align:middle}
.jpj-badge-green{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 46%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
.jpj-badge-yellow{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 46%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 10%,transparent)}
.jpj-badge-red{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 46%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.jpj-badge-unknown{color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.jpj-badge-error{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.jpj-badge-loading{color:var(--dsw-alias-state-idle-primary);border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.jpj-badge-loading .jpj-dot{animation:jpj-pulse 1.2s ease-in-out infinite}

.jpj-notice{display:flex;align-items:flex-start;gap:8px 9px;min-width:0;padding:9px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12.5px;line-height:1.58;overflow-wrap:anywhere}
.jpj-notice-icon{flex:none;margin-top:2px;color:var(--dsw-alias-label-secondary)}
.jpj-notice-body{display:flex;flex-direction:column;gap:3px;flex:1 1 auto;min-width:0}
.jpj-notice-title{font-weight:650;color:var(--dsw-alias-label-primary)}
.jpj-notice-text{color:var(--dsw-alias-label-secondary);min-width:0}
.jpj-notice-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:3px}
.jpj-notice-ok{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 8%,var(--dsw-alias-bg-layer-1))}
.jpj-notice-ok .jpj-notice-icon{color:var(--dsw-alias-state-success-primary)}
.jpj-notice-warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 8%,var(--dsw-alias-bg-layer-1))}
.jpj-notice-warn .jpj-notice-icon{color:var(--dsw-alias-state-warn-primary)}
.jpj-notice-error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,var(--dsw-alias-bg-layer-1))}
.jpj-notice-error .jpj-notice-icon{color:var(--dsw-alias-state-error-primary)}
.jpj-notice-info .jpj-notice-icon{color:var(--dsw-alias-brand-primary)}
.jpj-notice ul{margin:4px 0 0;padding-left:18px;display:flex;flex-direction:column;gap:2px}
.jpj-notice li{overflow-wrap:anywhere}

.jpj-empty{display:flex;flex-direction:column;align-items:flex-start;gap:6px;padding:22px 20px;border:1px dashed var(--dsw-alias-border-l2);border-radius:14px;background:var(--dsw-alias-bg-layer-1);min-width:0}
.jpj-empty-title{margin:0;font-size:15px;line-height:1.4;font-weight:650;color:var(--dsw-alias-label-primary)}
.jpj-empty-body{margin:0;font-size:12.5px;line-height:1.65;color:var(--dsw-alias-label-secondary);max-width:76ch}
.jpj-empty-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}

.jpj-skeleton-list{display:flex;flex-direction:column;gap:8px}
.jpj-skeleton{display:flex;flex-direction:column;gap:8px;padding:15px 16px;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-layer-1)}
.jpj-skel-line{height:10px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-label-secondary) 18%,transparent);animation:jpj-pulse 1.6s ease-in-out infinite}
.jpj-skel-title{height:14px}
.jpj-skel-w30{width:30%}
.jpj-skel-w45{width:45%}
.jpj-skel-w60{width:60%}
.jpj-skel-w80{width:80%}

    .jpj-summary-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}
.jpj-stat{display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;gap:2px;min-width:0;min-height:66px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer;transition:background-color .14s ease,border-color .14s ease,box-shadow .14s ease}
.jpj-stat:hover{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 34%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 4%,var(--dsw-alias-bg-layer-1))}
.jpj-stat[aria-pressed="true"]{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,var(--dsw-alias-bg-layer-1));box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}
.jpj-stat-value{font-size:22px;line-height:1.15;font-weight:650;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary)}
.jpj-stat-label{display:inline-flex;align-items:center;gap:5px;font-size:12px;line-height:1.4;font-weight:550;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.jpj-stat-red .jpj-stat-value{color:var(--dsw-alias-state-error-primary)}
.jpj-stat-yellow .jpj-stat-value{color:var(--dsw-alias-state-warn-primary)}
.jpj-stat-green .jpj-stat-value{color:var(--dsw-alias-state-success-primary)}
.jpj-stat-unknown .jpj-stat-value{color:var(--dsw-alias-label-secondary)}

.jpj-meta-bar{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;min-width:0;padding:8px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.55}
.jpj-meta-item{display:inline-flex;align-items:center;gap:5px;min-width:0;overflow-wrap:anywhere}
.jpj-meta-sep{width:1px;height:12px;background:var(--dsw-alias-border-l2);flex:none}
.jpj-meta-strong{color:var(--dsw-alias-label-primary);font-weight:600}

.jpj-list{list-style:none;display:flex;flex-direction:column;gap:8px;margin:0;padding:0}
.jpj-item{display:flex;align-items:flex-start;flex-wrap:wrap;gap:10px 16px;min-width:0;padding:13px 15px 13px 14px;border:1px solid var(--dsw-alias-border-l1);border-left-width:3px;border-radius:12px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);transition:border-color .14s ease,background-color .14s ease}
.jpj-item:hover{border-color:var(--dsw-alias-border-l2)}
.jpj-item[data-grade="red"]{border-left-color:var(--dsw-alias-state-error-primary)}
.jpj-item[data-grade="yellow"]{border-left-color:var(--dsw-alias-state-warn-primary)}
.jpj-item[data-grade="green"]{border-left-color:var(--dsw-alias-state-success-primary)}
.jpj-item[data-grade="unknown"]{border-left-color:var(--dsw-alias-state-idle-primary)}
.jpj-item-main{display:flex;flex-direction:column;gap:6px;flex:1 1 320px;min-width:0}
.jpj-item-title-row{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;min-width:0}
.jpj-item-title{margin:0;font-size:14.5px;line-height:1.4;font-weight:650;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.jpj-item-pkg{font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.jpj-item-desc{margin:0;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.jpj-item-meta{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);min-width:0}
.jpj-item-meta > span{overflow-wrap:anywhere}
.jpj-item-factors{display:flex;align-items:center;flex-wrap:wrap;gap:5px 7px;min-width:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.jpj-item-reason{display:inline-flex;align-items:flex-start;gap:5px;min-width:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary)}
.jpj-item-reason-key{flex:none;font-size:11px;line-height:19px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.jpj-item-error{display:flex;align-items:flex-start;gap:5px;font-size:12px;line-height:1.5;font-weight:550;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}
.jpj-item-actions{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:6px;flex:0 1 auto;margin-left:auto}
.jpj-item-note{flex:1 1 100%;margin:0;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary);text-align:right;overflow-wrap:anywhere}

.jpj-factor-pill{display:inline-flex;align-items:center;gap:4px;padding:1px 7px 1px 5px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:18px;font-weight:550;white-space:nowrap;vertical-align:middle}
.jpj-factor-pill-key{display:inline-grid;place-items:center;width:15px;height:15px;border-radius:4px;background:color-mix(in srgb,var(--dsw-alias-label-secondary) 14%,transparent);font-size:10px;font-weight:700;line-height:1}
.jpj-factor-pill[data-tone="green"]{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 9%,transparent)}
.jpj-factor-pill[data-tone="yellow"]{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 9%,transparent)}
.jpj-factor-pill[data-tone="red"]{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent)}
.jpj-factor-pill[data-tone="green"] .jpj-factor-pill-key,.jpj-factor-pill[data-tone="yellow"] .jpj-factor-pill-key,.jpj-factor-pill[data-tone="red"] .jpj-factor-pill-key{background:color-mix(in srgb,currentColor 16%,transparent)}

.jpj-sec-head{display:flex;flex-direction:column;gap:5px;min-width:0}
.jpj-sec-title-row{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;min-width:0}
.jpj-sec-pkg{font-family:ui-monospace,"SF Mono","JetBrains Mono","Fira Code",Consolas,Menlo,monospace;font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.jpj-verdict{display:flex;flex-direction:column;gap:6px;min-width:0;padding:2px 0}
.jpj-verdict-top{display:flex;align-items:center;flex-wrap:wrap;gap:7px 10px;min-width:0}
.jpj-verdict-title{margin:0;font-size:18px;line-height:1.32;font-weight:680;letter-spacing:-.01em;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.jpj-verdict-desc{margin:0;font-size:12.5px;line-height:1.65;color:var(--dsw-alias-label-secondary);max-width:80ch;overflow-wrap:anywhere}
.jpj-meta-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:4px 18px;min-width:0;margin:0}
.jpj-kv{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 8px;min-width:0;font-size:12px;line-height:1.55}
.jpj-k{flex:0 0 auto;color:var(--dsw-alias-label-secondary);font-size:11.5px;font-weight:550}
.jpj-v{flex:1 1 120px;min-width:0;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}

.jpj-factors{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;min-width:0}
.jpj-factor{display:flex;flex-direction:column;gap:7px;min-width:0;padding:11px 13px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-2)}
.jpj-factor-head{display:flex;align-items:flex-start;flex-wrap:wrap;gap:6px 8px;min-width:0}
.jpj-factor-key{display:inline-grid;place-items:center;flex:none;width:24px;height:24px;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,var(--dsw-alias-border-l2));border-radius:7px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent);color:var(--dsw-alias-brand-primary);font-size:12px;line-height:1;font-weight:700}
.jpj-factor-titles{display:flex;flex-direction:column;gap:1px;flex:1 1 120px;min-width:0}
.jpj-factor-title{margin:0;font-size:13px;line-height:1.4;font-weight:650;color:var(--dsw-alias-label-primary)}
.jpj-factor-sub{margin:0;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.jpj-factor-status{flex:none;margin-left:auto}
.jpj-factor-counts{margin:0;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.jpj-reasons{list-style:none;display:flex;flex-direction:column;gap:3px;margin:0;padding:0;min-width:0}
.jpj-reasons li{position:relative;padding-left:11px;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.jpj-reasons li::before{content:"";position:absolute;left:1px;top:7px;width:4px;height:4px;border-radius:50%;background:var(--dsw-alias-label-secondary)}
.jpj-factor-more{margin:0;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary)}

.jpj-blockers{display:flex;flex-direction:column;gap:5px;min-width:0;padding:10px 12px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 38%,var(--dsw-alias-border-l1));border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 7%,var(--dsw-alias-bg-layer-1))}
.jpj-blockers-title{display:flex;align-items:center;gap:6px;margin:0;font-size:12px;line-height:1.5;font-weight:650;color:var(--dsw-alias-label-primary)}
.jpj-blockers-title .jpj-icon{color:var(--dsw-alias-state-warn-primary)}
.jpj-blocker-list{list-style:none;display:flex;flex-direction:column;gap:3px;margin:0;padding:0;min-width:0}
.jpj-blocker-list li{position:relative;padding-left:11px;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.jpj-blocker-list li::before{content:"";position:absolute;left:1px;top:7px;width:4px;height:4px;border-radius:50%;background:var(--dsw-alias-state-warn-primary)}

.jpj-causes{list-style:none;display:flex;flex-direction:column;gap:8px;margin:0;padding:0;min-width:0}
.jpj-cause{display:flex;flex-direction:column;gap:5px;min-width:0;padding:9px 11px;border:1px solid var(--dsw-alias-border-l1);border-left-width:3px;border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.jpj-cause[data-severity="fail"]{border-left-color:var(--dsw-alias-state-error-primary)}
.jpj-cause[data-severity="warn"]{border-left-color:var(--dsw-alias-state-warn-primary)}
.jpj-cause-head{display:flex;align-items:center;flex-wrap:wrap;gap:4px 7px;min-width:0}
.jpj-cause-title{margin:0;flex:1 1 180px;min-width:0;font-size:12.5px;line-height:1.5;font-weight:650;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.jpj-cause-meta{display:flex;align-items:center;flex-wrap:wrap;gap:4px 6px;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.jpj-evidence{list-style:none;display:flex;flex-direction:column;gap:5px;margin:2px 0 0;padding:0;min-width:0}
.jpj-evidence-item{display:flex;flex-direction:column;gap:2px;min-width:0;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base)}
.jpj-evidence-head{display:flex;align-items:center;flex-wrap:wrap;gap:4px 6px;min-width:0}
.jpj-side-chip{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 4px;border:1px solid var(--dsw-alias-border-l2);border-radius:5px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:10.5px;line-height:1;font-weight:700}
.jpj-evidence-msg{margin:0;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.jpj-evidence-item .jpj-kv{font-size:11.5px}

.jpj-details{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-2);min-width:0;overflow:hidden}
.jpj-summary{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:9px 12px;cursor:pointer;font-size:12.5px;line-height:1.5;font-weight:600;color:var(--dsw-alias-label-primary);list-style-position:inside;user-select:none}
.jpj-summary:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 5%,transparent)}
.jpj-summary-meta{font-weight:450;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.jpj-details-body{display:flex;flex-direction:column;gap:9px;min-width:0;padding:10px 12px 12px;border-top:1px solid var(--dsw-alias-border-l1)}

.jpj-findings{list-style:none;display:flex;flex-direction:column;gap:8px;margin:0;padding:0;min-width:0}
.jpj-finding{display:flex;flex-direction:column;gap:3px;min-width:0;padding-left:9px;border-left:2px solid var(--dsw-alias-border-l2)}
.jpj-finding[data-severity="fail"]{border-left-color:var(--dsw-alias-state-error-primary)}
.jpj-finding[data-severity="warn"]{border-left-color:var(--dsw-alias-state-warn-primary)}
.jpj-finding[data-severity="info"]{border-left-color:var(--dsw-alias-state-idle-primary)}
.jpj-finding-head{display:flex;align-items:center;flex-wrap:wrap;gap:4px 7px;min-width:0}
.jpj-sev{font-size:11px;line-height:19px;font-weight:650;letter-spacing:.02em}
.jpj-sev-fail{color:var(--dsw-alias-state-error-primary)}
.jpj-sev-warn{color:var(--dsw-alias-state-warn-primary)}
.jpj-sev-info{color:var(--dsw-alias-label-secondary)}
.jpj-code{font-family:ui-monospace,"SF Mono","JetBrains Mono","Fira Code",Consolas,Menlo,monospace;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.jpj-finding-msg{flex:1 1 200px;min-width:0;font-size:12.5px;line-height:1.55;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}

.jpj-activation{display:flex;flex-direction:column;gap:3px;min-width:0;font-size:12px;line-height:1.55}
.jpj-layers{list-style:none;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 8px;margin:0;padding:0;min-width:0}
.jpj-layer{display:flex;align-items:center;flex-wrap:wrap;gap:4px 7px;min-width:0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:1.5}
.jpj-layer-name{flex:1 1 auto;min-width:0;font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.jpj-layer-counts{flex:1 1 100%;font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.jpj-layer-note{flex:1 1 100%;font-size:11.5px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.jpj-notes{list-style:none;display:flex;flex-direction:column;gap:3px;margin:0;padding:0;min-width:0}
.jpj-notes li{position:relative;padding-left:11px;font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.jpj-notes li::before{content:"";position:absolute;left:1px;top:7px;width:4px;height:4px;border-radius:50%;background:var(--dsw-alias-label-secondary)}

.jpj-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
.jpj-actions-note{display:flex;align-items:flex-start;gap:6px;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.jpj-actions-note .jpj-icon{flex:none;margin-top:2px;color:var(--dsw-alias-state-success-primary)}

.jpj-preview{display:flex;flex-direction:column;gap:11px;min-width:0;padding:15px 16px;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 38%,var(--dsw-alias-border-l2));border-radius:14px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:0 12px 32px color-mix(in srgb,var(--dsw-alias-label-primary) 14%,transparent)}
.jpj-preview-head{display:flex;align-items:flex-start;flex-wrap:wrap;gap:6px 10px;min-width:0}
.jpj-preview-headmain{display:flex;flex-direction:column;gap:3px;flex:1 1 200px;min-width:0}
.jpj-preview-title{margin:0;font-size:15px;line-height:1.4;font-weight:650;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.jpj-preview-section{display:flex;flex-direction:column;gap:5px;min-width:0}
.jpj-preview-label{font-size:11.5px;line-height:1.45;font-weight:650;letter-spacing:.01em;color:var(--dsw-alias-label-secondary);margin:0}
.jpj-title-box{padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-base);font-size:13px;line-height:1.5;font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;user-select:text}
.jpj-pre{margin:0;min-width:0;max-height:300px;overflow:auto;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:ui-monospace,"SF Mono","JetBrains Mono","Fira Code",Consolas,Menlo,monospace;font-size:12px;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;tab-size:2;user-select:text}
.jpj-preview-meta{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.jpj-preview-actions{display:flex;align-items:center;flex-wrap:wrap;gap:7px;min-width:0;padding-top:2px}
.jpj-preview-actions-spacer{flex:1 1 auto}

.jpj-copy-fallback{box-sizing:border-box;width:100%;min-height:84px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:ui-monospace,"SF Mono","JetBrains Mono","Fira Code",Consolas,Menlo,monospace;font-size:11.5px;line-height:1.55;resize:vertical}

.jpj-radio-group{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;min-width:0;border:0;margin:0;padding:0}
.jpj-radio{display:flex;align-items:flex-start;gap:8px;min-width:0;min-height:44px;padding:10px 11px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);cursor:pointer;transition:border-color .14s ease,background-color .14s ease}
.jpj-radio:hover{border-color:var(--dsw-alias-border-l2)}
.jpj-radio[data-checked="true"]{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 6%,var(--dsw-alias-bg-layer-2))}
.jpj-radio input{flex:none;width:16px;height:16px;margin:2px 0 0;accent-color:var(--dsw-alias-brand-primary)}
.jpj-radio-text{display:flex;flex-direction:column;gap:2px;min-width:0}
.jpj-radio-title{font-size:12.5px;line-height:1.45;font-weight:650;color:var(--dsw-alias-label-primary)}
.jpj-radio-desc{font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}

.jpj-settings{display:flex;flex-direction:column;gap:13px;min-width:0;padding:16px 18px;border:1px solid var(--dsw-alias-border-l2);border-radius:16px;background:var(--dsw-alias-bg-layer-1)}
.jpj-settings-head{display:flex;align-items:flex-start;flex-wrap:wrap;gap:8px 12px;min-width:0}
.jpj-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 16px;min-width:0}
.jpj-form-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.jpj-form-wide{grid-column:1 / -1}
.jpj-form-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
.jpj-form-actions-note{flex:1 1 200px;min-width:0;margin:0;font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary)}
.jpj-ready{display:flex;flex-direction:column;gap:5px;min-width:0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.jpj-ready[data-ready="true"]{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 42%,var(--dsw-alias-border-l1))}
.jpj-ready[data-ready="false"]{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 42%,var(--dsw-alias-border-l1))}
.jpj-ready-head{display:flex;align-items:center;flex-wrap:wrap;gap:5px 8px;min-width:0}
.jpj-ready-title{margin:0;font-size:12.5px;line-height:1.45;font-weight:650;color:var(--dsw-alias-label-primary)}
.jpj-ul{list-style:none;display:flex;flex-direction:column;gap:3px;margin:0;padding:0;min-width:0}
.jpj-ul li{position:relative;padding-left:11px;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.jpj-ul li::before{content:"";position:absolute;left:1px;top:7px;width:4px;height:4px;border-radius:50%;background:var(--dsw-alias-label-secondary)}
.jpj-token-status{display:flex;align-items:center;flex-wrap:wrap;gap:5px 7px;min-width:0}
.jpj-token-grid{display:flex;align-items:flex-end;flex-wrap:wrap;gap:8px;min-width:0}
.jpj-token-grid .jpj-field{flex:1 1 220px}

.jpj-progress{display:flex;flex-direction:column;gap:5px;min-width:0;padding:9px 11px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.jpj-progress-head{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary)}
.jpj-progress-track{height:6px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-secondary) 18%,transparent);overflow:hidden}
.jpj-progress-bar{height:100%;border-radius:inherit;background:var(--dsw-alias-brand-primary);transition:width .16s ease}
.jpj-progress-meta{font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}

.jpj-history{display:flex;flex-direction:column;gap:6px;min-width:0;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l1)}
.jpj-history-list{list-style:none;display:flex;flex-direction:column;gap:5px;margin:0;padding:0;min-width:0}
.jpj-history-item{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;min-width:0;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary)}
.jpj-history-pkg{color:var(--dsw-alias-label-primary);font-weight:600;overflow-wrap:anywhere}
.jpj-history-link{margin-left:auto}

.jpj-head{display:flex;align-items:flex-start;flex-wrap:wrap;gap:10px 14px;min-width:0}
.jpj-head-main{display:flex;flex-direction:column;gap:5px;flex:1 1 260px;min-width:0}
.jpj-head-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}
.jpj-overview-title{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px}
.jpj-loading-line{display:flex;align-items:center;gap:7px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.jpj-busy-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-brand-primary);animation:jpj-pulse 1s ease-in-out infinite;flex:none}
.jpj-footer-note{margin:0;padding-top:11px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11.5px;line-height:1.65;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.jpj-history-error{display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px}
.jpj-pre-inline{margin:0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);font-family:ui-monospace,"SF Mono","JetBrains Mono","Fira Code",Consolas,Menlo,monospace;font-size:11.5px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere;max-height:120px;overflow:auto}
.jpj-clipboard-proxy{position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none}

@keyframes jpj-pulse{0%,100%{opacity:1}50%{opacity:.42}}

@container (max-width:600px){
    .jpj-summary-grid{grid-template-columns:repeat(3,minmax(0,1fr))}
  .jpj-factors{grid-template-columns:1fr}
  .jpj-layers{grid-template-columns:1fr}
  .jpj-radio-group{grid-template-columns:1fr}
  .jpj-form-grid{grid-template-columns:1fr}
  .jpj-item-actions{width:100%;justify-content:flex-start;margin-left:0}
  .jpj-item-note{text-align:left}
  .jpj-head-actions{width:100%}
}

@media (max-width:640px){
  .jpj-card,.jpj-settings{padding:13px 12px;border-radius:13px}
  .jpj-preview{padding:12px;border-radius:12px}
  .jpj-h2{font-size:18px}
  .jpj-verdict-title{font-size:16px}
    .jpj-summary-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .jpj-factors{grid-template-columns:1fr}
  .jpj-layers{grid-template-columns:1fr}
  .jpj-radio-group{grid-template-columns:1fr}
  .jpj-form-grid{grid-template-columns:1fr}
  .jpj-toolbar{align-items:stretch}
  .jpj-toolbar-search,.jpj-toolbar-sort,.jpj-toolbar-filter{flex:1 1 100%}
  .jpj-input-sm{max-width:none;width:100%}
  .jpj-item{padding:11px 11px 11px 10px}
  .jpj-item-actions{width:100%;justify-content:flex-start;margin-left:0}
  .jpj-item-note{text-align:left}
  .jpj-head{flex-direction:column;align-items:stretch}
  .jpj-head-actions{width:100%}
  .jpj-btn{min-height:40px}
  .jpj-btn-link{min-height:40px}
  .jpj-btn-sm{min-height:38px}
  .jpj-input,.jpj-select{min-height:40px}
  .jpj-meta-sep{display:none}
  .jpj-history-link{margin-left:0}
}

@media (pointer:coarse){
  .jpj-btn,.jpj-btn-link{min-height:44px}
  .jpj-btn-sm{min-height:40px}
  .jpj-input,.jpj-select{min-height:44px}
  .jpj-stat{min-height:72px}
}

@media (prefers-reduced-motion:reduce){
  .jpj-page,.jpj-page *,.jpj-page *::before,.jpj-page *::after,.jpj-section,.jpj-section *,.jpj-section *::before,.jpj-section *::after,.jpj-badge,.jpj-badge *{animation:none!important;transition:none!important;scroll-behavior:auto!important}
  .jpj-skel-line,.jpj-busy-dot{opacity:.7}
}

@media (forced-colors:active){
  .jpj-card,.jpj-settings,.jpj-preview,.jpj-item,.jpj-stat,.jpj-factor,.jpj-cause,.jpj-details,.jpj-empty,.jpj-notice,.jpj-ready,.jpj-radio,.jpj-input,.jpj-textarea,.jpj-select,.jpj-btn,.jpj-btn-link,.jpj-chip,.jpj-tag,.jpj-grade,.jpj-badge,.jpj-skeleton{border-color:CanvasText}
  .jpj-btn-primary,.jpj-progress-bar{background:Highlight;color:HighlightText;border-color:Highlight}
  .jpj-btn:hover:not(:disabled),.jpj-btn-link:hover,.jpj-stat:hover{background:Canvas;color:CanvasText}
  .jpj-item[data-grade],.jpj-cause[data-severity],.jpj-finding[data-severity]{border-left-color:CanvasText}
  .jpj-skel-line{background:GrayText}
  .jpj-dot,.jpj-skel-line,.jpj-busy-dot,.jpj-progress-bar{forced-color-adjust:none}
  .jpj-btn:focus-visible,.jpj-btn-link:focus-visible,.jpj-link:focus-visible,.jpj-input:focus-visible,.jpj-textarea:focus-visible,.jpj-select:focus-visible,.jpj-summary:focus-visible,.jpj-stat:focus-visible,.jpj-radio:focus-within,.jpj-preview:focus-visible,.jpj-pre:focus-visible,.jpj-copy-fallback:focus-visible{outline-color:Highlight}
}
`

    /* ------------------------------ small helpers --------------------------- */

    const str = (value) => (value === null || value === undefined ? '' : String(value))
    const list = (value) => (Array.isArray(value) ? value : [])
    const isObj = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
    const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key)

    const pad2 = (value) => (value < 10 ? '0' + value : String(value))

    /** Locale-neutral absolute timestamp (YYYY-MM-DD HH:mm, local time). */
    function formatTime(input) {
      const stamp = Number(input)
      if (!Number.isFinite(stamp) || stamp <= 0) return ''
      const date = new Date(stamp)
      if (Number.isNaN(date.getTime())) return ''
      return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) + ' ' +
        pad2(date.getHours()) + ':' + pad2(date.getMinutes())
    }

    function isoOf(input) {
      const stamp = Number(input)
      if (!Number.isFinite(stamp) || stamp <= 0) return undefined
      const date = new Date(stamp)
      return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
    }

    /** A <time> element for a real timestamp, or null when there is none. */
    function timeEl(at, className) {
      const text = formatTime(at)
      if (!text) return null
      return h('time', { dateTime: isoOf(at), className: className || 'jpj-time' }, text)
    }

    function errorOf(error) {
      if (!error) return { message: 'unknown error', code: '' }
      if (typeof error === 'string') return { message: error || 'unknown error', code: '' }
      if (typeof error === 'object') {
        const code = str(error.code)
        const message = str(error.message) || code
        const out = { message: message || 'unknown error', code }
        if (isObj(error.fieldErrors)) out.fieldErrors = error.fieldErrors
        return out
      }
      return { message: String(error), code: '' }
    }

    /** Human-readable text for a flattened error; message may be technical. */
    function errorText(t, error) {
      if (!error) return t('errorUnknown')
      if (typeof error === 'string') return error || t('errorUnknown')
      const message = str(error.message)
      return message || str(error.code) || t('errorUnknown')
    }

    /**
     * Call one Remote method and flatten the RemoteResult envelope.
     * Resolves to {ok:true,value}|{ok:false,error}; it never rejects, so no
     * component render path can be broken by a failing or unmounted Host call.
     */
    async function invoke(thunk) {
      try {
        const result = await thunk()
        if (result === null || result === undefined) return { ok: true, value: null }
        if (typeof result === 'object' && result.ok === false) return { ok: false, error: errorOf(result.error) }
        if (typeof result === 'object' && result.ok === true && hasOwn(result, 'value')) {
          return { ok: true, value: result.value }
        }
        return { ok: true, value: result }
      } catch (error) {
        return { ok: false, error: errorOf(error) }
      }
    }

    const failed = (message) => ({ ok: false, error: { message: String(message || 'malformed response'), code: '' } })

    /** Error object of a business-level `{ok:false, error, fieldErrors?}` reply. */
    function businessError(value) {
      const error = errorOf(value && value.error)
      if (isObj(value) && isObj(value.fieldErrors)) error.fieldErrors = value.fieldErrors
      if (isObj(value) && typeof value.code === 'string' && !error.code) error.code = value.code
      return error
    }

    /** inspect()/recheck() reply: `{ok:true, report}` or a report directly. */
    function flattenReport(value) {
      if (!isObj(value)) return failed('inspect: malformed response')
      if (value.ok === false) return { ok: false, error: businessError(value) }
      if (value.ok === true) {
        if (isObj(value.report)) return { ok: true, value: value.report }
        return failed('inspect: malformed report')
      }
      if (value.grade !== undefined || value.name !== undefined) return { ok: true, value }
      return failed('inspect: malformed report')
    }

    /** settings()/saveSettings() reply: a SettingsView or `{ok:true, settings}`. */
    function flattenSettings(value) {
      if (!isObj(value)) return failed('settings: malformed response')
      if (value.ok === false) return { ok: false, error: businessError(value) }
      let settings = null
      if (value.ok === true && isObj(value.settings)) settings = value.settings
      else if (isObj(value.settings) && value.autoNudge === undefined) settings = value.settings
      else if (value.autoNudge !== undefined || value.tokenConfigured !== undefined || value.repoOverrides !== undefined) settings = value
      if (!settings) return failed('settings: malformed settings')
      return { ok: true, value: settings }
    }

    /** nudge()/confirmNudge()/setToken() reply: `{ok:true, ...}` | `{ok:false,...}`. */
    function flattenAction(value) {
      if (!isObj(value)) return failed('action: malformed response')
      if (value.ok === false) return { ok: false, error: businessError(value) }
      return { ok: true, value }
    }

    /** previewNudge() reply: `{ok:true, preview}`. */
    function flattenPreview(value) {
      if (!isObj(value)) return failed('preview: malformed response')
      if (value.ok === false) return { ok: false, error: businessError(value) }
      if (value.ok === true) {
        if (isObj(value.preview)) return { ok: true, value: value.preview }
        return failed('preview: malformed preview')
      }
      if (value.title !== undefined || value.body !== undefined) return { ok: true, value }
      return failed('preview: malformed preview')
    }

    /** history() reply: `{entries}` or `{ok:true, entries}`. */
    function flattenHistory(value) {
      if (!isObj(value)) return failed('history: malformed response')
      if (value.ok === false) return { ok: false, error: businessError(value) }
      if (Array.isArray(value.entries)) return { ok: true, value: { entries: value.entries } }
      return failed('history: malformed response')
    }

    /**
     * Only GitHub HTTPS links in the shapes this plugin actually emits are
     * allowed in href attributes (repo page, /issues, /issues/new?…, /issues/N).
     * Everything else — http, other hosts, credentials, fragments — is dropped.
     */
    function safeUrl(value) {
      const text = str(value).trim()
      if (text.length > 8192) return ''
      return /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38})\/[A-Za-z0-9._-]{1,100}(?:\/(?:issues(?:\/(?:\d+|new))?)?)?\/?(?:\?[^\s#]*)?$/i.test(text)
        ? text
        : ''
    }

    function validRepoPair(owner, repo) {
      return OWNER_RE.test(owner) && REPO_RE.test(repo) && repo !== '.' && repo !== '..'
    }

    /**
     * Normalise a user-typed repository override to `owner/repo`. Accepts
     * `owner/repo` plus the GitHub URL forms a manifest might carry. Returns
     * null for anything else (the Host validates again before saving).
     */
    function normalizeRepoInput(value) {
      const text = str(value).trim()
      if (!text) return null
      let match = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s?#]+)\/([^/\s?#]+?)(?:\.git)?\/?(?:[?#].*)?$/i.exec(text)
      if (match) {
        const owner = match[1]
        const repo = match[2].replace(/\.git$/i, '')
        return validRepoPair(owner, repo) ? owner + '/' + repo : null
      }
      const bare = /^([^/\s]+)\/([^/\s]+)$/.exec(text)
      if (bare) {
        const owner = bare[1]
        const repo = bare[2].replace(/\.git$/i, '')
        return validRepoPair(owner, repo) ? owner + '/' + repo : null
      }
      return null
    }

    function isStrictSemver(value) {
      const text = str(value)
      return text.length > 0 && text.length <= 128 && SEMVER_RE.test(text)
    }

    const gradeOf = (value) => {
      const grade = str(value)
      return GRADES.indexOf(grade) >= 0 ? grade : 'unknown'
    }
    const statusOf = (value) => {
      const status = str(value)
      return ['pass', 'warn', 'fail', 'skip'].indexOf(status) >= 0 ? status : 'skip'
    }
    const sideStatusOf = (value) => {
      if (typeof value === 'string') {
        const status = value
        return SIDE_STATUSES.indexOf(status) >= 0 ? status : 'unknown'
      }
      if (isObj(value)) {
        const status = str(value.status)
        return SIDE_STATUSES.indexOf(status) >= 0 ? status : 'unknown'
      }
      return 'unknown'
    }
    const severityOf = (value) => {
      const severity = str(value)
      return SEVERITIES.indexOf(severity) >= 0 ? severity : 'info'
    }
    const toneOfStatus = (status) => (status === 'pass' ? 'green' : status === 'warn' ? 'yellow' : status === 'fail' ? 'red' : 'neutral')
    const toneOfGrade = (grade) => (grade === 'green' ? 'green' : grade === 'yellow' ? 'yellow' : grade === 'red' ? 'red' : 'neutral')

    /**
     * Wait for the real clipboard result. Returns true only after writeText()
     * resolved or the legacy execCommand fallback reported success, so the UI
     * never claims "copied" on a rejected or unavailable clipboard.
     */
    async function copyText(text) {
      const value = str(text)
      if (!value) return false
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(value)
          return true
        }
      } catch (error) {
        // Fall through to the legacy fallback below.
      }
      try {
        if (typeof document !== 'undefined' && document.body && typeof document.execCommand === 'function') {
          const area = document.createElement('textarea')
          area.className = 'jpj-clipboard-proxy'
          area.value = value
          area.setAttribute('readonly', '')
          area.setAttribute('aria-hidden', 'true')
          area.tabIndex = -1
          document.body.appendChild(area)
          let ok = false
          try {
            area.select()
            ok = document.execCommand('copy') === true
          } finally {
            area.remove()
          }
          return ok
        }
      } catch (error) {
        // Clipboard is optional; the caller shows a manual-copy fallback.
      }
      return false
    }

    /* ------------------------------ cache store ----------------------------- */

    /**
     * Shared cache for every slot entry. The store is created inside apply(),
     * handed to components through the registration `inject` factory, and
     * disposed from a ctx.effect.
     *
     * Concurrency rules:
     *   - every resource keeps a request sequence; only the latest sequence may
     *     write, so a late answer can never overwrite a newer one;
     *   - force=true always starts a NEW request and never reuses an old
     *     in-flight promise (the old one is superseded and ignored);
     *   - dispose() marks the store closed: late results update nothing and
     *     no listener is called again;
     *   - errors are kept explicitly (overviewError/settingsError/historyError
     *     and per-report entry.error); failed reads never become empty data or
     *     default settings.
     */
    function createStore(api) {
      const cache = {
        version: 0,
        disposed: false,
        listeners: new Set(),
        overview: null, overviewAt: 0, overviewError: '', overviewBusy: false, overviewPromise: null, overviewSeq: 0,
        settings: null, settingsAt: 0, settingsError: '', settingsBusy: false, settingsPromise: null, settingsSeq: 0,
        history: null, historyAt: 0, historyError: '', historyBusy: false, historyPromise: null, historySeq: 0,
        reports: new Map(),
        reportPromises: new Map(),
        reportSeq: new Map(),
      }

      function emit() {
        if (cache.disposed) return
        cache.version += 1
        const listeners = Array.from(cache.listeners)
        for (let i = 0; i < listeners.length; i += 1) {
          try { listeners[i]() } catch (error) { /* one broken subscriber must not stop the rest */ }
        }
      }

      function subscribe(listener) {
        cache.listeners.add(listener)
        return () => { cache.listeners.delete(listener) }
      }
      function getVersion() { return cache.version }

      /* --------------------------- reads: overview --------------------------- */

      function ensureOverview(force) {
        if (cache.disposed) return Promise.resolve({ ok: false, error: { message: 'disposed', code: 'disposed' }, disposed: true })
        const now = Date.now()
        if (!force && cache.overview && !cache.overviewError && now - cache.overviewAt < OVERVIEW_TTL_MS) {
          return Promise.resolve({ ok: true, value: cache.overview })
        }
        if (!force && cache.overviewPromise) return cache.overviewPromise
        const seq = ++cache.overviewSeq
        cache.overviewBusy = true
        emit()
        const promise = (async () => {
          const res = await invoke(api.overview)
          if (cache.disposed || seq !== cache.overviewSeq) return { ok: false, error: { message: 'superseded', code: 'superseded' }, superseded: true }
          cache.overviewBusy = false
          cache.overviewPromise = null
          let failureText = ''
          if (res.ok && isObj(res.value)) {
            const value = res.value
            if (value.error !== undefined && value.error !== null && value.error !== '') {
              // Legacy Hosts embedded a fatal error in a successful payload.
              failureText = errorOf(value.error).message
            } else {
              cache.overview = value
              cache.overviewAt = Date.now()
              cache.overviewError = ''
              if (!cache.settings && isObj(value.settings)) {
                cache.settings = value.settings
                cache.settingsAt = cache.overviewAt
                cache.settingsError = ''
              }
            }
          } else if (!res.ok) {
            failureText = errorOf(res.error).message
          } else {
            failureText = 'overview: malformed response'
          }
          if (failureText) {
            cache.overviewError = failureText || 'overview unavailable'
            emit()
            return { ok: false, error: { message: cache.overviewError, code: '' }, stale: !!cache.overview }
          }
          emit()
          return { ok: true, value: cache.overview }
        })()
        cache.overviewPromise = promise
        return promise
      }

      /* ---------------------------- reads: settings -------------------------- */

      function ensureSettings(force) {
        if (cache.disposed) return Promise.resolve({ ok: false, error: { message: 'disposed', code: 'disposed' }, disposed: true })
        const now = Date.now()
        if (!force && cache.settings && !cache.settingsError && now - cache.settingsAt < SETTINGS_TTL_MS) {
          return Promise.resolve({ ok: true, value: cache.settings })
        }
        if (!force && cache.settingsPromise) return cache.settingsPromise
        const seq = ++cache.settingsSeq
        cache.settingsBusy = true
        emit()
        const promise = (async () => {
          const res = await invoke(api.settings)
          if (cache.disposed || seq !== cache.settingsSeq) return { ok: false, error: { message: 'superseded', code: 'superseded' }, superseded: true }
          cache.settingsBusy = false
          cache.settingsPromise = null
          const flat = res.ok ? flattenSettings(res.value) : res
          if (flat.ok) {
            cache.settings = flat.value
            cache.settingsAt = Date.now()
            cache.settingsError = ''
            emit()
            return { ok: true, value: flat.value }
          }
          cache.settingsError = errorOf(flat.error).message || 'settings unavailable'
          emit()
          return { ok: false, error: flat.error || { message: cache.settingsError, code: '' } }
        })()
        cache.settingsPromise = promise
        return promise
      }

      /* ---------------------------- reads: history --------------------------- */

      function ensureHistory(force) {
        if (cache.disposed) return Promise.resolve({ ok: false, error: { message: 'disposed', code: 'disposed' }, disposed: true })
        const now = Date.now()
        if (!force && cache.history && !cache.historyError && now - cache.historyAt < HISTORY_TTL_MS) {
          return Promise.resolve({ ok: true, value: cache.history })
        }
        if (!force && cache.historyPromise) return cache.historyPromise
        const seq = ++cache.historySeq
        cache.historyBusy = true
        emit()
        const promise = (async () => {
          const res = await invoke(api.history)
          if (cache.disposed || seq !== cache.historySeq) return { ok: false, error: { message: 'superseded', code: 'superseded' }, superseded: true }
          cache.historyBusy = false
          cache.historyPromise = null
          const flat = res.ok ? flattenHistory(res.value) : res
          if (flat.ok) {
            cache.history = flat.value
            cache.historyAt = Date.now()
            cache.historyError = ''
            emit()
            return { ok: true, value: flat.value }
          }
          cache.historyError = errorOf(flat.error).message || 'history unavailable'
          emit()
          return { ok: false, error: flat.error || { message: cache.historyError, code: '' } }
        })()
        cache.historyPromise = promise
        return promise
      }

      /* ----------------------------- reads: report --------------------------- */

      function getReport(name) { return cache.reports.get(name) || null }

      function startReportRequest(name, call, refreshOverview) {
        const prev = cache.reports.get(name) || { report: null, error: '', at: 0, busy: false, stale: false }
        const seq = (cache.reportSeq.get(name) || 0) + 1
        cache.reportSeq.set(name, seq)
        cache.reports.set(name, { report: prev.report, error: '', at: prev.at, busy: true, stale: !!prev.stale })
        emit()
        const promise = (async () => {
          const res = await invoke(call)
          if (cache.disposed || (cache.reportSeq.get(name) || 0) !== seq) {
            return { ok: false, error: { message: 'superseded', code: 'superseded' }, superseded: true }
          }
          const flat = res.ok ? flattenReport(res.value) : res
          const cur = cache.reports.get(name) || prev
          if (flat.ok) {
            cache.reports.set(name, { report: flat.value, error: '', at: Date.now(), busy: false, stale: false })
            emit()
            if (refreshOverview !== false) {
              try { await ensureOverview(true) } catch (error) { /* overview error is stored by ensureOverview */ }
            }
            return { ok: true, value: flat.value }
          }
          cache.reports.set(name, { report: cur.report, error: errorOf(flat.error).message || 'report unavailable', at: cur.at, busy: false, stale: !!cur.report })
          emit()
          return { ok: false, error: flat.error || { message: 'report unavailable', code: '' } }
        })()
        cache.reportPromises.set(name, promise)
        promise.then(function () {
          if (cache.reportPromises.get(name) === promise) cache.reportPromises.delete(name)
        }, function () { /* invoke() never rejects, but never leak a rejection either */ })
        return promise
      }

      /** Cached inspection (Host-side cache semantics); optional force. */
      function inspect(name, options) {
        const opts = options || {}
        if (!name) return Promise.resolve({ ok: false, error: { message: 'missing bundle name', code: '' } })
        if (cache.disposed) return Promise.resolve({ ok: false, error: { message: 'disposed', code: 'disposed' }, disposed: true })
        const existing = cache.reports.get(name)
        const now = Date.now()
        if (opts.force === true) return startReportRequest(name, () => api.inspect(name), opts.refreshOverview !== false)
        if (existing && existing.report && !existing.error && now - existing.at < REPORT_TTL_MS) {
          return Promise.resolve({ ok: true, value: existing.report })
        }
        if (existing && existing.busy) {
          const inFlight = cache.reportPromises.get(name)
          if (inFlight) return inFlight
        }
        return startReportRequest(name, () => api.inspect(name), opts.refreshOverview !== false)
      }

      /**
       * Deep re-check: always calls the Host's recheck() (which bypasses the
       * Host cache) as a NEW request; an older in-flight request is superseded
       * and its late answer ignored. The previous report stays visible, marked
       * busy, until the new answer lands.
       */
      function recheck(name, options) {
        const opts = options || {}
        if (!name) return Promise.resolve({ ok: false, error: { message: 'missing bundle name', code: '' } })
        if (cache.disposed) return Promise.resolve({ ok: false, error: { message: 'disposed', code: 'disposed' }, disposed: true })
        return startReportRequest(name, () => api.recheck(name), opts.refreshOverview !== false)
      }

      /* ------------------------------- actions ------------------------------- */

      function previewNudge(name, mode) {
        if (cache.disposed) return Promise.resolve({ ok: false, error: { message: 'disposed', code: 'disposed' }, disposed: true })
        return invoke(() => api.previewNudge(name, mode)).then((res) => (res.ok ? flattenPreview(res.value) : res))
      }

      function refreshAfterNudge() {
        cache.historyAt = 0
        return Promise.all([
          ensureHistory(true).catch(function () { return null }),
          ensureOverview(true).catch(function () { return null }),
        ])
      }

      function nudge(name, mode) {
        if (cache.disposed) return Promise.resolve({ ok: false, error: { message: 'disposed', code: 'disposed' }, disposed: true })
        return invoke(() => api.nudge(name, mode)).then((res) => {
          const flat = res.ok ? flattenAction(res.value) : res
          if (flat.ok && str(flat.value && flat.value.outcome) !== 'blocked') return refreshAfterNudge().then(() => flat)
          return flat
        })
      }

      function confirmNudge(name, mode, confirmationToken) {
        if (cache.disposed) return Promise.resolve({ ok: false, error: { message: 'disposed', code: 'disposed' }, disposed: true })
        return invoke(() => api.confirmNudge(name, mode, confirmationToken)).then((res) => {
          const flat = res.ok ? flattenAction(res.value) : res
          if (flat.ok && str(flat.value && flat.value.outcome) !== 'blocked') return refreshAfterNudge().then(() => flat)
          return flat
        })
      }

      function dropReports() {
        cache.reports.clear()
        cache.reportPromises.clear()
        const keys = Array.from(cache.reportSeq.keys())
        for (let i = 0; i < keys.length; i += 1) cache.reportSeq.set(keys[i], (cache.reportSeq.get(keys[i]) || 0) + 1)
      }

      /**
       * saveSettings: on success the returned SettingsView replaces the cached
       * settings and the overview is re-read (forced) so grades/limits reflect
       * the new configuration. Report caches are dropped first because repo and
       * runtime overrides change what a report means.
       */
      function saveSettings(patch) {
        if (cache.disposed) return Promise.resolve({ ok: false, error: { message: 'disposed', code: 'disposed' }, disposed: true })
        return invoke(() => api.saveSettings(patch)).then((res) => {
          const flat = res.ok ? flattenSettings(res.value) : res
          if (!flat.ok) return flat
          cache.settings = flat.value
          cache.settingsAt = Date.now()
          cache.settingsError = ''
          dropReports()
          emit()
          return ensureOverview(true).then(() => ({ ok: true, value: flat.value }), () => ({ ok: true, value: flat.value }))
        })
      }

      /** setToken: never keeps the token; refreshes settings afterwards. */
      function setToken(token) {
        if (cache.disposed) return Promise.resolve({ ok: false, error: { message: 'disposed', code: 'disposed' }, disposed: true })
        return invoke(() => api.setToken(token)).then((res) => {
          const flat = res.ok ? flattenAction(res.value) : res
          if (!flat.ok) return flat
          return ensureSettings(true).then(() => flat, () => flat)
        })
      }

      /* ------------------------------ derivative ----------------------------- */

      function lookupBundle(name) {
        const bundles = cache.overview && Array.isArray(cache.overview.bundles) ? cache.overview.bundles : []
        for (let i = 0; i < bundles.length; i += 1) {
          if (bundles[i] && bundles[i].name === name) return bundles[i]
        }
        return null
      }

      function getOverviewRuntime() {
        const overview = cache.overview
        return {
          runtimeVersion: str(overview && overview.runtimeVersion),
          runtimeSource: str(overview && overview.runtimeSource),
          profile: str(overview && overview.profile),
          checkedAt: Number(overview && overview.checkedAt) || 0,
        }
      }

      function getHistoryEntries() {
        return cache.history && Array.isArray(cache.history.entries) ? cache.history.entries : []
      }

      function historyFor(name, report) {
        const entries = getHistoryEntries().filter((entry) => entry && entry.package === name)
        const sigs = []
        if (report) {
          if (report.signature) sigs.push(str(report.signature))
          if (report.legacySignature) sigs.push(str(report.legacySignature))
        }
        const matched = sigs.length > 0
          ? entries.filter((entry) => sigs.indexOf(str(entry.signature)) >= 0 || (entry.legacySignature && sigs.indexOf(str(entry.legacySignature)) >= 0))
          : entries
        return matched.slice().sort((a, b) => (Number(b && b.at) || 0) - (Number(a && a.at) || 0))
      }

      /**
       * Host change invalidation: drop overview/reports/history, bump their
       * sequences so late answers are ignored, and emit. Subscribers stay
       * attached; the cached settings survive because they are not part of the
       * inventory.
       */
      function invalidateAll() {
        if (cache.disposed) return
        cache.overviewSeq += 1
        cache.overview = null
        cache.overviewAt = 0
        cache.overviewError = ''
        cache.overviewBusy = false
        cache.overviewPromise = null
        cache.historySeq += 1
        cache.history = null
        cache.historyAt = 0
        cache.historyError = ''
        cache.historyBusy = false
        cache.historyPromise = null
        dropReports()
        emit()
      }

      function refreshAll() {
        return Promise.all([ensureOverview(true), ensureHistory(true), ensureSettings(true)])
      }

      function dispose() {
        if (cache.disposed) return
        cache.disposed = true
        cache.listeners.clear()
        cache.overviewSeq += 1
        cache.settingsSeq += 1
        cache.historySeq += 1
        const keys = Array.from(cache.reportSeq.keys())
        for (let i = 0; i < keys.length; i += 1) cache.reportSeq.set(keys[i], (cache.reportSeq.get(keys[i]) || 0) + 1)
        cache.overviewPromise = null
        cache.settingsPromise = null
        cache.historyPromise = null
        cache.reportPromises.clear()
      }

      return {
        subscribe, getVersion,
        ensureOverview, getOverview: () => cache.overview, getOverviewError: () => cache.overviewError,
        isOverviewBusy: () => cache.overviewBusy, getOverviewRuntime, lookupBundle,
        ensureSettings, getSettings: () => cache.settings, getSettingsError: () => cache.settingsError,
        isSettingsBusy: () => cache.settingsBusy,
        ensureHistory, getHistory: () => cache.history, getHistoryError: () => cache.historyError,
        isHistoryBusy: () => cache.historyBusy, getHistoryEntries, historyFor,
        getReport, inspect, recheck,
        previewNudge, nudge, confirmNudge, saveSettings, setToken,
        invalidateAll, refreshAll, dispose,
      }
    }


    /* --------------------------- label / enum mapping ----------------------- */

    const PROBE_KEYS = {
      probed: 'probe_probed',
      not_applicable: 'probe_not_applicable',
      not_detected: 'probe_not_detected',
      unavailable: 'probe_unavailable',
      timed_out: 'probe_timed_out',
      ambiguous: 'probe_ambiguous',
      skipped: 'probe_skipped',
      skip: 'probe_skipped',
      unknown: 'probe_unknown',
    }
    const DOMAIN_KEYS = {
      'version-admission': 'domain_version-admission',
      'runtime-api': 'domain_runtime-api',
      packaging: 'domain_packaging',
      manifest: 'domain_manifest',
      activation: 'domain_activation',
      advisory: 'domain_advisory',
    }
    const BLOCKER_KEYS = {
      not_red: 'blocker_not_red',
      repo_missing: 'blocker_repo_missing',
      repo_invalid: 'blocker_repo_invalid',
      cause_not_correlated: 'blocker_cause_not_correlated',
      evidence_incomplete: 'blocker_evidence_incomplete',
      runtime_override: 'blocker_runtime_override',
      exempted: 'blocker_exempted',
      unobserved_runtime: 'blocker_unobserved_runtime',
      category_draft_only: 'autoBlocker_category_draft_only',
      auto_disabled: 'autoBlocker_auto_disabled',
      draft_only: 'autoBlocker_draft_only',
      token_missing: 'autoBlocker_token_missing',
      token_unconfigured: 'autoBlocker_token_missing',
      storage_unavailable: 'autoBlocker_storage_unavailable',
      not_auto_mode: 'autoBlocker_not_auto_mode',
      privacy_blocked: 'autoBlocker_privacy_blocked',
      dedupe_open: 'autoBlocker_dedupe_open',
      daily_cap: 'autoBlocker_daily_cap',
      preview_expired: 'autoBlocker_preview_expired',
      preview_stale: 'autoBlocker_preview_stale',
      lock_busy: 'autoBlocker_lock_busy',
      already_filed: 'autoBlocker_already_filed',
      duplicate: 'autoBlocker_duplicate',
      preview_invalid: 'autoBlocker_preview_stale',
      report_missing: 'autoBlocker_preview_stale',
      repo_changed: 'autoBlocker_preview_stale',
      signature_changed: 'autoBlocker_preview_stale',
      content_changed: 'autoBlocker_preview_stale',
      settings_changed: 'autoBlocker_settings_changed',
      build_failed: 'autoBlocker_build_failed',
      in_progress: 'autoBlocker_lock_busy',
      mode_not_auto: 'autoBlocker_not_auto_mode',
      not_eligible: 'autoBlocker_not_eligible',
    }
    const RUNTIME_SOURCE_KEYS = {
      env: 'runtimeSource_env',
      resolve: 'runtimeSource_resolve',
      asar: 'runtimeSource_asar',
      config: 'runtimeSource_config',
      unknown: 'runtimeSource_unknown',
    }
    const TOKEN_SOURCE_KEYS = {
      store: 'tokenSource_store',
      file: 'tokenSource_file',
      env: 'tokenSource_env',
      environment: 'tokenSource_environment',
      memory: 'tokenSource_memory',
      none: 'tokenSource_none',
    }
    const WARNING_KEYS = {
      pluginmanagerunavailable: 'warning_pluginManagerUnavailable',
      pluginmanager: 'warning_pluginManagerUnavailable',
      inventoryunavailable: 'warning_pluginManagerUnavailable',
      profileunknown: 'warning_profileUnknown',
      profileunresolved: 'warning_profileUnresolved',
      statecorruptrebuilt: 'warning_stateCorrupt',
      statecorrupt: 'warning_stateCorrupt',
      staterecovered: 'warning_stateCorrupt',
      backuprebuilt: 'warning_stateCorrupt',
      memorymode: 'warning_storageMemory',
      storedegraded: 'warning_storageMemory',
      memoryonly: 'warning_storageMemory',
      storageunavailable: 'warning_storageMemory',
      runtimeunknown: 'warning_runtimeUnknown',
      runtimeunresolved: 'warning_runtimeUnknown',
      truncated: 'warning_truncated',
      inventorytruncated: 'warning_truncated',
      inventoryincomplete: 'warning_inventoryIncomplete',
    }

    const normalizedCode = (code) => str(code).toLowerCase().replace(/[^a-z0-9]/g, '')

    /** True when overview() reported that the plugin inventory service is unavailable. */
    function isPluginManagerUnavailable(overview) {
      const warnings = overview && Array.isArray(overview.warnings) ? overview.warnings : []
      return warnings.some((code) => {
        const key = normalizedCode(code)
        return key === 'pluginmanagerunavailable' || key === 'pluginmanager' || key === 'inventoryunavailable'
      })
    }

    function warningLabel(t, code) {
      const key = WARNING_KEYS[normalizedCode(code)]
      return key ? t(key) : t('warning_generic', { code: str(code) })
    }
    function blockerLabel(t, code) {
      const key = BLOCKER_KEYS[str(code)]
      return key ? t(key) : t('blocker_generic', { code: str(code) })
    }
    function domainLabel(t, domain) {
      const key = DOMAIN_KEYS[str(domain)]
      return key ? t(key) : (str(domain) ? t('domain_generic', { code: str(domain) }) : t('domain_unknown'))
    }
    function layerLabel(t, id) {
      return LAYERS.indexOf(id) >= 0 ? t('layer_' + id) : t('layer_unknown', { id: str(id) })
    }
    function probeLabel(t, probe) {
      const value = str(probe)
      if (!value) return t('probe_unknown')
      const key = PROBE_KEYS[value]
      return key ? t(key) : t('probe_generic', { code: value })
    }
    function runtimeSourceLabel(t, source) {
      const value = str(source)
      if (!value) return t('runtimeSource_unknown')
      const key = RUNTIME_SOURCE_KEYS[value]
      return key ? t(key) : t('runtimeSource_generic', { source: value })
    }
    function tokenSourceLabel(t, source) {
      const value = str(source)
      if (!value) return t('tokenSource_none')
      const key = TOKEN_SOURCE_KEYS[value.toLowerCase()]
      return key ? t(key) : t('tokenSource_generic', { source: value })
    }
    function modeLabel(t, mode) {
      return str(mode) === 'auto' ? t('mode_auto') : t('mode_draft')
    }
    function outcomeLabel(t, outcome, number) {
      const value = str(outcome)
      if (value === 'filed' && number !== null && number !== undefined && number !== '') {
        return t('outcome_filed_number', { number: String(number) })
      }
      return OUTCOMES.indexOf(value) >= 0 ? t('outcome_' + value) : (value || t('outcome_none'))
    }
    function outcomeTone(outcome) {
      const value = str(outcome)
      if (value === 'filed') return 'green'
      if (value === 'drafted') return 'brand'
      if (value === 'failed' || value === 'uncertain') return 'red'
      if (value === 'duplicate' || value === 'blocked' || value === 'preview_required') return 'yellow'
      return 'neutral'
    }
    function verdictReasonOf(report) {
      let reason = str(report && report.verdictReason)
      if (!reason && isObj(report && report.verdict)) reason = str(report.verdict.reason)
      return reason
    }
    function verdictTitleKey(reason) {
      return VERDICT_REASONS.indexOf(reason) >= 0 ? 'verdict_' + reason : 'verdict_unknown'
    }
    function verdictDescKey(reason) {
      return VERDICT_REASONS.indexOf(reason) >= 0 ? 'verdictDesc_' + reason : 'verdictDesc_unknown'
    }
    function blockerCodesFrom(report) {
      const raw = Array.isArray(report && report.blockers) ? report.blockers : []
      const codes = []
      for (let i = 0; i < raw.length; i += 1) {
        const item = raw[i]
        const code = typeof item === 'string' ? item : str(item && item.code)
        if (code && codes.indexOf(code) < 0) codes.push(code)
      }
      return codes
    }
    function stringCodes(value) {
      const raw = list(value)
      const codes = []
      for (let i = 0; i < raw.length; i += 1) {
        const item = raw[i]
        const code = typeof item === 'string' ? item : str(item && item.code)
        if (code && codes.indexOf(code) < 0) codes.push(code)
      }
      return codes
    }

    function normalizeCounts(counts, findings) {
      if (isObj(counts) && (typeof counts.fail === 'number' || typeof counts.warn === 'number' || typeof counts.info === 'number')) {
        return {
          fail: Math.max(0, Number(counts.fail) || 0),
          warn: Math.max(0, Number(counts.warn) || 0),
          info: Math.max(0, Number(counts.info) || 0),
        }
      }
      const out = { fail: 0, warn: 0, info: 0 }
      const items = Array.isArray(findings) ? findings : []
      for (let i = 0; i < items.length; i += 1) {
        const severity = severityOf(items[i] && items[i].severity)
        out[severity] += 1
      }
      return out
    }

    function normalizeCauses(report) {
      const raw = Array.isArray(report && report.causes) ? report.causes : []
      return raw.filter(isObj).map((cause, index) => ({
        id: str(cause.id) || ('cause-' + index),
        key: str(cause.key),
        domain: str(cause.domain),
        severity: cause.severity === 'warn' ? 'warn' : 'fail',
        title: str(cause.title) || str(cause.key),
        sideA: cause.sideA === true,
        sideB: cause.sideB === true,
        corroborated: cause.corroborated === true,
        findingCodes: Array.isArray(cause.findingCodes) ? cause.findingCodes.map(str).filter(Boolean) : [],
        evidence: Array.isArray(cause.evidence) ? cause.evidence.filter(isObj).map((ev) => ({
          side: str(ev.side) === 'B' ? 'B' : 'A',
          code: str(ev.code),
          message: str(ev.message),
          expected: str(ev.expected),
          actual: str(ev.actual),
          observed: ev.observed === true,
        })) : [],
      }))
    }

    const PROBE_FINE = ['probed', 'not_applicable', 'not_detected', 'unavailable', 'timed_out', 'ambiguous']

    /**
     * Four-layer coverage built from report.coverage.layers (status/probe/counts/
     * note) merged with report.layers[].findings. info never counts as failure:
     * fail/warn come only from fail/warn severities.
     */
    function normalizeCoverage(report) {
      const cov = isObj(report && report.coverage) ? report.coverage : null
      const layers = Array.isArray(report && report.layers) ? report.layers : []
      const covLayers = cov && Array.isArray(cov.layers) ? cov.layers : []
      const byId = {}
      const merge = (layer) => {
        if (!isObj(layer)) return
        let id = str(layer.id)
        if (LAYERS.indexOf(id) < 0) {
          // Accept a few obvious aliases without inventing coverage.
          if (id === 'plugin' || id === 'manifest') id = 'manifest'
          else if (id === 'resolve' || id === 'resolution') id = 'resolution'
          else if (id === 'symbols' || id === 'symbols-probe') id = 'symbols'
          else if (id === 'activation' || id === 'runtime') id = 'activation'
        }
        if (LAYERS.indexOf(id) < 0) return
        byId[id] = Object.assign({}, byId[id] || {}, layer, { id })
      }
      for (let i = 0; i < layers.length; i += 1) merge(layers[i])
      for (let i = 0; i < covLayers.length; i += 1) merge(covLayers[i])
      const out = LAYERS.map((id) => {
        const layer = byId[id] || {}
        const findings = Array.isArray(layer.findings) ? layer.findings : []
        let probe = str(layer.probe)
        if (!probe) probe = layer.status === 'skip' ? 'skipped' : 'probed'
        if (layer.status === 'skip' && (probe === 'probed' || probe === 'not_applicable')) probe = 'skipped'
        return {
          id,
          label: str(layer.label),
          status: statusOf(layer.status),
          probe,
          counts: normalizeCounts(layer.counts, findings),
          note: str(layer.note),
        }
      })
      let complete = false
      if (cov && typeof cov.complete === 'boolean') complete = cov.complete
      else complete = out.every((layer) => layer.probe === 'probed' || layer.probe === 'not_applicable')
      const notes = cov && Array.isArray(cov.notes) ? cov.notes.map(str).filter(Boolean) : []
      return { layers: out, complete, notes: notes }
    }

    function findingCounts(findings) {
      const out = { fail: 0, warn: 0, info: 0 }
      const items = Array.isArray(findings) ? findings : []
      for (let i = 0; i < items.length; i += 1) out[severityOf(items[i] && items[i].severity)] += 1
      return out
    }

    function sortedFindings(findings) {
      const rank = { fail: 0, warn: 1, info: 2 }
      return list(findings).filter(isObj).slice().sort((a, b) => rank[severityOf(a.severity)] - rank[severityOf(b.severity)])
    }

    /** Resolve subject name for bundle and row detail pages; null otherwise. */
    function subjectName(subject) {
      if (!isObj(subject)) return ''
      if (subject.kind !== 'bundle' && subject.kind !== 'row') return ''
      const pkg = subject.pkg
      if (!isObj(pkg) || !str(pkg.name)) return ''
      if (pkg.official === true) return ''
      if (str(pkg.name).indexOf('@deepseek-ai/') === 0) return ''
      return str(pkg.name)
    }

    /* ------------------------------ react hooks ----------------------------- */

    /** Re-render the calling component whenever the shared store changes. */
    function useStoreVersion(store) {
      return React.useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion)
    }

    /** Mutable mounted flag: async handlers must not setState after unmount. */
    function useAlive() {
      const ref = React.useRef(true)
      React.useEffect(() => {
        ref.current = true
        return () => { ref.current = false }
      }, [])
      return ref
    }

    /* --------------------------------- icons -------------------------------- */

    const ICONS = {
      sliders: ['M2 4h12', 'M2 8h12', 'M2 12h12', 'M3.6 4a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0-2.8 0', 'M9.6 8a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0-2.8 0', 'M5.6 12a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0-2.8 0'],
      refresh: ['M13 8a5 5 0 1 1-1.46-3.54', 'M13 2.6V5h-2.4'],
      search: ['M7 2.8a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4Z', 'M10.2 10.2 13.5 13.5'],
      copy: ['M5.2 5.2h7.3a1 1 0 0 1 1 1v7.3a1 1 0 0 1-1 1H5.2a1 1 0 0 1-1-1V6.2a1 1 0 0 1 1-1Z', 'M11 5.2V3.9a1 1 0 0 0-1-1H3.7a1 1 0 0 0-1 1V10a1 1 0 0 0 1 1h1.5'],
      check: ['M3 8.4l3.1 3.1L13 4.7'],
      external: ['M6.6 3.5H3.7a1.1 1.1 0 0 0-1.1 1.1v7.7a1.1 1.1 0 0 0 1.1 1.1h7.7a1.1 1.1 0 0 0 1.1-1.1V9.4', 'M9.2 2.6h4.2v4.2', 'M13.4 2.6 7.6 8.4'],
      close: ['M3.6 3.6l8.8 8.8', 'M12.4 3.6l-8.8 8.8'],
      alert: ['M8 2.3l6 10.4H2L8 2.3Z', 'M8 6.2v3.2', 'M8 11.2v.2'],
      info: ['M8 2.2a5.8 5.8 0 1 0 0 11.6A5.8 5.8 0 0 0 8 2.2Z', 'M8 7.2v3.8', 'M8 4.8v.2'],
      shield: ['M8 1.9l4.8 1.9v4.1c0 2.9-2.1 4.9-4.8 6-2.7-1.1-4.8-3.1-4.8-6V3.8L8 1.9Z', 'M5.7 8l1.7 1.7 3-3.3'],
      link: ['M6.7 9.3l2.6-2.6', 'M5.5 7.5 4 9a2.1 2.1 0 0 0 3 3l1.5-1.5', 'M10.5 8.5 12 7a2.1 2.1 0 0 0-3-3L7.5 5.5'],
      lock: ['M3.6 7.1h8.8a1 1 0 0 1 1 1v5.3a1 1 0 0 1-1 1H3.6a1 1 0 0 1-1-1V8.1a1 1 0 0 1 1-1Z', 'M5.4 7.1V5a2.6 2.6 0 0 1 5.2 0v2.1'],
      stop: ['M4.2 4.2h7.6v7.6H4.2Z'],
      clock: ['M8 2.2a5.8 5.8 0 1 0 0 11.6A5.8 5.8 0 0 0 8 2.2Z', 'M8 4.8V8l2.2 1.4'],
      draft: ['M9.5 2.5h-5a1.2 1.2 0 0 0-1.2 1.2v8.6a1.2 1.2 0 0 0 1.2 1.2h7a1.2 1.2 0 0 0 1.2-1.2V5.7l-3.2-3.2Z', 'M9.3 2.7v3.1h3.2', 'M5.6 8.2h4.8', 'M5.6 10.7h3.4'],
      send: ['M13.6 2.4 1.9 7.1l4.3 1.5 1.5 4.3 5.9-10.5Z', 'M6.2 8.6 13.6 2.4'],
      chevron: ['M4.2 6.2 8 10l3.8-3.8'],
    }

    function Icon(props) {
      const paths = ICONS[props.name] || ICONS.info
      const size = props.size || 14
      return h('svg', {
        className: 'jpj-icon', viewBox: '0 0 16 16', width: size, height: size,
        'aria-hidden': 'true', focusable: 'false',
      }, paths.map((d, index) => h('path', {
        key: index, d, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5,
        strokeLinecap: 'round', strokeLinejoin: 'round',
      })))
    }

    /* ------------------------------- UI atoms ------------------------------- */

    function Tag(props) {
      return h('span', {
        className: 'jpj-tag jpj-tag-' + (props.tone || 'neutral') + (props.className ? ' ' + props.className : ''),
      }, props.children)
    }

    function GradeTag(props) {
      const t = props.t
      const grade = gradeOf(props.grade)
      return h('span', {
        className: 'jpj-grade ' + (props.large ? 'jpj-grade-lg ' : '') + 'jpj-grade-' + (grade === 'unknown' ? 'unknown' : grade),
        'data-grade': grade,
      }, h('span', { className: 'jpj-dot', 'aria-hidden': 'true' }), t('grade_' + grade))
    }

    /**
     * Inline notice with live-region semantics. Errors use role=alert (assertive);
     * everything else uses role=status (polite). `alert: true` lets a warning or
     * neutral message be announced assertively when it reports a failed action.
     */
    function Notice(props) {
      const tone = props.tone || 'info'
      const alert = props.alert === true || tone === 'error'
      const attrs = alert
        ? { role: 'alert', 'aria-live': 'assertive', 'aria-atomic': 'true' }
        : { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }
      const iconName = tone === 'ok' ? 'check' : (tone === 'error' || tone === 'warn') ? 'alert' : 'info'
      return h('div', Object.assign({ className: 'jpj-notice jpj-notice-' + tone, 'data-tone': tone }, attrs),
        h('span', { className: 'jpj-notice-icon', 'aria-hidden': 'true' }, h(Icon, { name: iconName, size: 15 })),
        h('div', { className: 'jpj-notice-body' },
          props.title ? h('div', { className: 'jpj-notice-title' }, props.title) : null,
          props.children !== undefined && props.children !== null && props.children !== false
            ? h('div', { className: 'jpj-notice-text' }, props.children) : null,
          props.actions ? h('div', { className: 'jpj-notice-actions' }, props.actions) : null))
    }

    /**
     * Copy button whose label only turns into "Copied" after the clipboard write
     * really resolved. Failure shows "Copy failed — try again" in the button and
     * announces the state through a hidden polite live region.
     */
    function CopyButton(props) {
      const { t, text } = props
      const [status, setStatus] = React.useState('idle') // idle | busy | copied | failed
      const alive = useAlive()
      const timer = React.useRef(null)
      React.useEffect(() => { setStatus('idle') }, [text])
      React.useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
      const onClick = React.useCallback(async () => {
        if (status === 'busy' || !text) return
        setStatus('busy')
        const ok = await copyText(text)
        if (!alive.current) return
        setStatus(ok ? 'copied' : 'failed')
        if (ok && typeof props.onCopied === 'function') { try { props.onCopied() } catch (error) { /* ignore */ } }
        if (!ok && typeof props.onFailed === 'function') { try { props.onFailed() } catch (error) { /* ignore */ } }
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => { if (alive.current) setStatus('idle') }, ok ? 2600 : 6000)
      }, [status, text, alive, props.onCopied, props.onFailed])
      const label = status === 'copied' ? (props.copiedLabel || t('copied'))
        : status === 'failed' ? t('copyFailedShort')
        : status === 'busy' ? t('copying')
        : props.label
      const iconName = status === 'copied' ? 'check' : status === 'failed' ? 'alert' : 'copy'
      return h('span', { className: 'jpj-copy' },
        h('button', {
          type: 'button',
          className: (props.className || 'jpj-btn') + (status === 'failed' ? ' jpj-copy-failed' : ''),
          disabled: props.disabled === true || status === 'busy' || !text,
          'aria-label': props.ariaLabel || undefined,
          'data-copy-state': status,
          onClick,
        }, h(Icon, { name: iconName, size: 13 }), h('span', null, label)),
        h('span', { className: 'jpj-sr-only', role: 'status', 'aria-live': 'polite' },
          status === 'copied' ? t('copied') : status === 'failed' ? t('copyFailedShort') : ''))
    }

    /** Copy button + manual-copy textarea fallback shown only after a real failure. */
    function CopyWithFallback(props) {
      const { t, text } = props
      const [failed, setFailed] = React.useState(false)
      React.useEffect(() => { setFailed(false) }, [text])
      return h('div', { className: 'jpj-stack' },
        h(CopyButton, {
          t, text, label: props.label, className: props.className || 'jpj-btn',
          ariaLabel: props.ariaLabel, disabled: props.disabled,
          onCopied: () => setFailed(false), onFailed: () => setFailed(true),
        }),
        failed ? h('div', { className: 'jpj-stack' },
          h('p', { className: 'jpj-hint', role: 'alert' }, t('copyFailedHint')),
          h('textarea', {
            className: 'jpj-copy-fallback',
            readOnly: true,
            rows: props.rows || 5,
            value: text,
            'aria-label': props.textareaLabel || t('diagnosticTextareaLabel'),
            onFocus: (event) => { try { event.target.select() } catch (error) { /* ignore */ } },
          })) : null)
    }

    /** Factor A/B status pill used in list rows. */
    function FactorPill(props) {
      const { t, side, value } = props
      const raw = typeof value === 'string' ? value : (isObj(value) ? str(value.status) : '')
      const status = raw ? sideStatusOf(raw) : ''
      const tone = status ? toneOfStatus(status) : 'neutral'
      const text = status ? t('status_' + status) : '—'
      return h('span', {
        className: 'jpj-factor-pill', 'data-tone': tone, 'data-factor': side,
        'aria-label': t('factorPillAria', { side, status: text }),
      },
        h('span', { className: 'jpj-factor-pill-key', 'aria-hidden': 'true' }, side),
        h('span', null, text))
    }

    /** Factor A/B card in the detail section: status, counts, first 3 reasons. */
    function FactorCard(props) {
      const { t, side, title, subtitle, factor } = props
      const status = sideStatusOf(factor)
      const reasons = isObj(factor) && Array.isArray(factor.reasons) ? factor.reasons.map(str).filter(Boolean) : []
      const counts = isObj(factor) ? normalizeCounts(factor.counts, []) : { fail: 0, warn: 0, info: 0 }
      const top = reasons.slice(0, 3)
      return h('div', { className: 'jpj-factor', 'data-factor': side, 'data-status': status },
        h('div', { className: 'jpj-factor-head' },
          h('span', { className: 'jpj-factor-key', 'aria-hidden': 'true' }, side),
          h('div', { className: 'jpj-factor-titles' },
            h('h4', { className: 'jpj-factor-title' }, title),
            h('p', { className: 'jpj-factor-sub' }, subtitle)),
          h('span', { className: 'jpj-factor-status' }, h(Tag, { tone: toneOfStatus(status) }, t('status_' + status)))),
        h('p', { className: 'jpj-factor-counts' }, t('factorCounts', {
          fail: String(counts.fail), warn: String(counts.warn), info: String(counts.info),
        })),
        top.length > 0
          ? h('ul', { className: 'jpj-reasons', 'aria-label': t('factorReasonsAria', { side, title }) },
            top.map((reason, index) => h('li', { key: index }, h('span', { lang: 'en' }, reason))))
          : h('p', { className: 'jpj-muted' }, status === 'pass' ? t('factorNoIssues') : (status === 'unknown' ? t('factorUnknown') : t('factorNoReasons'))),
        reasons.length > 3
          ? h('p', { className: 'jpj-factor-more' }, t('factorReasonsMore', { count: String(reasons.length - 3) }))
          : null)
    }

    /* ------------------------------ causes list ----------------------------- */

    function EvidenceItem(props) {
      const { t, ev } = props
      const message = str(ev.message)
      const expected = str(ev.expected)
      const actual = str(ev.actual)
      const code = str(ev.code)
      return h('li', { className: 'jpj-evidence-item', 'data-side': ev.side },
        h('div', { className: 'jpj-evidence-head' },
          h('span', { className: 'jpj-side-chip', 'aria-hidden': 'true' }, ev.side),
          h('span', { className: 'jpj-chip' }, ev.side === 'B' ? t('causeSideB') : t('causeSideA')),
          code ? h('code', { className: 'jpj-code', lang: 'en' }, code) : null,
          ev.observed === true
            ? h('span', { className: 'jpj-chip jpj-chip-ok' }, t('evidenceObserved'))
            : h('span', { className: 'jpj-chip' }, t('evidenceDeclared'))),
        message ? h('p', { className: 'jpj-evidence-msg', lang: 'en' }, message) : null,
        expected || actual ? h('div', { className: 'jpj-kv' },
          expected ? h('span', { className: 'jpj-k' }, t('expectedLabel')) : null,
          expected ? h('span', { className: 'jpj-v jpj-mono', lang: 'en' }, expected) : null,
          actual ? h('span', { className: 'jpj-k' }, t('actualLabel')) : null,
          actual ? h('span', { className: 'jpj-v jpj-mono', lang: 'en' }, actual) : null) : null)
    }

    function CauseItem(props) {
      const { t, cause, primary } = props
      const severity = cause.severity === 'warn' ? 'warn' : 'fail'
      const sides = []
      if (cause.sideA) sides.push(t('causeSideA'))
      if (cause.sideB) sides.push(t('causeSideB'))
      return h('li', { className: 'jpj-cause', 'data-severity': severity },
        h('div', { className: 'jpj-cause-head' },
          h(Tag, { tone: severity === 'warn' ? 'yellow' : 'red' }, t('severity_' + severity)),
          h('h5', { className: 'jpj-cause-title' }, cause.title || cause.key || t('causeUntitled')),
          primary ? h('span', { className: 'jpj-chip jpj-chip-brand' }, t('primaryCauseTag')) : null,
          cause.corroborated ? h('span', { className: 'jpj-chip jpj-chip-ok' }, t('causeCorroborated')) : null),
        h('div', { className: 'jpj-cause-meta' },
          cause.domain ? h('span', { className: 'jpj-chip' }, domainLabel(t, cause.domain)) : null,
          sides.length > 0 ? h('span', null, t('causeSides', { sides: sides.join(' + ') })) : null,
          cause.evidence.length > 0 ? h('span', null, t('causeEvidenceCount', { count: String(cause.evidence.length) })) : null),
        cause.evidence.length > 0
          ? h('ul', { className: 'jpj-evidence' }, cause.evidence.map((ev, index) => h(EvidenceItem, { key: index, t, ev })))
          : null,
        cause.findingCodes.length > 0
          ? h('div', { className: 'jpj-cause-meta' },
            h('span', { className: 'jpj-code', lang: 'en' }, t('causeFindingCodes', { codes: cause.findingCodes.join(', ') })))
          : null)
    }

    function CauseList(props) {
      const { t, causes, titleId } = props
      return h('section', { className: 'jpj-subblock', 'aria-labelledby': titleId, 'data-jpj-causes': 'true' },
        h('h4', { className: 'jpj-h4', id: titleId }, t('causesTitle', { count: String(causes.length) })),
        causes.length === 0
          ? h('p', { className: 'jpj-muted' }, t('causesNone'))
          : h('ol', { className: 'jpj-causes' },
            causes.map((cause, index) => h(CauseItem, {
              key: cause.id + ':' + index, t, cause, primary: index === 0,
            }))))
    }

    /* --------------------------- coverage + findings ------------------------ */

    function CoverageBlock(props) {
      const { t, coverage, titleId } = props
      const unverified = coverage.layers.filter((layer) => layer.probe !== 'probed' && layer.probe !== 'not_applicable')
      return h('section', { className: 'jpj-subblock', 'aria-labelledby': titleId, 'data-jpj-coverage': 'true' },
        h('div', { className: 'jpj-row' },
          h('h4', { className: 'jpj-h4', id: titleId }, t('coverageTitle')),
          h(Tag, { tone: coverage.complete ? 'green' : 'yellow' },
            coverage.complete ? t('coverageComplete') : t('coverageIncomplete'))),
        h('ul', { className: 'jpj-layers', 'aria-label': t('coverageTitle') },
          coverage.layers.map((layer) => h('li', {
            key: layer.id, className: 'jpj-layer', 'data-status': layer.status, 'data-probe': layer.probe,
          },
            h('span', { className: 'jpj-layer-name' }, layerLabel(t, layer.id)),
            h(Tag, { tone: toneOfStatus(layer.status) }, t('status_' + layer.status)),
            h('span', { className: 'jpj-chip' }, probeLabel(t, layer.probe)),
            h('span', { className: 'jpj-layer-counts' }, t('layerCounts', {
              fail: String(layer.counts.fail), warn: String(layer.counts.warn), info: String(layer.counts.info),
            })),
            layer.note ? h('span', { className: 'jpj-layer-note', lang: 'en' }, layer.note) : null))),
        unverified.length > 0
          ? h(Notice, { t, tone: 'warn', title: t('unverifiedTitle') },
            h('div', null,
              h('p', { className: 'jpj-hint' }, t('unverifiedHint')),
              h('ul', null, unverified.map((layer) => h('li', { key: layer.id },
                t('unverifiedItem', { layer: layerLabel(t, layer.id), probe: probeLabel(t, layer.probe) }))))))
          : null,
        coverage.notes.length > 0
          ? h('div', { className: 'jpj-subblock' },
            h('span', { className: 'jpj-field-label' }, t('coverageNoteLabel')),
            h('ul', { className: 'jpj-notes' }, coverage.notes.map((note, index) => h('li', { key: index, lang: 'en' }, note))))
          : null,
        h('p', { className: 'jpj-hint' }, t('coverageScopeNote')))
    }

    function FindingItem(props) {
      const { t, finding } = props
      const severity = severityOf(finding && finding.severity)
      const expected = str(finding && finding.expected)
      const actual = str(finding && finding.actual)
      const hint = str(finding && finding.hint)
      const code = str(finding && finding.code)
      const layer = str(finding && finding.layer)
      const domain = str(finding && finding.domain)
      return h('li', { className: 'jpj-finding', 'data-severity': severity },
        h('div', { className: 'jpj-finding-head' },
          h('span', { className: 'jpj-sev jpj-sev-' + severity }, t('severity_' + severity)),
          code ? h('code', { className: 'jpj-code', lang: 'en' }, code) : null,
          finding && finding.observed === true ? h('span', { className: 'jpj-chip jpj-chip-ok' }, t('observedTag')) : null,
          finding && finding.admissionInput === false ? h('span', { className: 'jpj-chip' }, t('advisoryTag')) : null,
          domain ? h('span', { className: 'jpj-chip' }, domainLabel(t, domain)) : null,
          layer ? h('span', { className: 'jpj-chip' }, t('findingsLayerLabel', { layer: layerLabel(t, layer) })) : null),
        h('div', { className: 'jpj-finding-msg', lang: 'en' }, str(finding && finding.message) || code),
        expected || actual ? h('div', { className: 'jpj-kv' },
          expected ? h('span', { className: 'jpj-k' }, t('expectedLabel')) : null,
          expected ? h('span', { className: 'jpj-v jpj-mono', lang: 'en' }, expected) : null,
          actual ? h('span', { className: 'jpj-k' }, t('actualLabel')) : null,
          actual ? h('span', { className: 'jpj-v jpj-mono', lang: 'en' }, actual) : null) : null,
        hint ? h('div', { className: 'jpj-kv' },
          h('span', { className: 'jpj-k' }, t('hintLabel')),
          h('span', { className: 'jpj-v jpj-mono', lang: 'en' }, hint)) : null)
    }

    /** Collapsible raw findings: technical message/expected/actual stay verbatim. */
    function FindingsBlock(props) {
      const { t, report, findings } = props
      const sorted = sortedFindings(findings)
      const counts = findingCounts(sorted)
      const activation = isObj(report && report.activation) ? report.activation : null
      const failedRows = activation ? list(activation.rows).filter((row) => str(row && row.fiberPhase) === 'failed') : []
      return h('details', { className: 'jpj-details', 'data-jpj-findings': 'true' },
        h('summary', { className: 'jpj-summary' },
          h('span', null, t('findingsSummary', { count: String(sorted.length) })),
          h('span', { className: 'jpj-summary-meta' }, t('findingsSummaryMeta', {
            fail: String(counts.fail), warn: String(counts.warn), info: String(counts.info),
          }))),
        h('div', { className: 'jpj-details-body' },
          sorted.length === 0
            ? h('p', { className: 'jpj-muted' }, t('findingsEmpty'))
            : h('ul', { className: 'jpj-findings' }, sorted.map((finding, index) => h(FindingItem, {
              key: (str(finding.code) || 'finding') + ':' + index, t, finding,
            }))),
          failedRows.length > 0
            ? h('p', { className: 'jpj-hint' }, t('activationFailedRows', { rows: failedRows.map((row) => str(row && row.rowId)).join(', ') }))
            : null,
          activation && activation.error
            ? h('div', { className: 'jpj-activation' },
              h('span', { className: 'jpj-field-label' }, t('activationErrorLabel')),
              h('pre', { className: 'jpj-pre-inline', lang: 'en' }, str(activation.error)))
            : null))
    }


    /* ---------------------------- nudge controller -------------------------- */

    /**
     * Build a preview-shaped object from a nudge()/confirmNudge() result so the
     * same NudgePreview surface can show the returned issue title/body and the
     * draft fallback URL. Never carries a confirmation token.
     */
    function previewFromResult(result, base, fallbackRepo) {
      const value = isObj(result) ? result : {}
      const issue = isObj(value.issue) ? value.issue : {}
      const baseObj = isObj(base) ? base : {}
      const outcome = str(value.outcome)
      const urlCandidate = str(value.draftUrl) || (outcome === 'drafted' ? str(value.url) : '') ||
        (value.draftFallback === true ? str(value.url) : '') || str(baseObj.draftUrl)
      const duplicate = outcome === 'duplicate' || value.duplicate === true
      return {
        repo: str(value.repo || baseObj.repo || fallbackRepo) || null,
        repoVia: str(value.repoVia || value.repoSource || baseObj.repoVia) || null,
        title: str(issue.title || baseObj.title),
        body: str(issue.body || baseObj.body),
        draftUrl: safeUrl(urlCandidate) || null,
        draftUrlTruncated: value.draftUrlTruncated === true || baseObj.draftUrlTruncated === true,
        mode: str(value.mode || baseObj.mode) || 'draft',
        eligible: typeof value.eligible === 'boolean' ? value.eligible : baseObj.eligible === true,
        blockers: stringCodes(value.blockers !== undefined ? value.blockers : baseObj.blockers),
        autoBlockers: stringCodes(value.autoBlockers !== undefined ? value.autoBlockers : baseObj.autoBlockers),
        duplicate: duplicate,
        existingUrl: safeUrl(value.existingUrl) || safeUrl(duplicate ? value.url : '') || (baseObj.duplicate === true ? safeUrl(baseObj.existingUrl) : '') || '',
        existingNumber: value.existingNumber !== undefined && value.existingNumber !== null
          ? value.existingNumber
          : (baseObj.existingNumber !== undefined && baseObj.existingNumber !== null ? baseObj.existingNumber : null),
        allowedAt: Number(value.allowedAt || baseObj.allowedAt) || null,
        autoReady: false,
        confirmationToken: null,
        expiresAt: null,
        daily: isObj(baseObj.daily) ? baseObj.daily : null,
        message: str(value.message),
        issue: issue,
      }
    }

    function uniqueCodes() {
      const out = []
      for (let i = 0; i < arguments.length; i += 1) {
        const codes = stringCodes(arguments[i])
        for (let j = 0; j < codes.length; j += 1) if (out.indexOf(codes[j]) < 0) out.push(codes[j])
      }
      return out
    }

    /** Machine codes for a blocked action: Host `blockers` plus its single `reason`. */
    function actionBlockerCodes(value) {
      const v = isObj(value) ? value : {}
      return uniqueCodes(stringCodes(v.blockers), v.reason ? [str(v.reason)] : [])
    }

    /**
     * Shared draft/preview/confirm state machine. Used by the detail Section and
     * the Tab rows; it never opens windows and never submits without an explicit
     * confirm click on a Host-issued, one-time confirmation token.
     */
    function useNudgeController(store, t) {
      const [panel, setPanel] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const panelRef = React.useRef(null)
      const seqRef = React.useRef(0)
      const tRef = React.useRef(t)
      tRef.current = t
      const alive = useAlive()

      const applyPanel = React.useCallback((next) => { panelRef.current = next; setPanel(next) }, [])
      const dismissNotice = React.useCallback(() => { setNotice(null) }, [])
      const cancel = React.useCallback(() => { seqRef.current += 1; applyPanel(null) }, [applyPanel])

      /** "Generate draft" (Tab row or Section primary in draft mode). */
      const startDraft = React.useCallback(async (name) => {
        if (!name) return
        const tr = tRef.current
        const id = seqRef.current + 1
        seqRef.current = id
        setNotice(null)
        applyPanel({ id, name, mode: 'draft', loading: true, preview: null, busy: false, draftBusy: true, result: null, error: '' })
        const res = await store.nudge(name, 'draft')
        if (!alive.current || seqRef.current !== id) return
        if (!res.ok) {
          applyPanel(null)
          setNotice({ tone: 'error', title: tr('draftErrorTitle'), text: errorText(tr, res.error) })
          return
        }
        const value = isObj(res.value) ? res.value : {}
        const outcome = str(value.outcome)
        if (outcome === 'drafted') {
          applyPanel({
            id, name, mode: 'draft', loading: false, preview: previewFromResult(value, null, ''),
            busy: false, draftBusy: false, result: { outcome: 'drafted', message: str(value.message) }, error: '',
          })
          return
        }
        if (outcome === 'preview_required' && isObj(value.preview)) {
          applyPanel({
            id, name, mode: 'auto', loading: false, preview: Object.assign({}, value.preview, { mode: 'auto' }),
            busy: false, draftBusy: false, result: null, error: '',
          })
          return
        }
        if (outcome === 'blocked') {
          applyPanel(null)
          setNotice({
            tone: 'warn', alert: true, title: tr('resultBlockedTitle'), text: str(value.message),
            blockers: actionBlockerCodes(value),
            url: safeUrl(value.existingUrl), linkLabel: tr('openExistingIssue'),
          })
          return
        }
        applyPanel({
          id, name, mode: 'draft', loading: false, preview: previewFromResult(value, null, ''),
          busy: false, draftBusy: false, result: { outcome: outcome || 'blocked', message: str(value.message) }, error: '',
        })
      }, [store, applyPanel, alive])

      /** "Preview & submit": read-only Host preview for auto mode. */
      const startPreview = React.useCallback(async (name) => {
        if (!name) return
        const tr = tRef.current
        const id = seqRef.current + 1
        seqRef.current = id
        setNotice(null)
        applyPanel({ id, name, mode: 'auto', loading: true, preview: null, busy: false, draftBusy: false, result: null, error: '' })
        const res = await store.previewNudge(name, 'auto')
        if (!alive.current || seqRef.current !== id) return
        if (!res.ok) {
          applyPanel(null)
          setNotice({ tone: 'error', title: tr('previewErrorTitle'), text: errorText(tr, res.error) })
          return
        }
        applyPanel({
          id, name, mode: 'auto', loading: false,
          preview: Object.assign({}, res.value, { mode: 'auto' }),
          busy: false, draftBusy: false, result: null, error: '',
        })
      }, [store, applyPanel, alive])

      /** Secondary button inside the preview: generate a draft, keep the panel. */
      const draftFromPanel = React.useCallback(async () => {
        const cur = panelRef.current
        if (!cur || cur.loading || cur.busy || cur.draftBusy) return
        const tr = tRef.current
        const id = cur.id
        applyPanel(Object.assign({}, cur, { draftBusy: true, error: '' }))
        const res = await store.nudge(cur.name, 'draft')
        if (!alive.current || seqRef.current !== id) return
        const latest = panelRef.current
        if (!latest || latest.id !== id) return
        if (!res.ok) {
          applyPanel(Object.assign({}, latest, { draftBusy: false, error: errorText(tr, res.error) }))
          return
        }
        const value = isObj(res.value) ? res.value : {}
        const outcome = str(value.outcome)
        if (outcome === 'drafted') {
          const issue = isObj(value.issue) ? value.issue : {}
          const draftUrl = safeUrl(value.draftUrl || value.url) || (latest.preview && safeUrl(latest.preview.draftUrl)) || null
          const nextPreview = Object.assign({}, latest.preview || {}, {
            draftUrl: draftUrl,
            title: str(issue.title) || (latest.preview && latest.preview.title) || '',
            body: str(issue.body) || (latest.preview && latest.preview.body) || '',
          })
          applyPanel(Object.assign({}, latest, {
            draftBusy: false, error: '', preview: nextPreview,
            result: { outcome: 'drafted', message: str(value.message) },
          }))
          return
        }
        applyPanel(Object.assign({}, latest, {
          draftBusy: false, error: '',
          result: { outcome: outcome || 'blocked', message: str(value.message), blockers: actionBlockerCodes(value) },
        }))
      }, [store, applyPanel, alive])

      /** Explicit confirmation click: confirmNudge(name,'auto',confirmationToken). */
      const confirm = React.useCallback(async () => {
        const cur = panelRef.current
        if (!cur || cur.loading || cur.busy || cur.draftBusy || !isObj(cur.preview)) return
        const tr = tRef.current
        const preview = cur.preview
        if (str(preview.mode) !== 'auto' || preview.autoReady !== true || !str(preview.confirmationToken)) return
        const id = cur.id
        applyPanel(Object.assign({}, cur, { busy: true, error: '', result: null }))
        const res = await store.confirmNudge(cur.name, 'auto', preview.confirmationToken)
        if (!alive.current || seqRef.current !== id) return
        const latest = panelRef.current
        if (!latest || latest.id !== id) return
        if (!res.ok) {
          applyPanel(Object.assign({}, latest, { busy: false, error: errorText(tr, res.error) }))
          return
        }
        const value = isObj(res.value) ? res.value : {}
        const outcome = str(value.outcome)
        if (outcome === 'filed') {
          seqRef.current += 1
          applyPanel(null)
          setNotice({
            tone: 'ok', title: outcomeLabel(tr, 'filed', value.number), text: tr('resultFiledBody'),
            url: safeUrl(value.url), linkLabel: tr('resultFiledLink'),
          })
          return
        }
        if (outcome === 'failed' || outcome === 'uncertain' || outcome === 'duplicate') {
          const built = previewFromResult(value, preview, '')
          built.mode = 'auto'
          applyPanel(Object.assign({}, latest, {
            busy: false, error: '', preview: built,
            result: { outcome, message: str(value.message) },
          }))
          return
        }
        if (outcome === 'preview_required' && isObj(value.preview)) {
          applyPanel(Object.assign({}, latest, {
            busy: false, error: '', preview: Object.assign({}, value.preview, { mode: 'auto' }), result: null,
          }))
          return
        }
        // blocked / drafted / unknown: the presented token is consumed or
        // stale, so the panel drops it and reports the outcome explicitly.
        const keepDuplicate = (value.duplicate === true || safeUrl(value.existingUrl))
          ? previewFromResult(value, latest.preview || {}, '')
          : {}
        const spent = Object.assign({}, latest.preview || {}, keepDuplicate, { confirmationToken: null, autoReady: false, expiresAt: null })
        applyPanel(Object.assign({}, latest, {
          busy: false, error: '', preview: spent,
          result: { outcome: outcome || 'blocked', message: str(value.message), blockers: actionBlockerCodes(value) },
        }))
      }, [store, applyPanel, alive])

      return { panel, notice, dismissNotice, cancel, startDraft, startPreview, draftFromPanel, confirm }
    }

    /** Result notice shown inside the preview panel (failed/uncertain/blocked/...). */
    function previewResultNotice(t, result, preview) {
      const outcome = str(result && result.outcome)
      const raw = str(result && result.message)
      const rawLine = raw ? h('p', { className: 'jpj-hint', lang: 'en' }, raw) : null
      if (outcome === 'drafted') {
        return h(Notice, { t, tone: 'ok', title: t('resultDraftTitle') }, t('previewDraftHint'))
      }
      if (outcome === 'failed') {
        return h(Notice, { t, tone: 'error', title: t('resultFailedTitle') },
          h('div', null, h('p', { className: 'jpj-hint' }, t('resultDraftFallback')), rawLine))
      }
      if (outcome === 'uncertain') {
        const repoParts = preview && preview.repo ? str(preview.repo).split('/') : []
        const repoIssues = repoParts.length === 2 && validRepoPair(repoParts[0], repoParts[1])
          ? 'https://github.com/' + repoParts[0] + '/' + repoParts[1] + '/issues'
          : ''
        return h(Notice, { t, tone: 'error', title: t('resultUncertainTitle') },
          h('div', null,
            h('p', { className: 'jpj-hint' }, t('resultUncertainBody')),
            rawLine,
            safeUrl(repoIssues)
              ? h('p', { className: 'jpj-hint' }, h('a', {
                className: 'jpj-link jpj-link-inline', href: repoIssues, target: '_blank', rel: 'noopener noreferrer',
              }, h(Icon, { name: 'external', size: 12 }), t('resultOpenRepoIssues')))
              : null))
      }
      if (outcome === 'blocked') {
        const codes = stringCodes(result && result.blockers)
        return h(Notice, { t, tone: 'warn', alert: true, title: t('resultBlockedTitle') },
          h('div', null,
            h('p', { className: 'jpj-hint' }, t('resultBlockedBody')),
            codes.length > 0 ? h('ul', null, codes.map((code) => h('li', { key: code }, blockerLabel(t, code)))) : null,
            rawLine))
      }
      if (outcome === 'duplicate') {
        const existing = preview ? safeUrl(preview.existingUrl) : ''
        return h(Notice, { t, tone: 'warn', title: t('resultDuplicateTitle') },
          h('div', null,
            h('p', { className: 'jpj-hint' }, t('previewDuplicateNoUrl')),
            existing ? h('p', { className: 'jpj-hint' }, h('a', {
              className: 'jpj-link jpj-link-inline', href: existing, target: '_blank', rel: 'noopener noreferrer',
            }, h(Icon, { name: 'external', size: 12 }), t('openExistingIssue'))) : null))
      }
      if (outcome === 'preview_required') {
        return h(Notice, { t, tone: 'info', title: t('outcome_preview_required') }, t('resultPreviewRequired'))
      }
      return null
    }

    /* ------------------------------ NudgePreview ----------------------------- */

    /**
     * Review surface for a Host-built update request. It shows the target repo
     * (and an explicit warning when repoOverrides supplied it), the complete
     * title/body in a scrollable <pre>, blockers, duplicate state and the real
     * <a target=_blank> links. Nothing opens automatically. The confirm button
     * appears only when the Host marked the auto preview ready and issued a
     * confirmation token; onConfirm is called only from that button's click.
     */
    function NudgePreview(props) {
      const { t, preview, loading, busy, draftBusy, result, error, onConfirm, onDraft, onCancel } = props
      const uid = React.useId()
      const titleId = uid + '-preview-title'
      const containerRef = React.useRef(null)
      const previousFocus = React.useRef(null)
      const ready = isObj(preview)

      React.useEffect(() => {
        previousFocus.current = typeof document !== 'undefined' ? document.activeElement : null
        const node = containerRef.current
        if (node && typeof node.focus === 'function') {
          try { node.focus() } catch (first) { /* ignore */ }
        }
        return () => {
          const prev = previousFocus.current
          try { if (prev && typeof prev.focus === 'function' && prev.isConnected) prev.focus() } catch (second) { /* ignore */ }
        }
      }, [])

      const onKeyDown = (event) => {
        if (event && event.key === 'Escape' && !busy && !draftBusy && typeof onCancel === 'function') {
          try { event.stopPropagation() } catch (first) { /* ignore */ }
          onCancel()
        }
      }

      const mode = ready && str(preview.mode) === 'auto' ? 'auto' : 'draft'
      const repo = ready ? str(preview.repo) : ''
      const repoVia = ready ? str(preview.repoVia) : ''
      const viaKey = repoVia === 'override' ? 'override' : repoVia === 'manifest' ? 'manifest' : (repoVia === 'loader' || repoVia === 'source') ? 'loader' : 'none'
      const titleText = loading ? t('previewTitle') : (mode === 'auto' ? t('previewTitleAuto') : t('previewTitleDraft'))
      const header = h('div', { className: 'jpj-preview-head' },
        h('div', { className: 'jpj-preview-headmain' },
          h('div', { className: 'jpj-row' },
            h('h3', { className: 'jpj-preview-title', id: titleId }, titleText),
            ready ? h(Tag, { tone: mode === 'auto' ? 'brand' : 'neutral' }, mode === 'auto' ? t('mode_auto') : t('mode_draft')) : null),
          loading ? null : h('p', { className: 'jpj-hint' }, t('previewSub'))),
        h('button', {
          type: 'button', className: 'jpj-btn jpj-btn-ghost jpj-btn-sm',
          disabled: busy || draftBusy, onClick: onCancel, 'aria-label': t('previewClose'),
        }, h(Icon, { name: 'close', size: 13 }), h('span', null, t('previewClose'))))

      if (!ready) {
        return h('section', {
          className: 'jpj-preview', ref: containerRef, tabIndex: -1, role: 'region',
          'aria-labelledby': titleId, 'aria-busy': 'true', 'data-jpj-preview': 'loading', onKeyDown,
        }, header,
        h('div', { className: 'jpj-loading-line', role: 'status', 'aria-live': 'polite' },
          h('span', { className: 'jpj-busy-dot', 'aria-hidden': 'true' }),
          h('span', null, t('previewLoading'))),
        h('div', { className: 'jpj-skeleton-list', 'aria-hidden': 'true' },
          h('div', { className: 'jpj-skeleton' }, h('div', { className: 'jpj-skel-line jpj-skel-title jpj-skel-w45' }), h('div', { className: 'jpj-skel-line jpj-skel-w80' }), h('div', { className: 'jpj-skel-line jpj-skel-w60' }))))
      }

      const blockers = mode === 'auto' ? uniqueCodes(preview.blockers, preview.autoBlockers) : []
      const token = str(preview.confirmationToken)
      const canConfirm = mode === 'auto' && preview.autoReady === true && preview.duplicate !== true &&
        blockers.length === 0 && token.length > 0 && typeof onConfirm === 'function'
      const existingUrl = safeUrl(preview.existingUrl)
      const allowedAt = formatTime(preview.allowedAt)
      const draftUrl = safeUrl(preview.draftUrl)
      const bodyText = str(preview.body)
      const titleBody = str(preview.title)
      const daily = isObj(preview.daily) ? preview.daily : null
      const expiresAt = Number(preview.expiresAt || 0)
      const showExpiry = !!(token && expiresAt > 0)

      return h('section', {
        className: 'jpj-preview', ref: containerRef, tabIndex: -1, role: 'region',
        'aria-labelledby': titleId, 'aria-busy': busy || draftBusy ? 'true' : undefined,
        'data-jpj-preview': mode, onKeyDown,
      },
        header,
        error ? h(Notice, { t, tone: 'error', title: t('previewErrorTitle') }, error) : null,
        result ? previewResultNotice(t, result, preview) : null,

        h('div', { className: 'jpj-preview-section' },
          h('span', { className: 'jpj-preview-label' }, t('previewRepo')),
          h('div', { className: 'jpj-row' },
            h('span', { className: 'jpj-mono', 'data-jpj-preview-repo': repo }, repo || t('noRepo')),
            h(Tag, { tone: repoVia === 'override' ? 'yellow' : 'neutral' }, t('repoVia_' + viaKey)),
            h('span', { className: 'jpj-hint' }, t('previewVia') + ': ' + t('previewVia_' + viaKey))),
          repoVia === 'override'
            ? h(Notice, { t, tone: 'warn', title: t('repoViaOverrideShort'), children: t('repoViaOverrideWarn') })
            : null),

        preview.duplicate === true
          ? h(Notice, { t, tone: 'warn', title: t('resultDuplicateTitle') },
            h('div', null,
              h('p', { className: 'jpj-hint' }, allowedAt ? t('previewDuplicate', { when: allowedAt }) : t('previewDuplicateNoUrl')),
              existingUrl ? h('p', { className: 'jpj-hint' }, h('a', {
                className: 'jpj-link jpj-link-inline', href: existingUrl, target: '_blank', rel: 'noopener noreferrer',
              }, h(Icon, { name: 'external', size: 12 }), t('openExistingIssue'))) : null))
          : null,

        mode === 'auto' && (blockers.length > 0 || preview.autoReady !== true)
          ? h('div', { className: 'jpj-blockers', 'data-jpj-preview-blockers': 'true' },
            h('p', { className: 'jpj-blockers-title' }, h(Icon, { name: 'alert', size: 14 }), t('previewBlockersTitle')),
            blockers.length > 0
              ? h('ul', { className: 'jpj-blocker-list' }, blockers.map((code) => h('li', { key: code }, blockerLabel(t, code))))
              : null,
            preview.autoReady !== true ? h('p', { className: 'jpj-hint' }, t('previewAutoNotReady')) : null)
          : null,

        h('div', { className: 'jpj-preview-section' },
          h('span', { className: 'jpj-preview-label' }, t('previewTitleLabel')),
          h('div', { className: 'jpj-title-box', 'data-jpj-preview-title': 'true' }, titleBody || t('previewEmpty'))),

        h('div', { className: 'jpj-preview-section' },
          h('label', { className: 'jpj-preview-label', htmlFor: uid + '-preview-body' }, t('previewBodyLabel')),
          h('pre', { className: 'jpj-pre', id: uid + '-preview-body', tabIndex: 0, 'data-jpj-preview-body': 'true' }, bodyText),
          h('div', { className: 'jpj-preview-meta' },
            h('span', null, t('previewBodyLength', { count: String(bodyText.length) })),
            daily ? h('span', null, t('previewDaily', { count: String(Number(daily.count) || 0), cap: String(Number(daily.cap) || 0) })) : null,
            showExpiry ? h('span', null, t('previewExpires', { when: formatTime(expiresAt) })) : null),
          h('p', { className: 'jpj-hint' }, t('previewPrivacy'))),

        mode === 'auto' && canConfirm
          ? h('div', { className: 'jpj-preview-section' },
            h(Notice, { t, tone: 'warn', title: t('previewConfirmTitle'), children: t('previewAutoReady', { repo: repo || t('noRepo') }) }),
            h('div', { className: 'jpj-preview-actions' },
              h('button', {
                type: 'button', className: 'jpj-btn jpj-btn-primary jpj-btn-wrap',
                disabled: busy || draftBusy, 'aria-busy': busy ? 'true' : undefined,
                'data-jpj-confirm': 'true', onClick: onConfirm,
              }, h(Icon, { name: 'send', size: 13 }), h('span', null, busy ? t('previewConfirmBusy') : t('previewConfirmSubmit', { repo: repo || t('noRepo') }))),
              h('span', { className: 'jpj-hint' }, t('previewExpiredHint'))))
          : null,
        mode === 'auto' && !canConfirm && blockers.length === 0 && preview.duplicate !== true
          ? h('p', { className: 'jpj-hint' }, t('previewAutoNotReady'))
          : null,

        h('div', { className: 'jpj-preview-section' },
          h('span', { className: 'jpj-preview-label' }, t('previewDraftTitle')),
          h('div', { className: 'jpj-preview-actions' },
            h(CopyButton, { t, text: titleBody, label: t('previewCopyTitle'), disabled: busy || draftBusy }),
            h(CopyButton, { t, text: bodyText, label: t('previewCopyBody'), disabled: busy || draftBusy }),
            draftUrl ? h(CopyButton, { t, text: draftUrl, label: t('previewCopyLink'), disabled: busy || draftBusy }) : null,
            draftUrl
              ? h('a', {
                className: 'jpj-btn-link', href: draftUrl, target: '_blank', rel: 'noopener noreferrer', 'data-jpj-preview-link': 'true',
              }, h(Icon, { name: 'external', size: 13 }), h('span', null, t('openDraft')))
              : null,
            mode === 'auto' && typeof onDraft === 'function'
              ? h('button', {
                type: 'button', className: 'jpj-btn', disabled: busy || draftBusy, 'aria-busy': draftBusy ? 'true' : undefined,
                'data-jpj-draft-only': 'true', onClick: onDraft,
              }, h(Icon, { name: 'draft', size: 13 }), h('span', null, draftBusy ? t('previewGenerateDraftBusy') : t('previewGenerateDraft')))
              : null),
          draftUrl ? null : h('p', { className: 'jpj-hint' }, t('previewDraftUrlMissing')),
          h('p', { className: 'jpj-hint' }, t('previewDraftHint')),
          draftUrl ? h('p', { className: 'jpj-hint' }, t('previewDraftLinkHint')) : null,
          draftUrl && preview.draftUrlTruncated === true
            ? h(Notice, { t, tone: 'warn', title: t('previewDraftTruncatedTitle'), children: t('previewDraftTruncatedHint') })
            : null),

        h('div', { className: 'jpj-preview-actions' },
          h('button', {
            type: 'button', className: 'jpj-btn jpj-btn-ghost', disabled: busy || draftBusy, onClick: onCancel,
            'data-jpj-preview-cancel': 'true',
          }, t('previewCancel'))))
    }

    /** Page-level flow notice (preview errors, blocked drafts, filed issues). */
    function FlowNotice(props) {
      const { t, notice } = props
      if (!notice) return null
      const url = safeUrl(notice.url)
      return h(Notice, { t, tone: notice.tone || 'info', alert: notice.alert === true, title: notice.title },
        h('div', null,
          notice.text ? h('p', { className: 'jpj-hint' }, notice.text) : null,
          notice.children || null,
          notice.blockers && notice.blockers.length > 0
            ? h('ul', null, notice.blockers.map((code) => h('li', { key: code }, blockerLabel(t, code))))
            : null,
          url
            ? h('p', { className: 'jpj-hint' }, h('a', {
              className: 'jpj-link jpj-link-inline', href: url, target: '_blank', rel: 'noopener noreferrer',
            }, h(Icon, { name: 'external', size: 12 }), notice.linkLabel || t('openLink')))
            : null))
    }

    /* --------------------------- repository override ------------------------ */

    /**
     * Per-bundle repository override. Saves by merging the current repoOverrides
     * map and calling saveSettings({repoOverrides}); clearing deletes only this
     * package's key. Values are validated locally, then again by the Host.
     */
    function RepoOverridePanel(props) {
      const { t, store, name } = props
      useStoreVersion(store)
      const settings = store.getSettings()
      const overview = store.getOverview()
      const fallback = overview && isObj(overview.settings) ? overview.settings : null
      const active = settings || fallback
      const settingsError = store.getSettingsError()
      const overrides = active && isObj(active.repoOverrides) ? active.repoOverrides : {}
      const current = str(overrides[name])
      const bundle = store.lookupBundle(name)
      const effective = str(bundle && bundle.repo)
      const uid = React.useId()
      const inputId = uid + '-repo'
      const errorId = uid + '-repo-error'
      const hintId = uid + '-repo-hint'
      const [value, setValue] = React.useState(current)
      const [busy, setBusy] = React.useState('')
      const [error, setError] = React.useState('')
      const [notice, setNotice] = React.useState(null)
      const alive = useAlive()
      const lastSynced = React.useRef(current)

      React.useEffect(() => {
        if (lastSynced.current !== current) {
          lastSynced.current = current
          setValue(current)
        }
      }, [current])

      const save = async () => {
        if (busy) return
        setError('')
        setNotice(null)
        const normalized = normalizeRepoInput(value)
        if (!normalized) { setError(t('overrideInvalid')); return }
        if (!active) { setError(t('overrideReadOnlyHint')); return }
        const base = isObj(active.repoOverrides) ? active.repoOverrides : {}
        const next = Object.assign({}, base)
        next[name] = normalized
        setBusy('save')
        const res = await store.saveSettings({ repoOverrides: next })
        if (!alive.current) return
        setBusy('')
        if (!res.ok) {
          const fieldErr = res.error && isObj(res.error.fieldErrors) ? str(res.error.fieldErrors.repoOverrides) : ''
          const message = fieldErr || errorText(t, res.error)
          setError(message)
          setNotice({ tone: 'error', text: t('overrideFieldError', { error: message }) })
          return
        }
        lastSynced.current = normalized
        setValue(normalized)
        setNotice({ tone: 'ok', text: t('overrideSaved') })
      }

      const clear = async () => {
        if (busy) return
        setError('')
        setNotice(null)
        if (!active) { setError(t('overrideReadOnlyHint')); return }
        const base = isObj(active.repoOverrides) ? active.repoOverrides : {}
        if (!hasOwn(base, name)) { lastSynced.current = ''; setValue(''); return }
        const next = Object.assign({}, base)
        delete next[name]
        setBusy('clear')
        const res = await store.saveSettings({ repoOverrides: next })
        if (!alive.current) return
        setBusy('')
        if (!res.ok) {
          const fieldErr = res.error && isObj(res.error.fieldErrors) ? str(res.error.fieldErrors.repoOverrides) : ''
          const message = fieldErr || errorText(t, res.error)
          setError(message)
          setNotice({ tone: 'error', text: t('overrideFieldError', { error: message }) })
          return
        }
        lastSynced.current = ''
        setValue('')
        setNotice({ tone: 'ok', text: t('overrideCleared') })
      }

      return h('details', { className: 'jpj-details', 'data-jpj-override': 'true' },
        h('summary', { className: 'jpj-summary' },
          h('span', null, t('overrideTitle')),
          h('span', { className: 'jpj-summary-meta' }, current ? t('overrideHas', { repo: current }) : t('overrideNoOverride'))),
        h('div', { className: 'jpj-details-body' },
          h('p', { className: 'jpj-hint' }, t('overrideDesc')),
          settingsError && !settings
            ? h(Notice, { t, tone: 'warn', children: t('overrideReadOnlyHint') })
            : null,
          h('div', { className: 'jpj-token-grid' },
            h('div', { className: 'jpj-field' },
              h('label', { className: 'jpj-field-label', htmlFor: inputId }, t('overrideInputLabel')),
              h('input', {
                id: inputId, className: 'jpj-input jpj-input-mono', type: 'text', value: value,
                spellCheck: false, autoComplete: 'off', placeholder: t('overridePlaceholder'),
                disabled: busy !== '',
                'aria-invalid': error ? 'true' : undefined,
                'aria-describedby': error ? errorId + ' ' + hintId : hintId,
                onChange: (event) => { setValue(event.target.value); if (error) setError('') },
                onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); save() } },
              }),
              h('p', { className: 'jpj-hint', id: hintId }, effective
                ? t('overrideEffectiveHint', { repo: effective })
                : t('overrideNoRepoHint'))),
            h('button', {
              type: 'button', className: 'jpj-btn jpj-btn-primary', disabled: busy !== '', onClick: save,
            }, busy === 'save' ? t('overrideSaving') : t('overrideSave')),
            h('button', {
              type: 'button', className: 'jpj-btn', disabled: busy !== '' || !current, onClick: clear,
            }, busy === 'clear' ? t('overrideClearing') : t('overrideClear'))),
          error ? h('p', { className: 'jpj-error-text', id: errorId, role: 'alert' }, error) : null,
          notice ? h(Notice, { t, tone: notice.tone, alert: notice.tone === 'error' }, notice.text) : null))
    }

    /* --------------------------- diagnostic summary ------------------------- */

    /** Local, read-only text summary for the "copy diagnostic summary" button. */
    function buildDiagnosticSummary(t, report, meta) {
      const r = isObj(report) ? report : {}
      const m = isObj(meta) ? meta : {}
      const reason = verdictReasonOf(r)
      const lines = []
      lines.push('[' + t('diagnosticTitle') + ']')
      lines.push(t('diagnosticPlugin') + ': ' + (str(r.name || m.name) || '—') + '@' + (str(r.version || m.version) || '—'))
      lines.push(t('checkedAtLabel') + ': ' + (formatTime(r.checkedAt) || t('notChecked')))
      lines.push(t('runtimeLabel') + ': ' + (str(r.runtimeVersion || m.runtimeVersion) || t('runtimeUnknown')) + ' (' + runtimeSourceLabel(t, str(r.runtimeSource || m.runtimeSource)) + ')')
      if (m.profile) lines.push('Profile: ' + str(m.profile))
      lines.push(t('gradeLabel') + ': ' + t('grade_' + gradeOf(r.grade)) + ' · ' + t(verdictTitleKey(reason)))
      lines.push(t('diagnosticEligible') + ': ' + (r.eligible === true ? t('yes') : t('no')))
      const blockers = blockerCodesFrom(r)
      lines.push(t('diagnosticBlockers') + ': ' + (blockers.length ? blockers.map((code) => blockerLabel(t, code)).join('; ') : t('none')))
      lines.push(t('diagnosticSignature') + ': ' + (str(r.signature) || '—'))
      const fa = isObj(r.factorA) ? r.factorA : {}
      const fb = isObj(r.factorB) ? r.factorB : {}
      lines.push('Factor A [' + sideStatusOf(fa) + ']: ' + (list(fa.reasons).map(str).join('; ') || '—'))
      lines.push('Factor B [' + sideStatusOf(fb) + ']: ' + (list(fb.reasons).map(str).join('; ') || '—'))
      const causes = normalizeCauses(r)
      lines.push(t('diagnosticCauses') + ': ' + (causes.length ? '' : t('none')))
      for (let i = 0; i < causes.length; i += 1) {
        const cause = causes[i]
        const sides = []
        if (cause.sideA) sides.push('A')
        if (cause.sideB) sides.push('B')
        lines.push('  ' + (i + 1) + '. [' + cause.severity + '] ' + cause.title + ' <' + cause.domain + '> sides=' + (sides.join('+') || '—') + (cause.corroborated ? ' corroborated' : ''))
        for (let j = 0; j < cause.evidence.length; j += 1) {
          const ev = cause.evidence[j]
          let line = '     - ' + ev.side + ' ' + ev.code + ': ' + ev.message
          if (ev.expected) line += ' | ' + t('expectedLabel') + ': ' + ev.expected
          if (ev.actual) line += ' | ' + t('actualLabel') + ': ' + ev.actual
          lines.push(line)
        }
      }
      const coverage = normalizeCoverage(r)
      lines.push(t('diagnosticCoverage') + ': ' + (coverage.complete ? t('coverageComplete') : t('coverageIncomplete')))
      for (let i = 0; i < coverage.layers.length; i += 1) {
        const layer = coverage.layers[i]
        lines.push('  ' + layerLabel(t, layer.id) + ': ' + layer.status + ' / ' + probeLabel(t, layer.probe) + ' — ' + t('layerCounts', {
          fail: String(layer.counts.fail), warn: String(layer.counts.warn), info: String(layer.counts.info),
        }))
      }
      for (let i = 0; i < coverage.notes.length; i += 1) lines.push('  ' + t('coverageNoteLabel') + ': ' + coverage.notes[i])
      if (m.repo) lines.push(t('repoLabel') + ': ' + m.repo)
      if (m.title) lines.push(t('previewTitleLabel') + ': ' + m.title)
      return lines.join('\n')
    }

    function DiagnosticCopy(props) {
      const { t, report, meta } = props
      const text = buildDiagnosticSummary(t, report, meta)
      return h(CopyWithFallback, {
        t, text, label: t('actionCopyDiagnostic'), className: 'jpj-btn',
        ariaLabel: t('actionCopyDiagnostic'), textareaLabel: t('diagnosticTextareaLabel'), rows: 9,
      })
    }

    /* ------------------------------ history list ---------------------------- */

    /** Compact "recent update requests" list (Tab footer, at most five rows). */
    function HistorySection(props) {
      const { t, store, limit } = props
      useStoreVersion(store)
      const uid = React.useId()
      const titleId = uid + '-history-title'
      const history = store.getHistory()
      const error = store.getHistoryError()
      const busy = store.isHistoryBusy()
      const [retrying, setRetrying] = React.useState(false)
      const alive = useAlive()
      const max = Number(limit) > 0 ? Number(limit) : 5
      const all = (history && Array.isArray(history.entries) ? history.entries.slice() : [])
        .filter(isObj)
        .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0))
      const shown = all.slice(0, max)
      const retry = async () => {
        if (retrying) return
        setRetrying(true)
        await store.ensureHistory(true)
        if (alive.current) setRetrying(false)
      }
      return h('section', { className: 'jpj-history', 'aria-labelledby': titleId, 'data-jpj-history': 'true' },
        h('div', { className: 'jpj-subblock' },
          h('h3', { className: 'jpj-h3', id: titleId }, t('historyTitle')),
          h('p', { className: 'jpj-hint' }, t('historySub', { shown: String(shown.length), max: String(max) }))),
        error && !history
          ? h(Notice, { t, tone: 'error', title: t('historyLoadErrorTitle') },
            h('div', null,
              h('p', { className: 'jpj-hint', lang: 'en' }, error),
              h('div', { className: 'jpj-notice-actions' },
                h('button', { type: 'button', className: 'jpj-btn jpj-btn-sm', disabled: retrying || busy, onClick: retry }, retrying ? t('refreshing') : t('retry')))))
          : null,
        error && history
          ? h(Notice, { t, tone: 'warn', children: t('settingsStaleHistory', { error: error }) })
          : null,
        !history && !error
          ? h('div', { className: 'jpj-loading-line', role: 'status', 'aria-live': 'polite' },
            h('span', { className: 'jpj-busy-dot', 'aria-hidden': 'true' }), h('span', null, t('historyLoading')))
          : null,
        history && shown.length === 0
          ? h('p', { className: 'jpj-muted' }, t('historyEmpty'))
          : null,
        shown.length > 0
          ? h('ul', { className: 'jpj-history-list', 'aria-label': t('historyTitle') },
            shown.map((entry, index) => {
              const url = safeUrl(entry.url)
              const isDraft = str(entry.outcome) === 'drafted'
              return h('li', { className: 'jpj-history-item', key: str(entry.at) + ':' + str(entry.package) + ':' + index },
                h(Tag, { tone: outcomeTone(entry.outcome) }, outcomeLabel(t, entry.outcome, entry.number)),
                h('span', { className: 'jpj-history-pkg' }, str(entry.package) + (entry.version ? '@' + str(entry.version) : '')),
                entry.mode ? h('span', { className: 'jpj-chip' }, modeLabel(t, entry.mode)) : null,
                entry.repo ? h('span', { className: 'jpj-mono' }, str(entry.repo)) : null,
                timeEl(entry.at),
                url ? h('a', {
                  className: 'jpj-link jpj-link-inline jpj-history-link', href: url, target: '_blank', rel: 'noopener noreferrer',
                }, h(Icon, { name: 'external', size: 12 }), isDraft ? t('openDraft') : t('openIssue')) : null)
            }))
          : null)
    }

    /* ------------------------------ ErrorBoundary --------------------------- */

    /** Keeps one crashing slot from blanking the whole host page. */
    class ErrorBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: false }
        this.retry = this.retry.bind(this)
      }
      static getDerivedStateFromError() { return { error: true } }
      componentDidCatch() { /* stay silent: never log user data from here */ }
      retry() { this.setState({ error: false }) }
      render() {
        const t = typeof this.props.t === 'function' ? this.props.t : (key) => key
        if (this.state.error) {
          return h('div', { className: 'jpj-card', role: 'alert', 'data-jpj-crash': 'true' },
            h('h4', { className: 'jpj-h3' }, t('crashTitle')),
            h('p', { className: 'jpj-sub' }, t('crashBody')),
            h('div', null, h('button', { type: 'button', className: 'jpj-btn', onClick: this.retry }, t('crashRetry'))))
        }
        return this.props.children
      }
    }

    function guarded(Component) {
      function Guarded(props) {
        return h(ErrorBoundary, { t: props.t }, h(Component, props))
      }
      Guarded.displayName = 'JPJGuarded(' + (Component.displayName || Component.name || 'Component') + ')'
      return Guarded
    }


    /* --------------------------------- Badge -------------------------------- */

    /**
     * `plugins.detail.badge` — compact status tag for third-party bundles and
     * rows. Official bundles, installation bundles and non-bundle subjects
     * render null. loading / error / unknown / green / yellow / red are all
     * distinguished by text, tone, data attribute, title and aria-label.
     */
    function JunpengJiaBadgeInner(props) {
      const { t, store, subject } = props
      useStoreVersion(store)
      const name = subjectName(subject)
      const overview = store.getOverview()
      const overviewError = store.getOverviewError()

      React.useEffect(() => {
        if (!name) return undefined
        store.ensureOverview(false)
        return undefined
      }, [store, name])

      if (!name) return null

      const bundle = store.lookupBundle(name)
      const bundleError = bundle ? str(bundle.error) : ''
      let state = 'loading'
      let text = t('badgeLoading')
      let title = t('badgeLoadingTitle')
      if (bundleError) {
        state = 'error'
        text = t('badgeError')
        title = t('badgeErrorTitle', { error: bundleError })
      } else if (bundle) {
        const grade = gradeOf(bundle.grade)
        const checkedAt = formatTime(bundle.lastCheckedAt || bundle.checkedAt)
        if (grade === 'unknown' && !checkedAt) {
          state = 'unknown'
          text = t('badgeNotChecked')
          title = t('badgeNotCheckedTitle')
        } else {
          state = grade
          text = t('grade_' + grade)
          title = checkedAt
            ? t('badgeTitleChecked', { grade: text, when: checkedAt })
            : t('badgeTitle', { grade: text })
          if (bundle.stale === true) title = title + ' · ' + t('stale')
        }
      } else if (overviewError) {
        state = 'error'
        text = t('badgeError')
        title = t('badgeErrorTitle', { error: overviewError })
      } else if (overview) {
        state = 'unknown'
        text = t('grade_unknown')
        title = t('badgeTitle', { grade: text })
      }
      return h('span', {
        className: 'jpj-badge jpj-badge-' + state,
        role: undefined,
        title: title,
        'aria-label': title,
        'aria-busy': state === 'loading' ? 'true' : undefined,
        'data-jpj-badge': state,
        'data-checked': bundle && (bundle.lastCheckedAt || bundle.checkedAt) ? 'true' : 'false',
      },
        h('span', { className: 'jpj-dot', 'aria-hidden': 'true' }),
        h('span', null, text))
    }

    /* -------------------------------- Section ------------------------------- */

    function Kv(props) {
      return h('div', { className: 'jpj-kv' },
        h('span', { className: 'jpj-k' }, props.label),
        h('div', { className: 'jpj-v' }, props.children))
    }

    function historyRow(t, entry, key) {
      const url = safeUrl(entry.url)
      const isDraft = str(entry.outcome) === 'drafted'
      return h('li', { className: 'jpj-history-item', key: key },
        h(Tag, { tone: outcomeTone(entry.outcome) }, outcomeLabel(t, entry.outcome, entry.number)),
        entry.repo ? h('span', { className: 'jpj-mono' }, str(entry.repo)) : null,
        entry.mode ? h('span', { className: 'jpj-chip' }, modeLabel(t, entry.mode)) : null,
        timeEl(entry.at),
        url ? h('a', {
          className: 'jpj-link jpj-link-inline', href: url, target: '_blank', rel: 'noopener noreferrer',
        }, h(Icon, { name: 'external', size: 12 }), isDraft ? t('openDraft') : t('openIssue')) : null)
    }

    /**
     * `plugins.detail.section` — the full verdict for a third-party bundle or
     * one of its rows: reason, Factor A/B, root causes, coverage, collapsible
     * findings, actions (re-check, draft, preview → confirm, diagnostic copy),
     * repository override and signature-matched update-request records.
     */
    function JunpengJiaSectionInner(props) {
      const { t, store, subject } = props
      useStoreVersion(store)
      const name = subjectName(subject)
      const uid = React.useId()
      const flow = useNudgeController(store, t)
      const alive = useAlive()
      const [recheckBusy, setRecheckBusy] = React.useState(false)

      React.useEffect(() => {
        if (!name) return undefined
        store.ensureOverview(false)
        store.inspect(name)
        store.ensureHistory(false)
        store.ensureSettings(false)
        return undefined
      }, [store, name])

      const settings = store.getSettings() || (() => {
        const overview = store.getOverview()
        return overview && isObj(overview.settings) ? overview.settings : null
      })() || {}
      const overrides = isObj(settings.repoOverrides) ? settings.repoOverrides : {}
      const overrideValue = str(overrides[name])

      React.useEffect(() => {
        if (!name) return
        // Saving/clearing a repository override drops report caches in the
        // store; re-read the (Host-cached) inspection for the new mapping.
        store.inspect(name)
      }, [store, name, overrideValue])

      const runRecheck = React.useCallback(async () => {
        if (!name || recheckBusy) return
        setRecheckBusy(true)
        await store.recheck(name)
        if (alive.current) setRecheckBusy(false)
      }, [store, name, recheckBusy, alive])

      if (!name) return null

      const entry = store.getReport(name)
      const report = entry && entry.report ? entry.report : null
      const checking = !!(entry && entry.busy) || recheckBusy
      const summary = store.lookupBundle(name)
      const overview = store.getOverview()
      const overviewError = store.getOverviewError()
      const runtime = store.getOverviewRuntime()
      const history = store.getHistory()
      const historyError = store.getHistoryError()
      const version = str((report && report.version) || (summary && summary.version))
      const titleId = uid + '-title'
      const retryButton = h('button', {
        type: 'button', className: 'jpj-btn jpj-btn-primary', disabled: checking,
        'aria-busy': checking ? 'true' : undefined, onClick: runRecheck,
      }, h(Icon, { name: 'refresh', size: 13 }), h('span', null, checking ? t('deepChecking') : t('recheck')))

      /* --------------------- report missing: loading / error / idle --------------------- */

      if (!report) {
        let state = 'idle'
        let body = null
        if (checking) {
          state = 'loading'
          body = h('div', { className: 'jpj-stack' },
            h('div', { className: 'jpj-loading-line', role: 'status', 'aria-live': 'polite', 'aria-busy': 'true' },
              h('span', { className: 'jpj-busy-dot', 'aria-hidden': 'true' }),
              h('span', null, t('sectionCheckingTitle'))),
            h('p', { className: 'jpj-hint' }, t('sectionCheckingBody')),
            h('div', { className: 'jpj-skeleton-list', 'aria-hidden': 'true' },
              h('div', { className: 'jpj-skeleton' },
                h('div', { className: 'jpj-skel-line jpj-skel-title jpj-skel-w45' }),
                h('div', { className: 'jpj-skel-line jpj-skel-w80' }),
                h('div', { className: 'jpj-skel-line jpj-skel-w60' })),
              h('div', { className: 'jpj-skeleton' },
                h('div', { className: 'jpj-skel-line jpj-skel-title jpj-skel-w30' }),
                h('div', { className: 'jpj-skel-line jpj-skel-w60' }))))
        } else if (entry && entry.error) {
          state = 'error'
          body = h('div', { className: 'jpj-stack' },
            h(Notice, { t, tone: 'error', title: t('sectionLoadError') }, h('span', { lang: 'en' }, entry.error)),
            h('div', { className: 'jpj-actions', role: 'group', 'aria-label': t('actionsGroupLabel') }, retryButton))
        } else if (overviewError && !overview) {
          state = 'error'
          body = h('div', { className: 'jpj-stack' },
            h(Notice, { t, tone: 'error', title: t('overviewErrorTitle') }, h('span', { lang: 'en' }, overviewError)),
            h('p', { className: 'jpj-hint' }, t('overviewErrorHint')),
            h('div', { className: 'jpj-actions', role: 'group', 'aria-label': t('actionsGroupLabel') }, retryButton))
        } else return h('section', {
          className: 'jpj-section', 'aria-labelledby': titleId, 'data-jpj-section': name, 'data-state': state,
        },
          h('div', { className: 'jpj-card' },
            h('div', { className: 'jpj-sec-head' },
              h('div', { className: 'jpj-eyebrow' }, t('sectionEyebrow')),
              h('div', { className: 'jpj-sec-title-row' },
                h('h3', { className: 'jpj-h3', id: titleId }, t('sectionTitle')),
                version || (summary && summary.name) ? h('span', { className: 'jpj-sec-pkg' }, name + (version ? '@' + version : '')) : null)),
            h('div', { className: 'jpj-empty' },
              h('h4', { className: 'jpj-empty-title' }, t('sectionIdleTitle')),
              h('p', { className: 'jpj-empty-body' }, t('sectionIdleBody')),
              h('div', { className: 'jpj-empty-actions' },
                h('button', {
                  type: 'button', className: 'jpj-btn jpj-btn-primary', disabled: checking,
                  onClick: () => { if (!checking) runRecheck() },
                }, h(Icon, { name: 'refresh', size: 13 }), h('span', null, checking ? t('deepChecking') : t('deepCheck')))))),
          h(RepoOverridePanel, { t, store, name }))
        return h('section', {
          className: 'jpj-section', 'aria-labelledby': titleId, 'data-jpj-section': name, 'data-state': state,
        },
          h('div', { className: 'jpj-card' },
            h('div', { className: 'jpj-sec-head' },
              h('div', { className: 'jpj-eyebrow' }, t('sectionEyebrow')),
              h('div', { className: 'jpj-sec-title-row' },
                h('h3', { className: 'jpj-h3', id: titleId }, t('sectionTitle')),
                h('span', { className: 'jpj-sec-pkg' }, name + (version ? '@' + version : '')))),
            body),
          h(RepoOverridePanel, { t, store, name }))
      }

      /* ---------------------------- report present ---------------------------- */

      const grade = gradeOf(report.grade)
      const reason = verdictReasonOf(report)
      const eligible = report.eligible === true
      const blockers = blockerCodesFrom(report)
      const visibleBlockers = eligible ? [] : (blockers.length > 0 ? blockers : ['not_red'])
      const causes = normalizeCauses(report)
      const coverage = normalizeCoverage(report)
      const findings = Array.isArray(report.findings) ? report.findings : []
      const failureCounts = findingCounts(findings)
      const repo = str(report.repo || (summary && summary.repo))
      const repoViaRaw = str(report.repoVia || report.repoSource || (summary && summary.repoVia))
      const repoVia = repoViaRaw === 'override' || repoViaRaw === 'manifest' || repoViaRaw === 'loader' ? repoViaRaw : ''
      const runtimeVersion = str(report.runtimeVersion || runtime.runtimeVersion)
      const runtimeSource = str(report.runtimeSource || runtime.runtimeSource)
      const checkedAt = Number(report.checkedAt) || 0
      const signature = str(report.signature)
      const sigKnown = !!(report.signature || report.legacySignature)
      const records = store.historyFor(name, report)
      const autoMode = settings.autoNudge === true && settings.draftOnly === false
      const runtimeOverridden = report.runtimeOverrideActive === true || runtimeSource === 'config'
      const flowBusy = !!(flow.panel && (flow.panel.loading || flow.panel.busy || flow.panel.draftBusy))
      const draftLoading = !!(flow.panel && flow.panel.mode === 'draft' && flow.panel.loading)
      const previewLoading = !!(flow.panel && flow.panel.mode === 'auto' && flow.panel.loading)

      const recordsBlock = h('section', { className: 'jpj-subblock', 'aria-labelledby': uid + '-records', 'data-jpj-records': 'true' },
        h('h4', { className: 'jpj-h4', id: uid + '-records' }, t('nudgeLabel')),
        historyError && !history
          ? h('div', { className: 'jpj-history-error' },
            h('span', { className: 'jpj-error-text' }, t('nudgeHistoryError', { error: historyError })),
            h('button', { type: 'button', className: 'jpj-btn jpj-btn-sm', onClick: () => { store.ensureHistory(true) } }, t('retry')))
          : !history
            ? h('p', { className: 'jpj-loading-line' },
              h('span', { className: 'jpj-busy-dot', 'aria-hidden': 'true' }), h('span', null, t('nudgeHistoryLoading')))
            : records.length === 0
              ? h('p', { className: 'jpj-muted' }, t('nudgeNoMatching'))
              : h('div', { className: 'jpj-stack' },
                sigKnown ? null : h('p', { className: 'jpj-hint' }, t('nudgeUnverifiedRecords')),
                historyError ? h('p', { className: 'jpj-hint' }, t('settingsStaleHistory', { error: historyError })) : null,
                h('ul', { className: 'jpj-history-list' }, records.slice(0, 3).map((record, index) => historyRow(t, record, str(record.at) + ':' + index)))))

      return h('section', {
        className: 'jpj-section', 'aria-labelledby': titleId, 'data-jpj-section': name,
        'data-grade': grade, 'data-eligible': eligible ? 'true' : 'false',
      },
        h('div', { className: 'jpj-card' },
          h('div', { className: 'jpj-sec-head' },
            h('div', { className: 'jpj-eyebrow' }, t('sectionEyebrow')),
            h('div', { className: 'jpj-sec-title-row' },
              h('h3', { className: 'jpj-h3', id: titleId }, t('sectionTitle')),
              h('span', { className: 'jpj-sec-pkg' }, name + (version ? '@' + version : '')),
              checking ? h('span', { className: 'jpj-chip jpj-chip-brand' }, t('rechecking')) : null)),

          h('div', { className: 'jpj-verdict' },
            h('div', { className: 'jpj-verdict-top' },
              h(GradeTag, { t, grade, large: true }),
              h('h4', { className: 'jpj-verdict-title' }, t(verdictTitleKey(reason))),
              h(Tag, { tone: coverage.complete ? 'green' : 'yellow' },
                coverage.complete ? t('coverageComplete') : t('coverageIncomplete'))),
            h('p', { className: 'jpj-verdict-desc' }, t(verdictDescKey(reason)))),

          entry && entry.error
            ? h(Notice, { t, tone: 'error', title: t('sectionRecheckFailed') },
              h('div', null,
                h('p', { className: 'jpj-hint' }, t('sectionStaleReport', { when: formatTime(entry.at) || t('notChecked') })),
                h('p', { className: 'jpj-hint', lang: 'en' }, entry.error)))
            : null,

          runtimeOverridden
            ? h(Notice, { t, tone: 'warn', title: t('tagRuntimeOverride'), children: t('runtimeOverrideWarn') })
            : null,

          h('div', { className: 'jpj-meta-grid' },
            h(Kv, { label: t('runtimeLabel') },
              runtimeVersion
                ? h('span', null, h('span', { className: 'jpj-mono' }, runtimeVersion), ' · ' + runtimeSourceLabel(t, runtimeSource))
                : t('runtimeUnknown')),
            h(Kv, { label: t('checkedAtLabel') }, timeEl(checkedAt) || t('notChecked')),
            h(Kv, { label: t('repoLabel') },
              h('span', { className: 'jpj-row' },
                h('span', { className: 'jpj-mono' }, repo || t('noRepo')),
                repoVia ? h('span', { className: 'jpj-chip' }, t('repoVia_' + repoVia)) : null)),
            h(Kv, { label: t('runtimeProfileLabel') }, runtime.profile || '—')),

          h('div', { className: 'jpj-factors' },
            h(FactorCard, {
              t, side: 'A', title: t('factorATitle'), subtitle: t('factorASub'),
              factor: isObj(report.factorA) ? report.factorA : { status: 'unknown', reasons: [] },
            }),
            h(FactorCard, {
              t, side: 'B', title: t('factorBTitle'), subtitle: t('factorBSub'),
              factor: isObj(report.factorB) ? report.factorB : { status: 'unknown', reasons: [] },
            })),

          h(CauseList, { t, causes, titleId: uid + '-causes' }),
          h(CoverageBlock, { t, coverage, titleId: uid + '-coverage' }),
          h(FindingsBlock, { t, report, findings }),

          eligible
            ? h('p', { className: 'jpj-actions-note' },
              h(Icon, { name: 'shield', size: 14 }),
              h('span', null, t('eligibilityReady') + ' · ' + t('eligibilityCounts', {
                fail: String(failureCounts.fail), warn: String(failureCounts.warn),
              })))
            : h('div', { className: 'jpj-blockers', 'data-jpj-blockers': 'true' },
              h('p', { className: 'jpj-blockers-title' }, h(Icon, { name: 'alert', size: 14 }), t('blockersTitle')),
              h('ul', { className: 'jpj-blocker-list' }, visibleBlockers.map((code) => h('li', { key: code }, blockerLabel(t, code))))),

          h('div', { className: 'jpj-actions', role: 'group', 'aria-label': t('actionsGroupLabel') },
            h('button', {
              type: 'button', className: 'jpj-btn', disabled: checking || flowBusy,
              'aria-busy': checking ? 'true' : undefined, onClick: runRecheck, 'data-jpj-recheck': 'true',
            }, h(Icon, { name: 'refresh', size: 13 }), h('span', null, checking ? t('checking') : t('recheck'))),
            h('button', {
              type: 'button', className: autoMode ? 'jpj-btn' : 'jpj-btn jpj-btn-primary',
              disabled: checking || flowBusy || !eligible, onClick: () => { if (!flowBusy) flow.startDraft(name) },
              'data-jpj-action': 'draft',
            }, h(Icon, { name: 'draft', size: 13 }), h('span', null, draftLoading ? t('actionDraftBusy') : t('actionDraft'))),
            h('button', {
              type: 'button', className: autoMode ? 'jpj-btn jpj-btn-primary' : 'jpj-btn',
              disabled: checking || flowBusy || !eligible, onClick: () => { if (!flowBusy) flow.startPreview(name) },
              'data-jpj-action': 'preview',
            }, h(Icon, { name: 'send', size: 13 }), h('span', null, previewLoading ? t('actionPreviewBusy') : (autoMode ? t('actionPreview') : t('actionPreviewAuto')))),
            h(DiagnosticCopy, {
              t, report,
              meta: { profile: runtime.profile, runtimeVersion, runtimeSource, name, version, repo, title: str(report.title || (summary && summary.title)) },
            })),

          h(FlowNotice, { t, notice: flow.notice }),

          flow.panel && flow.panel.name === name
            ? h(NudgePreview, {
              key: 'panel:' + flow.panel.id, t,
              preview: flow.panel.preview,
              loading: flow.panel.loading,
              busy: flow.panel.busy,
              draftBusy: flow.panel.draftBusy,
              result: flow.panel.result,
              error: flow.panel.error,
              onConfirm: flow.confirm,
              onDraft: flow.draftFromPanel,
              onCancel: flow.cancel,
            })
            : null,

          recordsBlock),
        h(RepoOverridePanel, { t, store, name }))
    }


    /* ------------------------------ settings form --------------------------- */

    const FIELD_KEYS = ['renudgeAfterDays', 'maxIssuesPerDay', 'runtimeVersionOverride', 'tokenRef', 'repoOverrides']

    function fieldLabel(t, key) {
      if (key === 'autoNudge') return t('field_autoNudge')
      if (key === 'draftOnly') return t('field_draftOnly')
      if (key === 'renudgeAfterDays') return t('field_renudgeAfterDays')
      if (key === 'maxIssuesPerDay') return t('field_maxIssuesPerDay')
      if (key === 'runtimeVersionOverride') return t('field_runtimeVersionOverride')
      if (key === 'tokenRef') return t('field_tokenRef')
      if (key === 'repoOverrides') return t('field_repoOverrides')
      if (key === 'checkTimeoutMs') return t('field_checkTimeoutMs')
      if (key === 'maxBundles') return t('field_maxBundles')
      return key
    }

    function draftFromSettings(settings) {
      const s = isObj(settings) ? settings : {}
      const overrides = isObj(s.repoOverrides) ? s.repoOverrides : {}
      let text = '{}'
      try { text = JSON.stringify(overrides, null, 2) } catch (error) { text = '{}' }
      return {
        mode: s.autoNudge === true && s.draftOnly === false ? 'auto' : 'draft',
        renudgeAfterDays: s.renudgeAfterDays === undefined || s.renudgeAfterDays === null ? '30' : String(s.renudgeAfterDays),
        maxIssuesPerDay: s.maxIssuesPerDay === undefined || s.maxIssuesPerDay === null ? '3' : String(s.maxIssuesPerDay),
        runtimeVersionOverride: str(s.runtimeVersionOverride),
        tokenRef: str(s.tokenRef),
        repoOverridesText: text,
      }
    }

    /**
     * Client-side validation mirroring the Host rules: all-or-nothing patch,
     * per-field messages. The Host validates again and its fieldErrors win.
     */
    function validateSettingsDraft(t, draft) {
      const errors = {}
      const daysText = str(draft.renudgeAfterDays).trim()
      const days = Number(daysText)
      if (!/^\d+$/.test(daysText) || days < 1 || days > 3650) errors.renudgeAfterDays = t('errRenudge')
      const maxText = str(draft.maxIssuesPerDay).trim()
      const max = Number(maxText)
      if (!/^\d+$/.test(maxText) || max < 1 || max > 100) errors.maxIssuesPerDay = t('errMaxIssues')
      const override = str(draft.runtimeVersionOverride).trim()
      if (override !== '' && !isStrictSemver(override)) errors.runtimeVersionOverride = t('errRuntime')
      const tokenRef = str(draft.tokenRef).trim()
      if (!tokenRef || tokenRef.length > 128 || !TOKEN_REF_RE.test(tokenRef)) errors.tokenRef = t('errTokenRef')
      let overrides = {}
      const text = str(draft.repoOverridesText).trim()
      if (text !== '') {
        let parsed
        let parsedOk = true
        try { parsed = JSON.parse(text) } catch (error) { errors.repoOverrides = t('errRepoJson'); parsedOk = false }
        if (parsedOk) {
          if (!isObj(parsed)) {
            errors.repoOverrides = t('errRepoObject')
          } else {
            const keys = Object.keys(parsed)
            for (let i = 0; i < keys.length; i += 1) {
              const key = keys[i]
              // Mirror the Host exactly: no silent trim/merging of keys, and the
              // key must be a valid npm-style package name.
              if (typeof key !== 'string' || !key || key.length > MAX_PACKAGE_NAME_LENGTH || !PACKAGE_NAME_RE.test(key)) {
                errors.repoOverrides = t('errRepoKey'); break
              }
              if (typeof parsed[key] !== 'string') { errors.repoOverrides = t('errRepoValue', { name: key }); break }
              const normalized = normalizeRepoInput(parsed[key])
              if (!normalized) { errors.repoOverrides = t('errRepoValue', { name: key }); break }
              overrides[key] = normalized
            }
          }
        }
      }
      return {
        errors,
        patch: {
          autoNudge: draft.mode === 'auto',
          draftOnly: draft.mode !== 'auto',
          renudgeAfterDays: days,
          maxIssuesPerDay: max,
          runtimeVersionOverride: override,
          tokenRef: tokenRef,
          repoOverrides: overrides,
        },
      }
    }

    function safeMasked(value) {
      const text = str(value)
      if (!text || text.length > 48) return ''
      return /[*•…]|\.\.\./.test(text) ? text : ''
    }

    function storageInfo(settings, overview) {
      const st = isObj(settings && settings.storage) ? settings.storage
        : (isObj(overview && overview.storage) ? overview.storage : null)
      if (!st) return { known: false, mode: '', healthy: true, ok: true }
      const mode = str(st.mode)
      const healthy = st.healthy !== false
      const persistent = st.persistent !== false && mode !== 'memory'
      return { known: true, mode, healthy, ok: healthy && persistent }
    }

    /** Effective auto-submission readiness; Host fields win, local rules fall back. */
    function autoReadiness(settings, storage) {
      const s = isObj(settings) ? settings : {}
      const derived = []
      if (s.autoNudge !== true) derived.push('auto_disabled')
      if (s.draftOnly !== false) derived.push('draft_only')
      if (s.tokenConfigured !== true) derived.push('token_missing')
      if (!storage.ok) derived.push('storage_unavailable')
      const hasHost = typeof s.autoReady === 'boolean' && Array.isArray(s.autoBlockers)
      const blockers = hasHost ? stringCodes(s.autoBlockers) : derived
      const ready = hasHost ? s.autoReady === true && blockers.length === 0 : derived.length === 0
      return { ready, blockers }
    }

    function SettingsPanel(props) {
      const { t, store, onClose, panelId } = props
      useStoreVersion(store)
      const uid = React.useId()
      const titleId = uid + '-settings-title'
      React.useEffect(() => { store.ensureSettings(false) }, [store])
      const settings = store.getSettings()
      const error = store.getSettingsError()
      const busy = store.isSettingsBusy()
      let body
      if (settings) {
        body = h(SettingsForm, { t, store, settings, settingsError: error })
      } else if (error) {
        body = h('div', { className: 'jpj-stack' },
          h(Notice, { t, tone: 'error', title: t('settingsLoadErrorTitle') },
            h('span', { lang: 'en' }, t('settingsLoadError', { error }))),
          h('div', { className: 'jpj-actions' },
            h('button', {
              type: 'button', className: 'jpj-btn', disabled: busy,
              onClick: () => { store.ensureSettings(true) },
            }, busy ? t('settingsLoading') : t('retry'))))
      } else {
        body = h('div', { className: 'jpj-loading-line', role: 'status', 'aria-live': 'polite' },
          h('span', { className: 'jpj-busy-dot', 'aria-hidden': 'true' }),
          h('span', null, t('settingsLoading')))
      }
      return h('section', {
        className: 'jpj-settings', id: panelId || undefined, 'aria-labelledby': titleId, 'data-jpj-settings': 'true',
      },
        h('div', { className: 'jpj-settings-head' },
          h('div', { className: 'jpj-head-main' },
            h('h3', { className: 'jpj-h3', id: titleId }, t('settingsTitle')),
            h('p', { className: 'jpj-sub' }, t('settingsIntro'))),
          h('button', { type: 'button', className: 'jpj-btn jpj-btn-ghost jpj-btn-sm', onClick: onClose },
            h(Icon, { name: 'close', size: 13 }), h('span', null, t('settingsClose')))),
        body)
    }

    function SettingsForm(props) {
      const { t, store, settings, settingsError } = props
      const uid = React.useId()
      const alive = useAlive()
      const [draft, setDraft] = React.useState(() => draftFromSettings(settings))
      const [errors, setErrors] = React.useState({})
      const [formError, setFormError] = React.useState('')
      const [notice, setNotice] = React.useState(null)
      const [saving, setSaving] = React.useState(false)
      const [tokenValue, setTokenValue] = React.useState('')
      const [tokenBusy, setTokenBusy] = React.useState('')
      const [tokenNotice, setTokenNotice] = React.useState(null)
      const summaryRef = React.useRef(null)
      const editedRef = React.useRef(false)

      // Keep the form in sync with externally refreshed settings only while the
      // user has no unsaved edits; otherwise an old snapshot could overwrite
      // values saved elsewhere when this form is submitted.
      React.useEffect(() => {
        if (!editedRef.current) setDraft(draftFromSettings(settings))
      }, [settings])

      const idFor = (name) => uid + '-' + name
      const errIdFor = (name) => uid + '-' + name + '-error'
      const hintIdFor = (name) => uid + '-' + name + '-hint'
      const describedBy = (name, hintId) => {
        const ids = []
        if (errors[name]) ids.push(errIdFor(name))
        if (hintId) ids.push(hintId)
        return ids.length ? ids.join(' ') : undefined
      }
      const setField = (name, value) => {
        editedRef.current = true
        setDraft((prev) => Object.assign({}, prev, { [name]: value }))
        if (errors[name]) {
          setErrors((prev) => { const next = Object.assign({}, prev); delete next[name]; return next })
        }
      }
      const setRepoText = (value) => {
        editedRef.current = true
        setDraft((prev) => Object.assign({}, prev, { repoOverridesText: value }))
        if (errors.repoOverrides) {
          setErrors((prev) => { const next = Object.assign({}, prev); delete next.repoOverrides; return next })
        }
      }
      const focusSummary = () => {
        try { if (summaryRef.current && typeof summaryRef.current.focus === 'function') summaryRef.current.focus() } catch (error) { /* ignore */ }
      }
      const fieldError = (name) => errors[name]
        ? h('p', { className: 'jpj-error-text', id: errIdFor(name) }, h(Icon, { name: 'alert', size: 13 }), h('span', null, errors[name]))
        : null

      const onSave = async (event) => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault()
        if (saving) return
        setNotice(null)
        const checked = validateSettingsDraft(t, draft)
        const errorKeys = Object.keys(checked.errors)
        if (errorKeys.length > 0) {
          setErrors(checked.errors)
          setFormError(t('settingsSaveSummaryError') + ' ' + t('settingsFieldErrorSummary', { count: String(errorKeys.length) }))
          setTimeout(focusSummary, 30)
          return
        }
        setSaving(true)
        setErrors({})
        setFormError('')
        const res = await store.saveSettings(checked.patch)
        if (!alive.current) return
        setSaving(false)
        if (res.ok) {
          const next = isObj(res.value) ? res.value : null
          editedRef.current = false
          if (next) setDraft(draftFromSettings(next))
          setErrors({})
          setFormError('')
          setNotice({ tone: 'ok', text: t('settingsSaved') })
          return
        }
        const fieldErrors = res.error && isObj(res.error.fieldErrors) ? res.error.fieldErrors : {}
        const nextErrors = {}
        const leftovers = []
        const keys = Object.keys(fieldErrors)
        for (let i = 0; i < keys.length; i += 1) {
          const key = keys[i]
          const message = str(fieldErrors[key]) || t('errorUnknown')
          if (FIELD_KEYS.indexOf(key) >= 0) nextErrors[key] = message
          else leftovers.push(t('serverFieldError', { field: fieldLabel(t, key), error: message }))
        }
        const base = errorText(t, res.error)
        setErrors(nextErrors)
        setFormError([base].concat(leftovers).join(' '))
        setTimeout(focusSummary, 30)
      }

      const onReset = () => {
        editedRef.current = false
        setDraft(draftFromSettings(settings))
        setErrors({})
        setFormError('')
        setNotice(null)
        setTokenNotice(null)
      }

      const onSaveToken = async () => {
        if (!tokenValue || tokenBusy || saving) return
        setTokenNotice(null)
        setTokenBusy('save')
        const res = await store.setToken(tokenValue)
        if (!alive.current) return
        setTokenBusy('')
        if (res.ok === true) {
          setTokenValue('')
          setTokenNotice({ tone: 'ok', text: t('settingsTokenSaved') })
        } else {
          setTokenNotice({ tone: 'error', alert: true, text: t('settingsTokenError', { error: errorText(t, res.error) }) })
        }
      }

      const onClearToken = async () => {
        if (tokenBusy || saving) return
        setTokenNotice(null)
        setTokenBusy('clear')
        const res = await store.setToken('')
        if (!alive.current) return
        setTokenBusy('')
        if (res.ok === true) {
          setTokenValue('')
          setTokenNotice({ tone: 'ok', text: t('settingsTokenCleared') })
        } else {
          setTokenNotice({ tone: 'error', alert: true, text: t('settingsTokenError', { error: errorText(t, res.error) }) })
        }
      }

      const overview = store.getOverview()
      const storage = storageInfo(settings, overview)
      const readiness = autoReadiness(settings, storage)
      const savedAutoMode = settings.autoNudge === true && settings.draftOnly === false
      const draftDiffers = (draft.mode === 'auto') !== savedAutoMode
      const configured = settings.tokenConfigured === true
      const writable = settings.tokenWritable !== false
      const sourceText = tokenSourceLabel(t, settings.tokenSource)
      const masked = safeMasked(settings.tokenMasked)
      const savingBusy = saving || tokenBusy !== ''
      const statusNote = (name) => describedBy(name, hintIdFor(name))

      const radioOption = (value, title, desc) => h('label', {
        className: 'jpj-radio', 'data-checked': draft.mode === value ? 'true' : 'false',
      },
        h('input', {
          type: 'radio', name: uid + '-mode', value: value, checked: draft.mode === value,
          disabled: saving, onChange: () => setField('mode', value),
        }),
        h('span', { className: 'jpj-radio-text' },
          h('span', { className: 'jpj-radio-title' }, title),
          h('span', { className: 'jpj-radio-desc' }, desc)))

      return h('form', {
        className: 'jpj-stack', onSubmit: onSave, noValidate: true, 'data-jpj-settings-form': 'true',
      },
        settingsError
          ? h(Notice, { t, tone: 'warn', children: t('settingsStaleError', { error: settingsError }) })
          : null,
        formError
          ? h('div', {
            className: 'jpj-notice jpj-notice-error', role: 'alert', 'aria-live': 'assertive',
            tabIndex: -1, ref: summaryRef, 'data-jpj-form-error': 'true',
          },
            h('span', { className: 'jpj-notice-icon', 'aria-hidden': 'true' }, h(Icon, { name: 'alert', size: 15 })),
            h('div', { className: 'jpj-notice-body' },
              h('div', { className: 'jpj-notice-title' }, t('settingsSaveSummaryError')),
              h('div', { className: 'jpj-notice-text', lang: 'en' }, formError)))
          : null,
        notice ? h(Notice, { t, tone: notice.tone, alert: notice.alert === true }, notice.text) : null,

        h('div', { className: 'jpj-ready', 'data-ready': readiness.ready ? 'true' : 'false', 'data-jpj-ready': 'true' },
          h('div', { className: 'jpj-ready-head' },
            h('h4', { className: 'jpj-ready-title' }, t('settingsAutoReadyTitle')),
            h(Tag, { tone: readiness.ready ? 'green' : 'yellow' },
              readiness.ready ? t('settingsAutoReadyYes') : t('settingsAutoReadyNo')),
            h('span', { className: 'jpj-chip' }, t('settingsEffectiveMode', { mode: savedAutoMode ? t('mode_auto') : t('mode_draft') }))),
          readiness.ready
            ? h('p', { className: 'jpj-hint' }, t('settingsAutoReadyDesc'))
            : h('ul', { className: 'jpj-ul' }, readiness.blockers.length > 0
              ? readiness.blockers.map((code) => h('li', { key: code }, blockerLabel(t, code)))
              : [h('li', { key: 'generic' }, t('settingsAutoNotReadyGeneric'))]),
          draftDiffers ? h('p', { className: 'jpj-hint' }, t('settingsDraftUnsavedMode')) : null,
          storage.known && !storage.ok
            ? h(Notice, { t, tone: 'warn', title: t('settingsStorageTitle') },
              storage.mode === 'memory' ? t('settingsStorageMemory') : t('settingsStorageUnhealthy'))
            : null,
          storage.known && storage.ok ? h('p', { className: 'jpj-hint' }, t('settingsStorageDisk')) : null),

        h('fieldset', { className: 'jpj-field', style: undefined, 'data-field': 'mode' },
          h('legend', { className: 'jpj-field-label' }, t('settingsGroupMode')),
          h('div', { className: 'jpj-radio-group' },
            radioOption('draft', t('settingsModeDraft'), t('settingsModeDraftHint')),
            radioOption('auto', t('settingsModeAuto'), t('settingsModeAutoHint'))),
          h('p', { className: 'jpj-hint' }, t('settingsModeNote'))),

        h('div', { className: 'jpj-form-grid' },
          h('div', { className: 'jpj-form-field' },
            h('label', { className: 'jpj-field-label', htmlFor: idFor('renudgeAfterDays') }, t('settingsRenudgeLabel')),
            h('input', {
              id: idFor('renudgeAfterDays'), className: 'jpj-input', type: 'number', inputMode: 'numeric',
              min: 1, max: 3650, step: 1, value: draft.renudgeAfterDays, disabled: saving,
              'aria-invalid': errors.renudgeAfterDays ? 'true' : undefined,
              'aria-describedby': statusNote('renudgeAfterDays'),
              onChange: (event) => setField('renudgeAfterDays', event.target.value),
            }),
            h('p', { className: 'jpj-hint', id: hintIdFor('renudgeAfterDays') }, t('settingsRenudgeHint')),
            fieldError('renudgeAfterDays')),
          h('div', { className: 'jpj-form-field' },
            h('label', { className: 'jpj-field-label', htmlFor: idFor('maxIssuesPerDay') }, t('settingsMaxIssuesLabel')),
            h('input', {
              id: idFor('maxIssuesPerDay'), className: 'jpj-input', type: 'number', inputMode: 'numeric',
              min: 1, max: 100, step: 1, value: draft.maxIssuesPerDay, disabled: saving,
              'aria-invalid': errors.maxIssuesPerDay ? 'true' : undefined,
              'aria-describedby': statusNote('maxIssuesPerDay'),
              onChange: (event) => setField('maxIssuesPerDay', event.target.value),
            }),
            h('p', { className: 'jpj-hint', id: hintIdFor('maxIssuesPerDay') }, t('settingsMaxIssuesHint')),
            fieldError('maxIssuesPerDay')),
          h('div', { className: 'jpj-form-field jpj-form-wide' },
            h('label', { className: 'jpj-field-label', htmlFor: idFor('runtimeVersionOverride') }, t('settingsRuntimeLabel')),
            h('input', {
              id: idFor('runtimeVersionOverride'), className: 'jpj-input jpj-input-mono', type: 'text',
              value: draft.runtimeVersionOverride, placeholder: t('settingsRuntimePlaceholder'),
              spellCheck: false, autoComplete: 'off', disabled: saving,
              'aria-invalid': errors.runtimeVersionOverride ? 'true' : undefined,
              'aria-describedby': statusNote('runtimeVersionOverride'),
              onChange: (event) => setField('runtimeVersionOverride', event.target.value),
            }),
            h('p', { className: 'jpj-hint', id: hintIdFor('runtimeVersionOverride') }, t('settingsRuntimeHint')),
            fieldError('runtimeVersionOverride')),
          h('div', { className: 'jpj-form-field' },
            h('label', { className: 'jpj-field-label', htmlFor: idFor('tokenRef') }, t('settingsTokenRefLabel')),
            h('input', {
              id: idFor('tokenRef'), className: 'jpj-input jpj-input-mono', type: 'text',
              value: draft.tokenRef, spellCheck: false, autoComplete: 'off', disabled: saving,
              'aria-invalid': errors.tokenRef ? 'true' : undefined,
              'aria-describedby': statusNote('tokenRef'),
              onChange: (event) => setField('tokenRef', event.target.value),
            }),
            h('p', { className: 'jpj-hint', id: hintIdFor('tokenRef') }, t('settingsTokenRefHint')),
            fieldError('tokenRef')),
          h('div', { className: 'jpj-form-field jpj-form-wide' },
            h('label', { className: 'jpj-field-label', htmlFor: idFor('repoOverrides') }, t('settingsRepoLabel')),
            h('textarea', {
              id: idFor('repoOverrides'), className: 'jpj-textarea', rows: 5,
              value: draft.repoOverridesText, placeholder: t('settingsRepoPlaceholder'),
              spellCheck: false, autoComplete: 'off', disabled: saving,
              'aria-invalid': errors.repoOverrides ? 'true' : undefined,
              'aria-describedby': statusNote('repoOverrides'),
              onChange: (event) => setRepoText(event.target.value),
            }),
            h('p', { className: 'jpj-hint', id: hintIdFor('repoOverrides') }, t('settingsRepoHint')),
            fieldError('repoOverrides'))),

        h('div', { className: 'jpj-subblock' },
          h('h4', { className: 'jpj-h4' }, t('settingsSectionLimits')),
          h('div', { className: 'jpj-meta-grid' },
            h(Kv, { label: t('field_checkTimeoutMs') },
              Number(settings.checkTimeoutMs) > 0
                ? t('settingsMsValue', { value: String(Number(settings.checkTimeoutMs)) })
                : t('settingsValueUnknown')),
            h(Kv, { label: t('field_maxBundles') },
              Number(settings.maxBundles) > 0 ? String(Number(settings.maxBundles)) : t('settingsValueUnknown'))),
          h('p', { className: 'jpj-hint' }, t('settingsLimitsHint'))),

        h('div', { className: 'jpj-subblock', 'data-jpj-token': 'true' },
          h('h4', { className: 'jpj-h4' }, t('settingsSectionToken')),
          h('div', { className: 'jpj-token-status' },
            h(Tag, { tone: configured ? 'green' : 'neutral' },
              t('settingsTokenStatus', { status: configured ? t('settingsTokenConfigured') : t('settingsTokenMissing') })),
            h(Tag, { tone: 'neutral' }, t('settingsTokenSourceTag', { source: sourceText })),
            masked ? h(Tag, { tone: 'neutral', className: 'jpj-mono' }, t('settingsTokenMaskedTag', { masked })) : null,
            h(Tag, { tone: writable ? 'brand' : 'yellow' }, writable ? t('settingsTokenWritable') : t('settingsTokenReadOnly'))),
          !writable
            ? h(Notice, { t, tone: 'warn', children: t('settingsTokenWarnReadOnly', { source: sourceText }) })
            : null,
          h('div', { className: 'jpj-token-grid' },
            h('div', { className: 'jpj-field' },
              h('label', { className: 'jpj-field-label', htmlFor: idFor('token') }, t('settingsTokenInputLabel')),
              h('input', {
                id: idFor('token'), className: 'jpj-input', type: 'password', value: tokenValue,
                autoComplete: 'new-password', spellCheck: false, autoCapitalize: 'off',
                placeholder: t('settingsTokenPlaceholder'), disabled: !writable || savingBusy,
                'aria-describedby': hintIdFor('token'),
                onChange: (event) => { setTokenValue(event.target.value); if (tokenNotice) setTokenNotice(null) },
                onKeyDown: (event) => {
                  if (event.key === 'Enter') { event.preventDefault(); if (writable && tokenValue && !savingBusy) onSaveToken() }
                },
              })),
            h('button', {
              type: 'button', className: 'jpj-btn jpj-btn-primary', disabled: !writable || !tokenValue || savingBusy,
              'aria-busy': tokenBusy === 'save' ? 'true' : undefined, 'data-jpj-token-save': 'true',
              onClick: onSaveToken,
            }, tokenBusy === 'save' ? t('settingsTokenSaving') : t('settingsTokenSave')),
            h('button', {
              type: 'button', className: 'jpj-btn', disabled: !writable || !configured || savingBusy,
              'aria-busy': tokenBusy === 'clear' ? 'true' : undefined, 'data-jpj-token-clear': 'true',
              onClick: onClearToken,
            }, tokenBusy === 'clear' ? t('settingsTokenClearing') : t('settingsTokenClear'))),
          h('p', { className: 'jpj-hint', id: hintIdFor('token') }, t('settingsTokenRefChangedHint')),
          tokenNotice ? h(Notice, { t, tone: tokenNotice.tone, alert: tokenNotice.alert === true }, tokenNotice.text) : null,
          h('p', { className: 'jpj-hint' }, t('settingsTokenPrivacy'))),

        h('div', { className: 'jpj-form-actions' },
          h('button', {
            type: 'submit', className: 'jpj-btn jpj-btn-primary', disabled: saving,
            'aria-busy': saving ? 'true' : undefined, 'data-jpj-save': 'true',
          }, saving ? t('settingsSaving') : t('settingsSave')),
          h('button', { type: 'button', className: 'jpj-btn', disabled: saving, onClick: onReset }, t('settingsReset')),
          h('p', { className: 'jpj-form-actions-note' }, t('settingsUnsavedHint'))))
    }

    /* ---------------------------------- Tab --------------------------------- */

    function BundleRow(props) {
      const { t, bundle, openPackage, onRecheck, onDraft, onPreview, pending, disabled } = props
      const name = str(bundle && bundle.name)
      const grade = gradeOf(bundle && bundle.grade)
      const repo = str(bundle && bundle.repo)
      const repoVia = str(bundle && bundle.repoVia)
      const version = str(bundle && bundle.version)
      const title = str(bundle && bundle.title) || name
      const description = str(bundle && bundle.description)
      const checkedAt = bundle && (bundle.lastCheckedAt || bundle.checkedAt)
      const eligible = !!(bundle && bundle.eligible === true)
      const rawReason = str(bundle && bundle.primaryReason)
      const verdictReason = bundle ? str(bundle.verdictReason) : ''
      const reason = rawReason || (verdictReason ? t(verdictTitleKey(verdictReason)) : '')
      const counts = isObj(bundle && bundle.counts) ? bundle.counts : {}
      const failCount = Number(counts.fail) || 0
      const warnCount = Number(counts.warn) || 0
      const rootCount = Number(counts.rootCauses) || 0
      const checking = pending === 'check'
      const drafting = pending === 'draft'
      const previewing = pending === 'preview'
      const busy = pending !== '' || disabled === true
      return h('li', { className: 'jpj-item', 'data-jpj-bundle': name, 'data-grade': grade },
        h('div', { className: 'jpj-item-main' },
          h('div', { className: 'jpj-item-title-row' },
            h('h3', { className: 'jpj-item-title' }, title),
            title !== name ? h('span', { className: 'jpj-item-pkg jpj-mono' }, name) : null,
            h(GradeTag, { t, grade })),
          description ? h('p', { className: 'jpj-item-desc' }, description) : null,
          h('div', { className: 'jpj-item-meta' },
            h('span', { className: 'jpj-mono' }, version ? 'v' + version : '—'),
            h('span', { className: 'jpj-mono' }, repo || t('noRepo')),
            repoVia === 'override' ? h('span', { className: 'jpj-chip jpj-chip-warn' }, t('repoVia_override')) : null,
            bundle && bundle.stale === true ? h('span', { className: 'jpj-chip jpj-chip-warn' }, t('stale')) : null,
            bundle && bundle.truncated === true ? h('span', { className: 'jpj-chip jpj-chip-warn' }, t('truncatedTag')) : null,
            checkedAt ? h('span', null, t('checkedInline', { when: formatTime(checkedAt) })) : h('span', null, t('neverChecked'))),
          h('div', { className: 'jpj-item-factors' },
            h(FactorPill, { t, side: 'A', value: bundle && bundle.factorA }),
            h(FactorPill, { t, side: 'B', value: bundle && bundle.factorB }),
            reason
              ? h('span', { className: 'jpj-item-reason' },
                h('span', { className: 'jpj-item-reason-key' }, t('primaryReasonLabel')),
                h('span', { lang: 'en' }, reason))
              : null,
            failCount + warnCount > 0 ? h('span', { className: 'jpj-chip' }, t('rowCounts', { fail: String(failCount), warn: String(warnCount) })) : null,
            rootCount > 0 ? h('span', { className: 'jpj-chip' }, t('rowRootCauses', { count: String(rootCount) })) : null),
          bundle && bundle.error
            ? h('div', { className: 'jpj-item-error', 'data-jpj-bundle-error': 'true' },
              h(Icon, { name: 'alert', size: 13 }),
              h('span', { lang: 'en' }, t('bundleErrorLabel', { error: str(bundle.error) })))
            : null),
        h('div', { className: 'jpj-item-actions' },
          typeof openPackage === 'function'
            ? h('button', {
              type: 'button', className: 'jpj-btn jpj-btn-sm', 'aria-label': t('openDetailsAria', { name }),
              'data-jpj-row-action': 'open', onClick: () => { try { openPackage(name) } catch (error) { /* host navigation is optional */ } },
            }, h(Icon, { name: 'external', size: 13 }), h('span', null, t('openDetails')))
            : null,
          h('button', {
            type: 'button', className: 'jpj-btn jpj-btn-sm', disabled: busy,
            'aria-busy': checking ? 'true' : undefined, 'data-jpj-row-action': 'recheck',
            onClick: () => onRecheck(name),
          }, checking ? t('checking') : (checkedAt ? t('recheck') : t('check'))),
          h('button', {
            type: 'button', className: 'jpj-btn jpj-btn-sm', disabled: busy || !eligible,
            'data-jpj-row-action': 'draft', onClick: () => onDraft(name),
          }, drafting ? t('draftPreparing') : t('draft')),
          h('button', {
            type: 'button', className: 'jpj-btn jpj-btn-primary jpj-btn-sm', disabled: busy || !eligible,
            'data-jpj-row-action': 'preview', onClick: () => onPreview(name),
          }, previewing ? t('rowPreviewBusy') : t('rowPreview'))),
        !eligible ? h('p', { className: 'jpj-item-note' }, t('rowBlocked')) : null)
    }

    function JunpengJiaTabInner(props) {
      const { t, store } = props
      const openPackage = typeof props.openPackage === 'function' ? props.openPackage : null
      useStoreVersion(store)
      const alive = useAlive()
      const uid = React.useId()
      const flow = useNudgeController(store, t)
      const [showSettings, setShowSettings] = React.useState(false)
      const [filter, setFilter] = React.useState('all')
      const [query, setQuery] = React.useState('')
      const [sort, setSort] = React.useState('risk')
      const [rowPending, setRowPending] = React.useState({})
      const [notice, setNotice] = React.useState(null)
      const [refreshing, setRefreshing] = React.useState(false)
      const [bulk, setBulk] = React.useState({ running: false, stopping: false, total: 0, completed: 0, failed: 0, stopped: false })
      const bulkTokenRef = React.useRef(null)

      React.useEffect(() => {
        store.ensureOverview(false)
        store.ensureHistory(false)
        store.ensureSettings(false)
        return () => { if (bulkTokenRef.current) bulkTokenRef.current.cancelled = true }
      }, [store])

      const clearRow = (name, kind) => {
        setRowPending((prev) => {
          if (!prev[name] || (kind && prev[name] !== kind)) return prev
          const next = Object.assign({}, prev)
          delete next[name]
          return next
        })
      }
      const markRow = (name, kind) => {
        setRowPending((prev) => prev[name] === kind ? prev : Object.assign({}, prev, { [name]: kind }))
      }

      const onRecheck = async (name) => {
        if (!name) return
        markRow(name, 'check')
        setNotice(null)
        const res = await store.recheck(name)
        if (!alive.current) return
        clearRow(name, 'check')
        if (res && res.ok === false && res.superseded !== true) {
          setNotice({ tone: 'error', alert: true, text: t('checkFailedNotice', { name, error: errorText(t, res.error) }) })
        }
      }

      const onDraft = (name) => { setNotice(null); flow.startDraft(name) }
      const onPreview = (name) => { setNotice(null); flow.startPreview(name) }

      const onRefresh = async () => {
        if (refreshing) return
        setRefreshing(true)
        setNotice(null)
        const results = await store.refreshAll()
        if (!alive.current) return
        setRefreshing(false)
        const listResults = Array.isArray(results) ? results : []
        const failed = listResults.filter((item) => item && item.ok === false && item.superseded !== true && item.disposed !== true)
        if (failed.length > 0) {
          setNotice({ tone: 'error', alert: true, text: t('refreshFailedNotice', { error: errorText(t, failed[0].error) }) })
        } else {
          setNotice({ tone: 'ok', text: t('refreshed') })
        }
      }

      const stopBulk = () => {
        const token = bulkTokenRef.current
        if (!token) return
        token.cancelled = true
        setBulk((prev) => prev.running ? Object.assign({}, prev, { stopping: true }) : prev)
      }

      const onCheckAll = async () => {
        if (bulk.running) return
        const overviewNow = store.getOverview()
        const names = list(overviewNow && overviewNow.bundles).map((bundle) => str(bundle && bundle.name)).filter(Boolean)
        if (names.length === 0) return
        const token = { cancelled: false }
        bulkTokenRef.current = token
        setNotice(null)
        setBulk({ running: true, stopping: false, total: names.length, completed: 0, failed: 0, stopped: false })
        let next = 0
        let completed = 0
        let failed = 0
        const worker = async () => {
          while (true) {
            if (token.cancelled) return
            const index = next
            next += 1
            if (index >= names.length) return
            const name = names[index]
            let res
            try { res = await store.recheck(name, { refreshOverview: false }) } catch (error) { res = { ok: false, error: errorOf(error) } }
            if (!alive.current || token.cancelled) return
            completed += 1
            if (!res || res.ok !== true) failed += 1
            setBulk({ running: true, stopping: false, total: names.length, completed, failed, stopped: false })
          }
        }
        try { await Promise.all([worker(), worker(), worker()]) } catch (error) { /* workers never reject in practice */ }
        if (!alive.current) return
        const stopped = token.cancelled
        bulkTokenRef.current = null
        setBulk({ running: false, stopping: false, total: names.length, completed, failed, stopped })
        await store.ensureOverview(true)
        if (!alive.current) return
        if (stopped) {
          setNotice({ tone: 'info', text: t('checkAllStopped', { done: String(completed), total: String(names.length), failed: String(failed) }) })
        } else if (failed > 0) {
          setNotice({ tone: 'warn', text: t('checkAllPartial', { total: String(names.length), failed: String(failed) }) })
        } else {
          setNotice({ tone: 'ok', text: t('checkAllDone', { total: String(names.length) }) })
        }
      }

      const overview = store.getOverview()
      const overviewError = store.getOverviewError()
      const runtime = store.getOverviewRuntime()
      const bundles = (overview && Array.isArray(overview.bundles) ? overview.bundles : []).filter(isObj)
      const summaryRaw = overview && isObj(overview.summary) ? overview.summary : null
      const countGrade = (grade) => bundles.filter((bundle) => gradeOf(bundle.grade) === grade).length
      const summaryCounts = {
        all: bundles.length,
        red: summaryRaw && typeof summaryRaw.red === 'number' ? summaryRaw.red : countGrade('red'),
        yellow: summaryRaw && typeof summaryRaw.yellow === 'number' ? summaryRaw.yellow : countGrade('yellow'),
        green: summaryRaw && typeof summaryRaw.green === 'number' ? summaryRaw.green : countGrade('green'),
        unknown: summaryRaw && typeof summaryRaw.unknown === 'number' ? summaryRaw.unknown : countGrade('unknown'),
      }
      const eligibleCount = summaryRaw && typeof summaryRaw.eligible === 'number'
        ? summaryRaw.eligible
        : bundles.filter((bundle) => bundle.eligible === true).length
      const warnings = overview && Array.isArray(overview.warnings) ? overview.warnings.map(str).filter(Boolean) : []
      const pmUnavailable = isPluginManagerUnavailable(overview)
      const settingsId = uid + '-settings'

      const q = query.trim().toLowerCase()
      const rank = { red: 0, yellow: 1, unknown: 2, green: 3 }
      const visible = bundles.filter((bundle) => {
        if (filter !== 'all' && gradeOf(bundle.grade) !== filter) return false
        if (!q) return true
        return (str(bundle.name) + '\n' + str(bundle.title) + '\n' + str(bundle.repo)).toLowerCase().indexOf(q) >= 0
      })
      const sorted = visible.slice().sort((a, b) => {
        if (sort === 'name') return str(a.title || a.name).localeCompare(str(b.title || b.name))
        if (sort === 'recent') {
          const ta = Number(a.lastCheckedAt) || 0
          const tb = Number(b.lastCheckedAt) || 0
          if (ta !== tb) return tb - ta
          return str(a.title || a.name).localeCompare(str(b.title || b.name))
        }
        const ra = rank[gradeOf(a.grade)]
        const rb = rank[gradeOf(b.grade)]
        if (ra !== rb) return ra - rb
        const ea = a.eligible === true ? 0 : 1
        const eb = b.eligible === true ? 0 : 1
        if (ea !== eb) return ea - eb
        const ta = Number(a.lastCheckedAt) || 0
        const tb = Number(b.lastCheckedAt) || 0
        if (ta !== tb) return tb - ta
        return str(a.title || a.name).localeCompare(str(b.title || b.name))
      })

      const loading = !overview && !overviewError
      const panelBusyName = flow.panel && flow.panel.loading ? flow.panel.name : ''

      const header = h('div', { className: 'jpj-head' },
        h('div', { className: 'jpj-head-main' },
          h('h2', { className: 'jpj-h2' }, t('tabTitle')),
          h('p', { className: 'jpj-sub' }, t('tabIntro'))),
        h('div', { className: 'jpj-head-actions' },
          h('button', {
            type: 'button', className: 'jpj-btn', 'aria-expanded': showSettings ? 'true' : 'false',
            'aria-controls': settingsId, 'data-jpj-settings-toggle': 'true',
            onClick: () => setShowSettings((value) => !value),
          }, h(Icon, { name: 'sliders', size: 14 }), h('span', null, showSettings ? t('settingsToggleClose') : t('settingsToggle'))),
          h('button', {
            type: 'button', className: 'jpj-btn', disabled: refreshing || bulk.running,
            'aria-busy': refreshing ? 'true' : undefined, title: t('refreshHint'), 'data-jpj-refresh': 'true',
            onClick: onRefresh,
          }, h(Icon, { name: 'refresh', size: 13 }), h('span', null, refreshing ? t('refreshing') : t('refresh'))),
          h('button', {
            type: 'button', className: 'jpj-btn jpj-btn-primary',
            disabled: bulk.running || refreshing || !overview || bundles.length === 0,
            'aria-busy': bulk.running ? 'true' : undefined, title: t('checkAllHint'), 'data-jpj-check-all': 'true',
            onClick: onCheckAll,
          }, h(Icon, { name: 'shield', size: 14 }), h('span', null, bulk.running ? t('checkingAll') : t('checkAll')))))

      const settingsBlock = h('div', { id: settingsId, hidden: !showSettings },
        showSettings
          ? h(SettingsPanel, { t, store, onClose: () => setShowSettings(false) })
          : null)

      if (!overview) {
        return h('div', { className: 'jpj-page', 'data-jpj-tab': 'compatibility' },
          header,
          settingsBlock,
          overviewError
            ? h('div', { className: 'jpj-empty', role: 'alert', 'data-jpj-state': 'error' },
              h('div', { className: 'jpj-row' },
                h('h3', { className: 'jpj-empty-title' }, t('overviewErrorTitle')),
                h(Tag, { tone: 'red' }, t('grade_unknown'))),
              h('p', { className: 'jpj-empty-body', lang: 'en' }, overviewError),
              h('p', { className: 'jpj-empty-body' }, t('overviewErrorHint')),
              h('div', { className: 'jpj-empty-actions' },
                h('button', {
                  type: 'button', className: 'jpj-btn jpj-btn-primary', disabled: refreshing,
                  onClick: onRefresh,
                }, refreshing ? t('refreshing') : t('retry'))))
            : h('div', { className: 'jpj-skeleton-list', 'aria-busy': 'true', 'data-jpj-state': 'loading' },
              h('div', { className: 'jpj-loading-line', role: 'status', 'aria-live': 'polite' },
                h('span', { className: 'jpj-busy-dot', 'aria-hidden': 'true' }),
                h('span', null, t('loadingInventory'))),
              h('div', { className: 'jpj-skeleton', 'aria-hidden': 'true' },
                h('div', { className: 'jpj-skel-line jpj-skel-title jpj-skel-w30' }),
                h('div', { className: 'jpj-skel-line jpj-skel-w80' }),
                h('div', { className: 'jpj-skel-line jpj-skel-w45' })),
              h('div', { className: 'jpj-skeleton', 'aria-hidden': 'true' },
                h('div', { className: 'jpj-skel-line jpj-skel-title jpj-skel-w45' }),
                h('div', { className: 'jpj-skel-line jpj-skel-w60' })),
              h('div', { className: 'jpj-skeleton', 'aria-hidden': 'true' },
                h('div', { className: 'jpj-skel-line jpj-skel-title jpj-skel-w30' }),
                h('div', { className: 'jpj-skel-line jpj-skel-w80' }))))
      }

      const metaBar = h('div', { className: 'jpj-meta-bar', 'data-jpj-meta': 'true' },
        h('span', { className: 'jpj-meta-item' },
          h(Icon, { name: 'shield', size: 13 }),
          h('span', null, t('overviewMeta', {
            runtime: runtime.runtimeVersion || t('runtimeUnknown'),
            source: runtimeSourceLabel(t, runtime.runtimeSource),
            profile: runtime.profile || '—',
            when: formatTime(runtime.checkedAt) || '—',
          }))),
        h('span', { className: 'jpj-meta-sep', 'aria-hidden': 'true' }),
        h('span', { className: 'jpj-meta-item' }, t('overviewSummary', {
          total: String(summaryCounts.all), red: String(summaryCounts.red), yellow: String(summaryCounts.yellow),
          green: String(summaryCounts.green), unknown: String(summaryCounts.unknown),
        })),
        eligibleCount > 0 ? h('span', { className: 'jpj-chip jpj-chip-brand' }, t('overviewEligible', { count: String(eligibleCount) })) : null,
        runtime.runtimeSource === 'config' ? h('span', { className: 'jpj-chip jpj-chip-warn' }, t('tagRuntimeOverride')) : null)

      const filterDefs = [
        { key: 'all', label: t('filter_all'), tone: 'neutral' },
        { key: 'red', label: t('filter_red'), tone: 'red' },
        { key: 'yellow', label: t('filter_yellow'), tone: 'yellow' },
        { key: 'green', label: t('filter_green'), tone: 'green' },
        { key: 'unknown', label: t('filter_unknown'), tone: 'unknown' },
      ]

      const bulkBlock = bulk.total > 0
        ? h('div', { className: 'jpj-progress', 'data-jpj-bulk': bulk.running ? 'running' : (bulk.stopped ? 'stopped' : 'done') },
          h('div', { className: 'jpj-progress-head' },
            h('span', { className: 'jpj-grow' },
              bulk.running ? (bulk.stopping ? t('stopping') : t('checkingAll')) : (bulk.stopped ? t('checkAllStoppedShort') : t('checkAllFinishedShort'))),
            h('span', { className: 'jpj-progress-meta' },
              String(bulk.completed) + ' / ' + String(bulk.total) + (bulk.failed > 0 ? ' · ' + t('checkAllFailed', { failed: String(bulk.failed) }) : '')),
            bulk.running
              ? h('button', {
                type: 'button', className: 'jpj-btn jpj-btn-sm', disabled: bulk.stopping, onClick: stopBulk,
                'data-jpj-stop-bulk': 'true',
              }, h(Icon, { name: 'stop', size: 12 }), h('span', null, bulk.stopping ? t('stopping') : t('stop')))
              : null),
          h('div', {
            className: 'jpj-progress-track', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': bulk.total,
            'aria-valuenow': bulk.completed,
            'aria-valuetext': t('checkAllProgressText', { done: String(bulk.completed), total: String(bulk.total), failed: String(bulk.failed) }),
            'aria-label': t('checkAllProgressLabel'),
          }, h('div', { className: 'jpj-progress-bar', style: { width: Math.round((bulk.completed / Math.max(1, bulk.total)) * 100) + '%' } })))
        : null

      return h('div', { className: 'jpj-page', 'data-jpj-tab': 'compatibility' },
        header,
        metaBar,
        settingsBlock,

        overviewError
          ? h(Notice, { t, tone: 'error', title: t('overviewStaleTitle') },
            t('overviewStaleBanner', { error: overviewError, when: formatTime(overview.checkedAt) || '—' }))
          : null,
        warnings.length > 0
          ? h(Notice, { t, tone: pmUnavailable ? 'error' : 'warn', alert: pmUnavailable, title: t('warningsTitle') },
            h('ul', null, warnings.map((code) => h('li', { key: code }, warningLabel(t, code)))))
          : null,

        h(FlowNotice, { t, notice: flow.notice }),
        notice ? h(Notice, { t, tone: notice.tone, alert: notice.alert === true }, notice.text) : null,

        bundles.length === 0
          ? (pmUnavailable
            ? h('div', { className: 'jpj-empty', 'data-jpj-state': 'unavailable' },
              h('div', { className: 'jpj-row' },
                h('h3', { className: 'jpj-empty-title' }, t('pmUnavailableTitle')),
                h(Tag, { tone: 'yellow' }, t('grade_unknown'))),
              h('p', { className: 'jpj-empty-body' }, t('pmUnavailableBody')),
              h('div', { className: 'jpj-empty-actions' },
                h('button', { type: 'button', className: 'jpj-btn jpj-btn-primary', disabled: refreshing, onClick: onRefresh },
                  refreshing ? t('refreshing') : t('retry'))))
            : h('div', { className: 'jpj-empty', 'data-jpj-state': 'empty' },
              h('h3', { className: 'jpj-empty-title' }, t('emptyTitle')),
              h('p', { className: 'jpj-empty-body' }, t('emptyBody')),
              h('div', { className: 'jpj-empty-actions' },
                h('button', { type: 'button', className: 'jpj-btn', disabled: refreshing, onClick: onRefresh },
                  h(Icon, { name: 'refresh', size: 13 }), h('span', null, refreshing ? t('refreshing') : t('refresh'))))))
          : h('div', { className: 'jpj-stack' },
            h('div', { className: 'jpj-summary', role: 'group', 'aria-label': t('filterGroupLabel') },
              filterDefs.map((item) => h('button', {
                key: item.key, type: 'button',
                className: 'jpj-stat jpj-stat-' + item.tone,
                'aria-pressed': filter === item.key ? 'true' : 'false',
                'aria-label': t('filterAria', {
                  label: item.label, count: String(summaryCounts[item.key]),
                  state: filter === item.key ? t('filterPressed') : t('filterNotPressed'),
                }),
                'data-jpj-filter': item.key,
                onClick: () => setFilter(item.key),
              },
                h('span', { className: 'jpj-stat-value' }, String(summaryCounts[item.key])),
                h('span', { className: 'jpj-stat-label' },
                  item.tone !== 'neutral' ? h('span', { className: 'jpj-dot', 'aria-hidden': 'true' }) : null,
                  item.label)))),

            h('div', { className: 'jpj-toolbar' },
              h('div', { className: 'jpj-field jpj-toolbar-search' },
                h('label', { className: 'jpj-field-label', htmlFor: uid + '-search' }, t('searchLabel')),
                h('input', {
                  id: uid + '-search', className: 'jpj-input', type: 'search', value: query,
                  placeholder: t('searchPlaceholder'), autoComplete: 'off', spellCheck: false,
                  'data-jpj-search': 'true', onChange: (event) => setQuery(event.target.value),
                })),
              h('div', { className: 'jpj-field jpj-toolbar-sort' },
                h('label', { className: 'jpj-field-label', htmlFor: uid + '-sort' }, t('sortLabel')),
                h('select', {
                  id: uid + '-sort', className: 'jpj-select', value: sort,
                  'data-jpj-sort': 'true', onChange: (event) => setSort(event.target.value),
                },
                  h('option', { value: 'risk' }, t('sort_risk')),
                  h('option', { value: 'name' }, t('sort_name')),
                  h('option', { value: 'recent' }, t('sort_recent'))))),

            bulkBlock,

            flow.panel
              ? h(NudgePreview, {
                key: 'tab-panel:' + flow.panel.id, t,
                preview: flow.panel.preview,
                loading: flow.panel.loading,
                busy: flow.panel.busy,
                draftBusy: flow.panel.draftBusy,
                result: flow.panel.result,
                error: flow.panel.error,
                onConfirm: flow.confirm,
                onDraft: flow.draftFromPanel,
                onCancel: flow.cancel,
              })
              : null,

            sorted.length === 0
              ? h('div', { className: 'jpj-empty', 'data-jpj-state': 'no-match' },
                h('h3', { className: 'jpj-empty-title' }, t('noMatchTitle')),
                h('p', { className: 'jpj-empty-body' }, t('noMatchBody')),
                h('div', { className: 'jpj-empty-actions' },
                  h('button', {
                    type: 'button', className: 'jpj-btn',
                    onClick: () => { setFilter('all'); setQuery('') },
                  }, t('clearFilters'))))
              : h('ul', { className: 'jpj-list', 'aria-label': t('listLabel') },
                sorted.map((bundle) => {
                  const name = str(bundle.name)
                  const panelPending = panelBusyName === name ? (flow.panel.mode === 'auto' ? 'preview' : 'draft') : ''
                  return h(BundleRow, {
                    key: name, t, bundle, openPackage,
                    onRecheck, onDraft, onPreview,
                    pending: rowPending[name] || panelPending,
                    disabled: bulk.running,
                  })
                })),

            overview && overview.truncated === true
              ? h('p', { className: 'jpj-hint', 'data-jpj-truncated': 'true' }, t('truncatedNote', { shown: String(bundles.length) }))
              : null),

        h(HistorySection, { t, store, limit: 5 }),
        h('p', { className: 'jpj-footer-note' }, t('scopeNote')))
    }


    /* ------------------------------ dictionaries ---------------------------- */

    // Both dictionaries are plain top-level object literals with string keys and
    // string values so the static gate can extract them without running any of
    // the browser code. Keep the key sets identical in ZH and EN.
    const ZH = {
      // shared
      grade_green: '未发现问题',
      gradeLabel: '等级',
      grade_yellow: '需关注',
      grade_red: '已确认问题',
      grade_unknown: '无法判定',
      status_pass: '通过',
      status_warn: '警告',
      status_fail: '不通过',
      status_unknown: '无法判定',
      status_skip: '跳过',
      severity_info: '提示',
      severity_warn: '警告',
      severity_fail: '失败',
      yes: '是',
      no: '否',
      none: '无',
      openLink: '打开',
      retry: '重试',
      copying: '复制中…',
      copyFailedShort: '复制失败，请重试',
      errorUnknown: '未知错误',
      crashTitle: '此区域暂时无法显示',
      crashBody: '插件界面发生错误。你可以重试渲染；若问题持续，请重新加载页面或禁用此插件。',
      crashRetry: '重试渲染',

      // badge
      badgeTitle: '兼容性：{grade}',
      badgeTitleChecked: '兼容性：{grade}，检测于 {when}',
      badgeLoading: '检测中…',
      badgeLoadingTitle: '正在读取兼容性结果…',
      badgeError: '检测失败',
      badgeErrorTitle: '兼容性检测失败：{error}',
      badgeNotChecked: '未检测',
      badgeNotCheckedTitle: '尚未检测此插件',

      // section
      sectionTitle: '兼容性检测',
      sectionEyebrow: '兼容性',
      sectionSub: '以当前运行的 DSH 版本评估此第三方插件；只读取声明、解析结果与装载观测，不执行插件代码。',
      sectionIdleTitle: '尚未检测此插件',
      sectionIdleBody: '运行检测后会给出结论、双侧证据与下一步操作。',
      deepCheck: '开始检测',
      deepChecking: '检测中…',
      recheck: '重新检测',
      rechecking: '重新检测中…',
      checking: '检测中…',
      sectionCheckingTitle: '正在检测此插件…',
      sectionCheckingBody: '正在读取清单、依赖解析、运行时符号与装载状态。',
      sectionLoadError: '检测失败',
      sectionRecheckFailed: '重新检测失败',
      sectionStaleReport: '当前显示的是 {when} 的上次成功结果，可能已过期。',
      runtimeLabel: '运行版本',
      runtimeSourceLabel: '版本来源',
      runtimeSource_env: '环境变量',
      runtimeSource_resolve: '安装解析',
      runtimeSource_asar: '安装包（ASAR）',
      runtimeSource_config: '手动指定',
      runtimeSource_unknown: '未知',
      runtimeSource_generic: '来源：{source}',
      runtimeOverrideWarn: '手动指定版本仅用于假设评估，不代表真实运行版本；启用期间不能准备更新请求。',
      tagRuntimeOverride: '手动指定版本 · 仅假设评估',
      runtimeProfileLabel: 'Profile',
      runtimeUnknown: '未知',
      checkedAtLabel: '检测时间',
      repoLabel: '仓库',
      repoVia_override: '手动映射',
      repoVia_manifest: '清单声明',
      repoVia_loader: '装载目录',
      repoVia_none: '未声明',
      noRepo: '未声明仓库',
      notChecked: '未检测',

      // verdict headlines (mapped from verdictReason)
      'verdict_runtime-unknown': '无法判定运行版本',
      verdict_clear: '当前可用',
      'verdict_admission-incompatible': '版本准入不兼容',
      'verdict_runtime-failure': '运行期激活失败',
      'verdict_packaging-defect': '打包 / 客户端契约缺陷',
      'verdict_api-defect': '静态 API 依赖缺失',
      'verdict_multiple-issues': '发现多类已确认问题',
      'verdict_unclassified-failure': '存在未分类的失败',
      verdict_warnings: '存在需要关注的警告',
      verdict_unobserved: '尚未观测运行时结果',
      'verdict_incomplete-coverage': '检测覆盖不完整',
      verdict_unknown: '无法判定',

      // verdict explanations
      'verdictDesc_runtime-unknown': '无法确定正在运行的 DSH 版本，本次检查不能给出兼容结论。请检查安装或版本覆盖设置后重新检测。',
      verdictDesc_clear: '本次检查覆盖的必需探测均已完成，未发现兼容性问题；结论仅适用于当前版本与当前检查范围。',
      'verdictDesc_admission-incompatible': '插件声明不接纳当前 DSH 版本，或 DSH 已明确拒绝其准入。这是同源政策确认，不是独立运行期崩溃证据。',
      'verdictDesc_runtime-failure': 'DSH Loader 或 Plugin Manager 观测到运行期激活/管理失败；即使静态声明检查通过也成立。',
      'verdictDesc_packaging-defect': '静态检查发现 bundle/client 打包契约缺陷；可准备人工草稿，纯静态类别不开放自动提交。',
      'verdictDesc_api-defect': '静态检查发现声明的必需运行时服务或客户端模块缺失；可准备人工草稿，纯静态类别不开放自动提交。',
      'verdictDesc_multiple-issues': '本报告确认了多类互相独立的缺陷，请分别查看根因与类别。',
      'verdictDesc_unclassified-failure': '存在失败，但尚未归入任何已确认的 issue 类别。',
      verdictDesc_warnings: '未发现确认的缺陷类别，但存在警告；警告不会升级为已确认问题，也不会单独构成催更依据。',
      verdictDesc_unobserved: '未能观测到该插件被 DSH 接纳或拒绝的结果（例如已禁用、未启用或观测不可用），因此无法判定运行时侧。',
      'verdictDesc_incomplete-coverage': '部分必需探测未完成（如超时、不可用或无法解析），在补全证据前不能显示为兼容。',
      verdictDesc_unknown: '证据不足，无法判定当前版本下的兼容性。',

      // factors
      factorATitle: '插件侧 · Factor A',
      factorASub: '清单声明、依赖解析与运行时符号（静态推导）',
      factorBTitle: '运行时侧 · Factor B',
      factorBSub: 'Plugin Manager 与 Loader 的实际观测，不重复推导清单',
      factorCounts: '失败 {fail} · 警告 {warn} · 提示 {info}',
      factorReasonsAria: '{title}的原因',
      factorReasonsMore: '另有 {count} 条原因未显示',
      factorNoIssues: '本侧没有需要处理的问题。',
      factorUnknown: '本侧证据不足，无法判定。',
      factorNoReasons: '没有可显示的原因说明。',
      factorPillAria: '{side} 侧：{status}',

      // blockers and auto-submission gaps
      blockersTitle: '暂不能准备 Issue 草稿',
      blocker_not_red: '当前没有已确认的可报告问题类别：可能未发现问题，或仅有警告/证据不足。',
      blocker_repo_missing: '未找到有效的 GitHub 仓库，无法准备更新请求。',
      blocker_repo_invalid: '仓库地址无效，请检查仓库声明或手动映射。',
      blocker_cause_not_correlated: '双侧失败尚未关联到同一根因，无法确认是同一个兼容性问题。',
      blocker_evidence_incomplete: '必需探测未完成（超时、不可用或无法解析），证据不完整。',
      blocker_runtime_override: '当前使用了手动指定的评估版本；它只用于假设评估，不能据此发起更新请求。',
      blocker_exempted: '该插件版本在当前 DSH 版本上被豁免：风险自担，不代表声明兼容，也不会自动催更。',
      blocker_unobserved_runtime: '未观测到 DSH 对该插件的实际接纳或拒绝结果。',
      blocker_generic: '阻止原因：{code}',
      autoBlocker_auto_disabled: '自动提交未启用（autoNudge=false）。',
      autoBlocker_draft_only: '当前为仅草稿模式（draftOnly=true）。',
      autoBlocker_token_missing: '尚未配置 GitHub Token。',
      autoBlocker_storage_unavailable: '状态无法持久化（仅内存模式或存储异常），自动提交已禁用。',
      autoBlocker_not_auto_mode: '当前不是自动提交模式。',
      autoBlocker_privacy_blocked: '隐私检查未通过，自动提交被阻止；请联系插件维护者。',
      autoBlocker_dedupe_open: '同一不兼容签名仍在去重窗口内，暂时不会重复提交。',
      autoBlocker_daily_cap: '今日自动提交额度已用完。',
      autoBlocker_preview_expired: '确认令牌已过期或已使用，请重新打开预览。',
      autoBlocker_preview_stale: '报告或内容已变化，确认令牌失效，请重新打开预览。',
      autoBlocker_lock_busy: '同一插件或仓库正在提交中，请稍候再试。',
      autoBlocker_already_filed: '同一签名已有公开提交，请查看已有 issue。',
      autoBlocker_duplicate: '已有相同提交，无需重复提交。',
      autoBlocker_settings_changed: '设置或凭据状态已变化，请重新预览后再确认。',
      autoBlocker_build_failed: '无法重新生成催更内容，请稍后重试或仅生成草稿。',
      autoBlocker_not_eligible: '当前报告不满足催更条件，请查看阻断原因。',
      autoBlocker_category_draft_only: '该类证据仅支持人工草稿：自动提交只开放给 DSH 政策确认的准入拒绝或运行期实测失败。',

      // causes
      causesTitle: '根因（{count}）',
      causesNone: '未形成失败或警告根因。',
      causeUntitled: '未命名根因',
      primaryCauseTag: '主要根因',
      causeSides: '涉及：{sides}',
      causeSideA: '插件侧 A',
      causeSideB: '运行时侧 B',
      causeCorroborated: '双侧已关联',
      causeEvidenceCount: '证据 {count} 条',
      causeFindingCodes: '关联发现：{codes}',
      'domain_version-admission': '版本准入',
      'domain_runtime-api': '运行时 API',
      domain_packaging: '打包完整性',
      domain_manifest: '清单声明',
      domain_activation: '装载激活',
      domain_advisory: '提示',
      domain_unknown: '其他',
      domain_generic: '领域：{code}',
      evidenceObserved: '实测',
      evidenceDeclared: '声明',
      expectedLabel: '期望',
      actualLabel: '实际',
      hintLabel: '建议',
      observedTag: '运行时观测',
      advisoryTag: '仅提示',

      // coverage
      coverageTitle: '检查覆盖',
      coverageComplete: '必需探测已完成',
      coverageIncomplete: '覆盖不完整',
      layer_manifest: 'L1 清单声明',
      layer_resolution: 'L2 依赖解析',
      layer_symbols: 'L3 运行时符号',
      layer_activation: 'L4 装载状态',
      layer_unknown: '未知层：{id}',
      probe_probed: '已核验',
      probe_not_applicable: '不适用',
      probe_not_detected: '未发现声明',
      probe_unavailable: '不可用',
      probe_timed_out: '超时',
      probe_ambiguous: '无法解析',
      probe_skipped: '未执行',
      probe_unknown: '未知',
      probe_generic: '探测：{code}',
      layerCounts: '失败 {fail} · 警告 {warn} · 提示 {info}',
      unverifiedTitle: '存在未核验项',
      unverifiedHint: '以下探测未完成，相关结论仅代表已完成的检查范围：',
      unverifiedItem: '{layer}（{probe}）',
      coverageNoteLabel: '说明',
      coverageScopeNote: '覆盖范围：只读取清单声明、依赖解析结果、入口文本中的 inject 声明、运行时服务表与插件装载状态；不执行第三方插件代码，也不联网。',

      // findings
      findingsSummary: '详细发现（{count}）',
      findingsSummaryMeta: '失败 {fail} · 警告 {warn} · 提示 {info}',
      findingsEmpty: '未记录到发现项。',
      findingsLayerLabel: '层：{layer}',
      activationErrorLabel: '装载诊断',
      activationFailedRows: '装载失败的插件行：{rows}',

      // actions + diagnostics
      eligibilityReady: '证据完整，可准备更新请求',
      eligibilityCounts: '失败 {fail} 项 · 警告 {warn} 项',
      actionsGroupLabel: '此插件的兼容性操作',
      actionDraft: '生成草稿',
      actionDraftBusy: '正在生成草稿…',
      actionPreview: '预览并提交…',
      actionPreviewBusy: '正在生成预览…',
      actionPreviewAuto: '预览自动提交…',
      actionCopyDiagnostic: '复制诊断摘要',
      copied: '已复制',
      copyFailed: '复制失败',
      copyFailedHint: '复制失败，请手动选择下方文本并按 Ctrl/⌘+C 复制。',
      diagnosticTextareaLabel: '诊断摘要（可手动复制）',
      diagnosticTitle: '兼容性诊断摘要',
      diagnosticPlugin: '插件',
      diagnosticEligible: '可准备更新请求',
      diagnosticBlockers: '阻断项',
      diagnosticSignature: '签名',
      diagnosticCauses: '根因',
      diagnosticCoverage: '检查覆盖',
      openIssue: '打开 issue',
      openDraft: '打开 GitHub 草稿',
      openExistingIssue: '打开已有 issue',
      nudgeLabel: '更新请求记录',
      nudgeNoMatching: '尚无与当前不兼容签名匹配的记录。',
      nudgeUnverifiedRecords: '当前报告还没有签名，以下仅为该插件最近的记录。',
      nudgeHistoryError: '读取历史失败：{error}',
      nudgeHistoryLoading: '正在读取历史…',

      // outcomes and modes
      outcome_drafted: '已生成草稿（未公开发布）',
      outcome_filed: '已提交 issue',
      outcome_filed_number: '已提交 issue #{number}',
      outcome_duplicate: '已有相同的公开提交',
      outcome_blocked: '本次更新请求被阻止',
      outcome_failed: '提交失败（未创建 issue）',
      outcome_uncertain: '结果未知，可能已发布',
      outcome_preview_required: '需要先预览并确认',
      outcome_none: '暂无记录',
      mode_draft: '草稿',
      mode_auto: '自动提交',

      // preview / result
      previewTitle: '更新请求预览',
      previewTitleAuto: '预览并确认提交',
      previewTitleDraft: 'Issue 草稿',
      previewSub: '请核对目标仓库与将公开的全部内容；在 GitHub 上点击提交前不会发布任何内容。',
      previewClose: '关闭',
      previewCancel: '取消',
      previewEmpty: '（空）',
      previewLoading: '正在生成更新请求预览…',
      previewErrorTitle: '预览失败',
      previewRepo: '目标仓库',
      previewVia: '目标来源',
      previewVia_override: '手动映射覆盖',
      previewVia_manifest: '清单声明（未被覆盖）',
      previewVia_loader: '从装载目录解析',
      previewVia_none: '未声明仓库',
      repoViaOverrideShort: '仓库来自手动映射',
      repoViaOverrideWarn: '目标仓库来自手动映射（repoOverrides），并非插件清单声明。请确认这是正确的仓库。',
      previewTitleLabel: '标题',
      previewBodyLabel: '正文',
      previewBodyLength: '正文共 {count} 个字符',
      previewPrivacy: '正文将原样公开在目标仓库；请勿在其中添加 Token、本机路径、用户名或会话内容。',
      previewDaily: '今日自动提交额度：已使用 {count} / {cap}',
      previewExpires: '确认令牌有效至 {when}；过期或内容变化后需要重新预览。',
      previewBlockersTitle: '暂时不能自动提交',
      previewAutoNotReady: '自动提交尚未就绪：可先复制草稿内容或生成草稿，或到设置中补全缺口。',
      previewAutoReady: '确认后将向 {repo} 公开发布 issue，本插件无法撤回。',
      previewConfirmTitle: '确认公开发布',
      previewConfirmSubmit: '确认提交到 {repo}',
      previewConfirmBusy: '正在提交…',
      previewExpiredHint: '若确认令牌已过期，提交会被拒绝；请重新打开预览。',
      previewDraftTitle: '草稿选项',
      previewDraftHint: '草稿只在本机生成，不会公开任何内容，也不占用去重窗口或每日额度。',
      previewDraftUrlMissing: '草稿正文不依赖链接：即使无法生成预填链接，也可复制标题与正文。',
      previewDraftLinkHint: '将打开 GitHub；issue 只有你在 GitHub 上点击提交后才会公开。',
      previewDraftTruncatedTitle: '草稿链接正文已精简',
      previewDraftTruncatedHint: '为避开 URL 长度限制，这个草稿链接只预填了部分正文。请先点「复制正文」，打开 GitHub 草稿后粘贴完整报告再提交。',
      previewCopyTitle: '复制标题',
      previewCopyBody: '复制正文',
      previewCopyLink: '复制链接',
      previewGenerateDraft: '仅生成草稿',
      previewGenerateDraftBusy: '正在生成草稿…',
      previewDuplicate: '同一签名已有公开提交（{when} 前不会重复提交），可直接查看已有 issue。',
      previewDuplicateNoUrl: '同一签名已有公开提交，窗口内不会重复提交。',
      draftErrorTitle: '生成草稿失败',
      resultFiledBody: 'issue 已公开发布，可在 GitHub 上查看与跟进。',
      resultFiledLink: '查看已提交的 issue',
      resultFailedTitle: '提交失败',
      resultDraftFallback: '提交没有成功；可改用下方的草稿内容手动到 GitHub 提交。',
      resultUncertainTitle: '提交结果未知',
      resultUncertainBody: '可能已经创建 issue。请先到目标仓库确认，避免重复提交；本插件不会自动重试。',
      resultOpenRepoIssues: '打开仓库 issues 列表确认',
      resultBlockedTitle: '提交被阻止',
      resultBlockedBody: '预览可能已过期、内容已变化或条件不再满足。请关闭后重新预览。',
      resultDuplicateTitle: '已有相同提交',
      resultDraftTitle: '草稿已生成',
      resultPreviewRequired: '需要先预览并确认，尚未提交。',

      // repository override
      overrideTitle: '仓库映射（覆盖）',
      overrideHas: '当前覆盖为 {repo}',
      overrideNoOverride: '当前没有手动覆盖',
      overrideDesc: '为缺少或写错仓库声明的插件手动指定目标仓库。保存后会重新评估仓库相关判定。',
      overrideInputLabel: '目标仓库（owner/repo 或 GitHub URL）',
      overridePlaceholder: 'owner/repo',
      overrideSave: '保存覆盖',
      overrideClear: '清除覆盖',
      overrideSaving: '保存中…',
      overrideClearing: '清除中…',
      overrideSaved: '已保存仓库覆盖，正在刷新检测结果。',
      overrideCleared: '已清除仓库覆盖。',
      overrideInvalid: '请输入有效的 owner/repo 或 https://github.com/owner/repo 地址。',
      overrideFieldError: '保存失败：{error}',
      overrideReadOnlyHint: '设置读取失败时无法安全合并映射；请重试读取设置。',
      overrideEffectiveHint: '当前生效仓库：{repo}。保存后将按新仓库重新评估。',
      overrideNoRepoHint: '当前没有生效的仓库；保存后会使用映射的仓库重新评估。',

      // tab
      tabTitle: '兼容性',
      tabIntro: '检查当前 profile 中第三方插件 bundle 与正在运行的 DSH 版本是否兼容；只读探测，不执行插件代码。',
      settingsToggle: '设置',
      settingsToggleClose: '收起设置',
      refresh: '刷新清单',
      refreshing: '刷新中…',
      refreshHint: '刷新只重新读取插件清单、历史与设置，不会触发重新检测。',
      checkAll: '全部检测',
      checkAllHint: '对所有列出的插件执行一次重新检测（绕过缓存，最多同时 3 个）。',
      checkingAll: '正在全部检测…',
      stop: '停止',
      stopping: '正在停止…',
      checkAllProgressText: '已完成 {done} / {total}，失败 {failed}',
      checkAllProgressLabel: '全部检测进度',
      checkAllDone: '已完成 {total} 个插件的检测。',
      checkAllPartial: '{total} 个插件中 {failed} 个检测失败；其余结果已更新，可重试失败项。',
      checkAllStopped: '已停止全部检测：完成 {done} / {total}，失败 {failed}。剩余插件未重新检测。',
      checkAllFailed: '失败 {failed}',
      checkAllFinishedShort: '全部检测已完成',
      checkAllStoppedShort: '全部检测已停止',
      overviewMeta: '运行版本 {runtime}（{source}） · Profile {profile} · 清单读取于 {when}',
      overviewSummary: '共 {total} 个第三方插件：已确认问题 {red} · 需关注 {yellow} · 未发现问题 {green} · 无法判定 {unknown}',
      overviewEligible: '可准备 Issue 草稿：{count}',
      filterGroupLabel: '按等级筛选',
      filter_all: '全部',
      filter_red: '已确认问题',
      filter_yellow: '需关注',
      filter_green: '未发现问题',
      filter_unknown: '无法判定',
      filterAria: '筛选：{label}，共 {count} 个，{state}',
      filterPressed: '已选中',
      filterNotPressed: '未选中',
      searchLabel: '搜索',
      searchPlaceholder: '搜索名称、标题或仓库…',
      sortLabel: '排序',
      sort_risk: '风险优先',
      sort_name: '名称',
      sort_recent: '最近检测',
      clearFilters: '清除筛选',
      listLabel: '第三方插件兼容性结果',
      openDetails: '打开详情',
      openDetailsAria: '打开 {name} 的详情',
      check: '检测',
      draft: '生成草稿',
      draftPreparing: '生成中…',
      rowPreview: '预览提交…',
      rowPreviewBusy: '预览中…',
      neverChecked: '从未检测',
      checkedInline: '检测于 {when}',
      stale: '结果已过期',
      truncatedTag: '报告已截断',
      bundleErrorLabel: '检测失败：{error}',
      rowCounts: '{fail} 失败 · {warn} 警告',
      rowRootCauses: '{count} 个根因',
      rowBlocked: '暂不可准备更新请求',
      primaryReasonLabel: '主因',
      loadingInventory: '正在读取插件清单…',
      overviewErrorTitle: '无法读取兼容性清单',
      overviewErrorHint: '这并不表示没有第三方插件。请重试；若持续失败，请检查 Host 服务与日志。',
      overviewStaleTitle: '清单刷新失败',
      overviewStaleBanner: '刷新失败：{error}。当前显示 {when} 读取的上次成功结果。',
      warningsTitle: '检测警告',
      warning_pluginManagerUnavailable: '无法读取插件管理器（Plugin Manager）的清单，因此不能列出第三方插件。',
      warning_profileUnknown: '无法确定当前 DSH profile，部分检测可能不可用。',
      warning_profileUnresolved: '无法确定 profile 目录，状态可能无法持久化。',
      warning_stateCorrupt: '状态文件已损坏并已备份重建；去重与历史记录可能不完整。',
      warning_storageMemory: '状态仅保存在内存中，重启后会丢失；自动提交已禁用。',
      warning_runtimeUnknown: '未能确定正在运行的 DSH 版本。',
      warning_truncated: '插件数量超过上限，清单已截断。',
      warning_inventoryIncomplete: '插件清单不完整，部分插件可能未被列出。',
      warning_generic: '检测警告：{code}',
      pmUnavailableTitle: '无法读取插件清单',
      pmUnavailableBody: '插件管理器（Plugin Manager）当前不可用或没有管理此 profile 的权限，因此无法列出第三方插件。这不表示没有安装插件。',
      emptyTitle: '未检测到第三方插件',
      emptyBody: '本页只评估当前 profile 中以依赖形式安装（或已链接）的第三方插件 bundle；DSH 随附的官方插件由 DSH 自行管理，不在检测范围内。安装或启用插件后刷新清单即可看到结果。',
      noMatchTitle: '没有匹配的插件',
      noMatchBody: '当前筛选或搜索条件下没有结果；其他插件没有被隐藏，清除筛选即可恢复。',
      truncatedNote: '清单已达到 maxBundles 上限，仅列出前 {shown} 个插件；其余插件未检测。',
      historyTitle: '最近更新请求记录',
      historySub: '显示最近 {shown} 条（最多 {max} 条）；草稿不公开、不占去重窗口或额度。',
      historyEmpty: '还没有更新请求记录。生成草稿不会公开任何内容。',
      historyLoading: '正在读取历史…',
      historyLoadErrorTitle: '读取历史失败',
      settingsStaleHistory: '最新历史读取失败：{error}。下面显示的是上次成功读取的记录。',
      scopeNote: '检测全程只读：读取清单声明、依赖解析版本、入口产物的 inject 列表与 Loader 装载状态，不执行第三方插件代码，不上传本机路径、用户名或会话内容。更新请求只由你在预览中明确确认后才会对外发布。',
      refreshed: '已重新读取插件清单、历史与设置（未触发重新检测）。',
      refreshFailedNotice: '刷新失败：{error}',
      checkFailedNotice: '检测 {name} 失败：{error}',

      // settings
      settingsTitle: '兼容性检查设置',
      settingsIntro: '设置通过 Host 保存到此插件自己的配置中；保存后立即生效并重新评估。',
      settingsClose: '收起设置',
      settingsLoading: '正在读取设置…',
      settingsLoadError: '读取设置失败：{error}',
      settingsLoadErrorTitle: '无法读取设置',
      settingsStaleError: '最新设置读取失败：{error}。下面显示的是上次成功读取的值。',
      settingsGroupMode: '工作方式',
      settingsModeDraft: '仅检测与草稿（默认）',
      settingsModeDraftHint: '不会自动公开任何内容；在预览中复制或打开 GitHub 草稿后，由你在 GitHub 提交。写入 autoNudge=false、draftOnly=true。',
      settingsModeAuto: '启用自动提交预览',
      settingsModeAutoHint: '预览中会出现「确认提交」按钮；仍需逐次确认，且 Host 会再次校验资格、去重与额度。写入 autoNudge=true、draftOnly=false。',
      settingsModeNote: '自动提交仅在 autoNudge=true、draftOnly=false、已配置 Token 且状态可持久化时生效。',
      settingsAutoReadyTitle: '自动提交就绪状态',
      settingsAutoReadyYes: '已就绪',
      settingsAutoReadyNo: '尚未就绪',
      settingsAutoReadyDesc: '就绪只代表具备自动提交的前置条件；每次提交前仍需预览确认，并再次校验报告资格、去重窗口与每日额度。',
      settingsAutoNotReadyGeneric: '存在尚未满足的前置条件。',
      settingsEffectiveMode: '当前有效方式：{mode}',
      settingsDraftUnsavedMode: '你选择了自动提交但尚未保存。',
      settingsStorageTitle: '状态存储',
      settingsStorageDisk: '持久化模式：状态写入 profile 目录。',
      settingsStorageMemory: '仅内存模式：重启后配置之外的状态会丢失，自动提交不可用。',
      settingsStorageUnhealthy: '状态存储报告异常，自动提交已禁用；请查看警告。',
      settingsSectionLimits: '检测预算（只读）',
      settingsLimitsHint: '单插件超时与最多 bundle 数量由配置文件决定，不能在此修改；修改后重载插件生效。',
      settingsMsValue: '{value} 毫秒（ms）',
      settingsValueUnknown: '未提供',
      settingsRenudgeLabel: '去重间隔（天）',
      settingsRenudgeHint: '同一根因提交后多少天内不再自动提交；范围 1–3650。草稿不受限制。',
      settingsMaxIssuesLabel: '每日最大自动提交数',
      settingsMaxIssuesHint: '统计已提交与结果未知的自动提交；范围 1–100。草稿不计。',
      settingsRuntimeLabel: '评估版本覆盖（高级）',
      settingsRuntimePlaceholder: '留空表示自动探测；例如 0.3.0-rc.2',
      settingsRuntimeHint: '严格 SemVer 或留空。手动指定只用于假设评估，不代表真实运行版本，启用期间不能准备更新请求。',
      settingsRepoLabel: '仓库映射（JSON，高级）',
      settingsRepoPlaceholder: '{"package-name": "owner/repo"}',
      settingsRepoHint: '一个 JSON 对象：键是包名，值是 owner/repo 或 GitHub URL。留空对象 {} 表示不覆盖。',
      settingsTokenRefLabel: 'Token 引用名',
      settingsTokenRefHint: '凭据服务中的引用名；修改后需要重新保存 Token。仅允许非空白字符。',
      settingsSectionToken: 'GitHub 凭据',
      settingsTokenStatus: 'Token 状态：{status}',
      settingsTokenConfigured: '已配置',
      settingsTokenMissing: '未配置',
      settingsTokenSourceTag: '来源：{source}',
      settingsTokenMaskedTag: '掩码：{masked}',
      settingsTokenWritable: '可写',
      settingsTokenReadOnly: '只读',
      tokenSource_store: '凭据存储',
      tokenSource_file: '凭据文件',
      tokenSource_env: '环境变量',
      tokenSource_environment: '环境变量',
      tokenSource_memory: '内存',
      tokenSource_none: '无',
      tokenSource_generic: '来源：{source}',
      settingsTokenWarnReadOnly: '当前凭据来源不可写（{source}），无法在此保存或清除 Token。请修改对应环境变量，或更改 Token 引用名。',
      settingsTokenInputLabel: 'GitHub Token（只写不读）',
      settingsTokenPlaceholder: '粘贴新的 Token；留空不会修改已保存的 Token',
      settingsTokenSave: '保存 Token',
      settingsTokenSaving: '正在保存 Token…',
      settingsTokenClear: '清除 Token',
      settingsTokenClearing: '正在清除 Token…',
      settingsTokenSaved: 'Token 已保存，不会回显内容。',
      settingsTokenCleared: 'Token 已清除。',
      settingsTokenError: 'Token 操作失败：{error}',
      settingsTokenPrivacy: 'Token 通过 DSH Credentials 存储，仅随 GitHub API 请求发送；不会进入配置、历史、日志或 issue。公开仓库的 issue 需要 Issues 写权限（经典 PAT 通常需 public_repo）。',
      settingsTokenRefChangedHint: '若刚刚修改了 Token 引用名，请先保存设置，再重新保存 Token。',
      settingsSave: '保存设置',
      settingsSaving: '正在保存…',
      settingsReset: '还原',
      settingsSaved: '设置已保存并生效。',
      settingsSaveSummaryError: '无法保存设置，请修正标出的字段后重试。未保存任何修改。',
      settingsUnsavedHint: '修改只在你点击「保存设置」后生效。',
      settingsFieldErrorSummary: '共 {count} 个字段需要修正。',
      errRenudge: '去重间隔必须是 1 到 3650 之间的整数。',
      errMaxIssues: '每日自动提交上限必须是 1 到 100 之间的整数。',
      errRuntime: '评估版本必须是严格 SemVer（如 0.3.0-rc.2）或留空。',
      errTokenRef: 'Token 引用名必须是 POSIX 环境变量名（字母、数字、下划线，且不以数字开头），长度不超过 128。',
      errRepoJson: '仓库映射必须是合法 JSON。',
      errRepoObject: '仓库映射必须是 JSON 对象（例如 {"包名":"owner/repo"}）。',
      errRepoKey: '仓库映射的键必须是合法的包名（如 dsh-example 或 @scope/dsh-example），不能包含首尾空格。',
      errRepoValue: '「{name}」的仓库无效：请输入 owner/repo 或 GitHub 仓库地址。',
      field_autoNudge: '自动提交开关',
      field_draftOnly: '仅草稿',
      field_renudgeAfterDays: '去重间隔（天）',
      field_maxIssuesPerDay: '每日最大自动提交数',
      field_runtimeVersionOverride: '评估版本覆盖',
      field_tokenRef: 'Token 引用名',
      field_repoOverrides: '仓库映射',
      field_checkTimeoutMs: '单插件检测预算',
      field_maxBundles: '最多检测 bundle 数',
      serverFieldError: '{field}：{error}',
    }


    const EN = {
      // shared
      grade_green: 'No issue found',
      gradeLabel: 'Grade',
      grade_yellow: 'Needs attention',
      grade_red: 'Confirmed issue',
      grade_unknown: 'Unable to determine',
      status_pass: 'Pass',
      status_warn: 'Warning',
      status_fail: 'Fail',
      status_unknown: 'Unable to determine',
      status_skip: 'Skipped',
      severity_info: 'Info',
      severity_warn: 'Warning',
      severity_fail: 'Failure',
      yes: 'Yes',
      no: 'No',
      none: 'None',
      openLink: 'Open',
      retry: 'Retry',
      copying: 'Copying…',
      copyFailedShort: 'Copy failed — try again',
      errorUnknown: 'Unknown error',
      crashTitle: 'This section cannot be displayed right now',
      crashBody: 'The plugin UI hit an unexpected error. Try rendering again; if it keeps failing, reload the page or disable this plugin.',
      crashRetry: 'Try again',

      // badge
      badgeTitle: 'Compatibility: {grade}',
      badgeTitleChecked: 'Compatibility: {grade}, checked {when}',
      badgeLoading: 'Checking…',
      badgeLoadingTitle: 'Reading the compatibility result…',
      badgeError: 'Check failed',
      badgeErrorTitle: 'Compatibility check failed: {error}',
      badgeNotChecked: 'Not checked',
      badgeNotCheckedTitle: 'This plugin has not been checked yet',

      // section
      sectionTitle: 'Compatibility check',
      sectionEyebrow: 'Compatibility',
      sectionSub: 'Grades this third-party plugin against the running DSH version from declarations, resolution and activation observation only — plugin code is never executed.',
      sectionIdleTitle: 'Not checked yet',
      sectionIdleBody: 'Run a check to see the verdict, evidence from both sides, and the next step.',
      deepCheck: 'Start check',
      deepChecking: 'Checking…',
      recheck: 'Re-check',
      rechecking: 'Re-checking…',
      checking: 'Checking…',
      sectionCheckingTitle: 'Checking this plugin…',
      sectionCheckingBody: 'Reading the manifest, dependency resolution, runtime symbols and activation state.',
      sectionLoadError: 'Check failed',
      sectionRecheckFailed: 'Re-check failed',
      sectionStaleReport: 'Showing the last successful result from {when}, which may be outdated.',
      runtimeLabel: 'Runtime',
      runtimeSourceLabel: 'Version source',
      runtimeSource_env: 'Environment',
      runtimeSource_resolve: 'Installation resolution',
      runtimeSource_asar: 'Installed app (ASAR)',
      runtimeSource_config: 'Manual override',
      runtimeSource_unknown: 'Unknown',
      runtimeSource_generic: 'Source: {source}',
      runtimeOverrideWarn: 'A manual version override is for what-if evaluation only. It is not the running version and blocks update requests while active.',
      tagRuntimeOverride: 'Manual version · what-if only',
      runtimeProfileLabel: 'Profile',
      runtimeUnknown: 'Unknown',
      checkedAtLabel: 'Checked',
      repoLabel: 'Repository',
      repoVia_override: 'Manual override',
      repoVia_manifest: 'Manifest',
      repoVia_loader: 'Loader directory',
      repoVia_none: 'Not declared',
      noRepo: 'No repository declared',
      notChecked: 'Not checked',

      // verdict headlines (mapped from verdictReason)
      'verdict_runtime-unknown': 'Runtime version cannot be determined',
      verdict_clear: 'Available on this version',
      'verdict_admission-incompatible': 'Admission incompatible',
      'verdict_runtime-failure': 'Runtime activation failure',
      'verdict_packaging-defect': 'Packaging / client contract defect',
      'verdict_api-defect': 'Static API dependency missing',
      'verdict_multiple-issues': 'Multiple confirmed issue categories',
      'verdict_unclassified-failure': 'Unclassified failure',
      verdict_warnings: 'Warnings need attention',
      verdict_unobserved: 'Runtime result not observed',
      'verdict_incomplete-coverage': 'Check coverage is incomplete',
      verdict_unknown: 'Unable to determine',

      // verdict explanations
      'verdictDesc_runtime-unknown': 'The running DSH version could not be determined, so no compatibility verdict can be given. Check the installation or version override, then re-check.',
      verdictDesc_clear: 'All required probes in this check completed and no compatibility problem was found. This applies only to the current version and the scope checked.',
      'verdictDesc_admission-incompatible': 'The plugin declaration does not admit this DSH version, or DSH explicitly refused its admission. This is same-source policy confirmation, not independent runtime-crash evidence.',
      'verdictDesc_runtime-failure': 'DSH Loader or Plugin Manager observed a runtime activation/management failure; this holds even when static declaration checks pass.',
      'verdictDesc_packaging-defect': 'Static inspection found a bundle/client packaging contract defect. A manual draft is available; static-only categories are not open to automatic filing.',
      'verdictDesc_api-defect': 'Static inspection found a required runtime service or client module missing from the composition. A manual draft is available; static-only categories are not open to automatic filing.',
      'verdictDesc_multiple-issues': 'This report confirms multiple independent issue categories; review their causes separately.',
      'verdictDesc_unclassified-failure': 'A failure exists but was not assigned to any confirmed issue category.',
      verdictDesc_warnings: 'No confirmed issue category was found, but warnings exist. Warnings never promote to a confirmed issue and do not justify a request.',
      verdictDesc_unobserved: 'The admission or rejection of this plugin was not observed (for example it is disabled, not enabled, or observation is unavailable), so the runtime side cannot be determined.',
      'verdictDesc_incomplete-coverage': 'Some required probes did not complete (timeout, unavailable or ambiguous), so the plugin cannot be shown as compatible until the evidence is complete.',
      verdictDesc_unknown: 'There is not enough evidence to determine compatibility with this version.',

      // factors
      factorATitle: 'Plugin side · Factor A',
      factorASub: 'Manifest, dependency resolution and runtime symbols (static inference)',
      factorBTitle: 'Runtime side · Factor B',
      factorBSub: 'Observed from Plugin Manager and Loader, not re-derived from the manifest',
      factorCounts: '{fail} fail · {warn} warn · {info} info',
      factorReasonsAria: 'Reasons for {title}',
      factorReasonsMore: '{count} more reasons not shown',
      factorNoIssues: 'Nothing to address on this side.',
      factorUnknown: 'Not enough evidence to determine this side.',
      factorNoReasons: 'No reasons were reported for this side.',
      factorPillAria: 'Factor {side}: {status}',

      // blockers and auto-submission gaps
      blockersTitle: 'An issue draft cannot be prepared yet',
      blocker_not_red: 'No confirmed reportable issue category exists: there may be no issue, warnings only, or insufficient evidence.',
      blocker_repo_missing: 'No valid GitHub repository was found, so an update request cannot be prepared.',
      blocker_repo_invalid: 'The repository is invalid; check the manifest declaration or manual mapping.',
      blocker_cause_not_correlated: 'The failures on both sides are not linked to the same root cause, so the compatibility problem is not confirmed.',
      blocker_evidence_incomplete: 'Required probes did not complete (timeout, unavailable or ambiguous), so the evidence is incomplete.',
      blocker_runtime_override: 'A manual runtime version override is active; it is for what-if evaluation only and cannot justify an update request.',
      blocker_exempted: 'This plugin version is exempted on the running DSH version: use at your own risk; it does not mean the declaration is compatible and will not trigger an update request.',
      blocker_unobserved_runtime: 'The actual admission or rejection of this plugin by DSH was not observed.',
      blocker_generic: 'Blocker: {code}',
      autoBlocker_auto_disabled: 'Automatic submission is off (autoNudge=false).',
      autoBlocker_draft_only: 'Draft-only mode is on (draftOnly=true).',
      autoBlocker_token_missing: 'No GitHub token is configured.',
      autoBlocker_storage_unavailable: 'State cannot be persisted (memory mode or storage problem); automatic submission is disabled.',
      autoBlocker_not_auto_mode: 'Not in automatic submission mode.',
      autoBlocker_privacy_blocked: 'The privacy check blocked automatic submission; contact the plugin maintainer.',
      autoBlocker_dedupe_open: 'The same incompatibility signature is still inside the dedupe window; it will not be submitted again yet.',
      autoBlocker_daily_cap: 'Today’s automatic submission quota is used up.',
      autoBlocker_preview_expired: 'The confirmation token expired or was already used; open the preview again.',
      autoBlocker_preview_stale: 'The report or content changed and the confirmation token is stale; open the preview again.',
      autoBlocker_lock_busy: 'A submission for this plugin or repository is already in progress; wait and retry.',
      autoBlocker_already_filed: 'This signature is already filed publicly; view the existing issue.',
      autoBlocker_duplicate: 'An identical report already exists; no need to submit again.',
      autoBlocker_settings_changed: 'Settings or credentials changed; preview again before confirming.',
      autoBlocker_build_failed: 'The update request could not be rebuilt; try again or prepare a draft only.',
      autoBlocker_not_eligible: 'This report no longer qualifies for an update request; review the blockers.',
      autoBlocker_category_draft_only: 'This evidence category is draft-only: automatic filing is open only to DSH-policy-confirmed admission refusals or observed runtime failures.',

      // causes
      causesTitle: 'Root causes ({count})',
      causesNone: 'No fail or warning root causes were formed.',
      causeUntitled: 'Untitled root cause',
      primaryCauseTag: 'Primary cause',
      causeSides: 'Evidence from: {sides}',
      causeSideA: 'Plugin A',
      causeSideB: 'Runtime B',
      causeCorroborated: 'Linked on both sides',
      causeEvidenceCount: '{count} evidence items',
      causeFindingCodes: 'Related findings: {codes}',
      'domain_version-admission': 'Version admission',
      'domain_runtime-api': 'Runtime API',
      domain_packaging: 'Packaging',
      domain_manifest: 'Manifest',
      domain_activation: 'Activation',
      domain_advisory: 'Advisory',
      domain_unknown: 'Other',
      domain_generic: 'Domain: {code}',
      evidenceObserved: 'Observed',
      evidenceDeclared: 'Declared',
      expectedLabel: 'Expected',
      actualLabel: 'Actual',
      hintLabel: 'Hint',
      observedTag: 'Observed',
      advisoryTag: 'Advisory only',

      // coverage
      coverageTitle: 'Check coverage',
      coverageComplete: 'Required probes complete',
      coverageIncomplete: 'Coverage incomplete',
      layer_manifest: 'L1 Manifest',
      layer_resolution: 'L2 Resolution',
      layer_symbols: 'L3 Runtime symbols',
      layer_activation: 'L4 Activation',
      layer_unknown: 'Unknown layer: {id}',
      probe_probed: 'Verified',
      probe_not_applicable: 'Not applicable',
      probe_not_detected: 'Not declared',
      probe_unavailable: 'Unavailable',
      probe_timed_out: 'Timed out',
      probe_ambiguous: 'Ambiguous',
      probe_skipped: 'Not run',
      probe_unknown: 'Unknown',
      probe_generic: 'Probe: {code}',
      layerCounts: '{fail} fail · {warn} warn · {info} info',
      unverifiedTitle: 'Some checks were not verified',
      unverifiedHint: 'These probes did not complete; the verdict covers only what was checked:',
      unverifiedItem: '{layer} ({probe})',
      coverageNoteLabel: 'Note',
      coverageScopeNote: 'Scope: reads manifest declarations, dependency resolution, inject declarations in entry text, the runtime service table and plugin activation state only. It never executes third-party plugin code and makes no network requests.',

      // findings
      findingsSummary: 'Detailed findings ({count})',
      findingsSummaryMeta: '{fail} fail · {warn} warn · {info} info',
      findingsEmpty: 'No findings were recorded.',
      findingsLayerLabel: 'Layer: {layer}',
      activationErrorLabel: 'Activation diagnostic',
      activationFailedRows: 'Rows that failed to load: {rows}',

      // actions + diagnostics
      eligibilityReady: 'Evidence is complete — an update request can be prepared',
      eligibilityCounts: '{fail} fail · {warn} warn',
      actionsGroupLabel: 'Compatibility actions for this plugin',
      actionDraft: 'Generate draft',
      actionDraftBusy: 'Generating draft…',
      actionPreview: 'Preview & submit…',
      actionPreviewBusy: 'Building preview…',
      actionPreviewAuto: 'Preview auto-submit…',
      actionCopyDiagnostic: 'Copy diagnostic summary',
      copied: 'Copied',
      copyFailed: 'Copy failed',
      copyFailedHint: 'Copy failed. Select the text below and press Ctrl/⌘+C to copy it manually.',
      diagnosticTextareaLabel: 'Diagnostic summary (manual copy)',
      diagnosticTitle: 'Compatibility diagnostic summary',
      diagnosticPlugin: 'Plugin',
      diagnosticEligible: 'Update request eligible',
      diagnosticBlockers: 'Blockers',
      diagnosticSignature: 'Signature',
      diagnosticCauses: 'Root causes',
      diagnosticCoverage: 'Check coverage',
      openIssue: 'Open issue',
      openDraft: 'Open GitHub draft',
      openExistingIssue: 'Open existing issue',
      nudgeLabel: 'Update request history',
      nudgeNoMatching: 'No records match the current incompatibility signature yet.',
      nudgeUnverifiedRecords: 'The current report has no signature yet; showing the latest records for this plugin only.',
      nudgeHistoryError: 'Could not read history: {error}',
      nudgeHistoryLoading: 'Loading history…',

      // outcomes and modes
      outcome_drafted: 'Draft generated (not published)',
      outcome_filed: 'Issue filed',
      outcome_filed_number: 'Issue #{number} filed',
      outcome_duplicate: 'Already reported publicly',
      outcome_blocked: 'Update request blocked',
      outcome_failed: 'Submission failed (no issue created)',
      outcome_uncertain: 'Outcome uncertain; it may have been published',
      outcome_preview_required: 'Preview and confirmation required',
      outcome_none: 'None',
      mode_draft: 'Draft',
      mode_auto: 'Auto-submit',

      // preview / result
      previewTitle: 'Update request preview',
      previewTitleAuto: 'Preview and confirm submission',
      previewTitleDraft: 'Issue draft',
      previewSub: 'Review the target repository and everything that will be published; nothing is public until you submit on GitHub.',
      previewClose: 'Close',
      previewCancel: 'Cancel',
      previewEmpty: '(empty)',
      previewLoading: 'Building the update request preview…',
      previewErrorTitle: 'Preview failed',
      previewRepo: 'Target repository',
      previewVia: 'Repository source',
      previewVia_override: 'Manual override',
      previewVia_manifest: 'Manifest declaration (not overridden)',
      previewVia_loader: 'Resolved from the install source',
      previewVia_none: 'No declared repository',
      repoViaOverrideShort: 'Repository comes from a manual override',
      repoViaOverrideWarn: 'The target repository comes from a manual override (repoOverrides), not from the plugin manifest. Make sure it is the right repository.',
      previewTitleLabel: 'Title',
      previewBodyLabel: 'Body',
      previewBodyLength: '{count} characters',
      previewPrivacy: 'The body is published verbatim in the target repository; never add tokens, local paths, user names or session content.',
      previewDaily: 'Automatic submissions today: {count} of {cap} used',
      previewExpires: 'The confirmation token is valid until {when}; preview again after it expires or the content changes.',
      previewBlockersTitle: 'Not ready for automatic submission',
      previewAutoNotReady: 'Automatic submission is not ready yet: copy the draft content, generate a draft, or complete the missing settings.',
      previewAutoReady: 'Confirming will publicly file an issue in {repo}; this plugin cannot undo it.',
      previewConfirmTitle: 'Confirm public submission',
      previewConfirmSubmit: 'Confirm submission to {repo}',
      previewConfirmBusy: 'Submitting…',
      previewExpiredHint: 'If the confirmation token expired, submission is rejected; open the preview again.',
      previewDraftTitle: 'Draft options',
      previewDraftHint: 'A draft is prepared locally only: nothing is published and no dedupe window or daily quota is consumed.',
      previewDraftUrlMissing: 'The draft text does not depend on a link: even without a prefilled URL you can copy the title and body.',
      previewDraftLinkHint: 'Opens GitHub; the issue is only published after you submit it on GitHub.',
      previewDraftTruncatedTitle: 'Draft link body shortened',
      previewDraftTruncatedHint: 'To stay under URL length limits, this draft link pre-fills only part of the body. Use “Copy body” first, then paste the complete report into the GitHub draft before submitting.',
      previewCopyTitle: 'Copy title',
      previewCopyBody: 'Copy body',
      previewCopyLink: 'Copy link',
      previewGenerateDraft: 'Generate draft only',
      previewGenerateDraftBusy: 'Generating draft…',
      previewDuplicate: 'This signature was already filed publicly (no repeat submission until {when}); open the existing issue instead.',
      previewDuplicateNoUrl: 'This signature was already filed publicly; no repeat submission within the window.',
      draftErrorTitle: 'Could not generate the draft',
      resultFiledBody: 'The issue is now public; view and follow it on GitHub.',
      resultFiledLink: 'View the filed issue',
      resultFailedTitle: 'Submission failed',
      resultDraftFallback: 'The submission did not succeed; you can use the draft below to submit manually on GitHub.',
      resultUncertainTitle: 'Submission outcome uncertain',
      resultUncertainBody: 'An issue may already have been created. Check the target repository before trying again; this plugin will not retry automatically.',
      resultOpenRepoIssues: 'Open the repository issues to verify',
      resultBlockedTitle: 'Submission blocked',
      resultBlockedBody: 'The preview may have expired, the content changed, or the conditions no longer hold. Close and preview again.',
      resultDuplicateTitle: 'Already reported',
      resultDraftTitle: 'Draft generated',
      resultPreviewRequired: 'Preview and confirmation are required; nothing was submitted.',

      // repository override
      overrideTitle: 'Repository override',
      overrideHas: 'Active override: {repo}',
      overrideNoOverride: 'No manual override',
      overrideDesc: 'Set the target repository manually for a plugin whose declaration is missing or wrong. Saving re-evaluates repository-dependent checks.',
      overrideInputLabel: 'Target repository (owner/repo or GitHub URL)',
      overridePlaceholder: 'owner/repo',
      overrideSave: 'Save override',
      overrideClear: 'Clear override',
      overrideSaving: 'Saving…',
      overrideClearing: 'Clearing…',
      overrideSaved: 'Repository override saved; refreshing the check.',
      overrideCleared: 'Repository override cleared.',
      overrideInvalid: 'Enter a valid owner/repo or https://github.com/owner/repo URL.',
      overrideFieldError: 'Could not save: {error}',
      overrideReadOnlyHint: 'Settings could not be read, so overrides cannot be merged safely; retry loading settings.',
      overrideEffectiveHint: 'Effective repository: {repo}. Saving re-evaluates with the new repository.',
      overrideNoRepoHint: 'No effective repository yet; saving re-evaluates with the mapped repository.',

      // tab
      tabTitle: 'Compatibility',
      tabIntro: 'Checks whether third-party plugin bundles in this profile support the running DSH version. The check is read-only and never runs plugin code.',
      settingsToggle: 'Settings',
      settingsToggleClose: 'Hide settings',
      refresh: 'Refresh inventory',
      refreshing: 'Refreshing…',
      refreshHint: 'Refresh re-reads the plugin inventory, history and settings only; it does not re-check any plugin.',
      checkAll: 'Check all',
      checkAllHint: 'Re-checks every listed plugin, bypassing the cache, with at most 3 at a time.',
      checkingAll: 'Checking all…',
      stop: 'Stop',
      stopping: 'Stopping…',
      checkAllProgressText: '{done} of {total} done, {failed} failed',
      checkAllProgressLabel: 'Check-all progress',
      checkAllDone: 'Checked {total} plugins.',
      checkAllPartial: '{failed} of {total} plugins could not be checked; the others were updated and the failed ones can be retried.',
      checkAllStopped: 'Check-all stopped: {done} of {total} done, {failed} failed. Remaining plugins were not re-checked.',
      checkAllFailed: '{failed} failed',
      checkAllFinishedShort: 'Check-all finished',
      checkAllStoppedShort: 'Check-all stopped',
      overviewMeta: 'Runtime {runtime} ({source}) · Profile {profile} · Inventory read at {when}',
      overviewSummary: '{total} third-party plugins: {red} confirmed issue · {yellow} needs attention · {green} no issue found · {unknown} unable to determine',
      overviewEligible: 'Ready for issue draft: {count}',
      filterGroupLabel: 'Filter by grade',
      filter_all: 'All',
      filter_red: 'Confirmed issue',
      filter_yellow: 'Needs attention',
      filter_green: 'No issue found',
      filter_unknown: 'Unable to determine',
      filterAria: 'Filter: {label}, {count} items, {state}',
      filterPressed: 'selected',
      filterNotPressed: 'not selected',
      searchLabel: 'Search',
      searchPlaceholder: 'Search name, title or repository…',
      sortLabel: 'Sort',
      sort_risk: 'Risk first',
      sort_name: 'Name',
      sort_recent: 'Recently checked',
      clearFilters: 'Clear filters',
      listLabel: 'Third-party plugin compatibility results',
      openDetails: 'Open details',
      openDetailsAria: 'Open details for {name}',
      check: 'Check',
      draft: 'Generate draft',
      draftPreparing: 'Preparing…',
      rowPreview: 'Preview…',
      rowPreviewBusy: 'Previewing…',
      neverChecked: 'Never checked',
      checkedInline: 'Checked {when}',
      stale: 'Result is stale',
      truncatedTag: 'Report truncated',
      bundleErrorLabel: 'Check failed: {error}',
      rowCounts: '{fail} fail · {warn} warn',
      rowRootCauses: '{count} root causes',
      rowBlocked: 'Update request not available yet',
      primaryReasonLabel: 'Main cause',
      loadingInventory: 'Reading the plugin inventory…',
      overviewErrorTitle: 'Could not read the compatibility inventory',
      overviewErrorHint: 'This does not mean there are no third-party plugins. Retry, and if it keeps failing check the Host service and logs.',
      overviewStaleTitle: 'Inventory refresh failed',
      overviewStaleBanner: 'Refresh failed: {error}. Showing the last successful inventory read at {when}.',
      warningsTitle: 'Check warnings',
      warning_pluginManagerUnavailable: 'The Plugin Manager inventory could not be read, so third-party plugins cannot be listed.',
      warning_profileUnknown: 'The current DSH profile could not be determined, so some checks may be unavailable.',
      warning_profileUnresolved: 'The profile directory could not be resolved; state may not persist.',
      warning_stateCorrupt: 'The state file was corrupted and rebuilt from a backup; dedupe and history may be incomplete.',
      warning_storageMemory: 'State is kept in memory only and is lost on restart; automatic submission is disabled.',
      warning_runtimeUnknown: 'The running DSH version could not be determined.',
      warning_truncated: 'There are more plugins than the limit allows; the inventory is truncated.',
      warning_inventoryIncomplete: 'The plugin inventory is incomplete; some plugins may be missing.',
      warning_generic: 'Check warning: {code}',
      pmUnavailableTitle: 'Plugin inventory unavailable',
      pmUnavailableBody: 'The Plugin Manager is unavailable or cannot manage this profile, so third-party plugins cannot be listed. This does not mean no plugins are installed.',
      emptyTitle: 'No third-party plugins detected',
      emptyBody: 'This page evaluates only third-party bundles installed (or linked) as dependencies of this profile. Official bundles shipped with DSH are managed by DSH and are out of scope. Install or enable a plugin, then refresh the inventory.',
      noMatchTitle: 'No matching plugins',
      noMatchBody: 'Nothing matches the current filter or search. Other plugins are not hidden; clear the filters to see them again.',
      truncatedNote: 'The inventory reached the maxBundles limit and lists only the first {shown} plugins; the rest were not checked.',
      historyTitle: 'Recent update request history',
      historySub: 'Showing the latest {shown} of at most {max} records. Drafts are not published and do not consume the dedupe window or quota.',
      historyEmpty: 'No update request records yet. Generating a draft publishes nothing.',
      historyLoading: 'Loading history…',
      historyLoadErrorTitle: 'Could not read history',
      settingsStaleHistory: 'Could not refresh history: {error}. Showing the last successfully loaded records.',
      scopeNote: 'Checks are read-only: they read manifest declarations, resolved dependency versions, the entry artifact’s inject list and Loader activation state. They never run third-party plugin code or upload local paths, user names or session content. An update request is published only after you explicitly confirm it in the preview.',
      refreshed: 'Re-read the plugin inventory, history and settings (no re-checks were triggered).',
      refreshFailedNotice: 'Refresh failed: {error}',
      checkFailedNotice: 'Check failed for {name}: {error}',

      // settings
      settingsTitle: 'Compatibility check settings',
      settingsIntro: 'Settings are saved by the Host into this plugin’s own configuration and take effect immediately.',
      settingsClose: 'Hide settings',
      settingsLoading: 'Loading settings…',
      settingsLoadError: 'Could not read settings: {error}',
      settingsLoadErrorTitle: 'Could not load settings',
      settingsStaleError: 'Could not refresh settings: {error}. Showing the last successfully loaded values.',
      settingsGroupMode: 'Operating mode',
      settingsModeDraft: 'Check and draft only (default)',
      settingsModeDraftHint: 'Nothing is published automatically; copy the draft or open GitHub from the preview and submit it yourself. Writes autoNudge=false and draftOnly=true.',
      settingsModeAuto: 'Offer confirmed submission',
      settingsModeAutoHint: 'The preview offers a confirm button; every submission is still confirmed explicitly and the Host re-checks eligibility, dedupe and quota. Writes autoNudge=true and draftOnly=false.',
      settingsModeNote: 'Automatic submission is effective only when autoNudge=true, draftOnly=false, a token is configured and state can be persisted.',
      settingsAutoReadyTitle: 'Automatic submission readiness',
      settingsAutoReadyYes: 'Ready',
      settingsAutoReadyNo: 'Not ready yet',
      settingsAutoReadyDesc: 'Ready only means the prerequisites are met. Every submission still needs preview confirmation, and the Host re-checks report eligibility, the dedupe window and the daily quota.',
      settingsAutoNotReadyGeneric: 'Some prerequisites are not met yet.',
      settingsEffectiveMode: 'Effective mode: {mode}',
      settingsDraftUnsavedMode: 'You selected automatic submission but have not saved it yet.',
      settingsStorageTitle: 'State storage',
      settingsStorageDisk: 'Persistent: state is stored in the profile directory.',
      settingsStorageMemory: 'Memory only: state other than configuration is lost on restart and automatic submission is unavailable.',
      settingsStorageUnhealthy: 'The state store reports a problem and automatic submission is disabled; review the warnings.',
      settingsSectionLimits: 'Check budget (read-only)',
      settingsLimitsHint: 'Per-plugin timeout and maximum bundle count come from the configuration file and cannot be changed here; reload the plugin after editing them.',
      settingsMsValue: '{value} ms',
      settingsValueUnknown: 'Not provided',
      settingsRenudgeLabel: 'Dedupe interval (days)',
      settingsRenudgeHint: 'Days before the same root cause may be submitted again; range 1–3650. Drafts are not limited.',
      settingsMaxIssuesLabel: 'Maximum automatic submissions per day',
      settingsMaxIssuesHint: 'Counts filed and uncertain automatic submissions; range 1–100. Drafts are not counted.',
      settingsRuntimeLabel: 'Runtime version override (advanced)',
      settingsRuntimePlaceholder: 'Leave empty to probe automatically; e.g. 0.3.0-rc.2',
      settingsRuntimeHint: 'Strict SemVer or empty. A manual override is for what-if evaluation only, is not the running version, and blocks update requests while active.',
      settingsRepoLabel: 'Repository overrides (JSON, advanced)',
      settingsRepoPlaceholder: '{"package-name": "owner/repo"}',
      settingsRepoHint: 'A JSON object mapping package names to owner/repo or GitHub URLs. Use {} for no overrides.',
      settingsTokenRefLabel: 'Token reference name',
      settingsTokenRefHint: 'Reference name in the credentials store; re-save the token after changing it. Non-whitespace characters only.',
      settingsSectionToken: 'GitHub credentials',
      settingsTokenStatus: 'Token status: {status}',
      settingsTokenConfigured: 'Configured',
      settingsTokenMissing: 'Not configured',
      settingsTokenSourceTag: 'Source: {source}',
      settingsTokenMaskedTag: 'Masked: {masked}',
      settingsTokenWritable: 'Writable',
      settingsTokenReadOnly: 'Read-only',
      tokenSource_store: 'Credential store',
      tokenSource_file: 'Credential file',
      tokenSource_env: 'Environment',
      tokenSource_environment: 'Environment',
      tokenSource_memory: 'Memory',
      tokenSource_none: 'None',
      tokenSource_generic: 'Source: {source}',
      settingsTokenWarnReadOnly: 'The current credential source is read-only ({source}), so the token cannot be saved or cleared here. Change the environment variable or the token reference name.',
      settingsTokenInputLabel: 'GitHub token (write-only)',
      settingsTokenPlaceholder: 'Paste a new token; leaving it empty keeps the saved token',
      settingsTokenSave: 'Save token',
      settingsTokenSaving: 'Saving token…',
      settingsTokenClear: 'Clear token',
      settingsTokenClearing: 'Clearing token…',
      settingsTokenSaved: 'Token saved; its value is never shown again.',
      settingsTokenCleared: 'Token cleared.',
      settingsTokenError: 'Token operation failed: {error}',
      settingsTokenPrivacy: 'The token is stored in DSH Credentials and only sent with GitHub API requests; it never enters configuration, history, logs or issues. Filing in public repositories needs Issues write permission (classic PATs usually need public_repo).',
      settingsTokenRefChangedHint: 'If you just changed the token reference name, save settings first and then save the token again.',
      settingsSave: 'Save settings',
      settingsSaving: 'Saving…',
      settingsReset: 'Reset',
      settingsSaved: 'Settings saved and applied.',
      settingsSaveSummaryError: 'Settings could not be saved. Fix the highlighted fields and retry; nothing was saved.',
      settingsUnsavedHint: 'Changes take effect only after you select Save settings.',
      settingsFieldErrorSummary: '{count} fields need attention.',
      errRenudge: 'Dedupe interval must be an integer from 1 to 3650.',
      errMaxIssues: 'Maximum automatic submissions per day must be an integer from 1 to 100.',
      errRuntime: 'The version override must be strict SemVer (e.g. 0.3.0-rc.2) or empty.',
      errTokenRef: 'The token reference must be a POSIX environment variable name (letters, digits, underscores, not starting with a digit), at most 128 characters.',
      errRepoJson: 'Repository overrides must be valid JSON.',
      errRepoObject: 'Repository overrides must be a JSON object (e.g. {"package":"owner/repo"}).',
      errRepoKey: 'Repository override keys must be valid package names (e.g. dsh-example or @scope/dsh-example), with no leading or trailing spaces.',
      errRepoValue: 'Repository for "{name}" is invalid: enter owner/repo or a GitHub repository URL.',
      field_autoNudge: 'Automatic submission',
      field_draftOnly: 'Draft only',
      field_renudgeAfterDays: 'Dedupe interval (days)',
      field_maxIssuesPerDay: 'Maximum submissions per day',
      field_runtimeVersionOverride: 'Version override',
      field_tokenRef: 'Token reference',
      field_repoOverrides: 'Repository overrides',
      field_checkTimeoutMs: 'Per-plugin check budget',
      field_maxBundles: 'Maximum bundles',
      serverFieldError: '{field}: {error}',
    }


    /* --------------------------- style installation ------------------------- */

    const STYLE_TAG_ID = PKG + '/client.css'

    /**
     * Inject the plugin stylesheet once per live plugin instance. A tag left by
     * another live instance is reused through the querySelector dedupe; a tiny
     * reference count stored on the element (not in module state) keeps it safe
     * across HMR reloads. The returned effect cleanup removes the tag as soon as
     * the last owner is disposed, so a disabled plugin leaves no style behind.
     */
    function installStyles() {
      if (typeof document === 'undefined') return () => {}
      const selector = 'style[data-plugin-css=' + JSON.stringify(STYLE_TAG_ID) + ']'
      let tag = document.querySelector(selector)
      if (tag === null) {
        tag = document.createElement('style')
        tag.dataset.plugin = PKG
        tag.dataset.pluginCss = STYLE_TAG_ID
        document.head.appendChild(tag)
      }
      if (tag.textContent !== CSS) tag.textContent = CSS
      tag.__jpjStyleRefs = (Number(tag.__jpjStyleRefs) || 0) + 1
      let released = false
      return () => {
        if (released) return
        released = true
        const next = Math.max(0, (Number(tag.__jpjStyleRefs) || 0) - 1)
        tag.__jpjStyleRefs = next
        if (next === 0) {
          if (tag.parentNode) tag.parentNode.removeChild(tag)
          else if (typeof tag.remove === 'function') tag.remove()
        }
      }
    }

    /* ------------------------------ registration ---------------------------- */

    const JunpengJiaBadge = guarded(JunpengJiaBadgeInner)
    const JunpengJiaSection = guarded(JunpengJiaSectionInner)
    const JunpengJiaTab = guarded(JunpengJiaTabInner)

    /**
     * Apply: mount the Remote contribution, install styles/dictionaries/store
     * cleanup and register the three slot entries. Everything is owned by
     * ctx.effect so disabling or hot-reloading the plugin tears it all down.
     * The Remote namespace is read through ctx.get at call time (never
     * dereferenced from ctx.remote directly).
     */
    async function apply(ctx) {
      // 1. contribute the Remote descriptors first
      await ctx.remote.$mount(TYPERT_REMOTE)

      // 2. plugin stylesheet + cleanup
      ctx.effect(() => installStyles(), 'dsh-junpeng-jia: styles')

      // 3. dictionaries (zh + en; other host locales fall back to en)
      ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'dsh-junpeng-jia: dictionaries')
      const t = ctx.locale.bind(NS)

      // 4. Host bridge: namespace resolved at call time; every call flattened
      const namespace = () => {
        const ns = ctx.get('remote.junpengjia')
        if (!ns) throw new Error('Remote namespace junpengjia is not available')
        return ns
      }
      const api = {
        overview: () => namespace().overview(),
        inspect: (name) => namespace().inspect(name),
        recheck: (name) => namespace().recheck(name),
        previewNudge: (name, mode) => namespace().previewNudge(name, mode),
        nudge: (name, mode) => namespace().nudge(name, mode),
        confirmNudge: (name, mode, confirmationToken) => namespace().confirmNudge(name, mode, confirmationToken),
        settings: () => namespace().settings(),
        saveSettings: (patch) => namespace().saveSettings(patch),
        setToken: (token) => namespace().setToken(token),
        history: () => namespace().history(),
      }
      const store = createStore(api)

      // 5. store lifecycle: ignore late answers and drop subscribers on unload
      ctx.effect(() => () => { store.dispose() }, 'dsh-junpeng-jia: store')

      // 6. optional Host change feed: invalidate caches, then refresh. If this
      //    build/host does not forward the event, $on throws and we stay quiet.
      ctx.effect(() => {
        let off = null
        try {
          off = ctx.remote.$on('plugin-manager/changed', () => {
            store.invalidateAll()
            store.ensureOverview(true)
            store.ensureHistory(true)
          })
        } catch (error) {
          off = null
        }
        return () => {
          if (typeof off === 'function') {
            try { off() } catch (error) { /* listener already released */ }
          }
        }
      }, 'dsh-junpeng-jia: host-events')

      // 7. slot entries — registrations live inside effects so they are removed
      //    with the plugin fiber. Components never receive ctx, only { store }.
      ctx.effect(() => ctx.slots.inject(SLOT_BADGE, () => ctx.slots.register({
        name: SLOT_BADGE, id: ID_BADGE, order: 20, locale: NS, registrant: PKG,
        inject: () => ({ store }),
      }, JunpengJiaBadge)), 'dsh-junpeng-jia: badge')

      ctx.effect(() => ctx.slots.inject(SLOT_SECTION, () => ctx.slots.register({
        name: SLOT_SECTION, id: ID_SECTION, order: 20, locale: NS, registrant: PKG,
        inject: () => ({ store }),
      }, JunpengJiaSection)), 'dsh-junpeng-jia: section')

      ctx.effect(() => ctx.slots.inject(SLOT_TAB, () => ctx.slots.register({
        name: SLOT_TAB, id: ID_TAB, order: 20, locale: NS, registrant: PKG,
        label: () => t('tabTitle'),
        inject: () => ({ store }),
      }, JunpengJiaTab)), 'dsh-junpeng-jia: tab')
    }

    // Single export shape: named inject/apply only (no default export object).
    exports.inject = ['slots', 'locale', 'remote']
    exports.apply = apply
    return module.exports
  },
})
