# dsh-junpeng-jia

English | [中文](./README.zh.md)

[![npm](https://img.shields.io/npm/v/dsh-junpeng-jia.svg)](https://www.npmjs.com/package/dsh-junpeng-jia)
[![npm downloads](https://img.shields.io/npm/dm/dsh-junpeng-jia.svg)](https://www.npmjs.com/package/dsh-junpeng-jia)
[![license](https://img.shields.io/npm/l/dsh-junpeng-jia.svg)](./LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-0.3.0--rc.4-4f6bff)](https://github.com/deepseek-ai/deepseek-harness)

**dsh-junpeng-jia** is a **DeepSeek Harness (DSH) plugin** for **third-party DSH plugin compatibility inspection, evidence-based issue triage, and preview-first GitHub update requests**. It lives in the DSH **Plugins** page, checks installed third-party plugins against the running Harness version, explains failures as grouped root causes, and turns confirmed findings into a maintainer-ready GitHub issue draft — without ever executing third-party plugin code.

> **It answers one question:** is an installed third-party plugin incompatible with the DSH version I am running, what evidence proves it, and is an upstream request justified?

## Why dsh-junpeng-jia

- **Read-only inspection** — reads manifests, resolves installed versions, scans entry text statically, and observes Plugin Manager / Loader facts. It never imports or runs third-party plugin code and never installs, upgrades, enables, or disables another plugin.
- **Schema 3 issue categories** — each confirmed problem is classified as `admission-incompatible`, `runtime-failure`, `packaging-defect`, or `api-defect` with its own evidence rules. A single observed runtime failure or a deterministic static defect no longer has to wait for the other side.
- **Separate draft and auto gates** — `eligible` means a manually reviewed issue draft can be prepared; `autoEligible` is narrower and covers only DSH policy-confirmed admission refusals and observed runtime failures. Static-only categories are draft-only.
- **Explainable root causes** — findings aggregate into stable cause keys with expected vs actual values, per-side evidence, coverage notes, and a reproducible diagnostic summary.
- **Preview-first filing** — drafts never touch the network. Automatic filing requires explicit settings, a stored token, a fresh preview, a short-lived one-time confirmation token, dedupe/quota checks, and a healthy persistent store.
- **Native DSH UI** — a compatibility badge and full evidence section on plugin detail pages, plus a searchable Compatibility tab with filters, sorting, batch checking, settings, token management, and draft history.
- **Zero runtime dependencies** — pure ESM Host code and one zero-build Client file; semver is vendored for admission parity with DSH.

## Quick start

**From a DSH session (`plugin_manager` tool):**

```json
plugin_manager install_bundle {"target": "dsh-junpeng-jia"}
```

**From a shell with `dsh` on `PATH`:**

```sh
dsh plugin --profile desktop add dsh-junpeng-jia
```

The repository is also directly installable from Git or a local checkout:

```json
plugin_manager install_bundle {"target": "https://github.com/zukunftsholz/dsh-junpeng-jia"}
```

After installing, open **Plugins** in DSH: the **Compatibility** tab lists every third-party bundle, and each third-party plugin's detail page gets a compatibility badge and evidence section.

## Issue categories and filing rules

| Category | What confirms it | Manual draft | Auto filing |
| --- | --- | --- | --- |
| `admission-incompatible` | Declared `engines.dsh`/DSH peer requirements exclude the running runtime, or DSH reports `incompatible-version` | yes | only when DSH itself refused (policy-confirmed) |
| `runtime-failure` | A current Loader row failed, or Plugin Manager reported a non-platform runtime error | yes | yes |
| `packaging-defect` | Invalid bundle patch/platform, client contract, or client export | yes | only when DSH confirms it (policy-confirmed) |
| `api-defect` | A required static `inject` service or declared client external module is missing | yes | no (draft-only) |

An issue draft also requires a known GitHub repository, no active runtime override, and no version exemption. `report.eligible`, `report.autoEligible`, `report.issueCategories`, and `report.blockers` are computed once by the Host and drive the UI, Agent tool, and update-request flow.

## What's new in 0.3.0

- **Schema 3 category-based eligibility** replacing the universal "both sides fail + same root cause" gate; `issueCategories`, `issueCategory`, and `autoEligible` added, old schema-2 report caches discarded.
- **Aligned with DSH 0.3.0-rc.4** — `engines.dsh: ^0.3.0-rc.4`, Node `^24.22.3 || >=26.13.1`, current Config editor, credentials service, profile context, Remote marker, and plugin-manager UI slots.
- **Richer issue templates** for compatibility, runtime activation, packaging, and static API categories, with DSH version, runtime/platform facts, root causes, evidence, reproduction steps, and redaction.
- **Reworked Client workbench** — Compatibility tab with summary filters, search, sorting, batch checking with progress/stop, settings panel, token field, and preview/confirm flow.
- **Hardened evidence model** — disabled-bundle refusal evidence, observed Loader rows only, no heuristic corroboration, URL-length-safe draft links, and fail-closed path/credential scrubbing.

## Requirements and compatibility

| Item | Requirement |
| --- | --- |
| DeepSeek Harness | `engines.dsh: ^0.3.0-rc.4` (validated on DSH Desktop `0.3.0-rc.4`) |
| Node.js | `^24.22.3 \|\| >=26.13.1` (same range as DSH 0.3) |
| Package peers (informational) | `@deepseek-ai/cordis ~4.2.0`, `@deepseek-ai/schemastery ~3.20.0`, `@deepseek-ai/dsh-typert-protocol >=0.3.0-rc.4 <0.4.0-0` |
| Runtime dependencies | none; vendored node-semver `7.8.6` (ISC) under `lib/host/vendor/semver` |
| License | MIT |

Because the plugin declares `engines.dsh`, that range alone decides DSH admission; its `peerDependencies` are informational for this host. The 0.3.0 release requires DSH `0.3.0-rc.4` or a later `0.3.x` prerelease/stable.

**Verification:** 33 static gates and 1238 offline Node tests pass on Node v24.22.1. The bundle was loaded and exercised in a live DSH Desktop `0.3.0-rc.4` instance, including Client slots, UI panels, settings persistence, token write-only handling, Agent tool status/check/draft, and schema-3 report/draft flows. See [`docs/VERIFY.md`](docs/VERIFY.md) for the record.

## Installation

The repository root is the package root.

### npm (recommended)

```sh
dsh plugin --profile desktop add dsh-junpeng-jia
```

or from a DSH session:

```json
plugin_manager install_bundle {"target": "dsh-junpeng-jia"}
```

### GitHub or local checkout

Install the Git URL directly:

```json
plugin_manager install_bundle {"target": "https://github.com/zukunftsholz/dsh-junpeng-jia"}
```

Or pass the **absolute** path of a local checkout containing `package.json`:

```json
plugin_manager install_bundle {"target": "C:\\absolute\\path\\to\\dsh-junpeng-jia"}
```

**Local linking / development.** Installing a local directory links the profile to this checkout (`pnpm link:` style). Code edits are picked up after the bundle is recomposed — no reinstall is needed, and the profile's own `package.json` / `cordis.patch.yml` must not be edited by hand.

**Reloading after a change.** Re-enable the bundle through `plugin_manager` so the composition is rebuilt, e.g. `set_plugin` with `target: "include:junpengjia"` and `enabled: true` (using the exact entry id from `list_plugins`). Then refresh the Plugins page. Check the returned `application` value; `restart-required` means Desktop must be restarted.

After installing, the bundle adds:

- a compatibility **badge** on every third-party plugin's detail page,
- a compatibility **section** with category verdict, root causes, coverage, findings, and draft/update-request actions,
- a **Compatibility** tab listing all third-party bundles with search, filters, sorting, batch checking, settings, and recent draft history.

To remove it, disable or uninstall the `junpengjia` bundle/row the same way as any other bundle, then optionally delete `<profile>/.junpeng-jia/` (this plugin's own state only).

## What it checks

Four read-only layers, evaluated per third-party bundle (bundles marked
`official: true` or supplied by the installation, plus missing/uninstalled
catalog entries, are excluded; a profile-installed package in the
`@deepseek-ai/` scope is not excluded by name alone). This plugin itself is
inspected normally if it is in the installed list, but must never grade itself
red:

| Layer | Reads | Typical fail |
| --- | --- | --- |
| **manifest** (L1) | the bundle's `package.json` and the files it points at | DSH would refuse the manifest: unsatisfied `engines.dsh`/DSH peers, malformed `engines`/`engines.dsh`/`peerDependencies`; missing/invalid `dsh.bundle.patch`; unsupported `dsh.bundle.platforms`; invalid `dsh.client` wiring |
| **resolution** (L2) | installed versions actually resolvable for the profile and DSH installation | advisory only: a resolved peer differs from the declared range or is absent from the resolved graph; DSH admission itself is judged against the running runtime in L1/Factor B, so these findings never change the grade |
| **symbols** (L3) | entry module text, the live Cordis service table, the client module graph | a reliably detected, required `inject` service is missing; a declared `dsh.client.external` module is absent from `clientModules.graph().entries` |
| **activation** (L4) | Plugin Manager bundle rows/errors and Loader facts | observed: a row's fiber phase is `failed`, the bundle carries an error, or DSH reports an `incompatible-version` refusal. Hints only: disabled, unaddressable, read-only, exempted |

**Nothing observed means "unknown".** If a required probe did not complete
(budget exhausted, entry unreadable, runtime service unavailable) the side is
`unknown` and `coverage.complete` is false — a skipped layer is never treated as
a pass. Disabled is a user choice: Factor B is `unknown` (not observed), not a
failure, **unless** the Plugin Manager already returned a current `bundle.error`.
DSH computes compatibility for every installed bundle while listing, so an
unselected incompatible bundle carries `enabled:false` together with
`error.code:'incompatible-version'`; that refusal is real evidence. Failed
Loader rows belonging to a disabled bundle are still ignored as stale. Budget
overruns never fabricate failures.

### Admission semantics (DSH 0.3.0-rc.4)

The manifest layer mirrors `@deepseek-ai/dsh-app-boot` for the running version:

1. `engines`, when present, must be a non-null, non-array object; `engines.dsh`,
   when present, must be a string. Otherwise the manifest is **malformed** and
   DSH refuses it.
2. When `engines.dsh` exists it **alone** decides admission. `peerDependencies`
   take no part in admission and must not turn Factor A or B into `warn`/`fail`.
   Matching is `range.trim() !== '' && semver.satisfies(runtime, range, { includePrerelease: true })`;
   an empty, invalid or `workspace:` range is incompatible.
3. Without `engines.dsh`, `peerDependencies` (if present) must be a non-null
   non-array object and every range a string. Only `@deepseek-ai/dsh` and
   `@deepseek-ai/dsh-*` peers count. `workspace:^`, `workspace:~` and
   `workspace:*` are treated as the running runtime version (so they match);
   any other `workspace:` range is ordinary, unsatisfied semver. Non-DSH peers
   are not admission inputs. Declaring neither is unconstrained.
4. Prereleases participate in range matching (DSH's rule, not strict npm
   behavior). A `workspace:` range inside `engines.dsh` is incompatible.
5. Exemptions: an exact `name@version` → runtime-version-list entry in the
   profile's `compatibility.json` (via `listVersionExemptions()`) makes DSH
   admit the plugin. The plugin is then marked **exempted**: shown as a risk,
   never auto-nudged, and `exempted` is an eligibility blocker.
6. Packaging accepts `dsh.bundle.patch` as one non-empty string **or an array of
   non-empty strings** (every file must exist inside the package), and
   `dsh.bundle.platforms` as a host-platform list — a declared list that does
   not include the current host is a platform/packaging issue, not a version
   mismatch and not nudge-eligible.

The vendored semver is the implementation DSH 0.3.0-rc.4 resolves
(`semver@7.8.6`, the copy installed next to `dsh-app-boot`); the wrapper lives
in `lib/host/semver.js`, the admission rules in `lib/host/admission.js`. Unit
tests compare the wrapper against DSH's own semver package as an oracle.

## Evidence categories and grading (schema 3)

Factor A and Factor B remain **diagnostic axes**, not a universal eligibility
gate: Factor A is the static manifest/resolution/symbol evidence with
`admissionInput: true`; Factor B is observed Plugin Manager / Loader evidence
(`bundle.error`, `fiberPhase === 'failed'`). An observed failure on one side is
now sufficient when it belongs to a confirmed issue category.

| Issue category | What confirms it | Confidence | Draft | Auto filing |
| --- | --- | --- | --- | --- |
| `admission-incompatible` | A `version-admission` fail (declared range excludes this DSH) and/or DSH `bundle.error.incompatible-version` | `policy-confirmed` when DSH refused; otherwise `static` | yes | only when `policy-confirmed` |
| `runtime-failure` | current Loader row `fiberPhase === 'failed'` or a non-platform plugin-manager `bundle.error` — even with A pass | `runtime-observed` / policy-confirmed | yes | yes |
| `packaging-defect` | deterministic manifest/bundle/client packaging rule fail, or DSH `unsupported-platform` | `static` (or `policy-confirmed`) | yes | only policy-confirmed |
| `api-defect` | required static `inject` service missing, or declared `dsh.client.external` module absent | `static` | yes | no |

`Report.issueCategories[]` lists the categories with `confidence`,
`policyConfirmed`, `runtimeObserved`, `autoEligible`, `draftEligible`,
`causeKeys` and `findingCodes`; `Report.issueCategory` names the primary
category. `Report.autoEligible` is true only when an eligible report has a
policy-confirmed or runtime-observed category. **Static-only categories (and
A-only admission statements without a DSH refusal) are manual-draft-only**;
this is how automatic filing stays conservative without suppressing real
findings.

- `grade === 'red'` means any confirmed issue category exists; otherwise an
  unclassified fail or warning is `yellow`, unknown coverage is `unknown` and
  a clean pass is `green`. `warn` never promotes to red; unknown never becomes
  green.
- `verdictReason` is one of `runtime-unknown`, `clear`, `warnings`,
  `unobserved`, `incomplete-coverage`, the four category ids above,
  `multiple-issues`, or `unclassified-failure`.
- **Same-source caveat:** for a version mismatch, A is our replica and the
  `bundle.error.incompatible-version` B finding is DSH's own evaluator on the
  same manifest/runtime. `cause.corroborated` means both sides found the same
  cause key; it is cross-implementation policy confirmation, not independent
  proof of a runtime crash. DSH refuses such a plugin before activation, so
  requiring an independent runtime failure would make the category unreachable.
- An enabled bundle with zero matching Loader rows and no bundle error is
  `unknown`, never a false green. A disabled bundle's stale failed rows are
  ignored, but its current `bundle.error` is still evidence.

### Root causes and evidence

Each finding carries a stable `causeId`/`causeKey`, a `domain`
(`version-admission`, `runtime-api`, `packaging`, `manifest`, `activation`,
`advisory`), `admissionInput`, `observed`, `provenance` and optional
`expected`/`actual`. `Report.causes[]` merges findings that share a cause key:

```json
{
  "id": "engines.dsh:>=0.4.0",
  "key": "engines.dsh:>=0.4.0",
  "domain": "version-admission",
  "severity": "fail",
  "title": "Declared engines.dsh range does not accept the running DSH version.",
  "sideA": true,
  "sideB": true,
  "corroborated": true,
  "findingCodes": ["manifest.engines-unsatisfied", "dsh.denied"],
  "evidence": [
    { "side": "A", "code": "manifest.engines-unsatisfied", "message": "…", "expected": "…", "actual": "…", "observed": false },
    { "side": "B", "code": "dsh.denied", "message": "…", "observed": true }
  ]
}
```

Correlation rules live in `lib/host/inspect.js`: a real `bundle.error` with
`code: 'incompatible-version'` and its `incompatible[]` requirements links to
the matching Factor A `engines.dsh`/peer cause; an empty `incompatible[]` links
to the currently unmet requirement. A failed Loader row keeps its own
`activation:row:*` cause and is **not** heuristically linked to a static API
finding; an `unsupported-platform` refusal links to the matching platform
packaging cause. Other bundle errors remain independent activation causes.
`warn` causes never make a report eligible.

### Eligibility and blockers

`eligible` is computed once by the Host and is authoritative for both UI and
agent tooling:

```text
eligible = grade === 'red'              // at least one confirmed issue category
        && repoValid                    // a GitHub owner/repo is known
        && !runtimeOverrideActive       // not using a manual runtime version
        && !exempted                    // not admitted only by exemption
autoEligible = eligible && issueCategories.some(c => c.autoEligible)
```

`Report.blockers[]` lists every reason a report cannot be drafted:
`not_red`, `repo_missing`, `evidence_incomplete`, `runtime_override`,
`exempted`, `unobserved_runtime`. A red report that is not eligible still
shows as red, with its blocking reasons visible; UI and Service never re-derive
eligibility themselves.

`coverage.complete` still records whether every probe ran, but a category
derived from a concrete fail finding is positive evidence: unrelated skipped
probes do not veto it. `coverage.sufficient` is true when at least one issue
category is confirmed. For a `static`-only category, `eligible` remains true
(manual draft) while `autoEligible` is false and auto preview reports the
`category_draft_only` auto blocker. `evidence_incomplete` is reserved for
non-confirmed reports whose coverage is incomplete.

## Update requests ("nudge"), preview first

An update request is a GitHub issue asking the plugin's maintainer for a release
compatible with the running DSH. It is prepared only from an eligible report.
The Host builds a GitHub new-issue link with a conservative 6000-character URL
budget. When the full report body is too long, `draftUrlTruncated` is true and
the link carries a shortened body plus a note to paste the full report; the UI
warns, and the full title/body remain available through Copy. The API filing
path still sends the complete body.

- **Draft (`mode: 'draft'`)** builds a prefilled
  `https://github.com/<owner>/<repo>/issues/new?title=…&body=…` link and the
  title/body for copying. It performs **no network request**, writes no dedupe
  signature and consumes no daily quota. Re-opening or regenerating a draft is
  always allowed. History records `drafted`.
- **Preview (`previewNudge(name, mode)`)** is read-only and zero-network: it
  returns the destination repository, title, body, draft URL, eligibility and
  blocker list, duplicate state with any existing issue URL/number, daily count
  and cap, and `autoReady`/`autoBlockers`. For `mode: 'auto'` it also returns a
  one-time `confirmationToken` (valid 10 minutes) only when the submission is
  currently allowed. Tokens are held in Host memory, bound to the report
  signature, package, repository and title/body digest.
- **Auto (`nudge(name, 'auto')`)** never posts directly. If auto submission is
  not ready it degrades to a draft (`drafted`), preserving the old fallback; if
  it is ready it returns `outcome: 'preview_required'` with the preview and the
  UI must show the preview and ask for explicit confirmation.
- **Confirm (`confirmNudge(name, mode, confirmationToken)`)** re-checks the
  one-time token (missing, expired, mismatched or already used →
  `blocked`), `autoNudge && !draftOnly`, a configured token, current eligibility,
  dedupe window, daily cap and repository before POSTing. A success is `filed`;
  a deterministic failure (4xx/validation/auth/rate-limit) is `failed` and does
  not occupy the window or quota; a network error, timeout or 5xx is
  `uncertain` — it occupies the signature window and daily quota, is **never
  retried automatically**, and the user is told to check the repository. One
  token is consumed whether the attempt succeeds or fails; a new preview is
  needed to try again.

Outcomes returned by `nudge`/`confirmNudge`: `drafted`, `filed`, `blocked`,
`preview_required`, plus `failed` and `uncertain` for a confirmed submission
that did not succeed. `outcome: 'duplicate'` exists only in legacy history;
current responses express a dedupe hit with `duplicate: true` plus
`existingUrl`/`existingNumber`/`allowedAt` where known. Auto submissions for the
same package/repository are single-flight in the service and re-check dedupe and
daily cap inside the critical section.

**Dedupe and quota.** The dedupe key is `(repo, package, signature)`; the window
is `renudgeAfterDays` (default 30). The rolling local-day cap is
`maxIssuesPerDay` (default 3) and counts history entries whose outcome is
`filed` or `uncertain`. Drafts, duplicates, blocked attempts and deterministic
failures never count.

**The agent tool never files an issue.** `junpengjia { action: 'nudge', name,
mode }` prepares a draft or returns the preview-required notice and directs the
user to **Plugins → Compatibility** to review and confirm. `mode: 'auto'` on the
tool is downgraded to that path. Only an explicit confirmation made in the UI
can lead to a POST, and the service still verifies every gate.

## Signatures, caching and re-checks

- **Signature v2** is `'v2:' + sha256(canonicalJson({ schema: 2, package,
  version, runtimeLine, causes }))`, where `runtimeLine` is the runtime's
  `major.minor.0` line (so `0.3.0-rc.4`, `0.3.0` and `0.3.7` all map to
  `0.3.0`), and `causes` are the sorted unique cause keys of failing causes
  (falling back to warning keys only when there is no failing cause). Warnings,
  info entries, ordering and derived finding codes do not change the signature
  while a real failure exists. `signature.js` is the single implementation used
  by the inspector, the store and the service.
- **Legacy v1** signatures (hash of failing/warning codes and exact runtime) are
  still computed (`Report.legacySignature`). Successful or uncertain
  submissions record both keys; existing `signatures` entries are never deleted
  or migrated away, so upgrades do not cause duplicate issues.
- **Report cache identity** = package name + version + evaluated runtime version
  + relevant settings (e.g. `repoOverrides`, runtime override) + composition
  revision. `inspect(name)` reuses a fresh cached report (TTL from
  `REPORT_TTL_MS`, 5 minutes); `overview()` uses the same TTL cache and does not
  force checks; `recheck(name)` always bypasses the Host cache and supersedes
  older in-flight results by generation. `plugin-manager/changed` bumps the
  composition revision and clears cached reports; results from an older
  generation are not written back. Changing the runtime override or saving
  settings invalidates the runtime and report caches.
- **Time budgets.** `checkTimeoutMs` (default 5000) is passed into inspection as
  the per-bundle budget. It bounds the synchronous manifest/symbol stages and
  the controlled loaders (admission, client graph, service keys, repo). The
  outer inventory listing is not part of one bundle's budget.
  When the budget is exhausted the remaining layers are skipped, coverage is
  marked incomplete, and Factor A becomes `unknown` if it has no fail yet.
  Entry-file reads are size-limited and never read outside the package
  directory.

## Using the UI

All text goes through the `junpengjia` locale namespace (zh / en); colours only
use tokens from the 14-token public allow-list for DSH 0.3.0-rc.4 (13 are used
in practice; the static gate rejects tokens outside the allow-list and any
hard-coded colour).

- **Badge** (`plugins.detail.badge`, id `junpengjia-badge`) on third-party bundle
  and row subjects: loading, error, unknown, green, yellow and red are distinct,
  with `aria-label` and `title` (not colour alone).
- **Section** (`plugins.detail.section`, id `junpengjia-section`): title, grade
  tag, plain-language verdict; Factor A / Factor B cards with status, counts
  and the first few reasons; the primary cause and all causes with per-side
  evidence; the four-layer coverage (probe status, counts, notes — info is
  never displayed as a failure); collapsible findings; a coverage/unverified
  notice; buttons for **Deep check / Re-check** (`recheck`), **Copy diagnostic
  summary** (reports success only after the clipboard write resolves), and the
  update-request actions. Red-but-ineligible reports show the blocker reasons
  in visible text, and the action is disabled. Recent nudge records matching the
  current signature are shown with their links. A per-bundle **repository
  override** (owner/repo, save/clear via `saveSettings` merged into
  `repoOverrides`) is available here.
- **Compatibility tab** (`plugins.tab`, id `junpengjia-tab`, ordered after
  Discover): header with description and a settings gear that toggles the
  settings panel; summary cards (all / needs attention / incompatible /
  compatible / unable to determine) that filter the list; search over name,
  title and repo; sorting by risk, name or last check; rows with title,
  version, repository, Factor A/B labels, grade, root-cause summary, last check
  time and stale/truncated flags; actions to open the package detail
  (`openPackage`, when the slot provides it), check/re-check, and start a draft
  or preview an auto submission (the preview panel is shown at the top of the
  list). **Check all** runs with bounded concurrency (at most 3), shows a
  labelled progress bar, failure counts and a partial-success notice. The
  refresh button re-reads the inventory/history. Empty states distinguish
  loading skeletons, a fatal error with retry, Plugin Manager unavailable, no
  third-party bundles to inspect, and no filter matches. Up to five recent
  nudge history records and a privacy/scope note are shown at the bottom.
- **Settings panel** (opened from the Compatibility tab's gear): `autoNudge`,
  `draftOnly`, `renudgeAfterDays`, `maxIssuesPerDay`, `runtimeVersionOverride`,
  `repoOverrides` (JSON textarea with client-side validation and field errors)
  and `tokenRef`; plus a write-only **Token** password field with Save / Clear,
  never prefilled, showing configured / source / masked state from the
  credentials service. It shows whether automatic submission is effectively
  ready, and save errors per field or as a whole. `checkTimeoutMs` and
  `maxBundles` are displayed read-only. Save via `saveSettings`; a rejected save
  writes nothing.

## Settings

Settings live in the profile's `cordis.patch.yml` under the `junpengjia` row.
The writable fields are saved through DSH 0.3's `configEditor` (falling back to
`ctx.settings.update` only when no editor is available) and are validated
all-or-nothing; the schema is also exposed to DSH as a Config entry.

| Field | Default | Writable | Meaning |
| --- | --- | --- | --- |
| `autoNudge` | `false` | yes | master switch for the automatic submission path — still requires a preview and explicit confirmation |
| `draftOnly` | `true` | yes | when true, automatic submission stays unavailable; drafts always work |
| `renudgeAfterDays` | `30` | yes | dedupe window per `(repo, package, signature)` (integer, 1–3650) |
| `maxIssuesPerDay` | `3` | yes | cap on `filed` + `uncertain` submissions per local calendar day (integer, 1–100) |
| `runtimeVersionOverride` | `''` | yes | assume this strict SemVer when probing fails; an active override blocks nudging and invalidates caches. Empty clears it |
| `tokenRef` | `JUNPENG_JIA_GITHUB_TOKEN` | yes | credential reference holding the PAT (POSIX env-var name) |
| `repoOverrides` | `{}` | yes | package name → GitHub `owner/repo` (or github.com URL) for packages with no usable `repository` field |
| `checkTimeoutMs` | `5000` | no | per-bundle inspection budget in ms; edit `cordis.patch.yml` and reload |
| `maxBundles` | `100` | no | cap on third-party bundles listed per pass; truncation is reported via `truncated`/`warnings` |

Changing `tokenRef` does not move an existing token: save the token again under
the new reference. `setToken('')` clears the stored token. With no token,
auto mode degrades to a draft.

## Agent tool

`junpengjia` with `{ action: 'status' | 'check' | 'nudge', name?, mode? }`:

- `status` lists third-party bundles with grade, eligibility and blocker
  summary, plus runtime/profile facts and any inventory warnings.
- `check` requires `name` and returns the report summary including verdict,
  blockers and root causes (expected/actual for each relevant finding).
- `nudge` requires `name`; `mode` is `draft` (default) or `auto`. It never
  submits to GitHub: it either prepares a draft or tells the caller that the
  user must review and confirm in **Plugins → Compatibility**. For `auto` it
  never returns `filed`.

The service is mounted directly by `apply` and reads `settings`, `configEditor`,
`credentials`, `pluginManager` and `clientModules` optionally through `ctx.get`,
so the Host tool also works in a headless profile without a Settings service.

## Privacy and security

An issue payload (preview, draft or submitted) contains only:

- the evaluated DSH runtime version and source, runtime platform and Node
  version,
- the plugin's name and version and its resolved GitHub `owner/repo`,
- the root causes with their evidence codes and expected/actual values,
- declared DSH requirements, generic reproduction steps and a generator line,
- a suggested fix derived from finding codes/cause keys.

It does **not** contain absolute filesystem paths, OS/user names, session
content, other installed plugins, raw Loader diagnostics, or any credential.
Every dynamic field passes through `lib/host/redact.js`; raw Loader diagnostics
are scrubbed before being shown or stored. Before filing, the GitHub client
rejects (fail-closed `unsafe`) any title/body that still looks like a local path
or credential, including Windows drive and UNC paths, `file:` URLs and quoted
paths.

- The token is held only by DSH's credentials service under `tokenRef`; it is
  never written to configuration, cached settings, the state file, history,
  previews, issue bodies, errors or logs. `setToken` validates that it is a
  non-whitespace printable-ASCII string (max 4096), returns only
  `tokenConfigured`, and clears on `''`.
- Drafts and previews make no Host network request. GitHub is only contacted by
  `confirmNudge` after the gates pass; the token travels only in the
  `Authorization` header. Submitted bodies are built from controlled templates.
- State lives at `<profile>/.junpeng-jia/state.json` (schema 2): nudge history,
  dedupe/signature records and cached reports. Writes are atomic; reports are
  scrubbed before caching. A corrupt file is moved aside to
  `state.json.corrupt-<timestamp>` and rebuilt, and that degradation is visible
  in `storage` health. When the profile directory cannot be resolved the store
  runs in memory, the UI warns, and automatic submission is disabled
  (fail-closed) while drafts still work. The state file stores no absolute
  paths; it is not locked across processes, so cross-process double filing is
  not guaranteed to be prevented beyond single-flight within one Host.
- No telemetry is collected or sent.

## Verification

```text
node scripts/verify.mjs
node --test "test/*.test.mjs"
```

`scripts/verify.mjs` is the zero-dependency static gate over the shipped
bundle: package manifest (`version`, `engines.dsh`, Node range, peers),
`dsh.bundle.patch` / `dsh.client` wiring, exports and `files` targets, syntax of
all `lib/**/*.js`, the 10 Remote methods and their single-identifier parameters
matching between contract, Host and the client's `TYPERT_REMOTE`, the stable
Remote marker, forbidden old theme tokens, zh/en dictionary key parity, locale
`meta` parity and the icon. It exits `0` on success, `1` on a real failure and
`2` when checks are blocked on files not yet on disk.

The tests use `node:test` with injected fake clocks, filesystems, `fetch`,
Plugin Manager and credential services — no test touches the network or a real
profile. Suites cover semver and DSH admission golden cases, the grading table
including `unknown`, coverage/eligibility/root-cause aggregation and signature
stability, runtime probing (ASAR / `DSH_INSTALL_DIR` / `profileContext` /
installation anchor), store migration and draft-vs-submit accounting, GitHub
redaction and HTTP outcomes, settings validation, cache/recheck semantics and
the service helpers. On Node 24 a bare directory argument is not accepted; use
the quoted glob. Exact gate/test counts and live-environment results are
recorded in [`docs/VERIFY.md`](docs/VERIFY.md) and
[`docs/HANDOFF.md`](docs/HANDOFF.md) rather than hard-coded here.

## Changes from 0.1.x

- `nudge(name, 'auto')` no longer files directly: it returns `preview_required`
  (or degrades to `drafted` when auto submission is not ready) and requires
  `confirmNudge` with a confirmation token from `previewNudge`.
- The agent tool's `nudge` action never auto-submits; it prepares a draft or a
  preview-required notice.
- **Schema 3 replaces the schema-2 verdict model.** A single confirmed issue
  category is enough for `grade === 'red'`; `eligible` means a manual issue
  draft can be prepared (subject to repo/override/exemption), while
  `autoEligible` gates automatic filing. Read both and `report.blockers`; do
  not re-derive. Factor B remains observed-only; `corroborated` is only a
  diagnostic that both sides found the same cause key.
- Drafts no longer consume the dedupe window or daily quota; only `filed` and
  `uncertain` do. `uncertain` is new.
- `overview()` adds `summary`, `truncated`, `warnings`, `storage` and
  `compositionRevision`; fatal errors appear in `error` and must not be shown as
  an empty list.
- All v1 fields and the original seven methods remain; new methods are
  `recheck`, `previewNudge` and `confirmNudge`. See
  [`docs/API-CONTRACT.md`](docs/API-CONTRACT.md) for the complete v2 contract,
  compatibility notes and field definitions.

## Layout

```text
package.json              manifest + dsh.bundle.patch / dsh.client / engines
cordis.patch.yml          inserts the `junpengjia` row
icon.svg                  theme-neutral SVG icon
locale/{en,zh}.json       localized plugin title and description
lib/
  index.js                Host entry: apply(ctx, config) — service, agent tool, events
  contract.js             shared literals (namespace, methods, codes, defaults)
  config.js               Schemastery Config
  client.js               browser half: badge / section / tab / settings panel
  host/
    runtime.js            runtime + installed-version resolution (0.3 layouts)
    semver.js             wrapper over the vendored semver
    vendor/semver/        node-semver 7.8.6 (ISC), verbatim runtime files
    admission.js          DSH 0.3.0-rc.4 admission replica (engines/peers/exemptions)
    inspect.js            four-layer inspection, grading, causes, eligibility
    signature.js          signature v2 + legacy v1
    github.js             repo resolution, issue builder, draft/auto filing
    store.js              dedupe, history, cached reports, storage health
    settings.js           settings/token validation helpers
    redact.js             path/credential redaction helpers
    render.js             pure render helpers for tool/issue text
    service.js            TypertRemoteService (namespace `junpengjia`)
docs/                     API contract, blueprint, verification plan, handoff
scripts/verify.mjs        static gate
test/                     node:test suites
```

## Known limits

- Detection is read-only and static where it must be: `inject` symbols are
  recognised from literal array declarations (`export const inject = [...]`)
  and literal object declarations (`{ required: [...], optional: [...] }`);
  comments are ignored and other dynamic/imported forms are not guessed (they
  produce an info note and leave the layer probed). A readable entry with no
  static declaration is informational, not incomplete. Only an actually
  unreadable entry, an unavailable required service table, or a missing client
  graph makes the symbols probe unavailable and coverage incomplete.
  Third-party plugin code is never executed; platform probes report only what
  the host's own metadata exposes.
- Live DSH Desktop 0.3.0-rc.4 validation covered the Compatibility tab, detail
  badge and section, settings persistence with the real config editor, and
  write-only credentials set/clear. See `docs/VERIFY.md` for the exact record
  and `docs/HANDOFF.md` for handoff state.
- **Model boundary:** for version-range failures Factor A and Factor B evaluate
  the same manifest rule (DSH's evaluator agrees with our replica); this is
  same-source confirmation, not independent proof of a runtime crash. Runtime
  failures with observed Loader/Plugin Manager evidence are handled by the
  `runtime-failure` category; plugin code is never executed, so a silent logic
  defect with no host-side evidence is outside static detection.
- State is not locked across processes; automatic submission is fail-closed when
  persistence is unavailable, but multi-Host concurrent use is outside the
  guarantee.
- Only zh and en locales are shipped; other DSH UI languages fall back to en.

## License

MIT — see [LICENSE](LICENSE). The vendored node-semver is ISC-licensed; see
`lib/host/vendor/semver/LICENSE`.
