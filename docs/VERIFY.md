# dsh-auto-approval 验证记录（2026-12-26）

运行环境：DSH Desktop `0.3.0-rc.3`，profile `desktop`，工作目录 `C:\Users\confu\Desktop\test2`。插件目录 `dsh-auto-approval`，包版本 `0.1.0`。未修改官方 app.asar、未手工修改 profile 的 `cordis.patch.yml` / `package.json`。

## 1. 自动化测试

命令：

```powershell
cd C:\Users\confu\Desktop\test2\dsh-auto-approval
npm test
npm run check
npm pack --dry-run --json
```

结果：

- `npm test`：**58 / 58 通过，0 失败**（输出保存在 `dsh-auto-approval/artifacts/test-output.txt`）。
- `npm run check`：四个入口脚本 `node --check` 全部通过（`artifacts/check-output.txt`）。
- `npm pack --dry-run --json`：退出码 0（`artifacts/pack.json`），打包内容包含：
  `src/client.js`、`src/engine.js`、`src/index.js`、`src/llm-judge.js`、`src/manager.js`、`src/operations.js`、`src/paths.js`、`src/rules.js`、`src/script.js`、`cordis.patch.yml`、`locale/zh.json`、`locale/en.json`、`icon.svg`、`package.json`、`README.md`、`CHANGELOG.md`、`LICENSE`、`docs/VERIFY.md`。

测试分组与覆盖点：

- `test/core.test.js`（20 项）：参数转义/分号转义/正则校验、程序名匹配、范围规则、路径分类、五类操作提炼、脚本拆解（管道/引号/嵌套 shell/重定向/编码命令/cd）、低/中/高自动规则、完全权限、黑名单深查（含脚本子命令与补丁逐文件）、目录/域名/同插件范围授予、脚本普通/全量模式、高危与系统/隐私路径判定、`apply_patch` 混合写删（`mixed` 不提供纯写入目录范围、逐文件风险）、固定参数数量/非脚本 `scriptMode` 校验、独立 `*` 多参数通配符、**截图同款只读 Git 脚本与 npm check 脚本在真实同级 Desktop 项目目录下高级自动允许（不再误判 Desktop 整目录为隐私）**。
- `test/manager.test.js`（26 项）：人工四项决定的会话/单次/永久效果、会话列表移除、永久白名单重载后仍生效、黑名单优先于白名单/自动规则/LLM/完全权限、LLM 允许/拒绝/不确定转人工、文件目录/域名/同插件范围（单次/会话）、脚本普通模式逐条人工审批、脚本全量允许、脚本会话/永久模式的普通/全量差异、规则增删校验、设置校验、中止/卸载取消、会话列表文件持久化与恢复、**会话保存失败回滚且保持待审批、撤销失败保留条目**、LLM 输出解析和流式 mock、配置更新后已显示人工卡立即重评、普通脚本子命令间实时读取最新规则、**会话允许条目自动审批计数（人工批准不计、仅命中自动放行时递增、按条目持久化与恢复、范围/全量脚本/普通脚本外层与子命令分别计数）**、**完全权限/外部级别改变时待审批卡确定性重评且轮询不重复调用模型**。
- `test/host.test.js`（7 项）：真实调用 `src/index.js` 的 `apply`，以真实 Node HTTP 服务器承载插件注册的路由与 mock DSH 服务，验证 `tools/pre-execute`、`approval/request`、`/state` 与 `/decide`、会话列表删除、跨源 403、规则/设置 API、LLM 不确定降级、永久范围与脚本全量授权、完全权限包装、`loader/volatile-update` 立即重评，以及 **GET `/state` 在切换到完全权限或外部修改级别后自动结算已显示的旧审批卡，并回传会话条目的 `useCount`**。
- `test/client.test.js`（1 项）：加载真实 `src/client.js` bundle，验证 `window.__ModuleLoader__.load` 工厂注册、中英文字典键集合一致、样式仅使用 DSH 别名/回退、四个客户端槽位及对应 id/key/order/locale 均正确。
- `test/manifest.test.js`（4 项）：bundle/patch/client/exports/engines 清单、locale 元数据、SVG 图标无脚本/无文本/无背景且尺寸合规、README 关键内容与 CHANGELOG；使用 `semver.satisfies(..., {includePrerelease:true})` 验证 `engines.dsh` 接受 `0.3.0-rc.2/0.3.0-rc.3/0.3.0/0.3.x/0.4.0-alpha.1/1.x`、拒绝 `0.3.0-rc.1`/`0.3.0-alpha.1` 及更早版本。

## 2. 真实安装与宿主激活

步骤：

1. `plugin_manager action=install_bundle target=C:\Users\confu\Desktop\test2\dsh-auto-approval`
   - 首次结果：bundle 已链接并写入 `dependencies`，但插件激活失败：
     `ERR_MODULE_NOT_FOUND: Cannot find package '@deepseek-ai/schemastery' imported from ...\dsh-auto-approval\src\index.js`。
   - 原因：本地目录以 `link:` 方式安装，ESM 按真实路径解析依赖，而工作区一开始没有本地 `node_modules`。属于依赖安装问题，不是 DSH API 不兼容。
   - 修复：在插件目录执行 `npm install --no-audit --no-fund`（安装 `@deepseek-ai/schemastery` 3.19.x 等 3 个包，生成 `package-lock.json`）。
2. 再次 `plugin_manager action=set_plugin target=include:dsh-auto-approval enabled=true`：
   - 返回 `{"application":"applied","warnings":[]}`。
3. 最终代码完成后再次 `set_plugin` 重新组合，仍为 `application: applied`、`warnings: []`。

`plugin_manager action=list_plugins`（offset 260）确认：

```json
{"entryId":"include:dsh-auto-approval","moduleName":"dsh-auto-approval","enabled":true,"fiberPhase":"active","patchId":"dsh-auto-approval"}
```

`cordis_inspect` 查询 `Config.listConfigs`（entry `include:dsh-auto-approval`）：schema 状态正常，`packageDir=C:\Users\confu\.dsh\profiles\desktop\node_modules\dsh-auto-approval`，字段 `level`、`llmEnabled`、`llmUseSessionModel`、`llmProvider`、`llmModel`、`llmTimeoutMs`、`whitelist`、`blacklist` 全部标记 `x-cordis.volatile: true`。修复了嵌套 `scope` 在 schemastery 中默认为必填的问题：`scope: ScopeSchema.default(undefined)`，并用 Node 校验含「无 scope / file-dir / network-domain / plugin-all」的配置均可通过 `Config(...)`。

## 3. 客户端槽位真实注册

通过 `cordis_inspect` 的 Client `Slots.listSubTree` 在运行中的 DSH 客户端注册表确认（四个槽位均曾确认 active；客户端重载后再次查询 `conversation.input.dock` 与 `plugins.bundle.config` 仍为 active；最后一次 Host 重载后 `include:dsh-auto-approval` 仍 active，且 `conversation.input.dock`  occupant 仍 active）：

| 槽位 | 注册 occupant |
|---|---|
| `conversation.input.dock` | `id: auto-approval`, `order: 15`, `registrant: Nv`, `active: true` |
| `conversation.session.panel.section` | `id: auto-approval-session`, `order: 15`, `active: true` |
| `plugins.bundle.config` | `key: dsh-auto-approval`, `active: true` |
| `settings.section` | `id: auto-approval`, `order: 65`, `active: true` |

对应 UI 文案与结构已在 `src/client.js` 中实现：审批卡四个主操作 + 范围扩展/脚本模式；会话面板条目删除；配置页/设置页的级别、LLM、白名单/黑名单增删与摘要。

## 4. 真实运行中可观察到的完全权限行为

当前会话为 Harness 完全权限（`danger-full-access` + `approval: never`）。插件激活后，本会话继续正常执行大量 `pwsh` 工具调用并写入工作区文件，说明：

- `tools/pre-execute` 的完全权限提前放行路径没有阻断正常工具调用；
- 插件的 `approval.request` 服务包装在 `approval: never` 下没有破坏普通工具执行；
- 没有触发人工审批卡（符合完全权限下不调用模型、不弹人工卡的设计）。

无法通过本会话直接逐项观察「非完全权限下人工卡实际点击」，因此该部分由 Host HTTP 接线测试（真实 HTTP + mock DSH 服务）覆盖，详见第 1 节 `host.test.js`。

## 5. 浏览器 / 可视验证的限制与尝试记录

按验证规范优先尝试桌面自动化观察运行中的 DSH 页面：

- `cua.getCapabilities()`：`platform: windows`，accessibility / screenRecording 为 true，`systemInput: false`，桌面未锁定。
- `cua.getApp("DeepSeek Harness")`：返回 `APP_ACCESS_TIMED_OUT`（等待用户授权 CUA 应用访问超时），未获得该应用的 Computer Use 访问。未重试该应用。
- 尝试观察正在运行的 Edge 窗口：`cua_run_code` 45 秒超时。此后停止所有 CUA 调用，未绕过授权或改用脚本合成输入。
- 读取 `agent-browser` 使用指南后尝试 `agent-browser --auto-connect tab` 自动发现运行中的 Chromium/Electron CDP 目标：返回 `No running Chrome instance found`（DSH 桌面进程未暴露自动发现的远程调试端口），未强行重启或干扰用户的 DSH 进程。

其他检查：

- 直接对 `http://127.0.0.1:7650/dsh-auto-approval/state` 发未认证请求返回 HTTP 401（DSH web server 的认证层），属于宿主正常行为；未搜索认证令牌或 Cookie，也未用其他方式绕过认证。
- 因此**未能**完成：真实浏览器中人工审批卡视觉截图、逐按钮点击、配置页/会话面板的实际渲染、明暗主题和窄屏检查、插件图标/详情的渲染确认。上述可视/交互项仍需用户在已认证的 DSH 页面中目视核对。
- 作为替代，在不模拟浏览器视觉的前提下，已做：client bundle 真实工厂注册测试（字典、样式、4 个槽位）、所有源码 `node --check`、实际安装/激活与 slots 注册查询、Host 侧真实 HTTP 路由与审批状态机测试。

后续人工目视核对建议：

1. 刷新 DSH 桌面页面；若客户端未热更新，完全退出并重启 DSH。
2. 打开「设置 → 自动审批规则」，确认级别、模型开关、白/黑名单列表及添加/删除按钮显示正常。
3. 在会话标题栏打开会话信息面板，确认「自动审批」分栏显示空态/会话允许条目与删除按钮。
4. 切到非完全权限（如工作区内修改）并主动触发一次需要审批的操作（例如请求沙箱升权），确认审批卡四选项、范围扩展按钮、脚本普通/全量选项与移动端宽度布局。

## 6. 未改变的用户状态与清理

- 仅把 `dsh-auto-approval` 加入 desktop profile 并启用（用户要求开发插件）；未改动其它插件配置或内置 app.asar。
- 创建测试临时目录 `dsh-auto-approval/artifacts/`、`dsh-auto-approval/node_modules/`、`dsh-auto-approval/package-lock.json`；Host 测试使用 `os.tmpdir()` 下的独立临时 DSH_HOME 并在结束后删除。
- 当前会话的完全权限/审批策略未被修改。

## 7. 独立 UX 审查与修复

通过独立子代理 `ux-review` 对 `src/client.js`、`src/manager.js`、`src/operations.js`、`src/rules.js` 与相关测试做只读审查；阻断项和中等问题均已处理或记录：

- **会话撤销/保存假成功（阻断）**：`persistSessionStore` 不再吞掉落盘错误；`removeSessionEntry`/`addSessionEntry` 写盘失败时回滚内存映射并抛出 `persist-failed`，`resolvePending` 保持待审批不返回成功；`/session/remove` 路由返回 500 JSON。已新增 manager 回归测试覆盖写盘失败回滚与重试。
- **`apply_patch` 混合写删（阻断）**：`operations.js` 逐文件标记 `write`/`delete` 与动作，`kind` 为 `write`/`delete`/`mixed`；`engine.js` 对 `mixed` 逐子操作判定风险与自动规则；`scopeOptionFor(mixed)` 返回 `null`（不提供纯写入目录范围）；客户端逐项显示写入/删除/移动并标明 `mixed`。新增 core 与 client 字典测试。
- **轮询错误不可见**：`ApprovalDock` 即使没有待审批也显示带“重试”按钮的错误条；其他错误提示使用 `role=alert`。
- **规则校验/可用性**：`validateRule` 校验固定参数数量（与客户端参数数量提示一致）、拒绝非脚本程序配置 `scriptMode`；配置页仅对脚本程序显示模式选择、实时显示参数正则数量/不匹配提示；删除按钮带 `aria-label`；radio 组支持方向键与 roving `tabindex`。
- **可选优化**：级别/字段/添加行网格改为 `auto-fit` 响应式；`canPersist=false` 时永久允许/永久扩展按钮禁用并显示提示。
- **会话列表长条目折叠（后续增强）**：会话信息面板中超过 64 个字符的条目默认只显示紧凑摘要与省略号，条目下提供「展开 / 收起」按钮（`aria-expanded`/`aria-controls`）；展开后保留原始换行完整显示，切换会话后恢复折叠。`test/client.test.js` 新增纯函数断言覆盖默认折叠与手动展开文本；实际视觉/点击仍待人工目视核对。
- **保留并记录的限制**：“同插件全部工具”在缺少权威元数据时依赖 MCP 命名或名称前缀推断，存在同前缀不同插件被归为同组的可能；已在 README 的已知限制中说明规避方式（改用精确白名单/核对人工审批卡）。未声称已实现权威工具清单 UI。

## 8. 兼容性范围（Harness v0.3.0 及以上）

- 用户追加要求：插件须兼容 Harness v0.3.0 及以上，并明确举例 `0.3.0-rc2`。`package.json` 已将 `engines.dsh` 从 `^0.3.0-rc.3` 调整为 `>=0.3.0-rc.2`（最低包含 `0.3.0-rc.2`，不包含 `0.3.0-rc.1` / `0.3.0-alpha.*`）。
- 已核实 DSH 的引擎检查为 `semver.satisfies(runtimeVersion, range, { includePrerelease: true })`（`@deepseek-ai/dsh-app-boot/lib/index.js`）。新增 `test/manifest.test.js` 断言（使用 `semver` devDependency）：
  - 接受：`0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.3.0`、`0.3.1`、`0.3.99`、`0.4.0-alpha.1`、`0.4.0`、`0.5.0`、`1.0.0`、`1.2.3`；
  - 拒绝：`0.3.0-rc.1`、`0.3.0-alpha.1`、`0.2.9`、`0.2.0`、`0.1.0`。
- 对 `0.3.0-rc.2` 的实际 npm 发布包（安装到独立 `.scratch/rc2-env`，未触碰 desktop profile）逐项核对插件使用的 API：
  - `dsh-user-approval@0.3.0-rc.2`：`approval/request` waterfall 与 `approval: never` 在 dispatch 前直接返回 `rejected` 的逻辑一致；`allowed-once/rejected/cancelled/unavailable` 词汇一致；
  - `dsh-tool-pwsh@0.3.0-rc.2` / `dsh-tool-fs@0.3.0-rc.2`：仍使用 `sandbox_permissions` + `justification`，升权内部调用 `ctx.approval.request`；`tools/pre-execute` 与 `ToolExecution.definition` 存在；
  - `dsh-tools@0.3.0-rc.2`：`tools.get(name, scope?)`、审批桥接与 `tools/pre-execute` waterfall 一致；
  - `dsh-client-ui-conversation@0.3.0-rc.2` 的 `conversation.input.dock`、`dsh-client-ui-session-panel@0.3.0-rc.2` 的 `conversation.session.panel.section`、`dsh-client-ui-plugin-manager@0.3.0-rc.2` 的 `plugins.bundle.config`（owner `PluginConfigViewProps`）、`dsh-client-ui-settings@0.3.0-rc.2` 的 `settings.section` 均存在；session scope 的 `sessionId` 标准 prop、`locale`/`inject` 注册选项一致；
  - `dsh-client-locale@0.3.0-rc.2` 的 `register(ns, locale, dict)`、`bind` 与 `dsh-client-ui-slots@0.3.0-rc.2` 的注册选项一致；
  - `dsh-llm@0.3.0-rc.2` 的 `prepareCall(config, signal?, configure?)`、`PreparedLlmCall.stream`、`GenerateOptions.system/messages/signal/sessionId` 存在；`agent.model.current()`、`permissionPresets.current(session)`、`sandboxPolicy.resolve({session})`/`workspaceRoot/defaultMode`、`workingDirectory.get(session)`、`session.snapshotEvents()`、`configEditor.edit(entry, change)`、`settings.configure`、`webServer.register({kind:'exact', path, handler})` 均存在；
  - `Cordis ~4.2.0`（实际解析 4.2.1）的 `ctx.on(event, listener, { prepend: true })` 接受对象选项；
  - 依据 `0.4.0-alpha.1` 包内 upgrade-guide 的 `v0.3.0-rc.2` 条目（agent-testing、chat 工具集、CUA、pi-ai 模型目录、fork 持久化等）与 `v0.3.0-rc.1` 条目（CUA bundle 退役）逐项核对，均未命中本插件使用的接口。未在 rc.2 上执行运行实测。
- 对照 npm 上 `@deepseek-ai/dsh@0.4.0-alpha.1` 的 `docs/upgrade-guide` 审计本插件使用的 API：`0.4.0-alpha.1` 的 Cordis listener options 改为 `EventOptions` 对象，本插件已使用 `ctx.on(event, handler, { prepend: true })`；未依赖 auxiliary-model 标题/Timeline 配置、`agentCarrier`、subagent、worktree 或持久化后端等升级项。`0.3.0-rc.4`/`0.3.0-rc.3` 的升级条目未发现命中本插件所用接口。
- **实测边界**：真实运行仅在当前安装的 `0.3.0-rc.3` 完成；`0.3.0-rc.2` 为实际发布包 API/源码逐项静态核对，`0.4.0-alpha.1` 为升级指南/API 审计，二者都不是对应版本的运行实测。剩余版本敏感点为完全权限下对 `ctx.approval.request` 的服务包装；若未来签名变化，包装会安全退化但可能需要适配，已在 README 中说明。

## 9. 本轮增强：规则立即生效、多参数通配符与黑白名单折叠

- **更新规则立即生效（修复用户反馈）**：
  - 根因：主机侧读取 volatile 配置本身是实时的，但 `ApprovalManager` 在每次审批/脚本开始时把 `level/whitelist/blacklist` 复制进 `state`；已显示的人工审批卡和普通脚本的后续子命令持有旧快照。配置页修改会落盘并更新配置引用，但等待中的人工请求不会主动重新评估。
  - 修复：`decideAtomic`/`decideScript` 每次决策前通过 `refreshState` 重新读取当前配置、会话白名单与完全权限；`ApprovalManager.persist` 成功后调度 `reconcilePending`；主机监听 `loader/volatile-update` 以覆盖非本 UI 的 volatile 配置提交。已等待中的原子审批卡在命中新白名单/自动级别时立即自动允许，命中新黑名单时立即自动拒绝；启用 LLM 后立即调用模型，仍不确定则保留卡片；普通脚本在子命令之间使用最新规则。
  - 配置页在顶部也显示「保存设置」按钮及“有未保存的修改”提示，避免只改级别后未在页面下方点击保存而误以为已生效；`node --test` 新增 manager/host 回归测试覆盖白名单、黑名单、级别、启用 LLM、脚本子命令间刷新与 `loader/volatile-update`。
- **参数列表多参数通配符 `*`**：独立匹配项 `*` 匹配 0 个或多个任意参数（如 `node` + `*` 匹配 `node update`、`node install xxx`；`node` + `install；*` 只匹配 `node install …`，不匹配 `node update`）；`.*` 仍只匹配一个参数，`\*` 匹配字面星号。含 `*` 的规则按可变参数处理，跳过固定参数数量校验；主机规则引擎、配置页提示/占位符/示例、README 与 core/client 测试已同步。
- **黑白名单折叠**：`RuleEditor` 对超过 64 个字符的白名单/黑名单规则描述默认折叠为摘要（`…` 结尾），条目下提供「展开 / 收起」按钮，带 `aria-expanded`/`aria-controls`；每个名单标题旁提供「收起名单 / 展开名单」切换整个列表（添加表单保持可见，添加新规则后自动展开）。`test/client.test.js` 新增 `getRuleEntryView` 断言覆盖 64/65 字符边界、默认折叠与手动展开；README/CHANGELOG 同步。
- 最终验证：`npm test` **53 / 53 通过**（该轮）；`npm run check` 与 `npm pack --dry-run` 返回 0。实际可视/点击仍受 CUA 限制，待用户在已认证的 DSH 页面中目视核对（重点：展开/收起按钮、顶部保存按钮、通配符提示）。

## 10. 本次修复：高级自动审批/完全权限仍要求手工授权，以及会话允许自动审批计数

- **用户反馈**：已切到高级自动审批，甚至切到完全权限，但一个已有会话（`session-0e4020a0-aec0-4a2d-9236-bf02dec394cf`）仍弹出人工审批卡；同时要求会话信息框的已人工允许列表为每个操作增加“触发自动审批多少次”计数。
- **真实会话日志定位**：解码 `~/.dsh/sessions/.../session-0e4020a0.../session.v4.jsonl.zstd`（拼接 1050 个 Zstandard 帧）核对 `approval/asked`/`approval/decided`、`permission/preset`、`tool/call`：
  - 用户反馈截图中的 Git 只读脚本（`Write-Output ...; git status --short --branch; git log ...; git config user.name ...`，11 条子命令）与之后的 `npm run check` 脚本，工具参数 `workdir` 为 `C:\Users\confu\Desktop\test\dsh-memory`，而会话创建时工作空间是 `C:\Users\confu\Desktop\test2`。
  - 旧版 `paths.js` 把整个 `Desktop` 列为个人隐私目录，因此高级自动审批把这些 Desktop 上的普通项目路径误判为“访问个人隐私目录 Desktop”，转入人工卡；低/中级同样不能自动放行（低级只允许当前工作空间内）。
  - 另一个待审批卡在会话由工作区内修改切到完全权限（`permission/preset: danger-full-access` + `approval/policy: never`）后仍保持可见，直到用户手动点击——因为旧代码只在审批开始或插件 Config 修改时判断，没有在 `GET /state` 轮询时按最新会话权限重评已显示的卡。
- **修复**：
  - `src/paths.js`：从整个主目录隐私目录列表中移除 `Desktop`；仍保护 `Documents`/`Downloads`/`Pictures`/`Videos`/`Music`/`OneDrive`/`Dropbox`、`.ssh`/`.aws` 等凭据目录及 `.env*`、`id_rsa`、`*.pem`、`secrets.json`、浏览器资料等敏感文件名。桌面同级项目不再仅因位置被拦截；自定义敏感目录可加入黑名单。
  - `src/manager.js`：`reconcilePending` 支持 `sessionId` 过滤与 `allowLlm:false` 的确定性重评；`GET /state` 在返回前对当前会话待审批项执行该重评，因此在完全权限切换、外部级别提交等场景下旧卡会在下一次 600ms 轮询中自动得到 `allowed-once`/`rejected` 或继续等待，且不会反复调用模型。
  - 计数：`ApprovalManager` 在 `decideAtomic` / `decideScript` / 待审批重评中仅当 `session-whitelist` 条目实际命中并放行时递增条目的 `useCount`（一等公民：会话精确条目、范围条目、全量脚本外层条目、普通脚本外层及各子命令条目分别计数；人工批准加入不计；永久/单次/完全权限/自动规则直接放行未用到会话条目不计数）；计数经微任务合并写盘，随 `session-allows.json` 持久化并在恢复后保留；`listSession` 返回 `useCount`，`GET /state` 的 `sessionWhitelist` 直接包含该字段。
  - `src/client.js`：会话信息面板每个允许条目的标签行新增「自动审批 N 次」徽标（`data-auto-approve-count="N"`），短条目与折叠的长条目均可见；中英文新增 `session.autoApproved`/`session.times`。
- **测试**：新增截图同款脚本真实 Desktop 同级 workdir 的高级自动允许、Desktop 项目路径不再隐私但敏感文件名仍隐私、待审批卡在外部完全权限/级别变化时自动结算且轮询不调用模型、会话精确/范围/全量脚本/普通脚本计数与恢复、GET `/state` 回传 `useCount` 等回归测试；`npm test` **58 / 58 通过**，`npm run check` 退出码 0。
- **真实环境复核（已观察到生效）**：`plugin_manager set_plugin target=include:dsh-auto-approval enabled=true` 返回 `application: applied`、`warnings: []`；`list_plugins` 确认 `include:dsh-auto-approval` 为 `active`。插件重载时旧进程中尚未回答的旧卡 `8837cf03…` 被取消（日志 `approval/decided: cancelled`、`SandboxEscalationError/SANDBOX_ESCALATION_CANCELLED`）；随后同一会话（工作空间 `test2`，`workdir` 仍为 Desktop 同级项目 `...\test\dsh-memory`）在 23:03:23 重试 `npm run check` 的 `pwsh` 脚本升权请求（callId `call-3dc69a13-…`，approval id `62500574-…`）时，日志在同一秒内记录 `approval/asked` → `approval/decided: allowed-once`（相隔约 13ms，seq 2044–2046），**没有新的手动审批卡**，`tool/result` 成功（`isError:false`，seq 2048）。这验证了 Desktop 项目路径不再被误拦、高级自动审批在真实会话中自动放行脚本；插件重载后 `approval/asked` 立即被自动决定，无待人工点击。客户端在已认证 DSH 页面中显示计数徽标仍需刷新/重启后目视确认（CUA 仍不可用）。

## 11. 结论

- 功能实现：15 项需求均映射到代码与自动化测试；核心逻辑、Host 接线、客户端 bundle 注册、打包清单、UX 审查问题修复与兼容范围通过验证。
- 安装：DSH desktop profile 中 `include:dsh-auto-approval` 处于 `active`，4 个客户端槽位 active。
- 兼容性：`engines.dsh: >=0.3.0-rc.2`，使用 DSH 同语义的 `includePrerelease` 断言覆盖 `0.3.0-rc.2` 与 v0.3.0 及以上；实际运行验证版本为 `0.3.0-rc.3`；`0.3.0-rc.2` 完成实际发布包 API 静态核对，`0.4.0-alpha.1` 完成升级指南/API 审计。
- 许可：采用 **MITNC-1.1（MIT + No Capture License，SPDX `LicenseRef-MITNC-1.1`）**。上游 v1.1 `LICENSE` 的 SHA-256 为 `0949c23956044756098dd944286457dcaceb2d894a81a5b9e5705468c3a9b35b`，仅将版权人行替换为 `Copyright (c) 2026 suishixingkong`；`package.json` 使用 `"license": "SEE LICENSE IN LICENSE"`。清单测试校验许可标题、SPDX 行与版权人。
- 本轮修复：Desktop 同级项目不再被误判为个人隐私，高级自动审批可自动放行该只读 Git 检查与 npm check 脚本；完全权限/外部级别切换后旧待审批卡在轮询中自动重评；会话允许条目新增自动审批计数并持久化。
- 待人工目视：实际浏览器中的 UI 渲染与交互点击、会话面板新增的「自动审批 N 次」徽标（受 CUA 授权超时限制，非代码或安装失败）。

## 12. 2026-12-27：会话允许列表按最新授权优先展示

- **需求**：对话右侧信息面板的「本会话已人工允许」列表反转展示顺序，让最新授权显示在最前面。
- **展示顺序**：`src/client.js` 的 `newestSessionEntries` 仅反转面板展示副本，不改 `ApprovalManager` 的内部规则顺序、匹配或持久化顺序；新增授权在顶部，删除和轮询刷新后仍保持倒序。`test/client.test.js` 覆盖三条授权的展示顺序、原数组不变及空值处理；`README.md` 与 `CHANGELOG.md` 同步说明。
- **验证**：本轮 `npm test` 通过（58 / 58），`npm run check` 退出码 0；运行中的 `conversation.session.panel.section` 仍确认由 `auto-approval-session` 注册且 active。

## 13. 2026-12-27：中级自动审批范围扩展

- **需求**：中级自动审批允许网络访问、插件工具以及常见工具。
- **中级规则实现（`src/engine.js`）**：保留黑名单最高优先级、系统/隐私路径保护和既有高危模式检查；在此基础上，中级放行非高危网络操作（工具级 `web_fetch`/`web_search`，以及 `Invoke-WebRequest`、`git clone` 等脚本内网络命令）、插件工具、非高危的其它/常见工具及脚本子命令。低级仍不放行网络、插件工具和未知其它命令；高级判定不变。中级与高级在文件系统边界仍有差异：中级对系统路径只读也拦截，高级可自动放行不涉及系统修改的系统读取。
- **验证证据**：`test/core.test.js` 覆盖中级放行普通网络、插件工具、常见工具、只读 Git 检查与 11 条子命令的 clone-and-inspect 脚本，同时覆盖 `curl ... | iex`、强制推送、格式化卷、修改注册表、通配高危删除、系统/隐私路径和进入隐私目录仍不自动允许；`test/manager.test.js` 验证中级由确定性规则直接返回 `allowed-once`，不调用 LLM、不产生待审批卡。`npm test` **59 / 59 通过**，`npm run check` 退出码 0；`test/client.test.js` 校验配置页中英文中级说明包含网络访问、插件工具、常见工具。
- **运行时重载**：因源码修改后需要让 Host 重新加载，调用 `plugin_manager set_plugin(include:dsh-auto-approval)` 先启用、再停用、再启用（后两步 `changed:true`、`application:applied`、`warnings:[]`）；`list_plugins` 确认 `include:dsh-auto-approval` 为 `enabled:true`、`fiberPhase:active`。profile 配置保持 `level:medium`、`llmEnabled:true`、黑白名单为空、未禁用。所有行为验证以源码单测、管理器和客户端注册测试为准；当前两个活跃会话均为 Harness 完全权限，未在真实中级会话中另发一次网络/插件调用做在线抓取验证。
- **文档**：配置页中英文说明、`README.md` 权限表/脚本风险说明/已知限制、`CHANGELOG.md` 已同步。
