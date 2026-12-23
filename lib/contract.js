// Shared contract between the Host half and the browser half.
//
// The browser bundle cannot import this file (it is loaded through the Client
// module loader, whose `require` only resolves the browser module table), so the
// same literals are duplicated in lib/client.js. Keep both in sync.
//
// Host-side modules must treat this file as the single source of truth for:
//   - the Remote namespace and method names,
//   - finding codes (stable, used in dedupe signatures and issue bodies),
//   - verdict / blocker literals and default settings.

export const PACKAGE = 'dsh-junpeng-jia'
export const ROW_ID = 'junpengjia'
export const NAMESPACE = 'junpengjia'
export const SERVICE_KEY = 'junpengjia'
export const TOKEN_REF = 'JUNPENG_JIA_GITHUB_TOKEN'
export const STATE_DIRNAME = '.junpeng-jia'
export const STATE_FILENAME = 'state.json'
export const ISSUE_LABEL_HINT = 'compatibility'
export const GENERATOR = `dsh-junpeng-jia (${PACKAGE})`

/** Bump whenever the Report/triage shape changes in an incompatible way. */
export const REPORT_SCHEMA_VERSION = 3

/** DSH release line this plugin is built and verified against. */
export const VERIFIED_DSH_VERSION = '0.3.0-rc.4'

/** Remote methods, in the order the client expects them. */
export const REMOTE_METHODS = [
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

/** Positional parameter names for every Remote method (SRC fallback requires simple identifiers). */
export const REMOTE_PARAMETERS = {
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

/** Grades shown by the badge and used by the nudge gate. */
export const GRADES = ['green', 'yellow', 'red', 'unknown']

/** A side's status. `unknown` means "could not be determined", never "compatible". */
export const SIDE_STATUSES = ['pass', 'warn', 'fail', 'unknown']

/** Layer ids of the inspection engine. */
export const LAYERS = ['manifest', 'resolution', 'symbols', 'activation']

/** Finding severities. */
export const SEVERITIES = ['info', 'warn', 'fail']

/** Root-cause domains. */
export const CAUSE_DOMAINS = ['version-admission', 'runtime-api', 'packaging', 'manifest', 'activation', 'advisory']

/** Machine-readable explanations of the grade. */
export const VERDICT_REASONS = [
  'runtime-unknown',
  'clear',
  'warnings',
  'unobserved',
  'incomplete-coverage',
  'admission-incompatible',
  'runtime-failure',
  'packaging-defect',
  'api-defect',
  'multiple-issues',
  'unclassified-failure',
]

/**
 * Issue categories (schema 3). Every confirmed category is sufficient on its
 * own for a manually reviewed draft; the category decides whether automatic
 * filing is also allowed (`autoEligible`). Evidence is never mixed across
 * categories without an explicit cause link.
 */
export const ISSUE_CATEGORIES = [
  'admission-incompatible',
  'runtime-failure',
  'packaging-defect',
  'api-defect',
]

/** Reasons that can keep a confirmed report from being eligible for an issue draft. */
export const BLOCKERS = [
  'not_red',
  'repo_missing',
  'evidence_incomplete',
  'runtime_override',
  'exempted',
  'unobserved_runtime',
]

/**
 * Stable finding codes. A code is part of the evidence attached to a dedupe
 * signature, so never renumber or reuse one; add a new code instead.
 */
export const CODES = {
  manifestUnreadable: 'manifest.unreadable',
  manifestMalformed: 'manifest.malformed',
  manifestEnginesMissing: 'manifest.engines-missing',
  manifestEnginesUnsatisfied: 'manifest.engines-unsatisfied',
  manifestPeerMissing: 'manifest.peer-missing',
  manifestPeerUnsatisfied: 'manifest.peer-unsatisfied',
  manifestPeerInvalid: 'manifest.peer-invalid',
  manifestBundlePatchMissing: 'manifest.bundle-patch-missing',
  manifestBundlePlatform: 'manifest.bundle-platform',
  manifestClientPlatform: 'manifest.client-platform',
  manifestClientInjectMissing: 'manifest.client-inject-missing',
  manifestClientExternalInvalid: 'manifest.client-external-invalid',
  manifestClientExportMissing: 'manifest.client-export-missing',
  manifestEntryUnreadable: 'manifest.entry-unreadable',
  symbolsInjectMissing: 'symbols.inject-missing',
  symbolsInjectUnknown: 'symbols.inject-unknown',
  symbolsClientExternalMissing: 'symbols.client-external-missing',
  activationRowFailed: 'activation.row-failed',
  activationRowMissing: 'activation.row-missing',
  activationBundleError: 'activation.bundle-error',
  activationDisabled: 'activation.disabled',
  activationUnaddressable: 'activation.unaddressable',
  dshExempted: 'dsh.exempted',
  dshDenied: 'dsh.denied',
  dshUnobserved: 'dsh.unobserved',
  dshRuntimeUnknown: 'dsh.runtime-unknown',
  probeTimeout: 'probe.timeout',
  repoMissing: 'repo.missing',
  repoInvalid: 'repo.invalid',
  repoNotGithub: 'repo.not-github',
}

/** Default settings; the Config schema must mirror these. */
export const DEFAULTS = {
  autoNudge: false,
  draftOnly: true,
  renudgeAfterDays: 30,
  maxIssuesPerDay: 3,
  runtimeVersionOverride: '',
  tokenRef: TOKEN_REF,
  repoOverrides: {},
  checkTimeoutMs: 5000,
  maxBundles: 100,
}

/** Per-call time budget for one bundle inspection. */
export const INSPECT_BUDGET_MS = 5000

/** Report cache lifetime used by inspect()/overview() (recheck() bypasses it). */
export const REPORT_TTL_MS = 5 * 60 * 1000
