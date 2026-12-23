# dsh-junpeng-jia

[English](./README.md) | 中文

[![npm](https://img.shields.io/npm/v/dsh-junpeng-jia.svg)](https://www.npmjs.com/package/dsh-junpeng-jia)
[![npm downloads](https://img.shields.io/npm/dm/dsh-junpeng-jia.svg)](https://www.npmjs.com/package/dsh-junpeng-jia)
[![license](https://img.shields.io/npm/l/dsh-junpeng-jia.svg)](./LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-0.3.0--rc.4-4f6bff)](https://github.com/deepseek-ai/deepseek-harness)

**dsh-junpeng-jia** 是一个 **DeepSeek Harness（DSH）插件**：为 **DSH 第三方插件兼容性检查、证据化问题分诊与预览优先的 GitHub 更新请求（Issue 草稿）** 而生。它常驻 DSH 的 **插件** 页面，对照当前运行的 Harness 版本检查已安装的第三方插件，聚合根因、说明证据，并把已确认的问题整理成可直接发给维护者的 GitHub Issue 草稿——全程不执行第三方插件代码。

> **它回答一个问题：** 当前第三方插件与正在运行的 DSH 版本是否确实不兼容？证据是什么？是否值得向上游发起更新请求？

## 为什么选择 dsh-junpeng-jia

- **只读检测**：读取清单、解析已安装版本、静态扫描入口文本、观察 Plugin Manager / Loader 事实；不导入、不执行第三方插件代码，也不安装、升级、启停其它插件。
- **Schema 3 根因类别资格模型**：问题按 `admission-incompatible`、`runtime-failure`、`packaging-defect`、`api-defect` 分类并分别按充分证据确认。单侧实测运行失败或确定性静态缺陷不必等待“双侧同时失败”。
- **草稿与自动提交分流**：`eligible` 仅表示可以准备人工审核的 Issue 草稿；`autoEligible` 更严格，只开放给 DSH 政策确认的准入拒绝和实测运行期失败。纯静态类别为 draft-only。
- **可解释根因**：finding 聚合到稳定 cause key，带 expected / actual、A/B 侧证据、覆盖情况与可复现的诊断摘要。
- **预览优先的提交流程**：草稿生成不触网、不占去重窗口与每日额度。自动提交需要显式开启设置、保存 Token、重新预览、一次性短期确认令牌、去重/额度检查和健康持久化状态。
- **原生 DSH 界面**：插件详情页的兼容性 badge 与完整证据 section；兼容性 tab 支持汇总筛选、搜索、排序、批量检测、设置、Token 管理与草稿历史。
- **零运行时依赖**：纯 ESM Host 代码与单个零构建 Client 文件；内置 vendored semver 以对齐 DSH 准入规则。

## 快速开始

**在 DSH 会话里使用 `plugin_manager`：**

```json
plugin_manager install_bundle {"target": "dsh-junpeng-jia"}
```

**在带有 `dsh` 命令的终端里：**

```sh
dsh plugin --profile desktop add dsh-junpeng-jia
```

也可以直接从 GitHub 仓库或本地检出安装：

```json
plugin_manager install_bundle {"target": "https://github.com/zukunftsholz/dsh-junpeng-jia"}
```

安装后打开 DSH 的 **插件** 页面：**兼容性** 标签页会列出所有第三方 bundle 并执行检测；每个第三方插件的详情页会出现兼容性徽章与证据 section。

## 问题类别与提交流程

| 类别 | 确认证据 | 人工草稿 | 自动提交 |
| --- | --- | --- | --- |
| `admission-incompatible` | 声明的 `engines.dsh` / DSH peer 不接纳当前运行时，或 DSH 报告 `incompatible-version` | 可以 | 仅当 DSH 自己拒绝准入（policy-confirmed） |
| `runtime-failure` | 当前 Loader 行失败，或 Plugin Manager 报告非平台类运行错误 | 可以 | 可以 |
| `packaging-defect` | bundle patch / 平台、client 声明或 client 导出无效 | 可以 | 仅当 DSH 确认（policy-confirmed） |
| `api-defect` | 必需静态 `inject` 服务或声明的 client external 模块缺失 | 可以 | 不可以（仅草稿） |

准备 Issue 还需要：已解析 GitHub 仓库、未启用 runtime 版本覆盖、未使用版本豁免。`report.eligible`、`report.autoEligible`、`report.issueCategories` 与 `report.blockers` 由 Host 一次算出，UI、Agent 工具和催更流程统一读取。

## 0.3.0 新特性

- **Schema 3 根因类别资格模型**：取代旧的“双侧同时 fail + 同一根因”统一门槛；新增 `issueCategories`、`issueCategory`、`autoEligible`，旧 schema 2 报告缓存自动丢弃。
- **适配 DSH 0.3.0-rc.4**：`engines.dsh: ^0.3.0-rc.4`、Node `^24.22.3 || >=26.13.1`，接入当前 Config editor、凭据服务、profile context、Remote 稳定 marker 与插件管理 UI slot。
- **按类别生成 Issue 模板**：兼容性、运行期激活、打包、静态 API 四类标题/摘要/复现步骤，同时保留根因表、证据表、环境信息、建议修复与脱敏。
- **全新 Client 工作台**：兼容性 tab 汇总筛选、搜索、排序、带进度/停止的批量检测；设置面板、Token 输入与预览确认流程。
- **更严谨的证据模型**：计入禁用 bundle 的当前拒绝错误、只信真实观测的 Loader 行、移除启发式关联、长草稿链接按 6000 字符预算精简，并加强路径与凭据脱敏。

## 环境要求与兼容性

| 项目 | 要求 |
| --- | --- |
| DeepSeek Harness | `engines.dsh: ^0.3.0-rc.4`（已在 DSH Desktop `0.3.0-rc.4` 验证） |
| Node.js | `^24.22.3 \|\| >=26.13.1`（与 DSH 0.3 一致） |
| 包 peers（不参与本插件自身准入） | `@deepseek-ai/cordis ~4.2.0`、`@deepseek-ai/schemastery ~3.20.0`、`@deepseek-ai/dsh-typert-protocol >=0.3.0-rc.4 <0.4.0-0` |
| 运行时依赖 | 无；vendored node-semver `7.8.6`（ISC，位于 `lib/host/vendor/semver`） |
| 许可证 | MIT |

**验证状态：** 33 项静态门禁与 1238 项离线 Node 测试通过；bundle 已在真实 DSH Desktop `0.3.0-rc.4` 实例加载并走通 Client 槽位、兼容性 tab、badge/section、设置保存、Token 写入/清除、Agent 工具 `status`/`check`/`draft` 与 schema 3 报告/草稿流程。详见 [`docs/VERIFY.md`](docs/VERIFY.md)。

## 安装

仓库根目录即包根目录。

### npm（推荐）

```sh
dsh plugin --profile desktop add dsh-junpeng-jia
```

或在 DSH 会话中：

```json
plugin_manager install_bundle {"target": "dsh-junpeng-jia"}
```

### GitHub 或本地检出

```json
plugin_manager install_bundle {"target": "https://github.com/zukunftsholz/dsh-junpeng-jia"}
```

本地安装时传入包含 `package.json` 的目录的**绝对路径**：

```json
plugin_manager install_bundle {"target": "C:\\absolute\\path\\to\\dsh-junpeng-jia"}
```

**本地链接 / 开发：** 安装本地目录会把 profile 链接到该检出（`pnpm link:` 风格）。修改代码后通过 `plugin_manager` 重新组合即可生效，无需重装；不要手工编辑 profile 的 `package.json` / `cordis.patch.yml`。

**变更后重载：** 用 `plugin_manager` 对 `include:junpengjia` 行执行 `set_plugin`（`enabled: true`，entry id 以 `list_plugins` 精确返回为准），随后刷新插件页面；检查返回的 `application`，若为 `restart-required` 则重启 Desktop。

安装后：

- 每个第三方插件详情页增加兼容性 **badge**；
- 详情页增加兼容性 **section**（类别、根因、覆盖、发现、草稿/催更操作）；
- 插件页增加 **兼容性** 标签页（搜索、筛选、排序、批量检测、设置与历史）。

卸载/禁用与其他 bundle 相同：对 `junpengjia` bundle/row 禁用或卸载即可；如需清理本插件自己的状态，可删除 `<profile>/.junpeng-jia/`。

## 功能一览

- **四层只读探测**：manifest 声明与打包规则、peer 解析、入口静态 `inject` 与 client external 模块、Plugin Manager / Loader 观测。
- **四类根因资格**：`admission-incompatible` / `runtime-failure` / `packaging-defect` / `api-defect`；支持 `draft-only` 与 `autoEligible` 分流。
- **受控 Issue 草稿**：按类别生成标题与正文，附环境表、根因表、失败证据、复现步骤与修复建议；长链接安全截断并提示复制完整正文。
- **预览确认**：`previewNudge` 只读生成一次性确认令牌（10 分钟）；`confirmNudge` 校验设置、Token、存储、报告签名、仓库、正文摘要、去重、每日额度与在途锁；Agent 工具的 `nudge` 永不提交。
- **凭据与隐私**：Token 只读不回显、只经凭据服务存取；Issue/preview/history/state 不落本机路径、用户名、会话内容、Token 或原始 Loader 诊断。

## 文档

- [API 契约](docs/API-CONTRACT.md) — 10 个 Remote 方法、Report schema 3、Nudge 流程的状态机与阻断码
- [设计蓝图](docs/BLUEPRINT.md) — 判定模型、Host/Client 接线与维护红线
- [验证记录](docs/VERIFY.md) — 门禁、离线测试矩阵与真实验收快照
- [交接说明](docs/HANDOFF.md) — 当前版本摘要、环境事实与已知限制
- [Releases](https://github.com/zukunftsholz/dsh-junpeng-jia/releases) — 版本与发布资产

## 许可

MIT，详见 [LICENSE](./LICENSE)。vendored node-semver 为 ISC 许可，见 `lib/host/vendor/semver/LICENSE`。
