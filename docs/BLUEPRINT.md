# Junpeng Jia — 设计蓝图与实现说明（v0.3.0）

> **版本**：仓库 `dsh-junpeng-jia` v0.3.0（2026-12-23）· 目标运行时 **DSH 0.3.0-rc.4**（Desktop）。
> 项目代号沿用 **Junpeng Jia**（包名 `dsh-junpeng-jia`、行 id `junpengjia`）；界面文案保持正式，不出现人名卡片。
> 面向调用方的字段级契约见 [`API-CONTRACT.md`](API-CONTRACT.md)；验收清单与实测快照见 [`VERIFY.md`](VERIFY.md)、[`HANDOFF.md`](HANDOFF.md)。
> 本文描述 v0.3.0 的目标、依据、设计决策与维护方法；**未在真实环境完成验收的项目不作“已通过”假设**。

---

## 0. 定位：从“打一个分”到三件可信的事

v0.3.0 把产品定位升级为三件事：

1. **一个诚实的当前结论**：以实际运行的 DSH 版本为基准，说明检查覆盖了什么、哪些没有核验、为什么是这个等级。
2. **一条清晰的下一步**：可用就不打扰；需关注就给出原因与重查；不兼容且证据成立才提供“准备更新请求”。
3. **一个可控的对外动作**：先预览目标仓库与完整标题/正文，再由用户选择生成草稿或确认提交；任何对外发布都必须由用户明确确认。

信息层级固定为：

```text
等级/状态 → 一句话原因 → 影响范围与是否可行动（blockers）→ 判定链（Factor A/B + 证据 + 根因）→ 原始细节
```

视觉与交互优先级：结论与原因 > 主操作/下一步 > 范围与时间/完整性 > 技术细节。未检测时主操作是检测；yellow 时是查看原因/重查；red 且 eligible 时才是“准备更新请求”。

v0.1.0 的三个根本问题在本版必须保持修复（回归红线）：

- **双因素不独立**：旧版 Factor B 用同一份清单再算一次，把静态推断当作 DSH 的实际决定。
- **不诚实的绿/空/未知**：跳过的层算通过，`overview()` 的错误被当作空列表；`unknown` 与“尚未检测”混在一起。
- **草稿与提交混账**：生成草稿也写去重签名、占额度；`auto` 缺 Token 时按钮说“提交”却只打开草稿；Agent 工具可直接自动提交。

## 1. 目标与红线

| 红线 | v0.3.0 的落实 |
| --- | --- |
| **red 必须双侧 fail** | 保留 `red ⇔ Factor A fail && Factor B fail`。Factor B 只接受运行时观测（Plugin Manager `bundle.error` / `incompatible-version` / Loader row failed）。未观测到则 B 为 `unknown`，不制造 fail。 |
| **warn 不升级为 red，也不作为催更证据** | `warn` 不单独使对侧 fail；`eligible` 只见证真实 fail 且根因相互印证。`warn` 可影响等级（→ yellow），但不进入 fail cause。 |
| **`engines.dsh` 存在时忽略 peers** | 不只“不用于 admission”：peer 缺失/不匹配/其他 peer 冲突都标 `admissionInput:false`，不得让 A/B 变 warn/fail，也不得把整体拖成 yellow。 |
| **unknown 永远是“无法判定”** | 运行时版本未知 → `unknown`；必需探测未完成且无 fail/warn → `unknown`；`unknown` 不等于兼容，不显示绿色。 |
| **只读，不执行第三方代码** | 只读清单/入口文本/包内文件（限制在包目录内并限字节）、活 Host 服务表、Plugin Manager/Loader 事实。不调用第三方插件方法，不安装/更新/启用/禁用第三方插件，不打开浏览器。 |
| **隐私** | 默认草稿与预览不发起 Host 网络请求；不从状态/草稿推断“已提交”；issue 只由受控模板与已清洗字段生成；原始 Loader 诊断先脱敏再展示/存储；Token 只存在 DSH 凭据服务，不回显、不进日志/状态/URL/错误。 |
| **默认安全** | `autoNudge:false`、`draftOnly:true` 不变。自动提交需要：`autoNudge && !draftOnly`、Token、eligible 报告、预览确认 token、去重窗口与每日额度全部通过。无法持久化时自动提交 fail-closed，草稿仍可用。 |
| **草稿与提交分账** | 草稿/预览/复制/重开不写签名、不占每日额度；只有 `filed` 与 `uncertain` 占窗口与额度；确定性失败不占。 |
| **人工 auto 先预览，Agent 工具永不自动提交** | `nudge(mode:'auto')` 永不直接 POST：未就绪 → `drafted`；就绪 → `preview_required`。只有 UI 的显式确认流程调用 `confirmNudge`；Agent 工具的 `nudge` 只准备草稿/提示去 UI 确认。 |
| **兼容与传输约束** | 旧 7 个 Remote 方法签名与旧字段保留；新增 3 个方法；全部单标识符位置参数、纯 JSON、不跨边界抛异常。旧 `signatures` 记录永不删除。 |

明确**不做**的事：不自动安装或升级插件；不自动在后台打开 GitHub；不收集遥测/分析；不提供绕过确认或去重的快捷入口；不在运行时 `require` Harness 的 Client 包或读其他插件 DOM；不向 session 追加自定义事件类型。

## 2. DSH 0.3.0-rc.4 API 事实（维护基线）

以下是本版接线所依赖的 0.3.0-rc.4 事实。它们来自安装包源码/文档与运行期只读查询；**升级 DSH 时先复核这一节，并用真实加载验收**。

### 2.1 版本与准入

- 运行期版本来自 `Runtime.getVersion()`（`0.3.0-rc.4`）。本包声明 `engines.dsh: "^0.3.0-rc.4"`、`engines.node: "^24.22.3 || >=26.13.1"`。带预发布下界的范围才能接受 rc 版本；预发布参与匹配。
- 准入规则（`@deepseek-ai/dsh-app-boot` 的 `plugin-compatibility`）：
  1. `engines` 若存在必须是非 null 非数组对象；`engines.dsh` 若存在必须是字符串，否则为**畸形清单**，DSH 拒绝。
  2. `engines.dsh` 存在时**只有它**参与准入，`peerDependencies` 完全不参与（也不要因为 peer 不匹配让 A/B 变 warn/fail）。
  3. 匹配条件：`range.trim() !== '' && semver.satisfies(runtime, range, { includePrerelease: true })`；空、非法、`workspace:` 范围均不兼容。
  4. 无 `engines.dsh` 时看 `peerDependencies`：必须是非 null 非数组对象，所有 range 必须是字符串（任一不是 → 畸形）；只检查 `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*`；`workspace:^`、`workspace:~`、`workspace:*` 以当前 runtime 版本替换（满足）；其他 `workspace:` 按普通 semver（不满足）。非 DSH peers 不参与准入。
  5. 精确 `name@version → runtime[]` 豁免（`compatibility.json`，Host 读 `pluginManager.listVersionExemptions()`）：DSH 承认被豁免者；本插件把它标为 `exempted` 风险，阻止自动催更。
  6. `dsh.bundle.patch` 可以是单个文件串或**有序字符串数组**，每项必须是包内存在的文件；`dsh.bundle.platforms` 是 Host 平台列表，声明且不含当前平台是平台/打包问题，不是版本不兼容、也不可催更。
- 实现：`lib/host/semver.js` 是对 `lib/host/vendor/semver` 的薄封装；vendored 副本是 DSH 0.3.0-rc.4 紧邻 `dsh-app-boot` 实际解析的 **node-semver 7.8.6**（ISC；`dsh-app-boot` 依赖 `^7.8.5`，Electron 顶层另有一份 7.8.5 不是准入 oracle；见 `lib/host/vendor/semver/VENDOR.md`）。准入语义集中在 `lib/host/admission.js`（`declaredRequirements`、`unmetRequirements`、`isExempted`、`evaluateAdmission`）。不要在各处重新手写范围比较，也不要修改 vendored 文件。

### 2.2 Host 侧接线

- **服务与稳定 Remote marker**：`JunpengJiaService extends TypertRemoteService`，`super(ctx, 'junpengjia', { namespace: 'junpengjia' })`。不再使用 `registerRemoteMethods` 装饰器 hack；在 `JunpengJiaService.prototype` 上以稳定 marker 声明全部方法：

  ```js
  Object.defineProperty(JunpengJiaService.prototype, '@deepseek-ai/dsh-typert-protocol/remote-methods', {
    value: { version: 1, methods: [{ method: 'overview', invocation: { kind: 'direct' } }, /* …10 个方法同序 */] },
  })
  ```

  方法列表与 `lib/contract.js` 的 `REMOTE_METHODS`、Client 的 `TYPERT_REMOTE`、静态门禁四方同序一致。
- **Service 不依赖 `settings` 才可用**：`apply(ctx, config)` 直接 `ctx.plugin(Service, config)`；`settings`、`configEditor`、`credentials`、`pluginManager`、`clientModules` 都以 `ctx.get` 可选读取。这样 headless profile 也能使用 Host 工具；没有面板只是没有 UI。
- **可选服务**：`pluginManager`（bundles/rows/exemptions）、`clientModules`（`graph().entries[].id`）、`credentials`、`settings`、`configEditor`、`profileContext`。
- **配置保存**：优先 `ctx.get('configEditor').edit(entry, current => ({ ...current, ...clean }))`，`entry` 先取 `ctx.fiber.entry`，否则沿 `fiber.parent` 找 Loader 中 `options.id === 'junpengjia'` 的行。不可用才回退 `ctx.settings.update(entryId, clean)`。校验（`lib/host/settings.js`：`validatePatch` / `validateField` / `validateToken`）全部通过才写；任何字段非法 → `{ ok:false, error, fieldErrors }`，绝不部分保存。`checkTimeoutMs` / `maxBundles` 只读（需改 `cordis.patch.yml` 重载）。`Config`（Schemastery）的 `.volatile()` 字段热更新，读取必须每次 `get()`（`readConfig` / `snapshotConfig`）。
- **凭据**：`ctx.get('credentials')` —— `describe(ref)` → `{ configured, source, writable, masked }`；`resolve(ref)` → `{ value, source }`；`set/unset` 保留使用。`setToken(token)` 校验为可放入 HTTP header 的 ASCII 非空白串（`[\x21-\x7E]+`，长度 ≤ 4096），空串清除；只返回 `tokenConfigured`。`SettingsView` 增加 `tokenWritable`、`tokenSource`、`tokenMasked`（可选）。
- **profile 位置**：`ctx.get('profileContext').dir` 是 0.3 的权威 profile 目录，`profileContext.name` 优先作显示名；保留旧的 `DSH_PROFILE_DIR` / Cordis baseDir / Loader / `DSH_HOME+DSH_PROFILE` fallback 与 env。
- **运行时版本探测**：`versionOf` 必须严格 `semver.valid`（不再用前缀正则）。顺序：`runtimeVersionOverride`（config）→ `DSH_INSTALL_DIR`（`<DSH_INSTALL_DIR>/package.json`、`../dsh-app-boot/package.json`）→ 从 profile 解析 `@deepseek-ai/dsh-app-boot` / `@deepseek-ai/dsh`（异步优先 app-boot 的 `getDshRuntimeVersion()`）→ Electron 资源布局 `resources/app.asar/dsh/node_modules/@deepseek-ai/{dsh,dsh-app-boot}/package.json`、`resources/app/dsh/node_modules/...`、旧 `app.asar/dsh/package.json`、`desktop-runtime.json` → 其它 env。对 UI 的 `runtimeSource` 仍是 `env|resolve|asar|config|unknown`，更细的来源放 `provenance`。
- **包解析**：`resolveInstalledVersion(pkg, { profileDir, installDir, requireFrom, … })` 先 profile 的 require，再 DSH 安装锚点（`DSH_INSTALL_DIR` 的父目录 / Electron 资源布局）解析；`source` ∈ `profile | installation | resolve | unknown`（`resolve` 表示外部注入的 resolver 命中）。缺失的 DSH peers 不再伪造 warn/fail：运行时由安装提供。
- **Plugin Manager 事实**：`listBundles()` 的 `BundleInfo` 含 `name/version/official/installed/enabled/source/error/rows/availability`；`error` 可带 `code:'incompatible-version'` 与 `incompatible[]`（每项含 requirement 名称等）；`rows[]` 有 `entryId/moduleName/fiberPhase/enabled/patchId/readOnlyReason`。`listVersionExemptions()` → `{ exemptions, warnings }`。`admissionFor` 用 `bundle.rows[].entryId` 精确匹配 live row，不按名字猜。
- **第三方 bundle 过滤**：保留 `official !== true && availability !== 'installation' && !name.startsWith('@deepseek-ai/')`；另外排除 `availability === 'missing'` 且未安装的 catalog 条目与 `installed === false` 的条目。自身 `dsh-junpeng-jia` 在已安装列表时正常检测（不排除），但绝不能把自己判 red。
- **`plugin-manager/changed`**：服务监听（`index.js` 注册）→ 调用 `service.invalidateAll()`：递增 composition revision、清报告缓存、让在途旧 generation 结果不再写回；绝不动 `nudges` / `signatures`。

### 2.3 Client 侧接线

- **零构建模块**：`window.__ModuleLoader__.load({ id: 'dsh-junpeng-jia', factory(require) { const React = require('react'); …; return { inject, apply } } })`。模块 id 必须等于包名；`package.json` 要求 `dsh.client.platform:'web'`、`exports['./client']`；`dsh.client.inject` 至少保留当前可用的 `@deepseek-ai/dsh-client-locale`、`@deepseek-ai/dsh-client-ui-slots`、`@deepseek-ai/dsh-client-modules`（`immediately` 可按真实加载结果取舍）。不能 `require` Harness UI 内部包（版本漂移）；只用 `react` baseline（React 19）。
- **Remote 挂载**：`inject` 至少 `['slots', 'locale', 'remote']`；`apply(ctx)` 直接 `await ctx.remote.$mount(TYPERT_REMOTE)`（或等价两段式），之后做槽位注册；调用命名空间用 `ctx.get('remote.junpengjia')` 取当前实例。`TYPERT_REMOTE` 的输入 codec 用 strict 占位（`{ mode:'strict', typeSymbol, create:()=>({ parse:v=>v }) }`），result 用 strict 占位或 `{ mode:'src-json' }`。所有参数名与 Host 单标识符形参一致；10 个方法齐全。
- **槽位**（`@deepseek-ai/dsh-client-ui-plugin-manager`）：
  - `plugins.detail.badge`：badge，props `{ subject }`；subject 三态 `{kind:'bundle',pkg}` / `{kind:'row',pkg,row}` / `{kind:'item',id}`，对非官方 bundle 与 row 都显示。
  - `plugins.detail.section`：详情 section，props `{ subject }`。
  - `plugins.tab`：新标签页，order 在 Discover 之后（20）；owner props 提供 `openPackage(name)`（存在则显示“打开详情”，缺失则不显示）。
  - `plugins.detail.actions` 可用但本版不必使用。
- **Locale**：`ctx.locale.register('junpengjia', { zh, en })`；可见文案全部走 locale（NS `junpengjia`），ZH/EN key 完全一致。`locale/{en,zh}.json` 仅含 `meta.title/description`，两边 key/结构一致（静态门禁检查）。
- **主题 token**：只允许使用当前 `cordis_inspect` Client Theme 列出的 14 个公共 token：`--dsw-alias-bg-base`、`--dsw-alias-bg-layer-1`、`--dsw-alias-bg-layer-2`、`--dsw-alias-bg-overlay`、`--dsw-alias-border-l1`、`--dsw-alias-border-l2`、`--dsw-alias-brand-primary`、`--dsw-alias-label-primary`、`--dsw-alias-label-secondary`、`--dsw-alias-state-error-primary`、`--dsw-alias-state-idle-primary`、`--dsw-alias-state-success-primary`、`--dsw-alias-state-warn-primary`、`--dsw-alias-specific-sidebar-fill`。`label-tertiary` / `link` / `state-business-primary` / `interactive-bg-hover` / `focus-ring-color` 虽在安装包 CSS 中仍有定义，但不在公共清单内，**不要依赖**；不得硬编码 hex/rgb 色值（本插件无图标类例外）。可用 `color-mix(in srgb, var(--dsw-alias-…) X%, transparent)`。
- **样式与可达性**：`:focus-visible` 用 `brand-primary` 2px outline；`@media (prefers-reduced-motion: reduce)` 关闭动效；`@media (max-width: 640px)` 响应式换行不溢出；真实 `<button>/<summary>/<label>/<input>`；section 有 `aria-labelledby`；状态通知 `role=status`/`role=alert` 且 `aria-live`；进度 `role=progressbar` 带 `aria-valuenow`；触控目标 ≥ 32px（`.jpj-btn`）。
- **Client store**：共享 overview/reports/settings/history；请求序号（generation）防止晚到结果覆盖新结果；强制重检不复用旧 in-flight；`store.dispose()` 在插件卸载时清理；监听 `ctx.remote.$on('plugin-manager/changed', …)`（try/catch）使 overview/reports 失效并刷新；错误绝不伪装成空列表或默认值。

## 3. 架构与模块职责

```text
dsh-junpeng-jia@0.3.0 (bundle)
├─ Host (Node, 进程内, 零构建 ESM)
│  ├─ lib/index.js            apply：直接挂载 Service；注册 junpengjia 工具；
│  │                          监听 plugin-manager/changed → service.invalidateAll()
│  ├─ lib/config.js           Schemastery Config（volatile 可写字段 + 只读预算字段）
│  ├─ lib/contract.js         共享字面量：命名空间、10 个方法、参数名、verdict/blocker/code、默认值
│  ├─ lib/host/service.js     JunpengJiaService（TypertRemoteService，稳定 marker）：10 个 Remote 方法、
│  │                          报告缓存/generation、runtime/report 失效、预览 token、提交单飞、账本记录
│  ├─ lib/host/inspect.js     四层只读检测 → Report v2：分级、覆盖、根因关联、eligibility、签名
│  ├─ lib/host/admission.js   DSH 0.3.0-rc.4 准入复刻（engines/peers/workspace/畸形/豁免）
│  ├─ lib/host/signature.js   签名 v2 + legacy v1（唯一实现）
│  ├─ lib/host/runtime.js     运行版本 / profile / 包解析（0.3 布局 + fallback）
│  ├─ lib/host/semver.js      对 vendor 的薄封装（valid/satisfies/runtimeLine…）
│  ├─ lib/host/vendor/semver  node-semver 7.8.6 运行时文件（ISC，原样）
│  ├─ lib/host/github.js      仓库解析、issue 模板、草稿 URL、POST 与状态分类
│  ├─ lib/host/redact.js      路径/URL/凭据脱敏与 fail-closed 检测
│  ├─ lib/host/store.js       state.json schema 2、去重账本、历史、报告缓存、存储健康
│  ├─ lib/host/settings.js    设置/Token 校验（纯函数，无 Cordis 依赖）
│  └─ lib/host/render.js      Agent 工具纯文本渲染（report/status/preview）
└─ Client (浏览器, 单文件 lib/client.js)
   └─ window.__ModuleLoader__.load：TYPERT_REMOTE、store、badge / section / tab / 设置面板、10 个方法
```

模块边界规则：

- `contract.js` 是 Host 侧共享字面量的唯一来源；Client 不能 import 它（浏览器模块表只解析 baseline），`lib/client.js` 内复制同值字面量，由 `scripts/verify.mjs` 做一致性门禁。
- `admission.js` 只管准入（纯函数，不读盘）；`inspect.js` 负责收集证据并调用它，不另写一套 semver 比较；`signature.js` 是唯一签名算法，`inspectBundleSync`、`dedupeSignature`、`store`/`service` 都复用它。
- `settings.js` / `render.js` / `signature.js` / `admission.js` 不加载 Cordis/Typert，便于 `node --test` 直接测。
- `store.js` 的所有依赖（`profileDir`、`now`、`fs`）可注入，便于测试与模拟损坏/只读/写入失败。

## 4. 判定模型（schema 3：按根因类别定资格）

Factor A（static plugin-side）与 Factor B（observed runtime facts）仍是诊断轴，但不再是统一的准入公式。`Report.issueCategories[]` 是资格核心。

### 4.1 四个 issue category

| id | 确认证据 | confidence | draftEligible | autoEligible |
| --- | --- | --- | --- | --- |
| `admission-incompatible` | A `version-admission` fail 和/或 DSH `bundle.error.incompatible-version` | `policy-confirmed`（有 DSH 拒绝）否则 `static` | true | 仅 policy-confirmed |
| `runtime-failure` | 当前 Loader row `fiberPhase==='failed'`，或非平台类 plugin-manager `bundle.error`（A pass 也成立） | `runtime-observed` / policy-confirmed | true | true |
| `packaging-defect` | manifest 的 bundle/client/platform/patch 确定规则 fail，或 `unsupported-platform` | `static`（有 DSH error 时 policy-confirmed） | true | 仅 policy-confirmed |
| `api-defect` | 必需静态 `inject` 服务缺失，或声明的 `dsh.client.external` 缺失 | `static` | true | false |

- `issueCategories` 由 fail findings 的 code/domain 归类；`issueCategory` 是排序后的主类别（autoEligible 优先，再按 contract.ISSUE_CATEGORIES 顺序）；`autoEligible = eligible && some(category.autoEligible)`。每个 category 字段：`id,severity,summary,policyConfirmed,runtimeObserved,autoEligible,draftEligible,coverageComplete,confidence,causeKeys,findingCodes`。
- `grade`：有任意 confirmed category → `red`；无 category 但有 fail/warn → `yellow`；未知覆盖 → `unknown`；两侧 pass → `green`。runtime 不可确定始终 `unknown`。`warn` 不升 red，`unknown` 不变 green。
- `verdictReason`：单类别 → 该 id；多类别 → `multiple-issues`；无类别 → `runtime-unknown | clear | warnings | unobserved | incomplete-coverage | unclassified-failure`。
- 旧的 `both-fail / both-fail-unlinked / only-plugin-fail / only-runtime-fail` 及 `cause_not_correlated` 已随 schema 3 移除。`cause.corroborated` 只是 A+B 同 key 的诊断标志，**不再是 eligibility gate**。
- **同源事实**：版本准入的 A 是本插件 replica，B 的 `bundle.error.incompatible-version` 是 DSH 自身 evaluator 对同一 manifest/runtime 的同一规则。`policy-confirmed` 是跨实现一致性/官方政策确认，不是独立运行期崩溃证据。DSH 在激活前就拒绝，要求独立 runtime fail 会让该类别不可达。
- Factor A/B 状态计算保留：A 由 `admissionInput:true` findings；B 只由 observed fail/warn；`disabled` 无当前 bundle.error 或零匹配 Loader row → B unknown，绝不假 green；当前 bundle.error 即使 enabled=false 仍计入（DSH listBundles 对每个已安装 bundle 计算准入），禁用陈旧的 failed row 仍忽略。

### 4.2 四层与覆盖（coverage）

层 id：`manifest`、`resolution`、`symbols`、`activation`。每层有 `status`（`pass|warn|fail|skip`）、`probe`（`probed|not_applicable|unavailable|skipped`）、`counts:{info,warn,fail}`、可选 `note`。`coverage = { complete, sufficient, layers[], notes[] }`：`complete` 仍记录所有层是否执行；`sufficient` 表示有 confirmed category。

- `manifest`：解析 package.json、admission requirements、bundle patch/platforms、dsh.client wiring、client export。
- `resolution`：peer 解析观察，全部 info（advisory）不影响状态。
- `symbols`：读取入口（≤2MiB，禁越界），静态提取 `export const inject`，对照 live `ctx.get` 服务表；`dsh.client.external` 对照 client module graph；入口读不到 → symbols probe unavailable（无 fail 时为 unknown，不假绿）。
- `activation`：Plugin Manager bundle error/rows/enabled/availability/readOnlyReason 与 Loader rows（entryId 精确匹配）。
- **覆盖语义**：confirmed category 是从真实 fail finding 得出的正证据，其他层未执行不否决（`coverage.sufficient:true`）；`evidence_incomplete` 只在无 confirmed category 且 `coverage.complete=false` 时出现。`checkTimeoutMs` 预算耗尽跳过层并置相关侧 unknown，不伪造 fail，不默默 pass。

### 4.3 根因、causeKey 与关联规则

每条 finding 带 `causeId/causeKey,domain,severity,admissionInput,observed,provenance,expected?,actual?`；`causes[]` 按 key 聚合 `sideA,sideB,corroborated,findingCodes,evidence[]`。`primaryCause` 先取主类别内的 fail cause，否则首个 corroborated fail / fail / warn。CauseKey 示例：`engines.dsh:<range>`、`peer:<name>:<range>`、`runtime-api:service:<key>`、`packaging:manifest|bundle-patch|bundle-platform|client-*`、`activation:row:<rowId>`、`activation:bundle:<code>`。

1. B `bundle.error` + `code:'incompatible-version'`：按 `incompatible[]` 每个 requirement 连接 A 对应 `engines.dsh`/peer cause；空 list 用当前 unmet。
2. B row failed：始终是独立 `activation:row:<rowId>` cause，**绝不启发式连接** A runtime-api cause；只有显式匹配诊断才关联。
3. 其他 bundle error：`unsupported-platform` 固定映射 `packaging:bundle-platform`；其余保持独立 `activation:bundle:<code>`，不猜关联。
4. 同 key 同时 A fail 与 B observed fail → `corroborated:true`（仅诊断，不是 gate）。

### 4.5 eligibility 与 blockers

```text
eligible = grade === 'red' && repoValid && !runtimeOverrideActive && !exempted
autoEligible = eligible && issueCategories.some(c => c.autoEligible)
```

`blockers` 按 contract.BLOCKERS 顺序：`not_red`, `repo_missing`, `evidence_incomplete`, `runtime_override`, `exempted`, `unobserved_runtime`（旧 `cause_not_correlated` 已移除）。非 eligible 的 red 仍显示，UI 必须可见地解释 blockers。`Report.eligible/autoEligible/issueCategory` 与 `blockers` 是唯一权威；UI/Service 不重推。自动提交额外门槛：仍是 `autoEligible===true`、`autoNudge===true && draftOnly===false`、Token、无 dedupe、日额度、健康 storage、隐私通过、无 in-flight；静态类别 eligible 但 autoEligible=false → `autoBlockers` 含 `category_draft_only`，只给人工草稿。
### 4.6 签名 v2 与 legacy v1

- v2：`signatureOf(input)` 对 canonical JSON（键排序、`undefined` 省略）`{ schema:2, package, version, runtimeLine, causes }` 做 SHA-256，输出 `'v2:' + 64hex`。
  - `runtimeLine` = `major.minor.0`（`0.3.0-rc.4`、`0.3.0`、`0.3.7` 都是 `0.3.0`），避免同一发布线补丁/rc 升级重复开 issue。
  - `causes` = 失败 cause 的规范化 `key` 排序去重集合；**仅在完全没有 fail cause 时**退化为 warn cause 的 key（再退化到 findings 的 `causeKey/causeId/code + expected + actual`）。warn/info、派生 finding code、顺序、临时文案均不进入。
- v1（`legacySignatureOf`）：保持历史算法逐字节不变：`sha256(`${pkg}@${version}|${runtimeVersion}|${sorted unique fail/warn codes}|${sha256(sorted missingSymbols).slice(0,16)}`)`，64 位 hex。
- `dedupeSignature(report)` 与 `inspectBundleSync` 使用同一实现；Report 同时带 `signature`（v2）与 `legacySignature`（v1）。
- 提交成功或 `uncertain` 时，store 同时写 v2 key 与 v1 key（`recordNudge` 使用 `entry.signature` 与 `entry.legacySignature`，`dedupeKey(repo,pkg,sig)`）。旧 `signatures` 记录永不删除；去重窗口同时检查 v1 与 v2。草稿/失败不写签名。

## 5. 催更（nudge）v2：预览优先、分账与失败语义

### 5.1 状态机

```text
                   ┌───────────── draft ─────────────► drafted（不写签名/额度）
previewNudge ──────┤
（只读、零网络）     └─ auto（autoReady）──► confirmationToken（内存，10 分钟，一次性）
                                              │ 用户在 UI 明确确认
                                              ▼
                          confirmNudge(name, mode, confirmationToken)
                           ├─ token 无效/过期/不匹配/已用  → blocked（不发 POST）
                           ├─ 设置/Token/eligibility/dedupe/cap/repo 不通过 → blocked（带 reason/去重字段；无 POST）
                           ├─ POST 成功 201                → filed（写 v2+v1 签名，占当日额度）
                           ├─ 确定性失败（4xx/校验/隐私拒绝等） → failed（不写签名，不占额度/窗口）
                           └─ 网络错误/超时/5xx            → uncertain（写签名，占额度，不自动重试）
```

- `nudge(name,'auto')` 永不直接 POST：自动提交未就绪（缺 Token、`draftOnly`、未 `autoNudge`、dedupe/额度/eligibility 不满足等）→ 生成草稿，`outcome:'drafted'`（兼容旧降级语义）；已就绪 → `{ok:true, outcome:'preview_required', url:null, number:null, message, preview}`，客户端必须展示预览并让用户确认。
- `previewNudge(name, mode)` 只读、零网络、不写历史：返回 `preview`，含目标仓库、标题、正文、`draftUrl`、`eligible`、`blockers`、`duplicate`、`existingUrl/existingNumber/allowedAt`、`autoReady`、`autoBlockers`、`daily:{count,cap,allowed}`、`confirmationToken`（仅 `mode:'auto'` 且 `autoReady` 且无阻断时生成；否则 `null`）、`expiresAt`、`message`。token 保存在 Host 内存 Map 中，绑定 `report.signature`、`name`、`repo`、title/body 摘要，10 分钟过期，使用一次即作废。
- `confirmNudge(name, mode, confirmationToken)`：校验一次性 token（不存在/过期/不匹配/已用 → `outcome:'blocked'`，message `Preview expired or stale; review the update request again.` 风格），再校验 `autoNudge && !draftOnly`、Token 已配置、报告仍 eligible、去重窗口与每日额度、repo 一致，全部通过才 POST。一次 token 无论成功失败都作废；新的预览生成新 token。
- **结果分类**：GitHub 返回 201 → `filed`；确定性失败（401/403/404/410/422/429、本地校验失败、隐私守卫 `unsafe`、无 Token 等）→ `failed`（记录历史、不写签名、不占额度/窗口，返回明确错误与 `draftUrl`/草稿退路）；网络异常、超时、5xx → `uncertain`（写签名、占额度/窗口、不自动重试，历史 `uncertain:true`，明确提示用户去仓库确认）。当前服务不会返回 `outcome:'duplicate'`：去重命中以 `duplicate:true` 与 `existingUrl/existingNumber/allowedAt` 表达；`'duplicate'` 仅保留在旧历史记录中兼容读取。
- **并发**：service 对同 `name/repo` 的 auto 提交单飞（进程内 `_locks` Map；非跨进程文件锁）；在临界区内重新检查 dedupe/cap，完成后清理；失败/成功都不留下占用的 in-flight。每日额度由独立持久化台账 `state.daily[YYYY-MM-DD]` 记录当日（本地日历日）`filed` + `uncertain` 次数（`store.countIssuesToday`），不随 100 条历史截断丢失；去重窗口 `renudgeAfterDays`（`store.dedupeFor`）。
- **Agent 工具**：`junpengjia {action, name?, mode?}`。`nudge` 永远不自动对外提交：`mode:'auto'` 也只会返回预览提示/草稿，提示用户到 Plugins → Compatibility 确认；`status`/`check` 输出包含 verdict、blockers、causes（`render.js` 渲染，所有动态文本过 `redact.scrubText`）。工具永不返回 `filed`。

## 6. 数据、隐私、缓存与并发

### 6.1 状态文件（`<profile>/.junpeng-jia/state.json`，schema 2）

```json
{
  "schema": 2,
  "nudges": [ /* 最新在前，最多 100 条 NudgeRecord */ ],
  "signatures": { "<repo>|<package>|<signature>": { "at": 0, "count": 1, "url": null, "number": null, "outcome": "filed" } },
  "reports": { "<package>": { "at": 0, "report": { }, "identity": "…" } }
}
```

- **迁移**：旧 schema（1/无 schema）的 `nudges` 与 `signatures` 清洗后保留；旧 `reports` 丢弃重算。字段白名单化；自由文本字段过 `scrubText`，`message` 截断 ≤500；报告缓存写前 `scrubDeep`。`signatures` 最多 500 键、`reports` 最多 200 条、`nudges` 100 条，按时间保留最新。
- **占账**：`recordNudge` 仅对 `outcome ∈ {filed, uncertain}`（或显式 `occupyDedupe:true`）写 `signatures`；`filed/uncertain` 同时写 v2 与 v1 key（`legacySignature` 存在时）；`drafted`/`failed`/`blocked`/`duplicate` 只写 `nudges` 历史。`countIssuesToday` 只统计 `filed`+`uncertain`。
- **持久化健康**：`store.status()` → `{ mode:'disk'|'memory', writable, healthy, degradedReason? }`；`degradedReason ∈ memory-only | corrupt-state-recovered | corrupt-backup-failed | write-failed | rename-failed | state-dir-unavailable | read-failed`。临时文件 + rename 原子写；损坏文件移到 `state.json.corrupt-<ts>` 后重建（`corrupt-state-recovered`），无法备份时 `corrupt-backup-failed` 仍以空状态继续并保持不健康。`profileDir` 为空 → memory 模式（`writable:false, healthy:false`）；UI 必须显示警告且自动提交 fail-closed（草稿仍可用）。状态路径/日志不含绝对路径（日志错误也脱敏）。
- **限制**：仅进程内串行 + 提交单飞；无跨进程文件锁，多 Host 同时写不保证不互相覆盖（见 `HANDOFF.md` 已知风险）。

### 6.2 报告缓存与失效

- 缓存身份 = 包名 + 版本 + 评估用运行时版本 + 配置关键值（`repoOverrides`、runtime override 等）+ `compositionRevision`（`store.cachedReport(name, ttl, identity)` 精确匹配 `identityKey`）。TTL = `REPORT_TTL_MS`（5 分钟）。
- `inspect(name)`：命中新鲜缓存直接返回；否则检测并缓存。`recheck(name)`：绕过缓存重新检测，更新 generation，旧在途结果不得覆盖新结果（可共享同 name 的新 recheck 或另起，但以新 generation 为准）。`overview()`：不强制重检，使用 TTL 缓存；`refresh` 只重读清单/历史。Client 的“深度检测 / 全部检测 / 重检”一律调 `recheck`；列表初始读取用 `overview`。
- `plugin-manager/changed`：`invalidateAll()` 递增 revision 并清 reports；旧 generation 的在途检测完成后不写回。`runtimeVersionOverride` 变化、`saveSettings` 成功 → runtime 结果与报告缓存全部失效（不要永久 memo runtime；按 override+profileDir 等条件缓存并随设置/ revision 失效）。
- `overview()` 增加 `summary` 计数、`truncated`、`warnings`、`storage`、`compositionRevision`；顶层致命错误放 `error`（Client 优先显示错误/警告空态，不显示“没有第三方插件”）。pluginManager 不可用或 profile 未知 → `warnings` 码（如 `plugin-manager-unavailable`），不是空成功。

### 6.3 隐私与脱敏

- `lib/host/redact.js`：`scrubText`（Windows 盘符/正反斜杠/带空格未加引号路径、UNC、扩展长度路径、`/Users`/`/home` 等 POSIX 根、`~` 路径、`file:` URL、URL userinfo、UUID 等替换/移除）、`containsSensitivePath`（对路径、UNC、file URL、userinfo 凭据等检测，用于提交前 fail-closed）、`scrubDiagnostic`（去控制字符 + 截断）、`scrubDeep`（不改入参、防循环）。`github.js` 的 `scrubText/containsSensitivePath/scrubDiagnostic/scrubDeep` 是同一实现再导出。
- Issue 内容由 `buildIssue(report)` 从受控模板生成 `{title, body}`，按 `issueCategory` 分支：admission 用 `[compat] ... fails on ...`，runtime 用 `[runtime] ... failed to activate ...`，packaging 用 `[packaging] ... invalid bundle/client contract ...`，api 用 `[api] ... declares unavailable runtime APIs ...`。正文固定章节：Summary（类别说明，不把同源 policy confirmation 写成独立 runtime 证据）、Root causes（Key|Domain|Sides|Corroborated|Summary，只列 fail cause，最多 30 行…）、Environment（DSH/Node/平台/插件/仓库）、Failed checks、DSH admission verdict（A/B 状态与原因）、Declared requirements（可选）、Steps to reproduce（按类别）、Suggested fix、Notes。所有动态字段先脱敏，最终 title/body 再整体脱敏。
- `fileIssue` 提交前再次 `containsSensitivePath` 检查原始与清洗后的标题/正文；仍命中 → `outcome:'unsafe'`，**不发请求**。token 只放 `Authorization: Bearer` 头；401/403/404/410/422/429 映射为明确消息；超时/网络/5xx 归为 `uncertain`。
- 隐私保证边界：issue/preview/状态缓存/history 不包含绝对路径、用户名、会话内容、其他插件、凭据或原始 Loader 诊断；草稿与预览不触网；`dsh.client` 不做任何遥测。注意“建议修复”模板中的运行版本/包名等属于预期公开内容。

### 6.4 请求并发与一致性

- Host：service 内 auto 提交单飞；报告缓存写入校验 generation（旧 generation 不写回）；`plugin-manager/changed` 使缓存失效。
- Client：共享 store 维护 overview/reports/settings/history；每个请求带序号（sequence），只采纳最新请求的结果；`force` 不复用旧 in-flight；`overview` 与逐项 recheck 结果按 revision/sequence 合并；`store.dispose()` 清定时器/订阅。批量检测最多并发 3，可停止；失败计数与部分成功提示；单项发布预览在列表顶部展示。

## 7. 设置与凭据

- 字段默认值与 `contract.DEFAULTS`、`config.js` schema、`settings.js` 校验边界一致：`autoNudge=false`、`draftOnly=true`、`renudgeAfterDays=30 (1–3650)`、`maxIssuesPerDay=3 (1–100)`、`runtimeVersionOverride=''`、`tokenRef='JUNPENG_JIA_GITHUB_TOKEN'`、`repoOverrides={}`、`checkTimeoutMs=5000`（只读）、`maxBundles=100`（只读）。
- `saveSettings(patch)`：白名单字段、all-or-nothing（`validatePatch`）；合法补丁包含未知字段时忽略未知字段，但如果没有任何可写字段则报错；返回 `{ok:true, settings}`；失败 `{ok:false, error, fieldErrors:{field:message}}`，不部分写入。`runtimeVersionOverride` 接受空串或严格 SemVer（trim）；`repoOverrides` 键为合法包名（拒绝 `__proto__`/`constructor`/`prototype`），值为可解析的 GitHub `owner/repo` 或 github.com URL，规范化为 `owner/repo`；`tokenRef` 为 POSIX 环境变量名。保存前若 configEditor 拒绝，同样不写任何字段；保存成功后使 runtime 与报告缓存失效。
- `setToken(token)`：`token` 校验见 §2.2；写入 `ctx.credentials` 的 `tokenRef`；空串 → `unset` 清除；凭据服务不可用/不可写 → `{ok:false,error}`（不回显输入）。`SettingsView` 中 `tokenConfigured` 来自 `describe().configured`，`tokenWritable/source/masked` 透传，Token 值从不返回。
- `repoOverrides` 生效：`resolveRepoFor(pkg, manifest, repoOverrides, source)` 优先级 override > manifest（repository → bugs → homepage）> 安装来源（source spec）；`Report.repoVia` 标明 `override|manifest|source`（预览/报告显示来源，override 目标在预览中突出显示）。`repoOverrides` 中非法条目在保存时被拒绝；若历史/手工配置存在非法条目，解析时忽略并回退，同时在 UI 设置校验中提示。

## 8. UI 信息架构（`lib/client.js`）

### 8.1 四个落点

1. **Badge**（`plugins.detail.badge`，id `junpengjia-badge`）：对非官方 bundle 与 row subject 显示；区分 loading / error / unknown / green / yellow / red；`aria-label` + `title`；颜色不是唯一载体。
2. **Section**（`plugins.detail.section`，id `junpengjia-section`）：标题 + GradeTag + verdict 说明；Factor A/B 双卡片（状态、计数、前 3 条 reasons）；primary cause 与 causes 列表（各自证据）；四层覆盖（status、probe、counts；info 不作为失败）；可折叠的详细 findings；覆盖范围/未核验提示；按钮：深度检测/重新检测（`recheck`）、复制诊断摘要（等待剪贴板 Promise 真实成功后才显示“已复制”；失败给出可手动复制的文本）、催更（draft 直接生成并展示 issue 标题/正文与链接/复制；auto 先 `previewNudge` 展示预览 + 确认面板，确认后 `confirmNudge(name,'auto',token)`）；per-bundle repository override（输入 owner/repo 保存/清除，调用 `saveSettings` 合并 `repoOverrides`）；展示最近与当前 signature 匹配的 nudge 记录/链接；显示 blockers 的本地化原因。无 eligible 时按钮禁用并**可见文字**说明原因，不只 title。报告加载中/错误/未检测有独立状态。
3. **Tab**（`plugins.tab`，id `junpengjia-tab`，order 20）：标题 + 描述 + 设置齿轮/折叠设置面板；汇总卡片（全部/需关注/不兼容/兼容/无法判定）可点击筛选；搜索（name/title/repo）；排序（风险优先/名称/最近检测）；列表行显示标题、版本、仓库、Factor A/B 标签、等级、根因摘要、最近检测时间、stale/truncated；操作：打开详情（`openPackage` owner prop，不存在则不显示）、检测/重检、生成草稿/预览提交（列表顶部展示预览面板）。批量“全部检测”带完成进度（`role=progressbar`、`aria-valuenow`，最多并发 3，可停止更好）、失败计数、部分成功提示。刷新按钮重读清单/历史。空态区分：加载骨架、致命错误 + 重试、pluginManager 不可用、无可检测第三方插件、筛选无结果、无可检测项/截断。底部最近催更历史（最多 5 条）和隐私/范围说明。
4. **SettingsPanel**：`autoNudge`、`draftOnly`、`renudgeAfterDays`、`maxIssuesPerDay`、`runtimeVersionOverride`、`repoOverrides`（JSON textarea + 客户端校验）、`tokenRef`；Token（password + 保存/清除，从不回显；显示 configured/source/masked）；有效自动提交就绪状态；保存调用 `saveSettings`，错误逐字段/整体显示；成功/失败 `role=status`/`alert`；`checkTimeoutMs`/`maxBundles` 只读展示。

### 8.2 状态词汇与本地化

- 内部枚举保持 `green/yellow/red/unknown` 与 `side.status ∈ pass|warn|fail|unknown`；可见文案按“当前版本下本次检查”的事实表达，避免“DSH 不同意/双方都说”的拟人化断言。`unknown` 文案说明下一步（重试/检查版本来源/补配置），不得显示成兼容。red 但未关联/不可催更时显示阻断原因，不显示“可催更”。
- 可见文案全部走 `ctx.locale`（NS `junpengjia`），ZH/EN key 完全一致（`scripts/verify.mjs` 检查 parity）。优先映射 `verdictReason`/cause domain/blocker 码；技术 `message/expected/actual` 可原样显示但必须先脱敏。标题/描述来自 `ctx.locale`/locale 文件，不写死英文。
- 时间用 locale 的日期/相对时间格式（`Intl.*`），带 `<time datetime>`/完整本地时间提示（不固定拼字符串）。
- 诊断摘要复制件（脱敏）可包含 verdict、A/B 状态、blockers、causes/evidence 与关键 finding；不得含未清洗诊断或 Token。

### 8.3 交互与可访问性

- 真实控件语义：`<button>`、`<summary>`、`<label>`、`<input>`，不把 `div` 当按钮；section `aria-labelledby`；notice `role=status`/`alert` + `aria-live`；进度 `role=progressbar` + `aria-valuenow`；`:focus-visible` 用 `brand-primary` 2px outline；`.jpj-btn` 最小高度 ≥32px；320px 宽不横向溢出；`@media (max-width:640px)` 断行；长正文用可换行/滚动的 `<pre>`；`prefers-reduced-motion: reduce` 下无动画。
- 禁用操作必须同时有可见原因文本；加载/错误/空态不能互相冒充；复制按钮只有剪贴板 Promise 成功后才报成功，失败展示可手动选择的文本。
- 所有可见文字（含按钮 aria-label、错误/空态/进度/阻断原因）中英齐全，未知 code 回退原文并标 `lang="en"`。

## 9. 验证策略

1. **静态门禁** `node scripts/verify.mjs`：manifest（版本 0.3.0、`engines.dsh ^0.3.0-rc.4`、Node 范围、peers、files 与 exports）、patch 内容、contract 常量/方法/参数对、全部 `lib/**/*.js` 语法与 import 约束、Client `TYPERT_REMOTE` 10 方法与参数一致、Host 稳定 marker、无禁用旧主题 token、无硬编码颜色、locale 字典 parity 与 `meta` parity、可访问性静态断言、vendored semver、icon。退出码 0/1/2（2 = 等待未落盘文件）。
2. **单元/集成矩阵**（全部离线、注入 fake）：`semver` 与 DSH oracle golden、准入矩阵（engines 优先/peers/workspace/畸形/豁免/预发布/patch 数组/platforms）、inspect 分级表（含 unknown/coverage/eligibility/根因聚合/签名稳定/超时）、runtime（ASAR / `DSH_INSTALL_DIR` / `profileContext` / 安装锚点 / 严格版本）、store（迁移/草稿不占窗/uncertain 占额度与窗口/损坏备份/内存降级/去重窗口）、github（脱敏对抗样例、仓库解析、issue 模板、HTTP 状态分类、fail-closed）、settings（全部字段校验/部分拒绝）、service 纯 helper、render、agent 工具不自动提交、client 静态契约。**任何自动测试不触网、不携带真实 Token。**
3. **真实运行验收（已执行，DSH 0.3.0-rc.4 Desktop）**：`plugin_manager` 启用/热重载、`Runtime.getVersion()`、Config `schema`/保存、Client Slots active、真实第三方报告、真实 UI 走查、Agent 工具 status/check 与草稿生成、真实凭据写入/清除均见 `VERIFY.md` §0 与 §C–H；schema 3 调整后的真实 Agent 工具回归亦记录在同一处。
4. **隐私/安全测试**：对抗输入（Windows/UNC/引号/file URL/用户目录/用户名/`sk-`/PAT 伪串）在 issue/preview/history/state/诊断中不出现；Token 只出现在凭据调用与 Authorization 头；提交前 `containsSensitivePath` fail-closed；草稿/预览零 fetch（fetch spy）；`saveSettings` 非法输入不落盘；内存模式/损坏状态自动提交被禁。
5. **已知限制**（不得写成已通过）：跨进程状态锁未实现；静态 `inject` 识别有覆盖边界；第三方插件代码不会被执行，因此运行时行为仅在 Plugin Manager/Loader 观测范围内判定。

详细步骤与最终实测数字见 [`VERIFY.md`](VERIFY.md)；交接状态与剩余项见 [`HANDOFF.md`](HANDOFF.md)。

## 10. 历史（v0.1.0，2026-10-18）

- v0.1.0 在 DSH `0.2.1-rc.2` 上交付：四层检测、双因素分级（当时 Factor B 含静态复算的 `dsh.denied`）、7 个 Remote 方法（overview/inspect/nudge/settings/saveSettings/setToken/history）、badge/section/tab。旧实现细节（手写 semver、`registerRemoteMethods` 装饰器 hack、草稿写签名、auto 直接提交、按包名 5 分钟缓存）已在本版替换，不再作为当前行为依据。
- 升级到 v0.3.0 的动因：DSH 0.3 的版本准入前移、Host/Client 接口升级与 schema-3 类别资格模型调整。旧 `v0.1.0` 的 tag/历史提交保留在 git 历史中。

## 11. 维护红线（不要做）

- 不要在 `engines.dsh` 存在时再把 peer 比较结果计入 A/B 状态；不要把静态清单推导写成 Factor B 的 `observed` fail。
- 不要把 `warn` 升级为 red，不要把 `unknown` 当兼容，不要让 `skip` 层算 pass；不要让缺证据的探测产生 green。
- 不要让 `nudge(mode:'auto')` 或 Agent 工具直接 POST；不要在确认前消耗签名/额度（草稿不占）。
- 不要删除或迁移掉旧 `signatures`；不要改变 v1 签名算法；不要让 v2 签名包含 warning/补丁号/派生 code（有 fail cause 时）。
- 不要用两套签名/两套准入/两套 eligibility 推断；Client、Service 一律读 Host 的 `report.eligible/blockers`。
- 不要让 Token 或未脱敏诊断进入返回体、状态文件、历史、日志、issue 正文或 URL；不要回显 Token 输入。
- 不要把保存失败静默为成功；不要部分写入设置；不要绕过 `configEditor` 直接改 profile 文件。
- 不要依赖公共清单外的主题 token 或硬编码颜色；不要 `require` Harness Client 内部包；不要在 Remote 方法参数里用解构/默认值/rest。
- 不要执行第三方插件代码；不要读写包目录外的文件；不要用手工方式改 profile 的 `package.json`/`cordis.patch.yml` 或运行 pnpm 修改 profile（一律走 `plugin_manager`）。
- 不要在自动测试里使用真实 Token、真实维护者仓库或真实网络；不要在未实测的字段上声称“已验证”。

## 12. 参考

- 字段级契约：[`API-CONTRACT.md`](API-CONTRACT.md)；验证：[`VERIFY.md`](VERIFY.md)；交接：[`HANDOFF.md`](HANDOFF.md)。
- DSH 0.3.0-rc.4 安装包内：`@deepseek-ai/dsh-app-boot`（`src/plugin-compatibility.ts` 等）、`@deepseek-ai/dsh-typert-protocol`、`@deepseek-ai/dsh-config-editor`、`@deepseek-ai/dsh-credentials`、`@deepseek-ai/dsh-plugin-manager`（`listBundles`/`listVersionExemptions`/`incompatible-version`）、`@deepseek-ai/dsh-client-modules`（`graph()`/`entries[].id`）、`@deepseek-ai/dsh-client-ui-plugin-manager`（slots）。
- 参考实现：`dsh-full-throttle`（稳定 remote marker 与 Client 挂载）、`dsh-sekaisync-connect`（零构建 Remote 范本，0.2.x 基线）。
- 本仓库 vendored semver：`lib/host/vendor/semver/VENDOR.md`（来源、版本与未修改声明）。
