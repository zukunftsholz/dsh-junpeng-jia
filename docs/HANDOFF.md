# 交接文档 — dsh-junpeng-jia v0.3.0

> 目标运行时：DeepSeek Harness **0.3.0-rc.4**（Desktop，profile `desktop`）。
> 更新：2026-12-23（Asia/Singapore）。本文件取代 v0.1.0 的旧交接内容；旧事实仅保留在 git 历史中。

## 0. 一句话现状

插件代码、元数据、测试、文档已升级到 **v0.3.0**：schema 3 的**按根因类别**资格模型（`issueCategories`: admission-incompatible / runtime-failure / packaging-defect / api-defect；`eligible` 可人工草稿，`autoEligible` 限政策确认/运行期观测），Factor A/B 与 `corroborated` 仅作诊断；配套根因聚合、v2 离线签名（兼容 v1 窗口）、`recheck`、草稿/提交分账、**预览 + 一次性 token 确认**的自动催更流程，以及重做后的 Client 工作台（badge / 详情 section / Compatibility tab / 设置与 Token / 预览确认 / 历史）。

**验证摘要**：

- 已完成：静态门禁 33 项、**1238 个纯 Node 离线测试**、DSH 0.3.0-rc.4 源码级对照与真实实例验收。
- **真实实例已验证**：`plugin_manager` 启用/热重载返回 `applied`；`include:junpengjia` Config 为 `schema`；三个 Client 槽位 occupants 均 active；Agent 工具 `junpengjia` 的 status/check/draft 可用；真实 UI 的 Compatibility tab、badge、详情 section、设置保存/非法值拒绝、Token 写入掩码/清除、草稿与自动提交预览均走通。
- schema 3 热重载后：`dsh-junpeng-jia@0.3.0` GREEN/clear；6 个第三方 bundle 为 red 2 / yellow 0 / green 4 / unknown 0；`dsh-reasoning-effort` 与 `dsh-searxng` 为 RED/`admission-incompatible`、flags `[eligible, auto]`，草稿生成返回 `DRAFTED`。
- 状态文件 `.junpeng-jia/state.json` 由插件正常读写；默认 `autoNudge=false`、`draftOnly=true`，自动提交需显式开启并在预览中确认。

## 1. 环境事实（只读记录）

| 事实 | 值 |
| --- | --- |
| 目标 / 参考 DSH 版本 | `0.3.0-rc.4`（`Runtime.getVersion()` 在崩溃前查询为 0.3.0-rc.4） |
| DSH 安装包 | `...\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh` |
| DSH 准入使用的 semver | `...\resources\app.asar\dsh\node_modules\semver` **7.8.6**（不是 Electron 顶层 `app.asar\node_modules\semver` 7.8.5） |
| Cordis / Schemastery / Typert protocol | 4.2.0 / 3.20.0 / 0.3.0-rc.4 |
| 插件自身 | `dsh-junpeng-jia@0.3.0`，npm 可发布（非 private），`type:module`，零依赖安装 |
| `engines` | `dsh: "^0.3.0-rc.4"`，`node: "^24.22.3 || >=26.13.1"` |
| peers（仅文档/解析，不参与准入） | cordis `~4.2.0`，schemastery `~3.20.0`，dsh-typert-protocol `>=0.3.0-rc.4 <0.4.0-0` |
| 本机测试 Node | v24.22.1（低于 `engines.node` 要求；仅用于纯 JS 测试，未发现语法/运行时问题） |
| 本机 `dsh` CLI | 不在 PATH；不要用 shell 改 profile |

## 2. 文件地图

```text
package.json                     v0.3.0，DSH 0.3 的 engines/peers/client/bundle 声明
cordis.patch.yml                 id=junpengjia -> name=dsh-junpeng-jia，config: {}
locale/{en,zh}.json              Plugin Manager 显示的 meta.title/description（同一 key 集）
icon.svg                         保留的原创图标
README.md                        英文主文档（v0.3.0）
docs/API-CONTRACT.md             10 个 Remote 方法、Report v2、Nudge 流程的权威 Wire 契约
docs/BLUEPRINT.md                设计与 0.3 API 接线说明
docs/VERIFY.md                   验证计划 + 最终快照
docs/HANDOFF.md                  本文件
lib/index.js                     Host 入口：ctx.plugin(Service, config) + junpengjia agent tool + plugin-manager/changed 失效
lib/config.js                    Schemastery Config（7 个 volatile 可写字段 + 只读预算/上限）
lib/contract.js                  常量：REMOTE_METHODS(10)/REMOTE_PARAMETERS、CODES、BLOCKERS、VERDICT_REASONS、DEFAULTS
lib/client.js                    零构建单文件 Client（React 19，仅 require('react')）
lib/host/admission.js            与 dsh-app-boot 0.3.0-rc.4 等价的准入判定（engines 优先、workspace peers、畸形、豁免）
lib/host/semver.js               vendored node-semver@7.8.6 的 ESM 包装（空范围按 DSH 规则拒绝）
lib/host/vendor/semver/**        上游 semver@7.8.6 运行时文件 + LICENSE + VENDOR.md（package.json 设 type=commonjs）
lib/host/signature.js            v2 签名（root causes + runtimeLine）+ legacy v1 + canonicalJson
lib/host/runtime.js              0.3 ASAR/DSH_INSTALL_DIR/profileContext 探测、严格版本、profile→installation 包解析
lib/host/redact.js               路径/URL userinfo/UUID 脱敏、诊断清洗、fail-closed 路径检测
lib/host/inspect.js              四层检测 → Report schema 3（Factor A/B、causes、issueCategories、coverage、eligibility/autoEligible/blockers、签名）
lib/host/github.js               GitHub 仓库解析（override > manifest > source）、受控 issue 模板、draftUrl、POST 状态映射
lib/host/store.js                schema 2 状态：nudges/signatures/reports + 独立 daily 额度台账（不随历史截断）、v1 兼容、草稿不占窗、filed/uncertain 记账、缓存 identity 仅持久化 SHA-256 摘要、storage.status()
lib/host/settings.js             纯校验（validatePatch all-or-nothing、validateToken、范围；严格 SemVer 拒绝前导 v）
lib/host/render.js               Agent 工具纯文本渲染（report/status/preview；绝不打印 confirmation token）
lib/host/service.js              JunpengJiaService：10 个 Remote、缓存/generation、preview/confirm 状态机、配置/凭据/汇总
scripts/verify.mjs               33 项静态门禁
test/                            12 个 node:test 文件，共 1238 用例
test/_mocks/                     仅测试用 Typert/Schemastery runtime 替身
```

`diagnostics`/`tmp/` 不属于交付包；内部审计资料由 `.gitignore` 排除，不进入公开仓库或交付包。

## 3. 判定语义（代码权威，摘要）

### 3.1 准入（Factor A 的 manifest 层 + 对齐 DSH）

`lib/host/admission.js` 复刻 `dsh-app-boot/src/plugin-compatibility.ts`：

1. `engines` 存在时必须为 plain object；`engines.dsh` 存在时必须为 string；否则 malformed → DSH 拒绝。
2. 有 `engines.dsh` 时它**单独**决定；`peerDependencies` 完全不校验/不参与；空/非法/`workspace:` 范围不满足。
3. 没有 `engines.dsh` 时 `peerDependencies`（若存在）必须为 plain object，每个 range 必须为 string；仅 `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*` 生效；`workspace:^/~/*` 替换为当前 runtime（满足），其它 `workspace:` 按普通 semver（不满足）。
4. 预发布参与；`satisfies(runtime, range, {includePrerelease:true})`；范围必须 `trim() !== ''`。
5. 豁免：精确 `name@version -> [runtime...]`。当豁免实际遮盖未满足要求（或无错误且存在未满足项）时产生 `dsh.exempted` warn；被豁免的版本仍使 `exempted` 成为 blocker（声明范围本来就满足时不会仅因列表存在而告警）。
6. 额外打包检查：`dsh.bundle.patch` string 或 string[]（逐项须为包内存在文件）、`dsh.bundle.platforms`、`dsh.client.platform/inject/external/immediately` 与 `exports['./client']`。

semver 使用 vendored **7.8.6**（不是自研）；`satisfies` 强制 includePrerelease、空范围拒绝；`validRange('')===false`；`runtimeLine` 使用 major.minor.0 供签名。

### 3.2 证据类别与状态（schema 3）

- **Factor A / B 是诊断轴**：A 是 manifest/resolution/symbols 中 `admissionInput:true` 的静态 findings；B 是 Plugin Manager `bundle.error` 与 Loader `fiberPhase:'failed'` 等 observed 证据。`disabled` 无当前 bundle error / 无匹配已结算 Loader row / 未观测 → B=`unknown`；当前 bundle.error（即使 enabled=false）仍计入；`admission.observed` 只认真实 row/error，不让空 `listPlugins()` 得到假 green。
- **资格由 `Report.issueCategories[]` 决定（schema 3）**，不是 `both fail` 门槛：`admission-incompatible`（A version-admission fail 与/或 DSH incompatible-version；有 DSH error 才 `policy-confirmed`，否则 `static`）、`runtime-failure`（Loader row failed 或非平台 bundle.error，A pass 也成立，auto 可用）、`packaging-defect`（manifest bundle/client/packaging 规则，或 unsupported-platform）、`api-defect`（必需静态 inject / client external 缺失，static）。
- 每个 category：`id,severity,summary,policyConfirmed,runtimeObserved,autoEligible,draftEligible:true,coverageComplete:true,confidence,causeKeys,findingCodes`。排序 autoEligible 优先、再按 `ISSUE_CATEGORIES`。`autoEligible = eligible && some(category.autoEligible)`；静态类别只可人工草稿，auto preview `autoBlockers` 有 `category_draft_only`。
- `grade`：有 confirmed category → `red`；否则有 fail/warn → `yellow`；未知覆盖 → `unknown`；两侧 pass → `green`；runtime 未知 → `unknown`。`verdictReason` = 单类别 id / `multiple-issues` / `runtime-unknown|clear|warnings|unobserved|incomplete-coverage|unclassified-failure`。旧 `both-fail.../only-*-fail` 与 `cause_not_correlated` 已移除。
- `blockers`（contract.BLOCKERS）：`not_red`, `repo_missing`, `evidence_incomplete`, `runtime_override`, `exempted`, `unobserved_runtime`。`eligible = grade==='red' && repo && !runtimeOverrideActive && !exempted`；`coverage.sufficient` 表示有 confirmed category，`evidence_incomplete` 只在无类别且 `coverage.complete=false` 时出现（unrelated skipped probes 不否决 positive finding）。
- **同源事实**：版本准入的 A 是本插件 replica，B 是 DSH evaluator 对同一 manifest/runtime 的同一条规则；`corroborated` 只表示两侧找到同 key，是诊断不是 gate，也不是独立 runtime 崩溃证据。DSH 在激活前拒绝，故不要求独立 runtime fail。真实 runtime 失败（A pass+B fail）现在是 `runtime-failure` red/eligible/autoEligible，不再 yellow。
### 3.3 根因与签名

- 每条 fail/warn finding 带 `causeKey`/`causeId`/`domain`/`observed`/`admissionInput`。`causes[]` 按 key 聚合（`id=key`、`sideA/sideB/corroborated/findingCodes/evidence`）；只有 fail cause 同时有 A fail 与 B observed fail 才 corroborated。
- 关键 cause key：`engines.dsh:<range>`、`peer:<name>:<range>`、`runtime-api:service:<sorted keys>`、`runtime-api:client-module:<ids>`、`packaging:bundle-patch|bundle-platform|client-*`、`manifest:malformed:<mode>`、`activation:row:<rowId>`、`activation:bundle:<code>`、`admission:exempted`、`packaging:manifest`。
- B `incompatible-version` 的 requirements 与 A 相同 key 自动关联；`unsupported-platform` 固定映射 `packaging:bundle-platform`；row failed 一律保留自己的 `activation:row:<rowId>` cause，其他 bundle error 均为独立 `activation:bundle:<code>`，不做“任意关联”。不匹配诊断仍可按独立类别报告（如 `runtime-failure` + `api-defect`），不会把 cause 错归给彼此；`corroborated` 仅是诊断字段，不决定 eligibility。
- **同源事实**：版本范围类的 A 是本插件对 DSH 准入规则的 replica，B 是 DSH 自身的 evaluator；二者是同一 manifest/runtime 输入的两次实现，不是独立运行崩溃证据。Schema 3 不再要求双方同时 fail：`admission-incompatible` 带 DSH 拒绝为 policy-confirmed，纯静态类别只可人工草稿；`runtime-failure` 与静态 `api-defect`/`packaging-defect` 现可进入对应类别（前者可自动，后者 draft-only）。
- 签名 v2：`v2:` + sha256(canonical JSON `{schema:2,package,version,runtimeLine,causes: sorted unique fail keys or warn fallback}`)，runtimeLine 为 `major.minor.0`。`legacySignature` 保留旧 v1 算法；service 的 dedupe 同时查 v2+v1，成功/uncertain 提交同时写两把 key。

## 4. 催更状态机（preview-first）

1. 草稿：`nudge(name,'draft')` → 构建受控 issue（`buildIssue` 以 causes 为主生成 Root causes/证据，全部经 redact 脱敏）→ `draftUrl` → 历史记 `drafted`（不写 signature、不占额度、不触网、可重复生成）；可被已有去重窗口提示但不阻止。
2. 自动准备：`previewNudge(name,'auto')` → 只读、不写历史、不触网；仅当 report 可催更、`autoNudge && !draftOnly`、Token 已配置、无 dedupe/cap、storage 为健康磁盘、隐私检查通过、能生成草稿时，才生成一次性的 `confirmationToken`（24 字节随机）与 10 分钟 TTL；绑定 name/signature/repo/title/bodyDigest。
3. `nudge(name,'auto')` **永不直接提交**：未就绪时降级为 `drafted`（同样不占窗）；就绪时返回 `{outcome:'preview_required', preview}`（该 preview 也带新 token），不写历史、不 POST。
4. 人工确认：UI 调 `confirmNudge(name,'auto',token)`。token 在第一个 await 前同步删除（一次性）；随后重读 settings、Token 状态、storage、report（缓存，若 bundle 已变则 signature 不匹配）、repo、title/bodyDigest、v1+v2 dedupe、每日 cap；用 per repo+name 内存锁串行；锁内再检查 dedupe/cap/storage/settings，并重新读取 Token，才 `fileIssue`。
5. 结果：201 → `filed`，写历史+v2+v1 signatures，占当日额度；确定性失败（4xx/invalid/unsafe 等）→ `failed`，不占签名/额度，返回草稿退路 `url`/`draftUrl` 与 `issue`；网络错误/超时/5xx → `uncertain`，**写 signatures、占额度、不自动重试**，提示用户去仓库确认；两者都返回 `draftFallback:true` 与 `failure:{outcome,status,uncertain,filingOutcome}`。
6. Agent 工具 `junpengjia` 的 `nudge` 只走 `service.nudge`（draft 或 PREVIEW ONLY），永不调用 `confirmNudge`/`fileIssue`；`renderPreview` 不打印 token。

已实现的是**进程内单飞锁**，不是跨进程文件锁/WAL 预留；这一限制必须在验收/上线前告知用户（见 VERIFY §J）。

## 5. Host/Client 0.3.0-rc.4 接线（已在运行实例验证）

- **Remote marker**：`lib/host/service.js` 在 `JunpengJiaService.prototype` 上写 `'@deepseek-ai/dsh-typert-protocol/remote-methods'`：`{version:1, methods:[{method, invocation:{kind:'direct'}}, ...]}`（10 个方法，单标识符形参）。不使用装饰器 hack。Client 手写 `TYPERT_REMOTE`（10 个 descriptor、strict 输入占位 codec、strict 结果占位 codec）。
- **Settings**：`saveSettings` 先 `validatePatch`（all-or-nothing），再 `ctx.get('configEditor').edit(entry, current => ({...current, ...clean}))`；`entry` 由 `lib/index.js` 的 `setRowEntry(ctx.fiber.entry)` 或 `locateEntry`（fiber 链上 `options.id==='junpengjia'`）提供。只有 configEditor 不存在时才回退 `ctx.settings.update(this.entryId, clean)`（`entryId` 优先 `entry.id`，其次 `options.id`）。保存后重置 runtime 缓存并 `invalidateAll()`。
- **Credentials**：`setToken` 严格验证可打印 ASCII/token 长度（≤4096），经 `credentials.set/unset`；`tokenStatus` 优先 `describe(ref)` 读取 `{configured,source,writable,masked}`，回退 `resolve`；任何返回值/历史/issue 都不含明文。`credentialRef` 动态 import 失败时回退 identity 字符串。
- **profileContext**：`profileDirFromContext` 优先 `ctx.get('profileContext').dir`；`profileNameFromContext` 优先 `.name`；保留 env/baseDir/pluginManager/DSH_HOME fallbacks。
- **Runtime 版本**：严格 `semver.valid`；顺序 config override → `DSH_INSTALL_DIR` + sibling app-boot → profile resolve → Electron `resources/app.asar/dsh/node_modules/@deepseek-ai/{dsh,dsh-app-boot}`、`app/dsh/...`、旧布局/desktop-runtime.json/runtime.json → env。`runtimeSource` 保持旧枚举，具体 probe 放 `provenance`。
- **包解析**：`resolveInstalledVersion` 依次注入 resolver(requireFrom)→profile `createRequire`→installation anchors（`DSH_INSTALL_DIR` 父目录 + resources 的 `dsh/node_modules`）。
- **Client loader**：`window.__ModuleLoader__.load`，id=`dsh-junpeng-jia`，仅 `require('react')`；`exports.inject=['slots','locale','remote']`、`exports.apply`；`apply` 先 `await ctx.remote.$mount(TYPERT_REMOTE)`，再注册 styles/locale/effects/slots；Remote 命名空间通过 `ctx.get('remote.junpengjia')` 动态获取；尝试 `ctx.remote.$on('plugin-manager/changed', ...)` 失效缓存。样式只用 Theme.listTokens 14 个公共别名 token 的白名单（当前实现实际用到 13 个）；不 import Harness UI 包；组件由 ErrorBoundary 包裹。

## 6. 验证记录

- `node scripts/verify.mjs`：**33 passed / 0 failed / 0 blocked**。
- `node --test "test/*.test.mjs"`：**1238 tests / 1238 pass / 0 fail / 0 skipped**，Node v24.22.1，12 个文件。
- 分文件：admission 21、signature 19、runtime 25、inspect 56、semver 670、github 140、store 80、settings 105、render 58、service-contract 38、service.integration 22、client.smoke 4。
- 集成测试使用 `test/_mocks` 的 Typert/Schemastery 替身，在临时目录中驱动真实 Service + inspect + store + github（fake pluginManager/credentials/configEditor/fetch）：22 个场景覆盖 overview 汇总、recheck、settings 校验、Token 写入/清除、草稿/预览/确认状态机、去重与额度、脱敏、预算超时、类别资格与自动提交门槛（`category_draft_only`）、runtime-failure、disabled+error 与零匹配 row 等。
- **真实实例验收（DSH 0.3.0-rc.4 Desktop，2026-12-22/23）**：
  - 启用/热重载返回 `application: applied`；Config `include:junpengjia` 为 `schema`；三个 Client 槽位 active；Agent 工具 `junpengjia` status/check/draft 可用。
  - 真实 UI 走查 Compatibility tab、badge、详情 section、设置保存/非法值拒绝、Token 写入掩码/清除、草稿面板和 preview-first 自动提交预览。
  - 实测修复：disabled+`bundle.error` 未计入、草稿响应缺 `repo/repoVia`、长 Issue URL 截断与提示、假 corroboration 启发式、相对路径隐私误报、零匹配 row 假绿、coverage 不当否决等。
  - schema 3 热重载后：自身 `0.3.0` GREEN/clear；red 2 / yellow 0 / green 4 / unknown 0；`dsh-reasoning-effort`、`dsh-searxng` 均 RED、`admission-incompatible`、`[eligible, auto]`、Blockers none；`nudge(draft)` 返回 DRAFTED（`dsh-reasoning-effort` 链接 5961 字符，带精简提示）；`dsh-zgit` GREEN 且无类别。
- 详细清单与快照见 `docs/VERIFY.md`。

## 7. 已知限制与维护边界

1. **跨进程自动提交安全**：单飞锁仅进程内；无跨进程文件锁/WAL 预留。多 Host/崩溃窗口可能取消不确定结果的安全性；自动提交默认关闭。
2. **Node 版本**：manifest 要求 `^24.22.3 || >=26.13.1`；按 DSH 同款 Node 运行与 CI。
3. **状态迁移**：历史 `.junpeng-jia/state.json`（schema 1）迁移已单测；当前状态文件 schema 2，报告缓存按 Report `schemaVersion=3` 校验并丢弃旧报告缓存。
4. **判定边界**：`admission-incompatible` 的 A/B 是同源 policy confirmation（不证明 runtime crash）；`runtime-failure`、`packaging-defect`、`api-defect` 可按单侧证据进入各自类别（runtime-failure autoEligible；静态类别 draft-only）。第三方插件代码不会被执行：宿主行 active、无 `bundle.error` 且静态探测无发现的纯功能/交互逻辑错误会判 green；入口不可读会让静态 API 探测 unavailable，不猜测 fail。
5. **隐私**：Issue/preview/history/state 不得含绝对路径、用户名、会话内容或凭据；`redact.js` fail-closed。
## 8. 安全/隐私红线（回归红线）

- schema 3：confirmed issue category 才可 red；`warn` 不升红；B 不可再算静态清单伪造；`engines.dsh` 存在时 peers 不影响任何状态；unknown 不可显示为兼容。`autoEligible` 只开放 policy-confirmed/runtime-observed 类别；`corroborated` 不再是 gate。
- `eligibility` 必须用 report.eligible/blockers；不可在 service/UI 自行重新推断 red+repo。
- 自动提交只能 `confirmNudge` + 有效一次性 token + settings/token/dedupe/cap/storage 检查；Agent 工具永不自动提交；`nudge(auto)` 永不 `fileIssue`。
- 草稿/预览/重开不占窗不占额度；只有 filed/uncertain 占；uncertain 不自动重试。
- issue/状态/返回不得含绝对路径、用户名、会话内容、Token；`redact.js` fail-closed。
- 只读检测：不执行第三方代码，不安装/更新第三方插件；不修改 profile 配置（由 configEditor 写本插件字段）。
- 不把 `@deepseek-ai/dsh-client-*` 作为运行时 require；Client 单文件零构建。

## 9. 后续回归/隔离环境验收的建议步骤

真实实例验收已于 2026-12-22 完成。后续回归仍建议在用户许可下优先使用隔离 profile/临时 DSH_HOME；若使用当前实例，先确认没有其它会话依赖：

1. 用新的隔离 profile 安装本工作区（绝对路径）；观察安装/启用返回 `application: applied`，检查没有 `incompatible-version`。
2. 只读检查 `Runtime.getVersion()`、`Config.listConfigs {name:'dsh-junpeng-jia'}`、`Tool.listTools`、Client Slots（badge/section/tab） occupants active。
3. 通过真实 Remote/UI 跑：overview、inspect（真实第三方 bundle）、recheck、settings 保存（configEditor 路径）、token set/clear、草稿、auto preview → confirm（仅在测试仓库/测试 token）。
4. 真实浏览器检查 badge/section/tab/设置/预览/错误/空态/中英文/浅深色/窄屏；如实记录。
5. 若出现崩溃，先停止在当前 profile 重试；保存日志并报告，不绕过用户禁令。

## 10. 主要参考

- `docs/API-CONTRACT.md`（Wire 契约）与 `docs/BLUEPRINT.md`（设计/0.3 API 事实）。
- 本机 DSH 0.3.0-rc.4 安装内 README/源码：`@deepseek-ai/dsh-app-boot`（plugin-compatibility.ts、compatibility-preflight.ts、bundle-platform.ts）、`dsh-plugin-manager`（types.ts、listVersionExemptions）、`dsh-config-editor`（edit(entry, change)）、`dsh-credentials`、`dsh-typert-protocol`（remote-methods marker / TypertRemoteService）、`dsh-client-ui-plugin-manager`（slots 契约）、`dsh-client-modules`、`dsh-api-gateway/src/client`。
- `lib/host/vendor/semver/VENDOR.md`（vendored 7.8.6 的来源与许可）。
