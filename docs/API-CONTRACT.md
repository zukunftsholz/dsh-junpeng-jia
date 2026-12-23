# Host ⇄ Client 契约（v3 · dsh-junpeng-jia 0.3.0）

> **适用版本**：仓库 `dsh-junpeng-jia` **0.3.0**（`REPORT_SCHEMA_VERSION = 3`），目标运行时 **DeepSeek Harness 0.3.0-rc.4**。
> **权威性**：当前事实以实现（`lib/contract.js`、`lib/host/service.js`、`lib/host/inspect.js`）、`package.json`、本文与 `docs/VERIFY.md` 快照为准。本文即当前字段级权威契约。
> **历史版本**：v1（0.1.0）契约见 git 历史；v1 的兼容字段与语义变化见 §10。

---

## 1. 传输与总则

- **命名空间**：`junpengjia`。**Cordis 服务键**：`junpengjia`。**包名**：`dsh-junpeng-jia`。**行 id**：`junpengjia`。服务类 `JunpengJiaService extends TypertRemoteService`，`super(ctx, 'junpengjia', { namespace: 'junpengjia' })`。
- **Remote 注册**：在 `JunpengJiaService.prototype` 上用稳定 marker 声明方法：
  `'@deepseek-ai/dsh-typert-protocol/remote-methods'` → `{ value: { version: 1, methods: [{ method: 'overview', invocation: { kind: 'direct' } }, …] } }`，方法顺序与 `REMOTE_METHODS`、Client `TYPERT_REMOTE` 一致。**不使用**装饰器或 `registerRemoteMethods`。
- **参数**：全部是**位置参数**，且形参必须是**单标识符**（SRC 回退按 `Function.prototype.toString` 解析参数名；禁止解构、默认值、rest）：
  `overview()`、`inspect(name)`、`recheck(name)`、`previewNudge(name, mode)`、`nudge(name, mode)`、`confirmNudge(name, mode, confirmationToken)`、`settings()`、`saveSettings(patch)`、`setToken(token)`、`history()`。
- **返回**：全部是纯 JSON（无函数、无类实例、无 `undefined` 依赖）。Client 通过 `ctx.remote.junpengjia.<method>`（或 `ctx.get('remote.junpengjia')`）调用，传输层把 Host 返回值包成 `RemoteResult<T>`：`{ ok: true, value: T }` 或 `{ ok: false, error }`（传输/网关级失败）。**下文列出的都是 `value` 的形状**。方法自身不跨边界抛异常：业务失败用值内的 `ok:false` + `error:string`（可附 `fieldErrors`）。
- **两种返回风格（沿用 v1）**：
  - 聚合读取类 `overview()`、`settings()`、`history()` 直接返回对象（`overview` 的致命错误在对象的 `error` 字段；`settings()` 失败时降级为安全默认视图）。
  - 动作类 `inspect/recheck/previewNudge/nudge/saveSettings/setToken/confirmNudge` 返回带 `ok` 的对象。
- **Client 绑定**：`lib/client.js` 用 `window.__ModuleLoader__.load({ id: 'dsh-junpeng-jia', factory(require) {…} })` 单文件零构建加载；`inject` 至少 `['slots','locale','remote']`；`apply(ctx)` 先 `await ctx.remote.$mount(TYPERT_REMOTE)`（或等价两段式）再注册槽位；每次调用取当前 `ctx.get('remote.junpengjia')` 实例。
- **`TYPERT_REMOTE`**：`namespace: 'junpengjia'`；10 个 descriptor 的 `method` 与参数名必须与本节一致；输入 codec 为 strict 占位（`{ mode:'strict', typeSymbol, create:()=>({ parse:v=>v }) }`），result 用 strict 占位或 `{ mode:'src-json' }`（以真实加载为准）。
- **隐私**：任何返回字段都不得包含 Token、绝对路径、用户名、未清洗的 Loader 原始诊断。`message` 是已脱敏的稳定兜底文本。

## 2. 方法总览

| # | 方法（v1 保留 / v2 新增） | 位置参数 | 成功 `value` | 业务失败 |
| --- | --- | --- | --- | --- |
| 1 | `overview()`（v1） | — | `Overview` | 不返回 `ok:false`；致命错误在 `Overview.error`，降级码在 `warnings` |
| 2 | `inspect(name)`（v1） | `name: string` | `{ ok:true, report: Report }` | `{ ok:false, error:string }` |
| 3 | `recheck(name)`（v2 新增） | `name: string` | `{ ok:true, report: Report }` | `{ ok:false, error:string }` |
| 4 | `previewNudge(name, mode)`（v2 新增） | `name: string`, `mode: 'draft'\|'auto'` | `{ ok:true, preview: NudgePreview }` | `{ ok:false, error:string }` |
| 5 | `nudge(name, mode)`（v1，语义收紧） | `name: string`, `mode: 'draft'\|'auto'` | `NudgeResult`（`outcome: drafted\|preview_required\|blocked`） | `{ ok:false, error:string }` |
| 6 | `confirmNudge(name, mode, confirmationToken)`（v2 新增） | 三个单标识符形参 | `NudgeResult`（`outcome: filed\|failed\|uncertain\|blocked`） | `{ ok:false, error:string }` |
| 7 | `settings()`（v1，新增字段） | — | `SettingsView` | 不返回失败；降级为安全默认 `SettingsView` |
| 8 | `saveSettings(patch)`（v1，校验收紧） | `patch: object` | `{ ok:true, settings: SettingsView }` | `{ ok:false, error:string, fieldErrors: Record<string,string> }` |
| 9 | `setToken(token)`（v1） | `token: string` | `{ ok:true, tokenConfigured: boolean }` | `{ ok:false, error:string }` |
| 10 | `history()`（v1） | — | `{ entries: NudgeRecord[] }` | 不返回失败；读取异常时 `entries: []` |

## 3. 数据结构

### 3.1 `Report`（`schemaVersion: 3`）

`inspect` / `recheck` 的 `report`；也是 `overview.bundles[]` 摘要所基于的对象。v2 在 v1 字段上只增不减（v1 字段见 §10.1）。

```ts
type Grade = 'green' | 'yellow' | 'red' | 'unknown'
type SideStatus = 'pass' | 'warn' | 'fail' | 'unknown'
type VerdictReason =
  | 'runtime-unknown' | 'clear' | 'warnings' | 'unobserved' | 'incomplete-coverage'
  | 'admission-incompatible' | 'runtime-failure' | 'packaging-defect' | 'api-defect'
  | 'multiple-issues' | 'unclassified-failure'

interface Report {
  schemaVersion: 3
  engineVersion: 3                  // 判定引擎版本（schema 3 类别资格模型）
  name: string
  version: string
  title: string                     // 本地化显示标题，回退到包名
  repo: string | null               // 'owner/repo'；仅 GitHub
  repoVia: 'override' | 'manifest' | 'source' | null
  runtimeVersion: string            // 本次判定实际使用的版本（override 生效时即 override 值）
  runtimeSource: 'env' | 'resolve' | 'asar' | 'config' | 'unknown'
  checkedAt: number                 // epoch ms，报告生成时间
  elapsedMs: number
  budgetMs: number
  grade: Grade
  verdictReason: VerdictReason
  verdict: {
    grade: Grade
    reason: VerdictReason
    complete: boolean               // 有 confirmed category，或 coverage.complete && admissionObserved && A/B 均非 unknown
    blockers: BlockerCode[]
    issueCategory: IssueCategory | null
    autoEligible: boolean
    categories: Array<{ id: IssueCategory; confidence: 'policy-confirmed' | 'runtime-observed' | 'static'; policyConfirmed: boolean; runtimeObserved: boolean; autoEligible: boolean }>
    causes: Array<{ key: string; severity: 'fail' | 'warn'; corroborated: boolean }>
  }
  eligible: boolean                 // 唯一权威：可准备人工 Issue 草稿；由 Host 计算（§7.5）
  autoEligible: boolean             // eligible 且至少一个类别为 policy-confirmed / runtime-observed
  issueCategory: IssueCategory | null // 主类别；用于 Issue 模板/标题
  issueCategories: IssueCategoryInfo[] // 所有已确认类别（含 policyConfirmed/runtimeObserved/confidence/draftEligible/autoEligible/causeKeys/findingCodes）
  blockers: BlockerCode[]           // 全部阻断码，按 contract.BLOCKERS 顺序
  exempted: boolean                 // 当前精确 package@version 在本次运行时上被豁免
  runtimeOverrideActive: boolean    // runtimeSource === 'config'（手工假设版本）
  factorA: SideVerdict
  factorB: FactorBVerdict
  causes: Cause[]                   // 按 causeKey 聚合；排序：corroborated fail → 其他 fail → warn（key 字典序）
  primaryCause: Cause | null        // 首个属于主类别的 fail；否则首个 corroborated/fail/warn；都没有为 null
  coverage: Coverage
  layers: Layer[]                   // manifest / resolution / symbols / activation，各带 findings[]
  findings: Finding[]               // 与 layers[].findings 相同的对象引用展开
  declaredRequirements: DeclaredRequirements   // 清单声明的 DSH 要求（原始声明）
  requirements: Record<string, string>         // 未满足的要求 -> 范围（unmet map）
  activation: {
    rows: Array<{
      rowId: string; entryId: string; moduleName: string
      fiberPhase: string | null; enabled: boolean
    }>
    error: string | null             // 已脱敏（scrub/redact）的 Loader 诊断；没有为 null
    observed: boolean                // Plugin Manager/Loader 观测是否可用
    enabled: boolean                 // bundle 是否启用
  }
  signature: string                  // v2：'v2:<64 hex>'
  legacySignature: string | null     // v1：64 hex；兼容旧去重窗口
  dedupe: DedupeState                // service 叠加的去重状态
}

type IssueCategory = 'admission-incompatible' | 'runtime-failure' | 'packaging-defect' | 'api-defect'

interface IssueCategoryInfo {
  id: IssueCategory
  severity: 'fail'
  summary: string
  policyConfirmed: boolean          // DSH 自身拒绝（同一规则的 policy confirmation）
  runtimeObserved: boolean          // 观察到的 Loader/管理错误
  autoEligible: boolean             // policyConfirmed || runtimeObserved
  draftEligible: true               // 已确认类别均可人工草稿
  coverageComplete: true
  confidence: 'policy-confirmed' | 'runtime-observed' | 'static'
  causeKeys: string[]
  findingCodes: string[]
}

interface SideVerdict {
  status: SideStatus
  reasons: string[]                  // 人类可读摘要（已脱敏，≤ 约定长度）
}

interface FactorBVerdict extends SideVerdict {
  observed: boolean                  // 是否实际观测到 DSH admission/Loader 事实
  observedFails: number              // observed:true 且 severity:'fail' 的 finding 数
}

interface DeclaredRequirements {
  mode: 'engines' | 'peers' | 'none'
  requirements: Record<string, string>   // 键：'engines.dsh' 或 peer 包名；值：范围
  range?: string                          // engines 模式下的原始 engines.dsh
  malformed?: boolean                     // 畸形清单
  error?: string                          // 畸形时的说明
}

interface DedupeState {
  key: string                        // 主键：v2 signature
  lastNudgedAt: number | null
  allowedAt: number | null           // 下一次可自动提交的时间
  duplicate: boolean                 // 窗口内（v1 或 v2 任一把 key 命中）
  existingUrl: string | null         // 已有 issue 链接（filed）
  existingNumber: number | null
  existingOutcome: 'filed' | 'uncertain' | string | null
}
```

### 3.2 `Finding`

```ts
interface Finding {
  code: string                       // 稳定 finding code（contract.CODES / 引擎内稳定字面量）
  layer: 'manifest' | 'resolution' | 'symbols' | 'activation'
  severity: 'info' | 'warn' | 'fail'
  message: string                    // 已脱敏
  id: string                         // finding 实例 id（稳定于一次报告内）
  causeId: string | null             // 所属 cause 的 id（通常等于 causeKey）
  causeKey: string | null            // 稳定根因键，参与 v2 签名
  domain: 'version-admission' | 'runtime-api' | 'packaging' | 'manifest' | 'activation' | 'advisory'
  provenance: string                 // 证据来源（如 'manifest' / 'plugin-manager' / 'loader' / 'policy' …）
  observed: boolean                  // 是否来自运行时/宿主实际观测
  admissionInput: boolean            // true 才影响所在侧的状态（Factor A / B）
  expected?: string
  actual?: string
  hint?: string
}
```

规则：只有 `admissionInput:true` 的 findings 影响 Factor A 状态；Factor B 只由 `observed:true` 的失败/警告证据决定（静态推导不写 `observed:true` 的 `dsh.denied`）。`info`、`advisory`、非准入 peer 观察、disabled/unaddressable 提示不改变等级。

### 3.3 `Cause`、`Evidence` 与 `Coverage`、`Layer`

```ts
interface Evidence {
  side: 'A' | 'B'
  code: string
  message: string
  expected?: string
  actual?: string
  severity: 'fail' | 'warn'
  observed: boolean                  // 该条证据是否来自运行时观测
}

interface Cause {
  id: string                         // 稳定 id
  key: string                        // 稳定 key（规范化）；用于聚合与 v2 签名，例：
                                     // 'engines.dsh:<range>' / 'peer:<name>:<range>' /
                                     // 'runtime-api:service:<key>' / 'packaging:manifest' /
                                     // 'packaging:bundle-patch' / 'packaging:bundle-platform' /
                                     // 'activation:row:<rowId>'
  domain: 'version-admission' | 'runtime-api' | 'packaging' | 'manifest' | 'activation' | 'advisory'
  severity: 'fail' | 'warn'          // info 不进入 causes
  title: string
  sideA: boolean                     // 是否有 Factor A 证据
  sideB: boolean                     // 是否有 Factor B 证据
  corroborated: boolean              // 同 key 同时有 A fail 与 B observed fail
  findingCodes: string[]             // 聚合进该 cause 的 finding code
  evidence: Evidence[]
}

interface CoverageLayer {            // coverage.layers[] 的紧凑形态
  id: 'manifest' | 'resolution' | 'symbols' | 'activation'
  status: 'pass' | 'warn' | 'fail' | 'skip'
  probe: 'probed' | 'not_applicable' | 'unavailable' | 'skipped'
  note?: string
}

interface Coverage {
  complete: boolean                  // 必需探测是否全部完成（不等于“没发现 fail”）
  layers: CoverageLayer[]
  notes: string[]
}

interface Layer {
  id: 'manifest' | 'resolution' | 'symbols' | 'activation'
  label: string
  status: 'pass' | 'warn' | 'fail' | 'skip'     // skip 不能算 pass
  probe: 'probed' | 'not_applicable' | 'unavailable' | 'skipped'
  counts: { info: number; warn: number; fail: number }
  note?: string
  findings: Finding[]                // 本层所有 findings（含 info）
}
```

### 3.4 `BundleSummary` 与 `Overview`

```ts
interface BundleSummary {
  name: string
  version: string
  title: string
  description: string
  official: false                    // 第三方列表恒为 false
  enabled: boolean
  availability: 'installation' | 'profile' | 'missing' | string
  repo: string | null
  repoVia: 'override' | 'manifest' | 'source' | null
  grade: Grade
  verdictReason: VerdictReason
  eligible: boolean
  blockers: BlockerCode[]
  factorA: { status: SideStatus; reasons: string[] }
  factorB: { status: SideStatus; reasons: string[] }
  primaryReason: string | null       // 首个 fail cause 的 title，否则首条 fail/warn finding 的 message（已脱敏、截断）
  counts: { fail: number; warn: number; info: number; rootCauses: number }  // 原始 finding 计数 + 根因数
  lastCheckedAt: number | null       // 真实报告生成时间
  checkedAt: number | null           // 同 lastCheckedAt（v1 兼容别名）
  stale: boolean                     // 无报告或 now - checkedAt > REPORT_TTL_MS
  signature: string | null           // v2 signature
  nudge: {
    state: 'none' | 'drafted' | 'filed' | 'duplicate' | 'blocked' | 'failed' | 'uncertain' | string
    url: string | null
    at: number | null
    number: number | null
    allowedAt: number | null
  }
  truncated?: boolean                // 单条报告标记（若引擎返回）
  error?: string                     // 单个 bundle 摘要失败时的已脱敏消息（grade 仍为 unknown）
}

interface StorageStatus {
  mode: 'disk' | 'memory'
  writable: boolean
  healthy: boolean
  persistent: boolean                // mode==='disk' && writable
  degradedReason?: 'memory-only' | 'corrupt-state-recovered' | 'corrupt-backup-failed'
    | 'write-failed' | 'rename-failed' | 'state-dir-unavailable' | 'read-failed'
}

interface Overview {
  runtimeVersion: string             // '' 表示未知
  runtimeSource: 'env' | 'resolve' | 'asar' | 'config' | 'unknown'
  profile: string                    // 显示名，绝不是绝对路径
  checkedAt: number                  // 本次 overview 响应生成时间（不是“全部检测完成时间”）
  settings: SettingsView
  bundles: BundleSummary[]           // 仅第三方、已安装/可用的 bundle；至多 maxBundles 条
  summary: { total: number; green: number; yellow: number; red: number; unknown: number; eligible: number }
  truncated: boolean                 // 第三方 bundle 数超过 maxBundles
  warnings: string[]                 // 入口/豁免降级码（如 'plugin-manager-unavailable'、'version-exemptions-unavailable'）
  storage: StorageStatus
  compositionRevision: number        // 组合 generation；plugin-manager/changed 递增
  error?: string                     // 致命错误（已脱敏）；出现时 bundles 为空但绝不是“没有第三方插件”
}
```

- `summary.total === bundles.length`（截断后实际列出的条目）。`truncated:true` 时 UI 必须显示“仅显示前 maxBundles 个”，不得静默丢项。
- `warnings` 含 `plugin-manager-unavailable` 时，Client 必须显示“插件管理器不可用”类空态，而不是“没有第三方插件”；有 `error` 时优先显示致命错误 + 重试。
- `checkedAt` 仅用于“清单读取时间”；每条插件的检测时间看 `bundles[].checkedAt`/`lastCheckedAt`。
- 过滤规则：`official !== true`、`availability !== 'installation'`、`!name.startsWith('@deepseek-ai/')`、`installed !== false`、`availability !== 'missing'`；`dsh-junpeng-jia` 自身若在已安装列表中也正常出现。

### 3.5 `SettingsView`

```ts
interface SettingsView {
  autoNudge: boolean
  draftOnly: boolean
  renudgeAfterDays: number           // 1..3650
  maxIssuesPerDay: number            // 1..100
  runtimeVersionOverride: string     // '' 或严格 SemVer
  tokenRef: string
  tokenConfigured: boolean           // 仅布尔，绝不带值
  repoOverrides: Record<string, string>
  // v2 新增：
  tokenWritable: boolean             // 凭据服务是否可写
  tokenSource: string | null         // 凭据来源（如 'env' / 'store' / …，由 credentials.describe 提供）
  tokenMasked: string | null         // 掩码显示（由 describe 提供），绝不是明文
  checkTimeoutMs: number             // 只读
  maxBundles: number                 // 只读
  autoReady: boolean                 // = autoBlockers.length === 0
  autoBlockers: string[]             // 'auto_disabled' | 'draft_only' | 'token_missing' | 'storage_unavailable'
  effectiveMode: 'draft' | 'auto'    // auto 仅当 autoNudge===true && draftOnly===false
  storage: StorageStatus
}
```

`settings()` 在内部计算失败时返回 `defaultSettingsView()`：默认值 + `tokenConfigured:false`、`tokenWritable:false`、`tokenSource:null`、`tokenMasked:null`、`autoReady:false`、`autoBlockers:['auto_disabled','draft_only','token_missing']`、`effectiveMode:'draft'`、`storage`。Client 不应仅凭 `effectiveMode:'auto'` 就显示“直接提交”——还要看预览返回的 `autoReady`/`autoBlockers`。

### 3.6 `NudgePreview` 与 `NudgeResult`

```ts
interface NudgePreview {
  repo: string | null                // 目标 'owner/repo'
  repoVia: 'override' | 'manifest' | 'source' | null
  title: string                      // 最终将发送/预填的标题（已脱敏）；隐私守卫命中时为空串
  body: string                       // 最终正文（已脱敏，完整 Markdown）；隐私守卫命中时为空串
  draftUrl: string | null            // 预填 GitHub new-issue URL；不可用/隐私不过为 null
  draftUrlTruncated: boolean         // true: URL 因长度限制超过 6000 字符预算，只预填精简正文；完整正文仍通过 title/body 返回
  mode: 'draft' | 'auto'             // 请求的模式
  eligible: boolean                  // report.eligible
  autoEligible: boolean              // report.autoEligible：至少一个类别可自动提交
  blockers: string[]                 // report.blockers 的副本；repo 不可用时含 'repo_missing'；隐私守卫命中时含 'privacy_blocked'
  duplicate: boolean
  existingUrl: string | null
  existingNumber: number | null
  allowedAt: number | null
  autoReady: boolean                 // 仅 mode==='auto' && eligible && autoEligible && autoBlockers 为空 && 非 unsafe && draftUrl 可用
  autoBlockers: string[]             // blockers + auto_disabled | draft_only | token_missing | dedupe_open |
                                     // daily_cap | storage_unavailable | repo_missing | privacy_blocked | category_draft_only
  daily: { count: number; cap: number; allowed: boolean }   // 当日 filed+uncertain 计数
  confirmationToken: string | null   // 仅 mode==='auto' && autoReady：一次性 token（48 hex）；否则 null
  expiresAt: number | null           // token 过期时间（epoch ms，10 分钟）
  message: string
}
```

`confirmationToken` 由 Host 保存在**内存** `Map`（最多保留 200 个，过期/已用会被清理），记录包含 `token` 自身、`name`、报告 `signature`、`legacySignature`、`repo`、`title`、正文摘要（`sha256(title + '\n' + body)`）、`mode:'auto'`、`expiresAt = now + 10 分钟`、`used:false`。不写盘、不进历史、零网络；隐私守卫命中时不生成 token，也不返回 title/body。

```ts
// 当前 nudge()/confirmNudge() 返回：drafted | filed | blocked | preview_required | failed | uncertain。
// 'duplicate' 仅作为旧历史记录值兼容保留；当前去重命中用 duplicate:true + existingUrl/existingNumber/allowedAt 表达。
type NudgeOutcome = 'drafted' | 'filed' | 'duplicate' | 'blocked' | 'preview_required' | 'failed' | 'uncertain'

interface NudgeResult {
  ok: true
  outcome: NudgeOutcome
  url: string | null                 // drafted: 草稿链接；filed: issue 链接；failed/uncertain: 草稿退路链接；blocked/preview_required: null
  number: number | null              // filed: issue 编号；其余为 null
  message: string                    // 已脱敏的说明
  // 以下按情形出现：
  draftUrl?: string | null
  draftUrlTruncated?: boolean          // drafted 时：链接正文是否被精简；完整 issue.body 不受影响
  repo?: string | null                 // drafted 时：解析到的目标仓库（与预览/卡片一致）
  repoVia?: 'override' | 'manifest' | 'source' | null
  issue?: { title: string; body: string }        // drafted / filed / failed / uncertain
  mode?: 'draft' | 'auto'
  preview?: NudgePreview                         // preview_required 时
  blockers?: string[]                            // blocked（not_eligible 等）
  grade?: Grade                                  // blocked（not_eligible）
  reason?: string                                // blocked 的原因码（见 §8.3）
  duplicate?: boolean; existingUrl?: string | null; existingNumber?: number | null
  existingOutcome?: string | null; allowedAt?: number; alreadyFiled?: boolean
  autoBlockers?: string[]                        // auto 降级为 draft 时
  draftFallback?: boolean                        // failed / uncertain 时为 true
  failure?: { outcome: 'failed' | 'uncertain'; status: number; uncertain: boolean; filingOutcome: string | null }
  daily?: { count: number; cap: number; allowed: boolean }
}
```

`{ ok:false, error:string }` 只用于未知插件、构建/读取异常等非业务失败；业务性阻断用 `outcome:'blocked'`。

### 3.7 `NudgeRecord`（历史）

`history().entries[]`，以及 `state.json` 的 `nudges[]`。最新在前，最多 100 条。

```ts
interface NudgeRecord {
  at: number                         // epoch ms
  package: string
  version: string
  runtimeVersion: string
  repo: string
  signature: string                  // v2 signature
  legacySignature: string            // v1 signature（可为 ''；旧记录可能没有）
  mode: 'draft' | 'auto'
  outcome: 'drafted' | 'filed' | 'duplicate' | 'blocked' | 'failed' | 'uncertain'
  url: string | null
  number: number | null
  uncertain: boolean                 // outcome==='uncertain' 时为 true
  title?: string                     // 可选；生成的 issue 标题（已脱敏，≤300）
  message?: string                   // 可选；已脱敏，≤ 500 字符
}
```

- `nudge(auto)` 未就绪而降级为草稿时：历史 `mode:'draft'`、`outcome:'drafted'`（`nudge` 返回值里 `mode:'auto'` 仅表示请求模式）。
- `confirmNudge` 成功：`mode:'auto'`、`outcome:'filed'`、`url/number`；确定性失败：`mode:'auto'`、`outcome:'failed'`、`url:null`；不确定：`mode:'auto'`、`outcome:'uncertain'`、`uncertain:true`、`url:null`。
- 存储层允许 `blocked`/`duplicate` 的旧记录；当前 service 的 blocked 结果不写新历史。未知字段在清洗时丢弃；文本字段过 `scrubText`。

### 3.8 `Issue` 与 `fileIssue` 结果

```ts
interface Issue { title: string; body: string }
```

- 标题：`` [compat] <name>@<version> fails on DeepSeek Harness <runtime> ``（全部脱敏）。
- 正文为受控 Markdown 模板，按顺序包含：`## Summary`、`## Root causes`（表格 `Key | Domain | Sides | Corroborated | Summary`；取失败 cause，最多 30 行；无 causes 时由 findings 合成）、`## Environment`（DSH 版本/来源、Node、平台、插件、仓库）、`## Failed checks`（`Code | Severity | Detail | Expected | Actual`；仅所选 cause 的 evidence 并去重，最多 80 行；无 causes 时用 findings）、`## DeepSeek Harness admission verdict`（Factor A/B 状态与原因）、`## Declared requirements`（有声明时，`requirement | range` 表）、`## Steps to reproduce`、`## Suggested fix`（按 code 与 causeKey 生成）、`## Notes`（生成器、隐私声明、建议标签）。所有动态字段先 `scrubText`，最终 title/body 再整体脱敏。
- `buildIssue(report, { dshVersion?, nodeVersion?, platform? }) -> { title, body }`；`draftUrl(owner, repo, issue) -> string|null`（owner/repo 必须是安全的单段 GitHub 名，否则 `null`）。`draftUrlInfo(...)` 额外返回 `{ url, truncated, fullBodyLength, includedBodyLength }`：完整 URL 超过 `MAX_DRAFT_URL_LENGTH = 6000` 字符时按编码后的真实长度预算在行边界精简正文并附上复制完整报告提示，避免超过 GitHub/浏览器约 8KB 的 URL 上限；`truncated` 随 `NudgePreview/NudgeResult` 以 `draftUrlTruncated` 暴露。
- `fileIssue({ owner, repo, issue, token, fetch?, timeoutMs?, labels?, userAgent? })` 不抛异常，返回：

| `outcome` | `ok` | 触发 |
| --- | --- | --- |
| `created` | `true` | HTTP 201（`number`/`url` 可能为 null） |
| `unauthorized` | `false` | 401（或本地无 token） |
| `forbidden` | `false` | 403 |
| `not-found` | `false` | 404 |
| `gone` | `false` | 410（issues 被禁用） |
| `invalid` | `false` | 422、owner/repo 非法、草稿为空 |
| `rate-limited` | `false` | 429 |
| `unsafe` | `false` | 标题/正文仍命中敏感路径/凭据检测（`containsSensitivePath`）→ 不发请求 |
| `timeout` | `false` | 客户端 AbortController 超时 |
| `error` | `false` | 网络/同步异常、其余 HTTP（含 5xx）、缺少 fetch |

  失败结果携带 `status`（HTTP 状态，0 表示未发出/无响应）。service 把 `timeout`、`error`（以及未知 outcome 且 `status===0||>=500`）归为 `uncertain`，其余确定性失败归为 `failed`。

## 4. `overview()`

- **参数**：无。
- **语义**：读取运行时版本（带失效条件的缓存）、第三方 bundle 清单（过滤见 §3.4）、按 `maxBundles` 截断；对每个 bundle 通过 `obtainReport` 取得报告（**不强制重检**：命中 TTL=5 分钟的缓存就直接用，否则运行一次检测并缓存）。`plugin-manager/changed` 递增 `compositionRevision` 并清缓存。单条 bundle 检测抛错时返回 `brokenSummary`（`grade:'unknown'`、`error` 已脱敏），不影响其他条目。
- **返回**：`Overview`（§3.4）。
- **错误**：不返回 `{ok:false}`；`pluginManager` 不可用/列表失败 → `warnings` 含 `'plugin-manager-unavailable'`；豁免列表读取失败 → `'version-exemptions-unavailable'`；其它致命错误 → `error` 字段（同时 `bundles:[]`、`runtimeVersion:''`）。Client 必须优先展示 `error`/`warnings` 空态，绝不显示“没有第三方插件”。
- **并发**：默认最多 4 个 bundle 并行取报告；`inspect()` 对同一 bundle 的非强制检测在 Host 内单飞；`overview()` 的 `obtainReport()` 使用同一 TTL 缓存但不共享该 in-flight 表。

## 5. `inspect(name)` 与 `recheck(name)`

- **参数**：`name: string`（trim 后使用；不存在/非第三方返回 `{ok:false,error:'Unknown plugin: …'}`）。
- **inspect**：有 TTL 内且身份匹配（身份见 §9.2）的缓存报告则复用；并发的非强制调用共享同一个 in-flight Promise；否则运行一次检测并（generation 仍当前时）写缓存。
- **recheck**：**总是绕过 Host 缓存**运行一次新检测；先递增 `_seq` 开启新 generation，使早于它的在途检测不能写回缓存（无强制的单飞共享；不会复用旧结果）。Client 的“深度检测 / 重新检测 / 全部检测”调 `recheck`。
- **返回**：`{ ok:true, report: Report }`（`dedupe` 已叠加当前去重状态）；失败 `{ ok:false, error:string }`。
- 缓存语义变化属于 v2：`inspect` 的缓存身份包含 包名、版本、runtimeVersion、runtimeSource、runtimeOverride、repoOverrides、checkTimeoutMs、compositionRevision、source、enabled、availability。

## 6. 催更方法

### 6.1 `previewNudge(name, mode)`

- **参数**：`name: string`；`mode`: 仅 `'auto'` 被识别为自动；其它值（含 `'draft'`）按 `'draft'` 处理。
- **语义**：取报告（`inspectOne`，允许 TTL 缓存）→ `buildPreview`：构造 issue 与草稿 URL、计算 blocker 列表；**只读、零网络、不写历史、不写签名、不占额度**。仅当 `mode==='auto'`、报告 eligible、`autoBlockers` 为空、issue 通过隐私检查且草稿链接可用时，生成并保存一次性 `confirmationToken`；否则 `confirmationToken:null, expiresAt:null`。
- **返回**：`{ ok:true, preview: NudgePreview }`；未知插件/异常 `{ ok:false, error:string }`。
- **`blockers` vs `autoBlockers`**：`blockers` 以 `report.blockers` 为基础（`repo_missing` 若在预览时发现也会补入）；`autoBlockers` 还包含：`auto_disabled`（`autoNudge!==true`）、`draft_only`、`token_missing`、`dedupe_open`、`daily_cap`、`storage_unavailable`、`privacy_blocked`、`repo_missing`。`draft` 模式下 `autoReady` 恒为 `false`。

### 6.2 `nudge(name, mode)`

- **参数**：`name: string`；`mode: 'draft' | 'auto'`（其它值按 `'draft'`）。
- **语义**：取报告（允许缓存）。若 `report.eligible!==true` 立即返回 `blocked`（带 `blockers`、`grade`、`reason:'not_eligible'`，不写历史）；仓库不可用 → `blocked`（`reason:'repo_missing'`，`blockers:['repo_missing']`）；issue 未通过隐私守卫 → `blocked`（`reason:'privacy_blocked'`，`blockers:['privacy_blocked']`）。
- **`mode:'draft'`**：构造 issue 与草稿 URL，写一条历史 `outcome:'drafted', mode:'draft', url:草稿链接`（**不写签名、不占额度**），返回：

  ```ts
  { ok:true, outcome:'drafted', url, draftUrl:url, draftUrlTruncated, number:null, message,
    repo, repoVia,
    issue:{ title, body }, mode:'draft',
    // 仅当去重窗口内已有记录时：
    duplicate?:true, existingUrl?:string|null, existingNumber?:number|null,
    existingOutcome?:string|null, allowedAt?:number, alreadyFiled?:true }
  ```
  草稿不受去重窗口阻止；`message` 会提示已有报告但草稿链接仍可用。`repo` / `repoVia` 与报告一致，供 UI 显示目标仓库；`draftUrlTruncated` 为 true 时链接正文按 6000 字符 URL 预算精简，完整 `issue.body` 仍返回。
- **`mode:'auto'`**：调用 `buildPreview(report,'auto')`：
  - `autoReady===true` → **不写历史、不发请求、不写签名**，返回 `{ ok:true, outcome:'preview_required', url:null, number:null, message:'Preview ready. Open Plugins → Compatibility to review and confirm; nothing has been filed yet.', preview }`。只有 `confirmNudge` 能提交。
  - `autoReady!==true` → 降级为草稿：写历史 `outcome:'drafted', mode:'draft'`（返回值 `mode:'auto'`），返回 `{ ok:true, outcome:'drafted', url, draftUrl:url, draftUrlTruncated, number:null, message, issue, repo, repoVia, mode:'auto', autoBlockers, ...去重字段（若有） }`；`message` 列出降级原因（如 `autoNudge` 关闭、`draftOnly`、无 Token、存储不可用、去重窗口、每日上限、证据阻断、隐私守卫）。
- **不会返回 `outcome:'filed'`**；`outcome:'duplicate'` 仅保留为历史/旧记录兼容值（当前去重以 `blocked`/`duplicate` 字段表达）。
- **失败**：`{ ok:false, error:string }`（未知插件、issue 构建异常等）。

### 6.3 `confirmNudge(name, mode, confirmationToken)`

- **参数**：三个单标识符形参：`name: string`、`mode`（必须 `'auto'`）、`confirmationToken: string`（来自 `previewNudge(name,'auto')`）。
- **一次性 token**：先校验 `mode==='auto'`（失败直接 `mode_not_auto`，**不消耗 token**），再清理过期/已用 token，同步读取并**立即从内存删除**该 token（在任何 `await` 之前），因此并发两次确认只有一次能继续；之后无论成功、失败、被阻断，token 都不再可用。新的预览生成新 token。
- **校验顺序**（失败返回 `{ok:true, outcome:'blocked', url:null, number:null, message, reason}`，不写历史、不发请求）：
  1. `mode!=='auto'` → `reason:'mode_not_auto'`（不消耗 token）；
  2. token 缺失、不存在、已清理/已用/已过期（prune 后）、`name` 不匹配或记录不符 → `reason:'preview_invalid'`，message `'Preview expired or stale; review the update request again.'`；`preview_expired` 仅保留为兼容词，正常流程不会返回；
  4. 标记 `used` 后继续：`autoNudge!==true || draftOnly!==false` → `reason:'settings_changed'`；
  5. Token 未配置 → `reason:'token_missing'`；
  6. 本地存储不健康（非 disk/healthy/writable）→ `reason:'storage_unavailable'`（内存模式 fail-closed）；
  7. 重新读取报告（`inspectOne`，允许缓存身份校验）：不存在 → `reason:'report_missing'`；`report.eligible!==true` → `reason:'not_eligible'`（带 `blockers`）；仓库缺失或与记录不一致统一 → `reason:'repo_changed'`；
  8. 仓库不可用或与 token 记录不一致 → `reason:'repo_missing'` / `repo_changed`；
  9. `report.signature !== record.signature` → `reason:'signature_changed'`；
  10. 重新 `buildIssue` 失败 → `reason:'build_failed'`；标题/正文摘要与 token 记录不一致 → `reason:'content_changed'`（message 为 stale 提示）；隐私守卫命中 → `reason:'privacy_blocked'`；
  11. 去重窗口（同时检查 v2 与 v1 key，按当前 `renudgeAfterDays` 重新计算）仍开着 → `reason:'dedupe_open'`，附 `duplicate:true, existingUrl, existingNumber, existingOutcome, allowedAt, alreadyFiled?`；
  12. 当日额度（`filed`+`uncertain`，按当前 `maxIssuesPerDay`）已满 → `reason:'daily_cap'`，附 `daily:{count,cap,allowed:false}`；
  13. 同一 `owner/repo|package` 已有自动提交在途 → `reason:'in_progress'`；
  14. 获得单飞锁后**在锁内复检**去重窗口、每日额度、存储健康；读取 Token；再次确认设置未变；任一项变化按对应 reason 阻断。
- **POST 结果**：
  - `fileIssue` 成功（201）→ 记录历史 `mode:'auto', outcome:'filed', url, number, legacySignature, message`（写 v2+v1 签名，计入当日额度），返回 `{ ok:true, outcome:'filed', url, number, message, issue:{title,body}, mode:'auto' }`。`url` 缺失但有 `number` 时补为 `https://github.com/<owner>/<repo>/issues/<number>`。
  - 确定性失败（`unauthorized/forbidden/not-found/gone/invalid/rate-limited/unsafe` 及任何非 `timeout/error` 的失败）→ 记录历史 `mode:'auto', outcome:'failed', url:null, number:null, legacySignature, message:baseMessage, uncertain:false`（**不写签名、不占额度**）。返回 `{ ok:true, outcome:'failed', url:draftUrl, draftUrl, number:null, message, issue, draftFallback:true, mode:'auto', failure:{ outcome:'failed', status, uncertain:false, filingOutcome } }`。`message` = 失败原因 + `' A draft link was prepared instead.'`。
  - 不确定结果（`fileIssue` 的 `timeout` / `error`，或未知 outcome 且 `status===0||>=500`）→ 记录历史 `mode:'auto', outcome:'uncertain', url:null, number:null, legacySignature, message:baseMessage, uncertain:true`（**写 v2+v1 签名、占额度、绝不自动重试**）。返回 `{ ok:true, outcome:'uncertain', url:draftUrl, draftUrl, number:null, message, issue, draftFallback:true, mode:'auto', failure:{ outcome:'uncertain', status, uncertain:true, filingOutcome } }`；`message` 含 `'The request may have reached GitHub; check the repository before retrying. A draft link was prepared instead.'`。
- **异常**：`{ ok:false, error:string }`（token 已被消耗）。

### 6.4 结果与账本汇总

| 步骤 / 结果 | 历史 `outcome` | `mode` | 写签名（v2+v1） | 占当日额度 | 网络 POST |
| --- | --- | --- | --- | --- | --- |
| `previewNudge`（任意 mode） | 不写 | — | 否 | 否 | 否 |
| `nudge(draft)` / `nudge(auto)` 未就绪 → 草稿 | `drafted` | `'draft'` | 否 | 否 | 否 |
| `nudge(auto)` 就绪 | 不写（返回 `preview_required`） | — | 否 | 否 | 否 |
| `nudge(...)` blocked | 不写 | — | 否 | 否 | 否 |
| `confirmNudge` blocked | 不写 | — | 否 | 否 | 否 |
| `confirmNudge` → 201 | `filed` | `'auto'` | 是（使用 `signature` 与 `legacySignature` 两把 key） | 是 | 1 次 |
| `confirmNudge` → 确定性失败 | `failed` | `'auto'` | 否 | 否 | 1 次 |
| `confirmNudge` → 网络/超时/5xx | `uncertain` | `'auto'` | 是（两把 key） | 是 | 1 次（结果未知，不重试） |

`store.countIssuesToday(at, cap)` 读取独立持久化台账 `state.daily[YYYY-MM-DD]`（本地日历日），只累计 `outcome ∈ {filed, uncertain}`；该台账不随 100 条展示历史截断，因此生成再多草稿也不会重置每日额度；`cap` 默认 3。`store.dedupeFor(repo, pkg, signature, days, at)` 命中 signature 记录则 `duplicate = at < at_of_record + days*86400000`，并返回 `{key,lastNudgedAt,allowedAt,duplicate,url,number,outcome}`。

## 7. 分级、准入、根因与 eligibility

### 7.1 准入（DSH 0.3.0-rc.4）

1. `engines` 存在时必须是非 null 非数组对象；`engines.dsh` 存在时必须是字符串，否则**畸形清单**（DSH 拒绝；本插件产生 `manifest.malformed` fail）。
2. `engines.dsh` 存在时**只有它**决定准入：`range.trim()!=='' && semver.satisfies(runtime, range, { includePrerelease:true })`；空/非法/`workspace:` 范围不兼容。`peerDependencies` 不参与准入，也不得使 Factor A/B 变 warn/fail。
3. 无 `engines.dsh` 时看 `peerDependencies`：存在时必须是非 null 非数组对象，所有 range 必须是字符串（否则畸形）；只取 `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*`；`workspace:^`、`workspace:~`、`workspace:*` 以当前 runtime 替代（满足）；其他 `workspace:` 按普通 semver（不满足）；非 DSH peers 忽略。都未声明 = 无约束。
4. 预发布版本参与匹配（`includePrerelease:true`）。
5. **豁免**：`compatibility.json` 的精确 `name@version → runtime[]`；`pluginManager.listVersionExemptions()` 提供。被豁免者 DSH 承认 → `Report.exempted:true` 风险提示，且 `exempted` 成为 eligibility blocker（不得自动催更）。
6. 打包/平台：`dsh.bundle.patch` 接受非空字符串或非空字符串数组（每项必须存在且不能越出包目录）；`dsh.bundle.platforms` 声明了但不含当前 Host → 平台/打包域问题，不是版本准入 fail，也不可催更。

实现：`lib/host/admission.js`（`declaredRequirements`、`unmetRequirements`、`evaluateAdmission`、`isExempted`）＋ `lib/host/semver.js`（封装 vendored node-semver **7.8.6**，即 DSH 0.3.0-rc.4 实际解析的副本；`VENDOR.md`）。

### 7.2 分级与 issue categories（`computeGrade`，schema 3）

先看运行时：`runtimeVersion` 无法确定（空/非法）→ `unknown`，`verdictReason:'runtime-unknown'`，与两侧状态无关。

`issueCategories[]` 由具体 fail findings 归入四类：

| 类别 | 确认证据 | confidence | draftEligible | autoEligible |
| --- | --- | --- | --- | --- |
| `admission-incompatible` | A `version-admission` fail 和/或 DSH `bundle.error.incompatible-version` | `policy-confirmed`（有 DSH 拒绝）否则 `static` | true | 仅 `policy-confirmed` |
| `runtime-failure` | Loader `fiberPhase:'failed'`，或非平台类 plugin-manager `bundle.error`（即使 A pass） | `runtime-observed` / `policy-confirmed` | true | true |
| `packaging-defect` | manifest bundle/client/platform/patch 等确定规则 fail，或 `unsupported-platform` | `static`（有 DSH error 时 policy-confirmed） | true | 仅 policy-confirmed |
| `api-defect` | 必需静态 `inject` 服务缺失，或声明的 `dsh.client.external` 缺失 | `static` | true | false |

- 存在任意 confirmed category（`draftEligible:true`）→ `grade:'red'`；否则有未被归类的 fail/warn → `yellow`；未知覆盖 → `unknown`；两侧 pass → `green`。`warn` 永不产生 red，`unknown` 永不变 green。
- `issueCategories` 先按 `autoEligible` 再按固定类别顺序排序；`issueCategory` 是首个（主类别）；`autoEligible = eligible && some(category.autoEligible)`。`verdictReason`：唯一类别时取该 id，多类为 `multiple-issues`，无类别时是 `runtime-unknown | clear | warnings | unobserved | incomplete-coverage | unclassified-failure` 之一。
- `corroborated` 只是“同一 cause key 在 A/B 两侧都有 fail”的诊断标志，**不是** eligibility gate。版本准入的 A 与 B 是同一 manifest/runtime 规则的两次实现（same-source policy confirmation），不是独立运行期崩溃证据。

### 7.3 侧状态

- **Factor A**：在 `admissionInput:true` 的 findings 中，有 `fail` → fail；否则有 `warn` → warn；否则若 `coverage.complete===false` 且 A 侧存在未完成/不可用探测 → `unknown`；否则 pass。非准入 findings（`admissionInput:false`，含 peer 观察、advisory、info）不参与。
- **Factor B**：在**观测**证据中，有 `observed:true` 的 fail → fail；否则有观察到的 warn（豁免、disabled、unaddressable、只读限制等）→ warn；否则若 `unobserved`（disabled 且无当前 `bundle.error`、`bundle.enabled===false`、`availability==='missing'`、pluginManager 不可用、没有匹配且已结算的 Loader row、未观测）或预算耗尽 → `unknown`；否则 pass。`bundle.error`（含 `incompatible-version`）只在真实存在时生成观测证据；**即使 `enabled===false`，当前 `bundle.error` 仍计入**（DSH 在 `listBundles` 时对每个已安装 bundle 计算准入并返回该错误；禁用 bundle 的陈旧 failed row 仍忽略）。
- 必需探测未完成且无 fail/warn → `unknown`。有 confirmed category 的 report 是 `red`，不因其他无关层未探测被否决（`coverage.sufficient:true`）；`coverage.complete=false` 只在无 confirmed category 时附加 `evidence_incomplete` blocker。`coverage.complete` 仍记录所有层是否执行，用于诊断。

### 7.4 根因聚合与关联

- 每个 finding 携带 `causeId`/`causeKey`；`causes[]` 按 key 聚合：`sideA`、`sideB`、`corroborated`、`findingCodes`、`evidence[]`。
- 关联规则（`inspect.js`）：
  - B 侧 `bundle.error` 且 `code:'incompatible-version'`：对 `incompatible[]` 中每个 requirement 连接到 A 的 `engines.dsh:<range>` 或 `peer:<name>:<range>` cause；`incompatible[]` 为空时连接当前 unmet 计算出的 cause。
  - B 侧 row failed：始终是独立的 `activation:row:<rowId>` cause，不启发式连接 A 的 `runtime-api` cause；只有显式匹配的诊断才能关联。
  - 其他 bundle error：`unsupported-platform` 映射到 `packaging:bundle-platform`；其余保持独立的 `activation:bundle:<code>` cause，不猜测关联。
  - 同 key 同时有 A fail 与 B observed fail → `corroborated:true`，B evidence 追加到 A cause。
- `causes[]` 中 `warn` cause 不参与签名（存在 fail cause 时）且不构成催更证据。

### 7.5 eligibility 与 blockers

```text
eligible = grade === 'red'                 // 至少一个 confirmed issue category
        && repoValid
        && !runtimeOverrideActive
        && !exempted
autoEligible = eligible && issueCategories.some(c => c.autoEligible)
```

`blockers: string[]` 列出**全部**未满足条件，顺序同 `contract.BLOCKERS`：

| 码 | 触发条件 |
| --- | --- |
| `not_red` | `grade !== 'red'` |
| `repo_missing` | 没有可用 GitHub `owner/repo`（`repoValid` 不成立） |
| `evidence_incomplete` | 无 confirmed category 且 `coverage.complete === false`（confirmed category 的 fail finding 本身即正证据，不用无关层否决） |
| `runtime_override` | `runtimeOverrideActive === true`（`runtimeSource==='config'`，手工版本覆盖生效） |
| `exempted` | 当前 `name@version` 通过 `compatibility.json` 豁免被 DSH 承认 |
| `unobserved_runtime` | Factor B 未观测（`unknown`：disabled 且无当前 bundle error、无匹配已结算 Loader row、missing、pluginManager 不可用等） |

- `Report.eligible`、`autoEligible`、`issueCategory` 与 `Report.blockers`（以及 `verdict.*`）是唯一权威；UI/Service/Agent 工具不得各自另外推断“可催更”。
- 非 eligible 的 red 仍显示红色，但不可催更，UI 必须用可见文字展示本地化的 blocker 原因。
- **自动提交额外门槛**（不属于 `Report.eligible`，在 `preview.autoReady/autoBlockers` 与 `confirmNudge` 中体现）：报告在当前时刻仍 `autoEligible===true`、`autoNudge===true && draftOnly===false`、目标已配置 Token、`dedupe.duplicate!==true`、`daily.allowed===true`、存储为健康可写的磁盘模式、隐私检查通过、没有同目标在途提交。静态类别 eligible 但 autoEligible=false 时 `autoBlockers` 含 `category_draft_only`，只可人工草稿。

## 8. 签名、状态机与阻断/结果码

### 8.1 签名 v2

```
input = { package, version, runtimeLine, causes: sorted(unique causeKey_of_fail_causes) }
canonical = canonicalJson({ schema: 2, package, version, runtimeLine, causes })
signature  = 'v2:' + sha256(canonical)
```

- `runtimeLine` = `major.minor.0`：`0.3.0-rc.4`、`0.3.0`、`0.3.7` → `0.3.0`；无法解析 → `''`。
- `causes`：取 `severity==='fail'` 的 cause 的规范化 key（trim/折叠空白），排序去重；若无 fail cause 则退化为 warn cause 的 key；若仍无则退化为 findings（`causeKey/causeId/code + expected/actual`）的键。**不包含** warnings/info（当有 fail 时）、派生 finding code、证据顺序、精确补丁号或临时文案。
- 唯一实现：`lib/host/signature.js` 的 `signatureOf` / `dedupeSignature` / `signatureKeys` / `runtimeLine`；`inspectBundleSync`、导出的 `dedupeSignature(report)`、`store.js` 与 `service.js` 都走它，不另写算法。
- 稳定性要求（测试断言）：同一 fail 根因下追加 warn/info/派生 finding 不改签名；`0.3.0-rc.4 → 0.3.0 → 0.3.1` 不改签名；插件版本、根因 key 或声明范围改变才改签名。

### 8.2 legacy v1

- `legacySignatureOf(report)` 保持旧算法逐字节不变：`sha256("${pkg}@${version}|${runtimeVersion}|${sorted unique fail/warn codes joined by ','}|${sha256(sorted missingSymbols joined by ',').slice(0,16)}")`（64 位 hex）。
- `Report.legacySignature` 保留 v1 值（无法计算时为 `null`/`''`）。
- 去重查询同时检查 v2 与 legacy v1（`dedupeStateFor`）：任一命中窗口即 `duplicate:true`，并返回较优记录（优先窗口内、带 issue url/number 的、最新的）。
- 成功/不确定提交：store 写入 v2 key 与 v1 key（`recordNudge` 使用 `signature` 与 `legacySignature`）；旧 `signatures` 记录**永不删除**、不迁移丢失。
- 升级后不会因签名变化而重复提交；旧的 v1 窗口继续阻挡。

### 8.3 阻断与失败码

**Eligibility blockers**（`Report.blockers` / `NudgePreview.blockers`）：`not_red`、`repo_missing`、`evidence_incomplete`、`runtime_override`、`exempted`、`unobserved_runtime`（预览时可能额外出现 `privacy_blocked`）。

**Auto blockers**（`NudgePreview.autoBlockers` / `SettingsView.autoBlockers`）：上述 eligibility blockers（预览转存）＋ `auto_disabled`、`draft_only`、`token_missing`、`dedupe_open`、`daily_cap`、`storage_unavailable`、`repo_missing`、`privacy_blocked`、`category_draft_only`（eligible 但 `autoEligible:false` 的静态类别）。`SettingsView.autoBlockers` 只含设置/凭据/存储四项：`auto_disabled`、`draft_only`、`token_missing`、`storage_unavailable`。

**`nudge`/`confirmNudge` blocked 的 `reason`**：`not_eligible`、`repo_missing`、`privacy_blocked`（nudge）；`mode_not_auto`、`preview_invalid`（token 缺失/已用/过期/不匹配统一用它；`preview_expired` 仅为兼容保留词，正常流程不可达）、`settings_changed`、`token_missing`、`storage_unavailable`、`report_missing`、`not_eligible`、`category_draft_only`（确认时报告只剩静态类别）、`repo_changed`、`signature_changed`、`build_failed`、`content_changed`、`privacy_blocked`、`dedupe_open`、`daily_cap`、`in_progress`（confirm）。

**`confirmNudge` outcome**：`blocked`（上述原因，无 POST）、`filed`（201）、`failed`（确定性失败）、`uncertain`（网络/超时/5xx，结果未知）。`nudge` outcome：`blocked`、`drafted`、`preview_required`。`duplicate` 为历史/旧兼容 outcome；当前服务以 `blocked`/草稿响应中的 `duplicate` 字段表达去重命中。

### 8.4 草稿/提交/uncertain 状态机

```text
（无记录）
  ├─ previewNudge ─────────────────────────────► 无变化（mode=auto 且就绪时发出内存 token，10min）
  ├─ nudge(draft) ─────────────────────────────► nudges += drafted（不占签名/额度）
  ├─ nudge(auto) 未就绪 ───────────────────────► nudges += drafted（mode=draft；不占签名/额度）
  ├─ nudge(auto) 就绪 ─────────────────────────► 无变化，返回 preview_required + preview(token)
  └─ confirmNudge(name,'auto',token)
       ├─ token 无效/过期/名称或内容/设置/仓库/签名/资格/存储不通过 ─► blocked（无记录、无 POST）
       ├─ 去重窗口开着 ──► blocked reason=dedupe_open（附 existingUrl/Number/allowedAt；无 POST）
       ├─ 每日额度已满 ─► blocked reason=daily_cap（无 POST）
       ├─ 另一提交在途 ─► blocked reason=in_progress（无 POST）
       ├─ POST 201 ─────► nudges += filed；signatures += v2 key + v1 key；占额度；返回 url/number
       ├─ 确定性失败 ───► nudges += failed（url=null；不占签名/额度）；返回草稿退路 url/issue
       └─ 网络/超时/5xx ► nudges += uncertain（uncertain:true；写 v2+v1 签名；占额度；不重试）；
                          返回草稿退路 + failure.uncertain=true
```

`uncertain` 不会被任何后台任务重试；用户需到 GitHub 仓库确认后再决定是否重新操作（重新操作需要新的 preview/确认，受去重窗口阻挡）。

## 9. 缓存、并发与失效

### 9.1 报告缓存与 generation

- TTL：`REPORT_TTL_MS = 5 * 60 * 1000`（`lib/contract.js`）。
- 身份（`reportCacheIdentity`，`JSON.stringify` 后的字符串）：`name`、`version`、`runtimeVersion`、`runtimeSource`、`runtimeOverride`、`repoOverrides`（按键排序的 `[key,value]` 列表）、`checkTimeoutMs`、`compositionRevision`、`source`、`enabled`、`availability`。`store.cachedReport(name, ttl, identity)` 仅在 身份字符串完全相等时命中。
- 写回：`inspectOne` 非强制调用共享 in-flight；`freshInspectBundle` 仅在 `generation === _seq` 且完成时身份仍匹配、服务未 dispose 时写缓存；否则直接返回报告不写缓存。
- `invalidateAll()`（`plugin-manager/changed` 与 `saveSettings` 成功后）：`compositionRevision++`、`_seq++`、清内存缓存与 in-flight、清 preview token、`store.clearReports()`；**不动** `nudges`/`signatures`。在途旧 generation 的结果不会写回。
- 运行时解析记忆键：`runtimeVersionOverride`、`profileDir`、`DSH_INSTALL_DIR`、`DSH_VERSION`、`DSH_DESKTOP_VERSION`、`DSH_PROFILE`、`process.resourcesPath`；任一变化即重新探测。`saveSettings` 成功后无条件丢弃 runtime 记忆；若 `runtimeVersionOverride` 改变会再递增 `_seq`。

### 9.2 提交并发

- service 内 `_locks: Map<lockKey,{at}>`，`lockKey = "<owner>/<repo>|<package>"`；同一目标的第二个 `confirmNudge` 在锁外检查/锁内复检后得到 `blocked reason:'in_progress'`，不会排队二次 POST；`finally` 释放锁。
- 每日额度/去重窗口在锁内重新读取；存储不健康时 fail-closed（`storage_unavailable`）。
- 跨进程状态文件没有文件锁（见 HANDOFF 已知风险）；单 Host 进程内的单飞与原子写是保证范围。

## 10. 与 v1 的兼容及语义变化

### 10.1 保留的 v1 字段（只增不减）

- **Report v1**：`name`、`version`、`title`、`repo`、`runtimeVersion`、`runtimeSource`、`checkedAt`、`grade`、`eligible`、`factorA/factorB: {status, reasons}`、`layers: [{id,label,status,findings}]`、`findings: [{code,severity,message,expected?,actual?,hint?}]`、`activation: {rows,error}`、`dedupe: {key,lastNudgedAt,allowedAt,duplicate}`。v2 全部保留并追加 §3.1 的字段。
- **SideVerdict v1**：旧 `status` 的 `pass|warn|fail` 仍是子集，新增 `unknown`。旧客户端遇到 `unknown` 应按“无法判定/不可催更”处理；旧 `eligible` 仍是 `boolean`（但更严格，见下）。
- **BundleSummary v1**：`name/version/title/description/official/enabled/availability/repo/grade/lastCheckedAt/stale/counts:{fail,warn}/eligible/nudge:{state,url,at}` 全部保留；`counts` 追加 `info`、`rootCauses`；`nudge.state` 增加 `failed`、`uncertain`。v2 追加 `verdictReason`、`blockers`、`factorA/factorB`、`primaryReason`、`repoVia`、`checkedAt`、`signature`、`nudge.number`、`nudge.allowedAt`。
- **SettingsView v1**：`autoNudge/draftOnly/renudgeAfterDays/maxIssuesPerDay/runtimeVersionOverride/tokenRef/tokenConfigured/repoOverrides` 保留；追加 §3.5 的字段。
- **NudgeRecord v1**：`at/package/version/runtimeVersion/repo/signature/mode/outcome/url/number` 保留；`outcome` 允许新增 `failed`、`uncertain`；追加 `legacySignature`、`uncertain`、`message?`。
- **nudge v1**：`{ok, outcome, url, number, message}` 保留；`draft` 还包含 `issue`、`draftUrl`、`mode` 与可选去重字段（旧客户端可忽略）。
- **history v1**：`{entries}` 形状不变。
- **Agent 工具**：参数保持 `{ action: 'status'|'check'|'nudge', name?: string, mode?: 'draft'|'auto' }`。

### 10.2 语义变化（旧客户端必须知道）

1. **`nudge(name,'auto')` 永不直接提交**：就绪时返回 `outcome:'preview_required'`（`url:null, number:null`，带 `preview`），必须由 UI 用 `previewNudge` 的 `confirmationToken` 调 `confirmNudge(name,'auto',confirmationToken)`；未就绪时返回 `drafted`（不再“静默提交”，也不再直接 `filed`）。只有 `confirmNudge` 可能返回 `filed`/`failed`/`uncertain`。
2. **Agent 工具永不自动提交**：`action:'nudge'` 的 `mode:'auto'` 最多返回 `preview_required` 的预览提示或草稿；绝不返回 `filed`。仅 UI 的人工确认可触发 POST。
3. **`eligible` 更严格**：旧值是 `grade==='red' && repo!==null`；现在还要求 `coverage.complete`、无 `runtimeOverride`、未 `exempted`、至少一个 `corroborated` cause 且 repo 合法。非 eligible 的 red 仍为红色但有 `blockers`。不要用旧公式自行推断。
4. **Factor B 只认观测**：旧版由清单复算生成 `dsh.denied` 的路径已移除。仅清单不匹配而运行时未观测到拒绝时，旧版可能是 red，本版为 yellow 或 unknown（A fail + B unknown → yellow；A unknown + B pass → unknown）。
5. **`unknown` 状态**：`SideStatus` 与 `grade` 均可能出现 `unknown`。`factorA/factorB.status` 不再只是 `pass|warn|fail`。
6. **草稿不占窗/额度**：`drafted` 不再写签名、不占每日额度，也不会阻止之后的 `confirmNudge`；`nudge(draft)` 可重复调用并返回 `duplicate` 字段与已有链接。只有 `filed` 与 `uncertain` 占。
7. **`uncertain` 新结果**：网络错误/超时/5xx 后结果为未知，已占窗/额度、不自动重试；返回草稿退路链接与 `failure.uncertain:true`。
8. **`overview()` 新字段与错误处理**：新增 `summary`、`truncated`、`warnings`、`storage`、`compositionRevision`；致命错误在 `error`；`warnings` 降级码不等于空列表；`bundles[].stale` 按真实报告时间/TTL 计算。
9. **`inspect(name)` 与 `recheck(name)` 分工**：`inspect` 仍走 TTL 缓存；“重新检测”必须用 `recheck`。
10. **缓存身份与失效**：不再只按包名缓存 5 分钟；配置与组合 revision 变化会失效；`plugin-manager/changed` 后的旧在途结果不写回。
11. **`saveSettings`**：校验 all-or-nothing，失败返回 `{ok:false,error,fieldErrors}` 且不部分保存；合法但无任何可写字段时报错；成功返回最新 `SettingsView`。`runtimeVersionOverride` 必须为空或严格 SemVer；`repoOverrides` 每项必须是合法 GitHub owner/repo 或 github.com URL（规范化为 owner/repo）；`tokenRef` 必须是合法环境变量名。
12. **`setToken`**：非空 token 必须是长度 ≤4096 的可打印 ASCII 非空白串；空串清除；`tokenConfigured` 由 `credentials.describe()` 推导；新增 `tokenWritable/tokenSource/tokenMasked` 只读状态。
13. **`history()` 记录**：新增 `failed`/`uncertain` 结果、`legacySignature`、`uncertain`、可选 `message`；历史中旧记录保留。
14. **签名 v2**：`Report.signature` 现在形如 `v2:<64 hex>`；v1 值在 `Report.legacySignature`；去重同时检查两者。
15. **`repoVia` 来源**：`override | manifest | source`，`repo` 解析兼容 `repository`（对象/字符串）、`bugs.url`、`homepage`、安装 source（git spec）与 `repoOverrides`。

### 10.3 版本协商

Host 与 Client 同包发布（0.3.0）；`Report.schemaVersion===3` 表示 schema-3 类别资格模型（v2 报告缓存会被拒绝并按 schemaVersion 丢弃）。旧 Host（无 `recheck`/`previewNudge`/`confirmNudge`）时新 UI 不应假定自动提交可用；旧 Client 调新 Host 时 `nudge(auto)` 会得到 `preview_required`/`drafted` 而不会误提交（预期收紧）。

## 11. Agent 工具契约

- 工具名 `junpengjia`；参数 `{ action, name?, mode? }`；`action ∈ status|check|nudge`；`name` 用于 check/nudge；`mode ∈ draft|auto`（nudge 用，默认 draft）。`timeoutMs: 60_000`，`isConcurrencySafe: () => true`。
- `status` → 文本列表：运行时版本/来源/profile、每个第三方 bundle 的 grade、eligibility 与 blocker 摘要；有 `overview.error`/`warnings` 时如实显示，不伪装空列表。
- `check`（需 `name`）→ 文本：标题行（`name@version — GRADE (verdictReason)`）、runtime、repo（via）、Factor A/B 状态与原因、`Blockers: …`（或 `Blockers: none` 当 eligible）、`Root causes (N)`（每条含 severity/key/domain/sides/corroborated/title、codes、最多 4 条 evidence）、`Findings (N)`（非 info，最多 40 条）、以及 `Eligible for an update request.` 或 `Not eligible for an update request.`。动态文本全部经 `redact.scrubText`。
- `nudge`（需 `name`）：
  - 调 `service.nudge(name, mode)`（**永不调用 `confirmNudge`**）。`outcome:'preview_required'` → 输出 `PREVIEW ONLY — open Plugins → Compatibility to review and confirm. Nothing has been filed.` + 预览文本（目标/正文摘要等）；`outcome:'drafted'` → `DRAFTED: …` + URL + 标题/正文；`outcome:'blocked'` → `BLOCKED: …` + blockers；其它（理论上不会出现 `filed`/`failed`/`uncertain`）按兜底文本输出。绝不返回 `filed`。
  - `mode:'auto'` 即使自动提交就绪也只给出预览提示，不提交。
- 实现：`lib/index.js` 的 `runToolAction(args, serviceOverride)`（可单测）与 `lib/host/render.js` 的 `renderReport` / `renderStatus` / `renderPreview`。Service 由 `apply` 直接挂载，工具与面板共享同一实例（`currentService()`）。

## 12. 存储（`state.json` schema 2）与迁移

```json
{
  "schema": 2,
  "nudges": [],
  "signatures": { "<repo>|<package>|<signature>": { "at": 0, "count": 1, "url": null, "number": null, "outcome": "filed" } },
  "reports": { "<package>": { "at": 0, "report": {}, "identity": "sha256:<hex>" } },
  "daily": { "2026-12-16": 2 }
}
```

- 位置：`<profileDir>/.junpeng-jia/state.json`（`STATE_DIRNAME='.junpeng-jia'`、`STATE_FILENAME='state.json'`）。`profileDir` 来自 `profileDirFromContext(ctx)`（优先 `profileContext.dir`）。
- 上限：`nudges` 100；`signatures` 500；`reports` 200（按 `at` 保留最新）；单条历史 `message` ≤500。`daily` 永久保留按日计数（极小，每年最多 366 项），不随 `nudges` 截断。
- 迁移：schema 1（或无 schema）的 `nudges`、`signatures` 清洗后保留；`reports` 只在 `raw.schema===2` 时保留，其它一律丢弃（旧报告形状不能进入 v2 UI）。未知字段丢弃；自由文本过 `scrubText`；`cacheReport` 写前 `scrubDeep`（含 UUID、URL userinfo 等）。
- 写：先写 `state.json.tmp-<pid>-<ts>` 再 `rename`；失败保留内存态并置 `writeError`（`write-failed`/`rename-failed`/`state-dir-unavailable`），状态通过 `store.status()` 与 `Overview.storage` / `SettingsView.storage` 暴露。损坏 JSON（或根不是对象）→ 移到 `state.json.corrupt-<ts>` 后以空状态重建（`corrupt-state-recovered`）；备份失败 `corrupt-backup-failed`。日志错误信息也过 `scrubDiagnostic`，不写绝对路径。
- `signatures` 写入条件：`outcome ∈ {filed, uncertain}` 或记录显式 `occupyDedupe:true`，且 `repo` 非空并至少有一个 `signature`/`legacySignature`；`filed/uncertain` 且有 `legacySignature` 时同时写 v2 与 v1 key（若相同只写一次）。`drafted/failed/blocked/duplicate` 不写签名。
- `countIssuesToday`：读取 `daily[dayKey(at)]`（本地日历日 `YYYY-MM-DD`）；`recordNudge` 在 `filed`/`uncertain` 时递增该日台账；旧 schema-2 文件缺少 `daily` 时从 `nudges` 回填。`forgetSignature(repo,pkg,sig)` 仅供显式操作/测试，不暴露为 Remote 方法。
- **`reports[].identity`**：只持久化规范化 identity 的 SHA-256 摘要（`sha256:<64 hex>`）；`BundleInfo.source` 在 service 的缓存 identity 中先做摘要，避免本地安装绝对路径进入状态文件。`cachedReport(name, ttl, identity)` 对传入 identity 计算同一摘要后比对。
- **存储健康**：`storage = { mode:'disk'|'memory', writable, healthy, persistent, degradedReason? }`（service 把 `store.status()` 的 `mode:'disk'|'memory'`、`writable`、`healthy` 规范化为该形状）。`profileDir` 为空 → `mode:'memory'`、`writable:false`、`healthy:false`、`degradedReason:'memory-only'`；此时自动提交被禁（`storage_unavailable`），草稿仍可用。

## 13. 设置校验与凭据（`settings.js`）

- `WRITABLE_FIELDS = ['autoNudge','draftOnly','renudgeAfterDays','maxIssuesPerDay','runtimeVersionOverride','tokenRef','repoOverrides']`；`checkTimeoutMs`、`maxBundles` 只读（只通过 `cordis.patch.yml` + 重载修改）。
- 校验（`validatePatch`）：补丁必须是普通对象；只处理出现在补丁中的可写字段；未知字段忽略；没有任何可写字段 → `{ok:false,error:'No writable field was supplied.',fieldErrors:{}}`；任一提供的字段非法 → 整体拒绝，`fieldErrors[field]` 为可读消息。全部合法 → `{ok:true,clean,fieldErrors:{}}`。
  - `autoNudge`/`draftOnly`：boolean；
  - `renudgeAfterDays`：1–3650 的整数；`maxIssuesPerDay`：1–100 的整数；
  - `runtimeVersionOverride`：`''`（允许首尾空白后 trim 为 ''）或严格 SemVer（如 `0.3.0-rc.4`）；
  - `tokenRef`：POSIX 环境变量名 —— 以字母或下划线开头，之后仅字母、数字、下划线（实现：`lib/host/settings.js` 的 `TOKEN_REF_PATTERN`；trim 后校验）；
  - `repoOverrides`：普通对象；键为合法包名（`name` 或 `@scope/name`，≤214 字符，拒绝 `__proto__`/`constructor`/`prototype`）；值为可解析的 GitHub `owner/repo` 或 github.com URL，规范化为 `owner/repo`。
- `validateToken(token)`：必须是字符串；`''` 合法（清除）；否则长度 ≤4096 且匹配 `/^[\x21-\x7E]+$/`（可打印 ASCII、无空白/换行）。
- 凭据：`loadCredentialsApi()` 惰性 `import('@deepseek-ai/dsh-credentials')` 的 `credentialRef`，不可解析时回退恒等函数；`tokenStatus()` 优先 `credentials.describe(ref)` → `{configured, writable, source, masked}`，其次 `credentials.resolve(ref)` 仅推断 configured。`readToken()` 仅在一次提交尝试中使用，不记录、不返回。`tokenRef` 修改后旧 Token 留在旧引用下，需重新保存（UI 应提示）。

## 14. 错误前缀与未知值

- 未知 `grade`、`status`、`outcome`、`reason`、blocker 的取值：Client 应显示“未知/无法判定/未知结果”兜底，不得默认当作绿色或成功；`reason` 未识别时展示 `message`。
- `error` 字符串均为已脱敏文本（服务层对 `error.message` 过 `scrubText`，报告中的 `error` 截断 ≤300 字符）；不可把 `error` 原文当成已本地化文案，UI 应尽量映射已知码并提供兜底。
- 任何布尔/计数缺失时按保守值处理：`eligible` 缺失 → `false`；`bucket` 缺失 → 不显示为兼容；`tokenConfigured` 缺失 → `false`；Storage 缺失 → 视为不可自动提交。

## 15. 验证与文档索引

- 静态门禁与验收：`scripts/verify.mjs`、[`VERIFY.md`](VERIFY.md)；交接状态与实测快照：[`HANDOFF.md`](HANDOFF.md)；设计说明：[`BLUEPRINT.md`](BLUEPRINT.md)。
- 当前实测数字/真实环境结论以 `VERIFY.md` / `HANDOFF.md` 的记录为准；本文只定义契约，不表示某次验证已通过。
