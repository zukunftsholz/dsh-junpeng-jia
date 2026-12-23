# 验证计划与验收清单（v0.3.0 · DSH 0.3.0-rc.4）

> 目标环境：DeepSeek Harness **0.3.0-rc.4**（Desktop），目标 profile `desktop`（`%USERPROFILE%\.dsh\profiles\desktop`），工作区 `C:\path\to\dsh-junpeng-jia`。
> 字段契约见 [`API-CONTRACT.md`](API-CONTRACT.md)；设计见 [`BLUEPRINT.md`](BLUEPRINT.md)。
> **结果口径**：§0 于 2026-12-16 回填静态/离线结果，2026-12-22 在用户明确许可后回填真实实例验收；也可参见 [`HANDOFF.md`](HANDOFF.md) 的快照。后续变更必须重跑并更新。自动化测试全部离线（注入 fake fs/clock/fetch/服务），**不得使用真实 Token、真实维护者仓库或真实网络**。

## 0. 实测快照（2026-12-22 更新；静态/离线 + 真实实例）

| 项目 | 通过标准 | 最终结果 |
| --- | --- | --- |
| `node scripts/verify.mjs` | exit `0`；0 failed / 0 blocked | **33 passed / 0 failed / 0 blocked**（exit 0） |
| `node --test "test/*.test.mjs"` | 0 fail；0 cancelled；skip 需逐项说明 | **1238 tests / 1238 pass / 0 fail / 0 skipped**（Node v24.22.1，12 个文件） |
| 分文件用例数 | — | admission 21、signature 19、runtime 25、inspect 56、semver 670、github 140、store 80、settings 105、render 58、service-contract 38、service.integration 22、client.smoke 4（合计 1238） |
| 纯 Node Service 集成（真实 Service/inspect/store/github + mock runtime） | 全流程无 DSH 实例 | **22/22 通过**（临时目录 + fake pluginManager/credentials/configEditor/fetch；包含 confirmNudge filed/failed/uncertain、草稿/去重/额度、Token 不回显、超时预算、路径脱敏、每日台账、disabled+error 的红项草稿、零匹配 row 不假绿） |
| 真实重载 / recompose | `plugin_manager` 返回 `application: applied` | **通过**：`set_bundle dsh-junpeng-jia enabled=true` → `applied`；修复后 `set_plugin include:junpengjia enabled=true` → `applied`（热重载多次） |
| `Runtime.getVersion()`（运行实例） | `0.3.0-rc.4` | **通过**：运行实例为 `0.3.0-rc.4` |
| Config `listConfigs` | entry 存在、schema 可投影 | **通过**：`include:junpengjia`、`status:"schema"` |
| 真实 Agent 工具 | 含 `junpengjia` 且输出 schema 3 报告 | **通过**：`status`/`check`/`nudge(draft)` 实测；6 个第三方 bundle，修复后 red 2/eligible 2/green 4/yellow 0/unknown 0（schema3 后：red 2/eligible 2/autoEligible 2） |
| Client Slots / 真实 UI | 三个槽位 active、可见可交互 | **通过**：`junpengjia-tab`/`-badge`/`-section` 均 active；真实 DSH Desktop 2560×1528 深色中文界面走查 Compatibility 汇总/筛选/排序、详情 badge、完整 section、设置面板、草稿面板、自动提交预览 |
| 真实第三方 bundle 报告 | 与真实 pluginManager 数据一致 | **通过（含修复后与 schema 3 热重载）**：`dsh-reasoning-effort@0.8.1` RED/eligible/auto `admission-incompatible`（20 fail、10 causes、A+B 同 key），`dsh-searxng@0.4.0` RED/eligible/auto（4 fail、2 causes），`dsh-zgit`/`dsh-full-throttle`/`dsh-sekaisync-connect`/自身 GREEN；Agent 工具实测 `status` 显示 flags `[eligible, auto]`、`check` 显示 `Issue categories: admission-incompatible`、`Eligible for an issue draft.` 与自动提交提示，真实 `nudge(draft)` 返回 `DRAFTED`（`dsh-reasoning-effort` schema 3 下 URL 5961 字符，完整正文仍保留）；详见 §C–E |
| 设置保存 / 真实 configEditor.edit | 真实 configEditor.edit + 持久化 | **通过**：UI 保存默认设置写入 profile `cordis.patch.yml` 的 `junpengjia` 行；改 `renudgeAfterDays=31` 保存后配置同步；非法 `0` 被拒且配置不变；已恢复 30。未执行应用重启 |
| Token 写入 / 清除 / 真实 credentials | 真实 credentials 服务 | **通过**：占位 Token 写入后显示“已配置/来源凭据文件/可写”且仅掩码；清除后恢复“未配置/无”并提示；未留测试 Token |
| 草稿 / 自动提交预览 | eligible red 可生成草稿；自动提交默认关闭 | **通过**：真实 `dsh-searxng`、`dsh-reasoning-effort` 返回 `DRAFTED` 并生成 GitHub new-issue 预填链接；修复后 UI 显示目标仓库与来源；`dsh-reasoning-effort` 链接 5769 字符（完整 body 10406），带精简提示；真实默认设置下自动预览显示 `auto_disabled`/`draft_only`/`token_missing`，无确认按钮、无请求 |
| 状态文件迁移/损坏/内存模式 | schema 2 | 纯 Node 测试通过；真实 profile 的 `.junpeng-jia/state.json` 由插件正常读写（有测试草稿记录与报告缓存），未手工损坏/迁移 |
| 已知限制 | 见 §J | 已逐项列明（跨进程锁、静态探测/模型边界等） |

> 结果口径：上表只记录实际执行过的命令/测试。真实实例验收已完成。验证中修复的缺陷：disabled+`bundle.error` 被丢弃导致真实不兼容插件永远不可催更；草稿结果缺 `repo/repoVia`；超长草稿 URL；两处假 corroboration 启发式；`containsSensitivePath` 相对路径误报；`admission.observed` 假绿；版本准入 cause 被无关 coverage 一票否决。
>
> **2026-12-23 schema 3 调整**：按用户要求把“必须 A+B 同时 fail 且同根因”的旧门限改为 `issueCategories` 按根因类别定资格（`admission-incompatible` / `runtime-failure` / `packaging-defect` / `api-defect`）。`eligible` 表示可准备人工 Issue 草稿；`autoEligible` 只开放 policy-confirmed 的准入拒绝与 runtime-observed 失败，静态类别为 draft-only（`category_draft_only`）。`REPORT_SCHEMA_VERSION=3`、`engineVersion=3`。旧 schema 2 报告缓存被丢弃。`corroborated` 仅保留为诊断；不再有 `cause_not_correlated` blocker。该轮离线：**1238/1238 tests + 33/33 verify**；真实实例回归见 §C–E。

---

## A. 静态门禁（无需安装）

```powershell
cd C:\path\to\dsh-junpeng-jia
node scripts/verify.mjs
node --test "test/*.test.mjs"
```

- Node 24 不接受裸目录参数（`node --test test/` 会报 “Cannot find module …\test”）；统一用带引号的 glob。Node 版本要求见 `package.json`：`^24.22.3 || >=26.13.1`。
- `scripts/verify.mjs` 退出码：`0` 全部通过；`1` 存在真实失败；`2` 有检查因文件尚未落盘而 BLOCKED。**交付前必须 `0` 且没有 blocked**。
- 门禁覆盖（零依赖、只静态读取、不执行插件代码，不触网）：
  1. **清单**：`name`、`version`（0.3.0）、`type: module`、`main`、`exports`（`.`、`./client`、`./package.json`、`./locale/*.json`、`./icon`）、`dsh.bundle.patch`（`./cordis.patch.yml`）、`dsh.client.platform: web`、`files` 与各目标存在、`engines.dsh ^0.3.0-rc.4`、`engines.node ^24.22.3 || >=26.13.1`、peers（cordis `~4.2.0`、schemastery `~3.20.0`、dsh-typert-protocol `>=0.3.0-rc.4 <0.4.0-0`）、npm 可发布元数据（非 `private`、`author`、`keywords`）。
  2. **bundle patch**：内容含 `junpengjia` 行。
  3. **contract**：可 import；常量；`REMOTE_METHODS` 为 10 个方法；`REMOTE_PARAMETERS` 与单标识符形参对应；codes/layers；DEFAULTS 与 Config schema 一致。
  4. **源码**：`sources.present`；全部 `lib/**/*.js` 通过 `node --check`；Client 不 import Harness UI 内部包；Client `TYPERT_REMOTE` 方法与参数同 contract；Host service 实现 10 个方法且使用稳定 remote marker；`index.js` 注册工具与服务；vendored semver 完整；Client 只使用允许的 14 个主题 token（不含被禁止的旧 token/硬编码颜色）；ZH/EN 字典 key parity；无障碍静态断言（真实按钮/label、aria、focus-visible 等）。
  5. **locale 文件**：`locale/en.json` 与 `locale/zh.json` 的 `meta.title/description` 均存在、key 一致。
  6. **icon**：大小与良构、无脚本的 SVG。
- 负向控制（建议每次改动门禁后做一次，不提交）：临时改坏一个期望（如把 Client 描述符里删掉 `recheck` 或把 `engines.dsh` 改为旧范围）应得到 exit `1`；恢复后再次 exit `0`。

## B. 单元/集成测试矩阵（`node --test "test/*.test.mjs"`）

> 实际套件如下（2026-12-22：12 个文件、1238 个用例全部通过）。全部用注入的 fake clock/fs/fetch/pluginManager/credentials/loader 或临时目录，不依赖真实网络、真实 profile 或运行中的 DSH。

| 套件 | 必测点 |
| --- | --- |
| `test/semver.test.mjs` | vendored semver 与 DSH 安装包的 oracle golden 对照（同版本、includePrerelease、空备选 OR、非法预发布标识等）；预发布参与匹配；`validRange('')===false` 语义；`workspace:^/~/*` 仅作 peers 特例；`runtimeLine`。 |
| `test/admission.test.mjs` | 准入矩阵：`engines.dsh` 存在时 peer 不参与；无 engines 时仅 DSH peers；`workspace:^/~/*` 视为当前运行时、其他 `workspace:` 不满足；`engines` 非对象/`engines.dsh` 非字符串/`peerDependencies` 非对象/peer range 非字符串 → 畸形；空/非法/`workspace:` engines 不兼容；预发布；精确 `name@version` 豁免与运行时列表；`declaredRequirements`/`unmetRequirements`/`evaluateAdmission` 结构。 |
| `test/inspect.test.mjs` | 分级表全部组合（含 `unknown`）：A/B 各状态、运行时未知、仅 A fail、仅 B fail、warn 不升级、A unknown+B pass→unknown、A fail+B unknown→yellow、A unknown+B fail→yellow；`verdictReason`；Factor B 仅观测（disabled→unknown；不生成静态 `observed:true` 的 `dsh.denied`）；根因聚合与关联（`incompatible[]` 按 requirement 关联、空 `incompatible` 按 unmet、row failed→runtime-api/activation、bundle error→packaging/manifest）；`corroborated` 与 `eligibility`；blockers 全集与顺序；覆盖（`probe`/`coverage.complete`，skip 不算 pass，超时 → A unknown/无 fail 时、coverage false）；`dsh.bundle.patch` 字符串/数组/缺文件/越界；`dsh.bundle.platforms`；签名 v2 稳定性（warning/派生 code/补丁号无关；cause/范围/版本相关）与 legacy v1 一致；`dedupeSignature` 与 `inspectBundleSync` 同源。 |
| `test/runtime.test.mjs` | `versionOf` 严格 `semver.valid`（拒绝 `0.3.0xyz`）；`DSH_INSTALL_DIR` + sibling `dsh-app-boot`；Electron `resources/app.asar/dsh/node_modules/@deepseek-ai/{dsh,dsh-app-boot}` 与 `resources/app/...`；`runtime.json`/env fallback；`profileContext.dir`/`name` 优先与旧 fallback；`resolveInstalledVersion` 的 `profile → installation → resolve → unknown` 来源；注入 resolver；不越界/不抛异常。 |
| `test/store.test.mjs` | schema 2 空状态（含独立 `daily` 台账）；v1（或无 schema）`nudges`/`signatures` 迁移保留、旧 `reports` 丢弃；字段白名单与 scrub；上限（100/500/200）；`filed`/`uncertain` + legacy 写两把 key、`drafted`/`failed`/`blocked`/`duplicate` 不占；`occupyDedupe`；`countIssuesToday` 只计 `filed+uncertain`、本地日历日、边界与 cap，且不受 100 条草稿历史淘汰影响；`dedupeFor` 窗口边界/自定义天数/URL/number/outcome；`cacheReport` 身份匹配与 TTL、身份只持久化 SHA-256 摘要、scrub；损坏文件备份重建与 `corrupt-backup-failed`；写入/rename/mkdir/read 失败的 `status()` 降级；memory 模式（无 profileDir）；临时文件清理；日志/状态无绝对路径。 |
| `test/github.test.mjs` | 脱敏对抗：Windows 盘符（反/正斜杠、带空格未加引号、单/双引号/反引号）、UNC、`\\?\` 扩展路径、裸 `Users\...`、POSIX 根、`~`、`file:` URL（win/posix/server）、URL userinfo、UUID、控制字符；幂等；`containsSensitivePath` 不误报普通散文/表格/相对路径/正常 URL；`parseGithubRepo` 各种 GitHub 形式与拒绝项；`resolveRepo`（repository 对象/字符串、bugs.url、homepage 顺序）、`resolveRepoFromSource`（git+https/ssh、scp、github:、拒绝本地路径/tarball/非 GitHub）、`resolveRepoFor` 优先级（override > manifest > source；非法 override 回退）；`draftUrl` 编码与非法 owner/repo→null；`buildIssue` 标题/正文各章节（Root causes 表、Failed checks 去重、Environment、Declared requirements、Steps、Suggested fix、Notes）与脱敏；`fileIssue` 201/401/403/404/410/422/429、本地无 token/空草稿/非法 owner、unsafe 不发请求、timeout、网络异常、5xx/其它 HTTP、无 fetch；`FILING_OUTCOMES`。 |
| `test/settings.test.mjs` | 105 项：`validatePatch` 每个可写字段的合法/非法类型、边界（1/3650、1/100）、`runtimeVersionOverride` 严格 SemVer/空串（拒绝前导 `v`）/build metadata、`tokenRef` 规则、`repoOverrides` 非法键/原型污染键/非法包名/非 GitHub 值/规范化；未知字段忽略；无可写字段报错；任一非法整体拒绝并给 `fieldErrors`；`normalisePatch` 兼容包装；`validateToken`；`renudgeDaysOf`/`dailyCapOf` 回退。 |
| `test/render.test.mjs` | 58 项：`renderReport`（grade/verdictReason、A/B、blockers、根因/证据、findings、eligible）；`renderStatus`（runtime/profile/每 bundle 摘要、summary、truncated、warnings、storage、error 的空态/有数据状态）；`renderPreview`；动态字段脱敏；截断/上限；未知形状不抛。 |
| `test/service-contract.test.mjs` | 38 项静态契约：10 个 Remote 方法与 `REMOTE_PARAMETERS` 单标识符形参、prototype 稳定 marker、无装饰器 hack、`fileIssue` 仅在 `confirmNudge`、`nudge` 不直接提交、`index.js` 具名导出/无 `confirmNudge` 调用、`saveSettings` 优先 `configEditor.edit` 且仅缺失时回退 `settings.update`、`setToken` 不回显、`engines.dsh ^0.3.0-rc.4`。 |
| `test/service.integration.test.mjs` | 18 项离线集成（真实 Service/inspect/store/github + `test/_mocks` 的 Typert/Schemastery 替身 + 临时 profile + fake pluginManager/credentials/configEditor/fetch）：overview 汇总/过滤、red/green/yellow/unknown、inspect/recheck 缓存、saveSettings configEditor + 字段校验 + repo override、Token 写入/清除/设置就绪视图、draft 零网络且不占窗、auto preview→`preview_required`→一次性 token→filed、4xx failed、网络 uncertain、重复/过期 token、v1+v2 签名与额度、agent `runToolAction` 只给草稿/PREVIEW ONLY、悬停的 listPlugins/clientGraph 被 `checkTimeoutMs` 约束、缓存的 identity/错误不泄路径、100 条草稿不挤掉每日额度、profile 未知告警。 |
| `test/client.smoke.test.mjs` | 4 项无 DOM 的 Client 冒烟：用 vm + fake React 执行真实 factory/apply，验证 10 个 Remote descriptor、locale 注册、`$on`、三槽位注册与 effect 清理；用 fixture overview 渲染 Tab（初始/完整/pluginManager 不可用/致命错误/空）、Badge（bundle/row/官方/null）与 Section（idle/loaded red）不抛错，抓出未定义标识符类渲染崩溃。**不是浏览器/DOM 渲染测试。** |

> 没有单独的 `test/index.test.mjs` / `test/tool.test.mjs`：`runToolAction` 在 `service.integration.test.mjs` 覆盖；Client 由 `scripts/verify.mjs` 静态检查、`node --check` 与 `client.smoke.test.mjs` 的无 DOM fake-React 渲染冒烟覆盖，**仍没有浏览器/DOM 渲染或真实槽位测试**。`test/semver.test.mjs` 670 项；“semver golden” 逐字节来自安装内 semver@7.8.6。

约定：不允许 `only` 遗留；不允许测试依赖执行顺序；时间/随机数可注入（token 用随机但断言形状）；不写真实路径进断言以外的持久产物。

## C. 真实安装 / 重载验证（DSH 0.3.0-rc.4）

> **执行状态（2026-12-22）：已执行（真实 desktop profile，用户明确许可）。** 用 `plugin_manager set_bundle target=dsh-junpeng-jia enabled=true` 启用返回 `application:"applied"`（此前 profile 依赖已存在但不在 bundles 列表）；后续修改后用 `set_plugin target=include:junpengjia enabled=true` 热重载多次，均 `applied`。未出现崩溃或 `incompatible-version` 拒绝。真实 `Runtime.getVersion` 为 `0.3.0-rc.4`。

未来只有在**新建的隔离 profile / 临时 DSH_HOME / 临时环境**中并取得用户明确许可后，才按以下步骤验收（安装形态以实际返回为准，不要假设当前 profile 已链接本工作区）：

1. 在隔离环境准备新的 profile 与独立 `DSH_HOME`，用该隔离实例的 `plugin_manager install_bundle` 安装工作区绝对路径（本机 `dsh` CLI 未必在 PATH；不要手工编辑当前 profile 的 `package.json`/`cordis.patch.yml`，不要运行 pnpm 修改当前 profile）。
2. 只看安装/启用返回体：`application: "applied"` → 生效；`"restart-required"` → 记录原因并在隔离环境重启后复核；`"failed"` → 读 `error.diagnostic`，不覆盖 profile 其它内容。
3. 在隔离环境确认：`dsh-junpeng-jia@0.3.0` 在 bundle 列表中；没有 `incompatible-version` 拒绝；`overview.warnings` 不出现 `plugin-manager-unavailable`；`Runtime.getVersion()` 为 `0.3.0-rc.4`。
4. 打开隔离实例的 Web GUI，在 Plugins 页面检查三个槽位；如隔离实例不可用或再次崩溃，立即停止并记录日志，不要在当前实例重试。

> 本节每一步的结果必须另行写入验证记录；本次未取得任何真实运行结果。

## D. 注册与能力验证（`cordis_inspect`，只读）

> **执行状态：已执行（2026-12-22，只读）。**

1. Host `Runtime.getVersion` → `0.3.0-rc.4`（通过）。
2. Host `Config.listConfigs` `{name:"dsh-junpeng-jia"}` → entry `include:junpengjia`，`status: "schema"`（通过）。
3. 真实 Agent 工具可用并通过新子会话实际调用 `junpengjia` 的 status/check/draft（未单独调用 `Tool.listTools` 读取目录）。
4. Client `Slots.listSubTree` root 依次为 `plugins.detail.badge`、`plugins.detail.section`、`plugins.tab` → `occupants` 含 `junpengjia-badge` / `junpengjia-section` / `junpengjia-tab`，`active: true`（通过）。
5. Client `Theme.listTokens` 运行时对照与 Client `Service` 方法目录列举未单独执行；通过静态门禁与真实 UI/Agent 行为间接确认。

## E. Agent 工具与功能验证（与 UI 共用 Service）

> **执行状态：已执行核心路径（2026-12-22）。** `status`、`check`、`nudge(draft)` 实际通过 Agent 工具调用；`nudge(auto)` 未通过工具实际调用（UI 预览路径已单独验证）。

> 工具调用走 Host 的同一 `JunpengjiaService`；`nudge` 永不自动提交。

1. `junpengjia {action:"status"}` → 实测输出 runtime `0.3.0-rc.4`、profile `desktop`、6 个第三方 bundle，修复后 red 2 / yellow 0 / green 4 / unknown 0 / eligible 2，State storage disk healthy（通过）。
2. `junpengjia {action:"check", name:"dsh-junpeng-jia"}`（若自身在列表）→ 不应为 red；`engines.dsh ^0.3.0-rc.4` 满足当前运行时。再检查真实第三方插件（如 `dsh-zgit`、`dsh-searxng` 等已安装项）：输出 v2 Report 的 verdict、blockers、root causes；核对 Factor B 是否来自真实观测（bundle error / row failed）。
3. 实测：`dsh-reasoning-effort`（RED eligible）与 `dsh-searxng`（RED eligible）的 `nudge(draft)` 返回 `DRAFTED` + GitHub 草稿 URL + 标题/正文；修复前对 yellow 项返回 `BLOCKED` + `not_red, unobserved_runtime`。未观察到网络 POST；`dsh-reasoning-effort` draft URL 由 14,643 字符降为 5,769（精简提示，完整正文 10,406 字符）。重复 draft 成功且仅作为 `duplicate` 提示。
4. `junpengjia {action:"nudge", name:"<bundle>", mode:"auto"}` → 在 autoNudge 就绪、无阻断时也只能得到 `PREVIEW ONLY — open Plugins → Compatibility to review and confirm. Nothing has been filed.`；绝不在返回中出现 `FILED`；工具不能调用 `confirmNudge`。
5. `history()`（UI 或只读检查）不含任何 agent 造成的 `filed`；草稿记录为 `drafted`。

## F. 设置 / Token 验证

> **执行状态：已执行核心路径（2026-12-22）。** 真实 UI 设置面板保存通过 `configEditor.edit` 写入 `cordis.patch.yml`；非法值被拒；占位 Token 写入显示掩码并成功清除。

1. 真实 UI 打开 Compatibility tab 的**设置**按钮 → 面板出现：可写字段、只读 `checkTimeoutMs`/`maxBundles`、Token 区、自动提交就绪状态（通过）。
2. 逐项保存：`autoNudge`、`draftOnly`、`renudgeAfterDays`、`maxIssuesPerDay`、`runtimeVersionOverride`、`repoOverrides`（JSON 文本）、`tokenRef` → 成功返回最新 `SettingsView`；`overview.settings` 同步变化；重载/重启后保持。
3. 实测 `renudgeAfterDays: 0` → UI 提示“无法保存设置，请修正标出的字段后重试。未保存任何修改。”，profile 仍为 31（当时值），随后恢复 30 并保存成功（通过）。other invalid cases by unit tests.
4. `runtimeVersionOverride` 设为另一合法版本 → 下一次 `overview`/`inspect` 立即采用（缓存失效）；该期间 `eligible:false` 且有 `runtime_override` blocker；清空后恢复真实探测。
5. 凭据：真实 UI 输入占位 Token → 状态“已配置 / 来源：凭据文件 / 可写”，输入框清空且仅显示掩码；提示“Token 已保存，不会回显内容”。点击清除后状态“未配置 / 来源：无”并提示“Token 已清除”。测试后未留 Token。
6. 若真实凭据服务不可用/不可写：`setToken` 返回可读错误，UI 显示；不得显示假成功。

## G. 催更（自动）预览确认与失败分支

> **执行状态：真实 UI 默认配置的自动预览已执行。** 实测默认 `autoNudge=false`、`draftOnly=true`、无 Token 时，自动预览显示 `auto_disabled` / `draft_only` / `token_missing` 阻断、无可确认按钮；可复制标题/正文/链接或仅生成草稿。`preview→confirm→filed/failed/uncertain` 由离线集成测试覆盖。

> **只在测试仓库验证**（通过 `repoOverrides` 把测试 fixture 的仓库指向自己的测试仓库，或使用已有测试仓库）。不要向真实维护者仓库自动提交。自动化测试不携带真实 Token。

准备：一个能产生 **eligible** 报告的目标（red、有 GitHub repo、证据完整、无 override/豁免、corroborated）；`autoNudge:true`、`draftOnly:false`；在 `tokenRef` 下配置有 `issues` 写权限的测试 Token；存储为健康可写磁盘模式。

1. **预览**：`previewNudge(name,'auto')`（或 UI 打开预览）→ `preview.autoReady:true`、`autoBlockers:[]`、`daily.allowed:true`、`confirmationToken` 非空、`expiresAt≈now+10min`、`repo/title/body/draftUrl` 正确且显示来源（override 时突出）；`history` 条数不变；无网络请求。
2. **`nudge(name,'auto')`** → `outcome:'preview_required'`，`url:null`、`number:null`，带 `preview`；无历史新增、无签名写入、无 POST。UI 展示预览面板（仓库、标题、正文、草稿链接、blockers、autoBlockers、每日计数），有明确的确认按钮与取消/重新预览。
3. **确认**：UI 确认后调用 `confirmNudge(name,'auto',confirmationToken)` → 成功 `outcome:'filed'`，带 `url`/`number`，GitHub 上真实出现 issue（仅测试仓库）；`history` 新增 `mode:'auto', outcome:'filed'`；`signatures` 同时出现 v2 key 与 v1 key（同值/同时间）；`countIssuesToday` 的 `count` +1。
4. **一次性/过期/篡改**：token 缺失、已用、已过期（prune 后）、名称不匹配 → `blocked`、`reason:'preview_invalid'`（message 为 stale 提示；`preview_expired` 仅保留为兼容词，正常流程不可达）；`mode` 不是 auto → `reason:'mode_not_auto'` 且不消耗 token；仓库/签名/标题正文变化后确认 → `repo_changed`/`signature_changed`/`content_changed`（缺失或不可用仓库统一 `repo_changed`），均不发 POST。
5. **重复**：成功后再次 `previewNudge(name,'auto')` → `duplicate:true`、`existingUrl`/`existingNumber`、`allowedAt`、`autoBlockers` 含 `dedupe_open`、`confirmationToken:null`；`nudge(auto)` → 降级 `drafted`（带 duplicate 字段）；新 token 即使存在，确认也 `blocked reason:'dedupe_open'`；不发送第二次 POST。
6. **每日上限/并发**：把 `maxIssuesPerDay` 设为 1 并已有 1 条 `filed`/`uncertain` → 预览 `autoBlockers` 含 `daily_cap`、`daily.allowed:false`；无法确认。并发两次确认同一 token 只可能一次继续；不同 token 对同一 `owner/repo|package` 并发 → 一个进入、另一个 `blocked reason:'in_progress'` 或（锁内）`dedupe_open`，总计一次 POST。
7. **确定性失败**（可用注入 fetch 的单测覆盖 401/403/404/410/422/429；真实环境仅测试仓库）：`outcome:'failed'`、`url` 为草稿退路、`draftFallback:true`、`failure.uncertain:false`；历史 `failed`；**不写签名、不占额度**；UI 显示可操作原因（如重新输入 Token/检查权限）。
8. **不确定结果**（单测注入网络异常/超时/5xx；真实环境慎用）：`outcome:'uncertain'`、`draftFallback:true`、`failure.uncertain:true`、message 提示可能已到 GitHub；历史 `uncertain`、`uncertain:true`；**写 v2+v1 签名并占额度**；不自动重试；再次预览显示 `dedupe_open`，需用户自行到仓库确认。
9. **设置/存储变化**：预览后通过本插件 `saveSettings` 修改 `autoNudge`/`draftOnly` 会调用 `invalidateAll()` 清空预览 token，因此旧 token 确认得到 `reason:'preview_invalid'`（需重新预览）；若设置仅由外部直接改动而 token 仍在，则得到 `settings_changed`；删除 Token → `token_missing`（前提 token 未被清理）；存储不可用 → `storage_unavailable`；任何情况均不发 POST。
10. **隐私守卫**：构造会被 `containsSensitivePath` 命中的报告（单测/受控 fixture）→ 预览 `draftUrl:null`、`title:''`、`body:''`、`blockers` 与 `autoBlockers` 均含 `privacy_blocked`，消息说明已拦截；不返回或生成草稿正文中的敏感内容；不 POST。
11. **Agent 工具**：§E 已确认永不 filed。

## H. UI 走查清单（真实浏览器；无浏览器控制时如实标注）

> **执行状态：已执行（2026-12-22，真实 DSH Desktop 2560×1528、深色、中文）。** 已验证：Compatibility tab 汇总/筛选卡/搜索/排序/插件卡片，badge，详情 section（A/B 证据卡、覆盖层、根因、按钮、历史、仓库映射），设置面板，草稿面板（生成、仓库来源、标题/正文、复制/打开按钮展示），自动提交预览（阻断与仅生成草稿）。

- **留痕**：截图（浅色/深色、中/英、宽屏/≤640px/320px 容器、badge/section/tab/设置/预览/确认后/错误/空态），记录控制台是否有未捕获异常。
- **状态矩阵**：loading、fatal error（含重试）、pluginManager 不可用、profile/存储降级、空列表、筛选无结果、`unknown`（runtime/coverage）、green、yellow、red-eligible、red-ineligible（blockers 可见）。各状态在主界面/ badge / tab 一致且互不冒充。
- **Badge**：仅非官方 bundle 与 row subject 显示；loading/error/unknown/green/yellow/red 可区分；`aria-label`/`title`。
- **Section**：GradeTag + verdict；Factor A/B 卡片（状态、计数、前 3 原因）；primary/all causes 与 per-side evidence；四层覆盖（status、probe、counts、note）；findings 折叠；未核验提示；按钮“深度检测/重新检测”调用 `recheck`；“复制诊断摘要”等待剪贴板成功后才显示已复制，失败时提供可手选文本；催更按钮：draft 生成并展示 issue 标题/正文/链接/复制；auto 走预览面板 + 确认；无 eligible 时按钮禁用并**可见文字**说明 blockers；repo override 输入/保存/清除并刷新报告；最近匹配当前签名的 nudge 记录与链接。
- **Tab**：标题/描述/设置齿轮；汇总卡片可筛选；搜索（name/title/repo）；排序；行信息（标题、版本、仓库、A/B 标签、等级、根因摘要、最近检测、stale/truncated）；`openPackage` 打开详情（不存在则不显示该操作）；行内检测/重检、生成草稿/预览；批量“全部检测”有 `role=progressbar` + `aria-valuenow`、最多并发 3、失败计数、部分成功提示、可停止（若实现）；刷新重读清单/历史；空态区分；底部最多 5 条历史 + 隐私声明。
- **设置面板**：见 §F；保存成功/失败 `role=status`/`alert`；Token 不预填；逐字段错误；只读项展示。
- **i18n**：中文主流程无未翻译英文正文/按钮/错误/阻断原因；未知 code 回退原文；ZH/EN 切换；日期/相对时间使用 `Intl` 且带完整时间提示。
- **可达性/响应式**：键盘 Tab 顺序、Enter/Space、可展开、`:focus-visible` 可见；真实 `<button>/<summary>/<label>/<input>`；`aria-live` 通知；进度 `aria-valuenow`；触控目标 ≥32px；320px 不横向溢出；长标题/仓库/长正文换行或滚动；`prefers-reduced-motion` 下无动画；颜色不是唯一状态载体；浅/深主题对比度目测/工具检查。
- **主题**：只出现公共 14 token 的视觉效果；无硬编码色；暗色/高对比正常（forced-colors 为可选项）。

## I. 隐私 / 安全测试清单

1. **脱敏对抗**（单测 + 人工预览）：Windows 盘符/带空格未加引号/带引号路径、UNC、扩展长度路径、`/Users/...`、`/home/...`、`~` 路径、`file:` URL（含 `\\server`）、URL userinfo、控制字符、伪 `sk-…`/PAT 样字符串、当前用户名/profile 目录 → 在 issue 标题/正文、preview、draft、history、状态缓存、诊断摘要、错误 message 中均不出现原文；`containsSensitivePath` 命中时 `fileIssue` 不发请求（`unsafe`），预览/草稿 `privacy_blocked`。
2. **Token 边界**：注入假 credentials/fetch，断言 Token 只出现在凭据写入调用与 `Authorization` 头；不在任何返回值、状态文件、history、preview、issue 正文、错误对象、日志、URL query 中；`setToken('')` 清除；非法 token 拒绝且不回显。
3. **草稿/预览零网络**：注入 fetch spy，调用 `previewNudge`、`nudge(draft)`、`nudge(auto)`（含 preview_required 与降级）→ 0 次 fetch；只读/历史检查；`history` 仅在 drafted 时新增。
4. **保存与存储**：非法设置不写入；`configEditor.edit` 抛错时不落盘并返回错误；损坏状态文件被备份且 `storage` 不健康；memory 模式下自动提交被禁且 UI 有警告；状态文件无绝对路径、无 Token、无未清洗 Loader 文本；日志同样脱敏。
5. **旧签名保护**：旧 v1 记录仍在并阻挡重复；v2 提交同时写两把 key；不存在清空全部签名的 Remote 方法；`invalidateAll`/清缓存不动账本。
6. **静态安全**：`scripts/verify.mjs` 的 no-harness-ui-imports、theme-token、dictionary parity 等；`lib/host/vendor/semver` 与上游逐字节一致（除 `package.json` 声明），无额外依赖。
7. **不执行第三方代码**：代码审查确认探测只做文件读取/文本解析/服务存在性查询/Plugin Manager 与 Loader 只读查询；不调用第三方插件导出的函数，不 import 第三方插件模块。

## J. 已知限制（必须随最终验证报告列出）

- **跨进程状态锁**：仅单 Host 进程内提交单飞 + 原子写；多 Host 同时写仍可能互相覆盖或重复提交（自动提交在存储不健康时 fail-closed，但多进程并发不在此保证内）。
- **静态探测边界**：`inject` 会静态识别入口文本中的数组字面量 `export const inject = [...]` 与对象字面量 `{ required: [...], optional: [...] }`（注释中的假声明被忽略）；其它动态/导入式写法不猜测，给出 `symbols.inject-missing` info，层保持 `probed`、可 green。必需服务存在且服务表/`serviceKeys` 与 client graph 均不可用时只记 note，不伪造 fail，但 symbols probe=unavailable、coverage 不完整、无 fail/warn 时侧为 unknown；入口**实际不可读**同样 unavailable。只有可靠识别出的必需服务缺失或 client external 缺失才是 fail。运行时行为只依据 Plugin Manager/Loader 观测。
- **`dsh.bundle.patch`/`platforms` 的最终形态以 0.3.0-rc.4 行为为准**；若某些插件使用未支持的导出/打包变体，入口可能被本插件判为不可读并产生 `manifest.entry-unreadable` info。对 version-admission/packaging cause 已不再因此阻断资格，但 symbols 层的覆盖仍不完整。
- **判定模型的结构性边界（schema 3 后）**：版本范围类的 A/B 仍是同一 manifest/runtime 的两次实现（同源 policy confirmation，不是独立运行崩溃证据）；`admission-incompatible` 不再要求独立 runtime fail。`runtime-failure` 可用 A pass+B fail 直接成立并 autoEligible；静态 `packaging-defect`/`api-defect` 单侧成立且 draft-only。仍不能覆盖：宿主行 active、无 bundle.error 且静态探测无发现的纯功能/交互逻辑错误（会 green）；第三方插件代码从不执行。
- **长草稿链接**：GitHub/browser 对 URL 长度有约 8KB 的常见上限；`draftUrlInfo` 用 6000 字符预算精简 URL 中预填的正文并提示“复制完整正文”，完整 `issue.body`（及 API 提交）不截断。
- **自检**：`dsh-junpeng-jia` 在已安装列表中会被正常检测；其自身 `engines.dsh ^0.3.0-rc.4` 必须匹配当前运行时，否则升级验收失败。
- **i18n** 仅 zh/en；其它语言回退 en。
- **真实环境可能仍存在旧 profile 状态**（`.junpeng-jia/state.json` schema 1）：首次运行会迁移 `nudges/signatures` 并丢弃旧缓存；验收时确认迁移后签名窗口仍阻挡旧提交。
- 本计划不覆盖 DSH 之外的环境（Web/CLI 自定义 profile 的 `profileContext` 行为需另行复测）。

## K. 回滚

1. `plugin_manager` 禁用或移除 `dsh-junpeng-jia`（如 `remove_bundle`），必要时重新组合/重启 Desktop；这不会影响其它插件。
2. 本插件自有状态位于 `<profile>\.junpeng-jia\`（`state.json` 与可能的 `state.json.corrupt-*`）。默认可以保留；若需彻底清理/回退到 0.1.0，先备份再删除该目录（0.1.0 不识别 schema 2 状态）。
3. 注意：**0.1.0 的 `engines.dsh` 不接受 DSH 0.3.0-rc.4**，不能在 0.3 运行时上回滚到 0.1.0 并加载；在 0.3 上回滚意味着禁用/卸载本插件，或回退整个 DSH 运行时。
4. 若通过 `repoOverrides` 指向了测试仓库，回滚/清理后恢复原来的设置（或删除 override）。
