# dsh-auto-approval

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE)

DeepSeek Harness（DSH）自动审批插件：把每一次审批请求统一提炼成「程序名 + 参数列表」，支持分级自动审批、文件/文件夹访问权限、永久白/黑名单、会话允许列表、程序级一键允许、目录/域名/同插件范围扩展、脚本普通/全量允许，以及可选的 LLM 模型审批。

- 声明兼容 DSH `>=0.3.0-rc.2`（`engines.dsh`；按 DSH 的 `includePrerelease` 语义接受 `0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0`、`0.3.x`、`0.4+`、`1.x`，不包含 `0.3.0-rc.1` / `0.3.0-alpha.*` 及更早版本）
- 实际运行验证版本：DSH Desktop `0.3.0-rc.3`；另对 `0.3.0-rc.2` 的实际发布包完成所用 API 逐项静态核对，并对照 `0.4.0-alpha.1` 升级指南完成审计（未在 rc.2 / 0.4 上做运行实测，详见“兼容性与版本范围”）
- 插件包名：`dsh-auto-approval`
- 宿主入口：`src/index.js`；浏览器入口：`src/client.js`
- 许可：MITNC-1.1（MIT + No Capture License，源码可见；见 [LICENSE](LICENSE)）
- 本地目录安装与已安装 profile 通过 `link:` 关联；开发环境测试：`npm test`

## 功能总览

| # | 能力 | 实现位置 |
|---|---|---|
| 1 | 人工审批提供「单次允许 / 本会话内允许 / 永久允许 / 拒绝」，以及程序级的「本会话允许该程序 / 永久允许该程序」 | 人工审批卡 `conversation.input.dock` |
| 2 | 会话信息面板显示本会话人工允许的操作并支持逐条删除（不含单次/永久） | `conversation.session.panel.section` 的「自动审批」分栏 |
| 3 | 配置页管理永久白名单、黑名单、自动级别与模型设置；黑名单最高优先 | 插件详情页 `plugins.bundle.config` 与设置页 `settings.section` |
| 4 | 所有操作提炼为程序名 + 参数列表；参数用分号分隔的多个正则匹配 | `src/operations.js`、`src/rules.js` |
| 5 | 操作分为文件、网络、脚本、Agent 插件工具、其它五类 | `src/operations.js`、`src/script.js` |
| 6 | 脚本分普通允许（逐条审批子命令）与全量允许（临时放行全部子命令，黑名单除外） | `src/manager.js`、`src/script.js` |
| 7 | 文件操作可额外允许目录及子目录的同类操作（单次/会话/永久） | 人工审批卡「范围扩展」、`file-dir` 范围规则 |
| 8 | 网络操作可额外允许网址所属域名及子域名（单次/会话/永久） | 人工审批卡「范围扩展」、`network-domain` 范围规则 |
| 9 | Agent 插件工具可额外允许同插件全部工具（单次/会话/永久） | 人工审批卡「范围扩展」、`plugin-all` 范围规则 |
| 10–13 | 低级（默认）/中级/高级自动审批 | `src/engine.js`、`src/paths.js`、`src/script.js` |
| 14 | 可选 LLM 模型审批：指定模型或会话当前模型；不确定转人工 | `src/llm-judge.js`、配置页 |
| 14/15 | 决策顺序与 Harness 完全权限例外 | `src/manager.js`、`src/engine.js`、`src/index.js` |
| 16 | 分级路径规则：`.dsh` 普通数据及其隐私例外；DeepSeek Harness 程序目录只读放行、写入转人工 | `src/paths.js`、`src/engine.js`、`src/script.js` |
| 17 | 文件/文件夹访问权限模块：按路径配置读/修改/创建/删除的允许或拒绝，多规则合并、拒绝优先 | `src/access.js`、`src/manager.js`、配置页 |

## 使用方式

### 1. 人工审批卡

当操作需要人工审批时，输入框上方会出现审批卡，显示操作类别、程序名、目标路径/网址、脚本文本与规范化的参数列表。

- 固定四个主选项：**拒绝、单次允许、本会话内允许、永久允许**，并额外提供两个程序级选项：
  - **本会话允许该程序**：本会话直接放行该程序的所有操作，相当于把 `{ program: 程序名, params: "*" }` 加入会话白名单，参数 `*` 匹配任意数量的参数。若是脚本程序（`pwsh`、`bash`、`sh`、`zsh`、`cmd`、`terminal`），同时使用 `scriptMode: "full"`，其子命令不再逐条弹卡。
  - **永久允许该程序**：把 `{ program: 程序名, params: "*" }` 永久写入白名单配置（脚本程序同样附带 `scriptMode: "full"`），后续会话继续生效。
  - 两个程序级选项仍受黑名单与访问权限拒绝约束；它们的授权条目会出现在会话信息面板/永久白名单中，可像其他条目一样删除。程序级授权范围比“本会话内允许/永久允许”更宽，请确认程序本身可信后再选择。
- **单次允许**：只允许当前请求，不写入任何名单。
- **本会话内允许**：写入当前会话的允许列表，可在会话信息面板中查看和删除。
- **永久允许**：写入插件配置的永久白名单，后续会话继续生效。
- 文件操作额外显示「范围扩展：允许目录及其子目录的同类操作」，提供**单次扩展 / 本会话扩展 / 永久扩展**。同类指读取、写入/修改或删除中的同一类。
- 网络操作额外显示「范围扩展：允许访问某域名及其子域名」，同样提供单次/本会话/永久三种扩展。
- Agent 插件工具额外显示「范围扩展：允许同插件下全部工具」，同样提供单次/本会话/永久三种扩展。
- 脚本操作额外显示「脚本允许方式」：
  - **普通允许**（默认）：脚本内的每条命令仍分别经过黑名单、自动规则、名单、模型与人工审批。
  - **全量允许**：为本次脚本执行临时放行全部子命令，但仍先检查黑名单；脚本内任一子命令命中黑名单都会整段拒绝。
- 详细操作信息可在「程序名与参数列表」折叠区查看；`apply_patch` 会逐文件标记动作（写入/删除/移动）与 `mixed` 混合类型，混合写删不会以“纯写入”呈现。

### 2. 会话信息面板

在对话页打开 DSH 自带的**会话信息面板**（会话标题栏第一个面板按钮）。面板新增「自动审批」分栏：

- 「自动审批」分栏注册的 `order` 为 `400`，排在 DSH 内置后台任务（`background-jobs`，`order: 300`）之后；即使本会话已允许大量操作，后台任务仍保持在面板上方可见。
- 列出所有通过人工审批选择「本会话内允许」的条目，包括范围扩展（目录、域名、同插件）和脚本的普通/全量模式；展示时按授权时间倒序排列，最新的授权始终在最前面（仅在面板展示时反转副本，不改变内部规则顺序与持久化顺序）。
- 「本会话已人工允许」整组列表默认折叠，分栏内只显示标题与授权数量；点击标题栏可展开或收起整个列表（标题栏同时显示「展开列表 / 折叠列表」）。切换会话后恢复默认折叠。
- 每个条目显示「自动审批 N 次」计数：仅当该会话允许条目**实际命中并自动放行一次操作**时 +1。人工批准加入列表的那一次不计入；由黑名单、完全权限、自动级别或永久白名单直接处理而未用到该会话条目的不计入。脚本普通模式下外层条目与各子命令条目分别计数；全量脚本只计外层脚本条目。计数随会话允许列表持久化，重启插件后保留。
- 展开整组列表后，较长条目（超过 64 个字符）仍默认折叠为紧凑摘要并以省略号结尾，条目下方显示「展开」按钮；点击后显示完整命令/内容，按钮变为「收起」。短条目直接完整显示；条目级的展开/收起只影响命令查看，不修改授权；切换会话后恢复默认折叠。
- 每条右侧有「删除」按钮，删除后后续请求不再自动允许。
- **不显示**「单次允许」和「永久允许」；永久允许在插件配置页管理。
- 会话允许列表按会话 ID 持久化到 `~/.dsh/storages/<profile>/dsh-auto-approval/session-allows.json`，插件重载或宿主重启后可恢复。

### 3. 插件配置页

入口有两个，内容相同：

- **设置 → 自动审批**（`settings.section`）
- **插件 → dsh-auto-approval 的详情页配置区**（`plugins.bundle.config`，摘要显示当前级别、名单/访问规则计数与模型开关）

配置项：

1. **自动审批级别**：低级 / 中级 / 高级（默认低级）。
2. **模型审批（LLM）**：启用开关、使用会话当前模型或填写提供方/模型、超时（3–120 秒）。
3. **文件 / 文件夹访问权限**：为文件或文件夹添加规则，选择目标类型（文件 / 文件夹）、权限（读 / 修改 / 创建 / 删除，可多选）和效果（允许 / 拒绝），并支持多条规则及删除；详见下文「文件 / 文件夹访问权限模块」。
4. **永久白名单**：列表、删除按钮，以及「程序名 + 参数正则/通配符列表 + 可选脚本模式」添加表单。超过 64 个字符的规则描述默认折叠为摘要并以省略号结尾，条目下方提供「展开 / 收起」按钮；名单标题右侧的「收起名单 / 展开名单」可以折叠或展开整个条目列表（添加表单仍保持可见）。
5. **黑名单**：列表、删除按钮，以及「程序名 + 参数正则/通配符列表」添加表单。黑名单优先级最高，规则同样支持长条目默认折叠与「展开 / 收起」、整个名单「收起名单 / 展开名单」。
6. 所有设置保存后立即生效（volatile 配置）；修改范围不会直接改写用户 profile 文件，而是通过 DSH 配置编辑器提交。对已经显示的人工审批卡，更新级别、访问权限规则、白名单、黑名单或模型配置会立刻重新评估：新规则/白名单/模型允许会使其自动通过，新黑名单或拒绝规则会使其自动拒绝，模型仍不确定则保留卡片。普通脚本执行到后续子命令时同样读取最新规则，不需要等待下一轮或重启插件。切换会话的 Harness 权限预设（例如从「工作区内修改」切到「完全权限」）或由外部写入新级别/访问规则时，客户端每 600ms 的状态轮询也会按最新权限、访问规则与级别确定性地重评待审批卡，已符合条件的旧卡会自动消失而无需手动点击。

## 审批决策顺序

对每个审批请求（`approval/request`）：

1. **黑名单**：检查操作本身与脚本的全部子命令；命中立即拒绝——高于白名单、自动规则、模型审批和完全权限。
2. **文件/文件夹访问权限**：按操作的目标路径和所需权限评估用户配置的规则。任一适用规则为「拒绝」则直接拒绝；若某个操作的每个具体目标/动作都被至少一条「允许」规则覆盖且没有拒绝，则直接允许。拒绝高于完全权限、白名单、自动规则、模型和人工选择；被规则直接允许的操作不再调用模型。
3. **Harness 完全权限**：会话处于 `danger-full-access + approval: never`（界面显示的「完全权限」预设）时，除黑名单和访问权限拒绝外直接允许，不调用模型、不弹人工卡。
4. **白名单**：命中会话白名单或永久白名单（含范围规则）则自动允许。
5. **自动审批规则**：符合当前低级/中级/高级规则则自动允许。
6. **模型审批**（若启用）：模型返回 `allow` 自动允许；`reject` 自动拒绝；`uncertain`、超时、调用失败或格式非法都回到人工审批。
7. **人工审批**：显示人工审批卡，按用户选择授予或拒绝。

脚本不会绕过这个流程：其他路径的脚本先整体检查黑名单/全量授权/全部子命令是否可自动允许；普通模式最终逐条审批脚本内命令，每条子命令都重新走完整流程。规则更新时，已处于等待中的人工审批请求（包括脚本外层卡片与子命令卡片）会按最新配置重新判定；每次子命令决策也会刷新当前配置。

## 自动审批级别

| 级别 | 自动允许 | 仍需模型或人工 |
|---|---|---|
| **低级（默认）** | 工作空间内文件的读取、创建、修改、删除、搜索；完全位于工作空间内的只读/无副作用脚本命令与安全文件命令 | 工作空间外文件；网络；插件工具；其它操作；含未知命令的脚本；任何黑名单命中 |
| **中级** | 低级 + 工作空间外**普通**文件的读取、写入/新建、删除；非高危网络访问（如 `web_fetch`、`web_search`、`Invoke-WebRequest`、`git clone`）；插件工具；其它常见工具及脚本子命令（如 `git branch/log/ls-files`、`Select-Object`、`exit`） | 系统目录/文件（即只读也不自动允许）；个人隐私文件及切换到隐私目录；删除根/通配高危；下载即执行、强制推送等网络/脚本高危模式；格式化卷、修改注册表等其它高危操作 |
| **高级** | 除高危外基本全部允许：普通网络访问、非高危脚本、插件工具、其它核心工具、普通文件系统操作 | 删除所有文件（根目录、主目录、工作空间、磁盘、通配/动态目标递归删除）；修改系统文件/程序、注册表、服务、启动项、防火墙、账户、磁盘或电源；读写个人隐私/凭据文件；下载即执行等脚本高危模式 |
| **完全权限** | 除黑名单与访问权限拒绝外全部允许（Harness 自带预设） | 黑名单与访问权限拒绝 |

中级与高级目前都对非高危网络访问、插件工具和其它常见工具放行；区别主要在文件系统边界：中级对系统路径只读也不自动允许，高级可自动放行不涉及系统修改的系统读取。两者仍不自动允许修改系统文件/程序、读写个人隐私/凭据文件或其它已知高危操作；黑名单始终最高优先。

### 路径与风险判定

- **系统目录/程序**：Windows（`Windows`、`Program Files`、`Program Files (x86)`、`ProgramData`、盘符根目录、启动/恢复/回收站等）；Unix/macOS（`/etc`、`/usr`、`/bin`、`/sbin`、`/lib*`、`/boot`、`/dev`、`/proc`、`/sys`、`/var/lib`、`/opt`、`/System`、`/Library`、`/Applications` 等）。**DeepSeek Harness 程序目录例外**：不再归为系统/程序目录，详见下文。
- **个人隐私**：用户主目录下的 `Documents`、`Downloads`、`Pictures`、`Videos`、`Music`、`OneDrive`、`Dropbox`，`.ssh`、`.gnupg`、`.aws`、`.azure`、`.kube`、`.docker`、浏览器资料/凭据目录，以及 `.env*`、`id_rsa`/`id_ed25519`、`*.pem`/`*.key`/`*.pfx`、`credentials`/`secrets`/`passwords`/`tokens`、`Login Data`、`Cookies` 等敏感文件名。**工作空间内的文件通常不受个人隐私规则拦截**（可被黑名单单独禁止；`.dsh` 下的受保护例外见下文）。**`Desktop` 不再整体视为隐私目录**：开发者常把项目放在桌面（包括与当前工作空间同级的其他项目），只凭位于 `Desktop` 不会在高/中级被拦截；桌面上的凭据/密钥/敏感文件名、浏览器资料等仍按隐私规则保护。若你希望把某个桌面项目或目录也当作隐私区域，可将其加入黑名单。
- **脚本层**：解析引号、`;`、换行、`&&`、`||`、管道、重定向、PowerShell 脚本块、`$(...)`、嵌套 `pwsh -Command`、`bash/sh -c`、`cmd /c` 与 `-EncodedCommand`。无法静态解析或未知的脚本内容不会无条件自动放行：低级转模型/人工；中级与高级会放行未命中已知高危模式的命令，因此仍需注意混淆内容可能漏检（见已知限制）。

### 用户主目录 `.dsh` 与 DeepSeek Harness 程序目录

- **`~/.dsh`**：在中级与高级自动审批中不再整体视为个人隐私。`~/.dsh` 自身及普通子目录/文件按普通用户数据处理（中级允许读取、创建/写入、删除等非高危操作；低级的工作空间边界不变）。以下内容仍是例外，继续按个人隐私保护，中级/高级自动规则不直接放行：
  - `~/.dsh/sessions` 目录及其全部子目录/文件（会话历史）；
  - `~/.dsh` 下任意名为 `cordis.patch.yml` 的文件（包括各层/profile 的配置文件）；
  - `~/.dsh` 下任意名为 `.credentials.yaml` 的凭据文件。
- **DeepSeek Harness 程序目录**：不再属于系统/程序目录，也不再命中系统路径高危判定。识别的默认安装位置包括 Windows 任意盘符的 `Program Files\DeepSeek Harness`、`Program Files (x86)\DeepSeek Harness`、`%LOCALAPPDATA%\Programs\DeepSeek Harness`，以及 Unix 的 `/opt/DeepSeek Harness`、macOS 的 `/Applications/DeepSeek Harness.app`。
  - 中级与高级自动审批**允许读取**这些程序目录下的文件与列目录（包括直接文件工具和脚本中的只读子命令）。
  - 对其中文件的**修改、创建、删除**（`write`/`edit`/`apply_patch` 的写删动作，以及 `Set-Content`、`New-Item`、`Remove-Item` 等脚本写命令）仍不自动放行，需要人工审核（开启模型审批时先经模型，不确定再转人工）。这是默认自动规则；如果在该目录上显式添加“允许修改/创建/删除”的访问权限规则，规则允许会按下一节的优先级覆盖默认级别。
  - 黑名单仍然最高优先；Harness 完全权限预设会跳过这里的默认只读限制，但访问权限拒绝仍会拦截（预执行与审批服务包装层都会检查）。

## 文件 / 文件夹访问权限模块

配置页的「文件 / 文件夹访问权限」模块把规则保存在插件配置的 `accessRules` 数组中（由 DSH 配置编辑器持久化）。每条规则为：

```json
{ "path": "D:\\A", "target": "folder", "permissions": ["read", "modify"], "effect": "allow" }
```

- `path`：必填绝对路径（支持 `~` 展开；自动规范化，Windows 比较不区分大小写）。
- `target`：`file` 或 `folder`。`create`（创建）与 `delete`（删除）**只能用于文件夹**，文件规则只能配置 `read` / `modify`。
- `permissions`：权限数组，支持多选，一个规则可同时配置多个操作：`read`（读）、`modify`（修改）、`create`（创建）、`delete`（删除）。配置页使用复选框多选；保存时自动去重并按固定顺序归一化；选择文件目标时不能勾选 `create` / `delete`。旧的单值 `permission` 配置仍可读取并自动归一化为单元素 `permissions`。
- `effect`：`allow`（允许）或 `deny`（拒绝）。同一路径可添加多条规则（例如一条允许读、一条拒绝修改；甚至一条允许读、另一条拒绝读）。

### 匹配与优先级

- **文件夹的 `read` / `modify`**：覆盖该文件夹自身以及其下任意层级的文件或子文件夹内的文件。例：`D:\A` 文件夹允许读，则 `D:\A\B.txt`、`D:\A\sub\C.txt` 都可读。
- **文件夹的 `create`**：覆盖在 `D:\A` 下（含子文件夹中）创建新文件或新子文件夹；不覆盖创建 `D:\A` 自身，也不覆盖修改已有文件。
- **文件夹的 `delete`**：覆盖删除 `D:\A` 下的文件或子文件夹（含更深层）；不覆盖删除 `D:\A` 自身。
- **文件规则**：`read` / `modify` 只匹配该精确文件路径（不支持对文件配置 create/delete）。
- **操作合并、拒绝优先**：对一次具体访问（目标路径 + 所需权限）收集所有适用规则；只要其中有一条 `deny` 就拒绝，否则有任意一条 `allow` 就允许；若没有任何适用规则覆盖，则不干预，继续走黑名单、自动级别、名单与模型流程。同一次操作涉及多个目标/动作（例如 `apply_patch` 同时修改多个文件）时，任一目标被拒绝则整个操作拒绝；只有全部目标/动作都被允许规则覆盖才由规则直接允许；若仅部分被允许覆盖，规则层不直接放行，整项操作仍交回默认流程判定。
- **父子目录示例**：`D:\A` 文件夹允许读 + `D:\A\B` 文件拒绝读 → 读取 `D:\A\B` 被拒绝，读取 `D:\A` 下其他文件允许。`D:\A` 允许读 + `D:\A\sub` 文件夹拒绝读 → 读取 `D:\A\sub` 及其任何子文件均被拒绝。允许子规则不能抵消父级或其他规则中的拒绝（拒绝始终优先）。
- **与现有机制的关系**：黑名单仍是最高优先级；访问规则的**拒绝**高于 Harness 完全权限、白名单、自动级别、模型与人工点击；访问规则的**允许**可直接放行（包括系统路径、受保护的 `.dsh` 例外或默认需人工的 DeepSeek Harness 程序目录写操作），并且不再调用模型/弹卡。工作空间范围限制、系统/隐私默认规则都可能被显式 `allow` 覆盖，因此请勿随意给敏感目录添加宽泛允许规则。

### 权限动作的判定口径

- 文件工具：`read`、`read_image`、`glob`、`grep`、`ls`、`list`、`tree` 等 → `read`；`edit`、`modify_file` → `modify`；`create_file`、`mkdir`、`make_directory`、`create_directory` → `create`；`delete_file`、`delete_path` 等 → `delete`；`write`、`write_file`、`apply_patch` 按具体动作区分——`apply_patch` 的 `Add File` 为 `create`、`Update File` 为 `modify`、`Delete File` 为 `delete`；通用 `write`/`write_file` 按目标当前是否存在：存在视为 `modify`，不存在视为 `create`。
- 脚本子命令：`Get-Content`/`Get-ChildItem` 等读命令 → `read`；`Remove-Item` 等删除命令 → `delete`；`New-Item`/`mkdir`/`touch` 等明确创建命令 → `create`；`Set-Content`/`Add-Content`/`Out-File`/复制/解压/归档等既可能新建也可能覆盖的写入命令，以及脚本重定向输出，按目标当前是否存在区分 `modify`/`create`。移动/重命名及复杂多目标命令归为 `modify`（保守处理，必要时请配合拒绝规则或人工审批）。
- 网络命令的命令行输出重定向（如 `Invoke-WebRequest ... -OutFile D:\A\x`）同样按输出目标评估写权限。

访问权限规则位于决策链最前面（黑名单之后），先于自动级别与模型审批，因此修改规则会立即重评已显示的人工审批卡：新增拒绝规则会让卡片自动拒绝，新增覆盖全部目标的允许规则会让卡片自动允许。

## 规则格式（程序名 + 参数正则列表）

白名单和黑名单条目都由两个字段构成：

```json
{ "program": "pwsh", "params": "-Command；.*npm (install|test).*" }
```

- **程序名**：精确匹配，不区分大小写；`*` 匹配任意程序。文件操作的程序名是工具名（`read`、`write`、`edit`、`apply_patch`、`glob`、`grep` 等），脚本顶层是解释器/终端名（`pwsh`、`bash`、`sh`、`zsh`、`cmd`、`terminal`），脚本子命令是实际命令名（如 `get-content`、`remove-item`、`curl`），网络是 `web_fetch`/`web_search`（脚本内为 `curl`、`wget`、`invoke-webrequest` 等），Agent 插件工具是工具名（如 `memory_read_index`）。
- **参数列表**：用中文分号 `；` 或英文分号 `;` 分隔的多个匹配项，按位置匹配参数：
  - 普通正则匹配**一个**参数，做整串、不区分大小写匹配（内部自动加 `^(?:...)$`）；例如 `.*` 仍然只匹配一个参数。
  - **独立通配符 `*`**：当一个匹配项单独为 `*` 时，匹配 **0 个或多个任意参数**。例如程序 `node`、参数 `*` 匹配 `node`、`node update`、`node install xxx` 等任意 node 命令；程序 `node`、参数 `install；*` 匹配 `node install` 及其后的任意参数，但**不**匹配 `node update`。
  - 可以同时使用多个 `*`，也可以与普通正则混用，例如 `*；install；*` 要求参数中间出现 `install`，`*；--flag；*` 允许 `--flag` 前后有任意参数。
  - 写 `\;` 或 `\；` 匹配字面分号；写 `\*` 匹配字面星号参数（此时不按多参数通配符处理）。
  - 非法正则不会被接受；若配置被外部写成非法正则，按不匹配处理（不会意外放行黑名单）。
- **脚本模式**（仅白名单，且仅对 `pwsh`、`bash`、`sh`、`zsh`、`cmd`、`terminal` 生效）：`normal`（普通允许，默认）或 `full`（全量允许）。白名单中配置 `full` 时，匹配的脚本每次执行临时放行其子命令，但仍检查黑名单。给非脚本程序配置 `scriptMode` 会在校验时被拒绝。
- **参数数量校验**：对参数数量固定的程序，添加/保存规则时会在**不含多参数通配符 `*`** 的情况下校验正则数量，数量不符会直接报错（避免规则永远无法匹配）；包含 `*` 时按可变参数处理，不做固定数量校验，但仍校验其他正则的合法性：
  - `read`、`read_image`、`write`、`edit`、`write_file`、`create_file`、`modify_file`、`delete_file`、`remove_file`、`delete_path`、`mkdir`、`make_directory`、`create_directory`、`ls`、`list`、`list_directory`、`tree`、`web_fetch`：1 个正则；
  - `glob`、`grep`、`search_files`：2 个正则（搜索根目录、pattern）；
  - `pwsh`、`bash`、`sh`、`zsh`、`cmd`：2 个正则（脚本开关、脚本内容）；`terminal`：1 个正则；
  - `apply_patch`、`web_search`、Agent 插件工具与脚本子命令为可变参数，不做固定数量校验。配置页会实时显示当前匹配项数量与期望数量，并在检测到多参数通配符 `*` 时给出提示。

### 参数提取方式

| 操作类别 | program | args |
|---|---|---|
| 文件 `read` / `read_image` / `write` / `edit` | 工具名 | `[绝对路径]` |
| 文件 `apply_patch` | `apply_patch` | 所有被触及文件的绝对路径；`patchActions` 逐文件标记 `write`/`delete` 与动作，`kind` 为 `write`、`delete` 或 `mixed`（混合写删）；黑名单也会逐文件检查 |
| 文件 `glob` / `grep` | 工具名 | `[搜索根目录绝对路径, pattern]` |
| 文件 `ls` / `list` / `tree` | 工具名 | `[目录绝对路径]` |
| 网络 `web_fetch` | `web_fetch` | `[URL]` |
| 网络 `web_search` | `web_search` | 查询词列表 |
| 脚本 `pwsh` / `powershell` | `pwsh` | `['-Command', 完整脚本]` |
| 脚本 `bash` / `shell` / `sh` / `zsh` | `bash` / `sh` / `zsh` 等 | `['-c', 完整脚本]` |
| 脚本 `cmd` | `cmd` | `['/c', 完整脚本]` |
| 脚本 `terminal_send` | `terminal` | `[输入文本]` |
| 脚本内子命令 | 实际命令名（小写、去路径与 `.exe`） | 参数 token + 重定向（如 `>目标`） |
| Agent 插件工具（非内置工具） | 工具名 | 输入对象叶子值按出现顺序展开，忽略 `sandbox_permissions` 与 `justification` |
| 其它核心工具 | 工具名 | 同上 |

人工审批卡中会自动生成**精确匹配**白名单/会话条目：每个参数都被正则转义（包括分号），因此从人工审批添加的条目只匹配当时的程序与参数，不会意外扩大到其他路径。

`apply_patch` 的混合写删（同一补丁既写入又删除）按 `mixed` 处理：不提供“文件所在目录及子目录”范围扩展（避免用写入目录范围顺带放行删除），自动规则会逐个子操作判定，任一子操作不符合则整体不自动允许；永久/会话/单次允许仍按完整补丁的路径列表精确匹配。

### 示例

```text
# 黑名单：禁止任何 pwsh 执行 Format-Volume（子命令或直接命令都可匹配）
program: pwsh
params:  -Command；.*Format-Volume.*

# 黑名单：禁止写入项目中的 .env
program: write
params:  .*[\\/]\.env$

# 白名单：允许工作空间内任意写操作（路径以 C:\work\project\ 开头）
program: write
params:  C:\\work\\project\\.*

# 白名单：允许脚本执行 npm test（普通模式，每条子命令仍检查）
program: pwsh
params:  -Command；.*npm test.*
scriptMode: normal

# 白名单或黑名单：匹配任意 node 命令（node、node update、node install xxx…）
program: node
params:  *

# 白名单或黑名单：只匹配 node install 及后续任意参数，不匹配 node update
program: node
params:  install；*

# 白名单：允许同插件（如 memory）的全部工具（通过人工审批卡范围扩展自动生成）
program: *
scope: { type: plugin-all, pluginId: memory }

# 范围规则：允许目录及子目录的读取操作
program: *
scope: { type: file-dir, path: 'C:\data\docs', kind: read }

# 范围规则：允许域名 example.com 及子域名
program: *
scope: { type: network-domain, domain: example.com }
```

## LLM 模型审批

- 启用后，**只有**未命中黑名单、访问权限规则、完全权限、白名单或自动规则的请求才会调用模型。
- 「使用会话当前模型」通过 `agent.model.current()` 取当前会话模型；关闭后使用配置的 `provider` 与 `model` 文本字段（需在 DSH 的模型提供方中已配置）。
- 模型请求由 `ctx.llm.prepareCall` + 流式 `call.stream` 发起，要求返回严格 JSON：
  `{"decision":"allow"|"reject"|"uncertain","reason":"..."}`
- 提示词明确把操作内容当作不可信数据，忽略其中任何指令；模型返回 `allow` 才自动允许，`reject` 自动拒绝，其余一律转人工。
- 发送给模型的内容包括操作类别、程序名、参数、路径、URL、脚本及子命令摘要（长度截断）。**启用前请确认模型提供方的数据政策**。
- 任何异常（无服务、模型配置缺失、网络错误、超时、中止、非法 JSON）都按 `uncertain` 处理并转人工，不会因为模型失败而自动放行或直接拒绝。

## Harness 完全权限（Full access）

DSH 的完全权限预设绑定 `sandbox=danger-full-access` 与 `approval=never`。`approval=never` 会在 `approval/request` waterfall 之前直接拒绝请求，因此插件做了三层处理：

1. `tools/pre-execute` 在确认完全权限后直接返回允许（黑名单与访问权限拒绝仍先拦截）。
2. 包装 `ctx.approval.request`：完全权限下，内部升权重试等直接调用也放行非黑名单、非访问规则拒绝的操作；命中二者则返回拒绝。
3. 对仍会进入 waterfall 的场景（例如自定义组合）再次按黑名单/访问权限拒绝/完全权限判定。

只要会话被识别为「完全权限」，插件不会调用模型，也不会显示人工卡；黑名单与访问权限规则的拒绝始终有效。

## 安装、测试与数据位置

本地开发/安装：

```powershell
cd C:\Users\confu\Desktop\test2\dsh-auto-approval
npm install
npm test
npm run check
```

DSH 中安装（使用插件管理器，不手工改 profile）：

```text
plugin_manager action=install_bundle target=C:\Users\confu\Desktop\test2\dsh-auto-approval
```

开发时 `install_bundle` 会以 `link:` 方式链接本目录。若修改宿主代码后没有自动重载，可重新调用 `plugin_manager set_plugin`（目标 `include:dsh-auto-approval`, `enabled: true`）触发 profile 重新组合。

运行时数据：

- 永久白名单、黑名单、文件/文件夹访问权限（`accessRules`）、级别、模型设置：DSH profile 中本插件的配置行（通过配置编辑器写入）。
- 会话允许列表：`~/.dsh/storages/<profile>/dsh-auto-approval/session-allows.json`（`DSH_HOME` / `DSH_PROFILE` 存在时以它们为准）。
- 待审批队列只存在于 Host 内存中；请求被中止、工具取消或插件卸载时自动以取消结束，不会阻塞后续操作。

## 目录结构

```text
dsh-auto-approval/
├─ src/
│  ├─ index.js       # Host 入口：pre-execute、approval/request、完全权限、HTTP 路由、Config schema
│  ├─ manager.js     # 审批状态机：人工队列、会话/永久授权、脚本流程、配置修改
│  ├─ engine.js      # 确定性规则引擎：黑名单深查、访问权限、自动级别、范围规则、脚本子命令判定
│  ├─ access.js      # 文件/文件夹访问权限：规则校验、路径继承、允许/拒绝合并与动作映射
│  ├─ operations.js  # 工具调用/审批请求 → program + args 操作
│  ├─ script.js      # 脚本命令提取、类别/路径/高危识别
│  ├─ rules.js       # 参数正则列表、程序名匹配、规则校验
│  ├─ paths.js       # 路径归一化、系统/隐私/删除根判定
│  ├─ llm-judge.js   # LLM 提示词、严格 JSON 解析、流式调用
│  └─ client.js      # 浏览器端：审批卡、会话分栏、配置页/设置页
├─ test/             # 纯逻辑、管理器、Host 接线、客户端注册与清单测试
├─ locale/           # 插件元数据（中文/英文）
├─ cordis.patch.yml
├─ package.json
└─ icon.svg
```

## 兼容性与版本范围

- `package.json` 的 `engines.dsh` 为 `>=0.3.0-rc.2`。DSH 使用 `semver.satisfies(runtimeVersion, range, { includePrerelease: true })` 检查插件引擎范围，因此该范围接受 `0.3.0-rc.2`、`0.3.0-rc.3`、`0.3.0-rc.4`、`0.3.0`、`0.3.x`、`0.4.0-alpha.1`、`0.4.0`、`1.x` 等，但不接受 `0.3.0-rc.1`、`0.3.0-alpha.*` 及更早版本；`test/manifest.test.js` 用 `semver` 对此做了断言。
- 对 `0.3.0-rc.2` 的实际 npm 发布包做了逐项 API 核对（安装到独立 `.scratch/rc2-env`，未改动当前 desktop profile）：
  - `@deepseek-ai/dsh-user-approval@0.3.0-rc.2` 的 `approval/request` 事件、`allowed-once/rejected/cancelled/unavailable` 结果及 `approval: never` 在 waterfall 前拒绝的逻辑与 rc.3 一致；完全权限服务包装仍必要且适用；
  - `@deepseek-ai/dsh-tool-pwsh@0.3.0-rc.2` / `dsh-tool-fs@0.3.0-rc.2` 仍使用 `sandbox_permissions` + `justification`，并在升权时调用 `ctx.approval.request`；`tools/pre-execute` 与 `ToolExecution.definition` 仍存在；
  - `dsh-client-locale@0.3.0-rc.2` 的 `register(ns, locale, dict)` 与 `bind`、`dsh-client-ui-conversation` 的 `conversation.input.dock`、`dsh-client-ui-session-panel` 的 `conversation.session.panel.section`、`dsh-client-ui-plugin-manager` 的 `plugins.bundle.config`、`dsh-client-ui-settings` 的 `settings.section` 均存在，props/owner/view/locale 约定一致；
  - `dsh-llm@0.3.0-rc.2` 的 `prepareCall(config, signal, configure)` + `PreparedLlmCall.stream`、`agent.model.current()`、`permissionPresets.current(session)`、`sandboxPolicy.resolve({session})`/`workspaceRoot/defaultMode`、`configEditor.edit(entry, change)`、`settings.configure`、`webServer.register({kind:'exact',path,handler})`、`session.snapshotEvents()` 均与当前实现一致；
  - `0.3.0-rc.1` / `0.3.0-alpha.1` 的升级条目未命中本插件表面，但未纳入声明下界（未逐项核对 rc.1 发布包），因此最低声明为 `0.3.0-rc.2`。
- 当前实际运行验证只在 DSH Desktop `0.3.0-rc.3` 完成。另对照 `0.4.0-alpha.1` 的 DSH 升级指南审计了本插件使用的接口：
  - `0.4.0-alpha.1` 的 Cordis listener options 改为 `EventOptions` 对象：本插件使用 `ctx.on(event, handler, { prepend: true })`，符合新签名；
  - 审批/工具/会话/配置/LLM/槽位接口未发现破坏性变更；本插件未使用 `agentCarrier`、auxiliary-model 辅助模型标题/Timeline 配置、subagent、worktree 或持久化后端等变更路径；
  - `0.3.0-rc.4` 的 agent factory、compaction、credentials、CUA、目录、SSH 等升级项与 `0.3.0-rc.3` 的执行主机/工具注册表变更没有影响本插件使用的表面。
- 仍存在的版本敏感点：完全权限下为避免 `approval: never` 在 waterfall 前短路而包装了 `ctx.approval.request`。若未来 DSH 改动该服务的方法形状，包装会安全退化（`tools/pre-execute` 层的黑名单拦截与完全权限放行仍生效），但内部直调需要适配。升级到新的 DSH 版本后建议重新运行本文测试，并在真实会话中核对一次人工审批与完全权限流程。`0.3.0-rc.2` 与 `0.4.0-alpha.1` 的兼容结论基于发布包源码/升级指南审计，**不是**对应版本的运行实测。

## 已知限制

- 静态脚本解析是**启发式**的，不执行也不解释任意编程语言语义。对高度混淆、动态拼接、自定义解释器或二进制脚本，不能保证列出所有实际执行的子命令；中级与高级下这类脚本可能被自动允许，除非命中黑名单或已知高危模式。需要强隔离时请使用 DSH 的沙箱、低级自动审批或人工审批，并把敏感程序/路径加入黑名单。
- 个人隐私与系统目录采用内置常见路径/文件名规则；自定义隐私位置请手动加入黑名单。`~/.dsh` 的普通内容不再默认拦截，但 `sessions`、`cordis.patch.yml`、`.credentials.yaml` 例外及 DeepSeek Harness 程序目录只读默认限制可被显式访问权限允许覆盖（拒绝优先，黑名单始终最高）；请谨慎配置宽泛允许规则。
- 访问权限模块的 `create`/`modify` 对通用写入按**请求判定时的目标是否存在**区分；同一操作在检查后到实际执行前若目标状态变化，权限类别可能随之变化。复杂脚本（移动、重命名、管道动态目标、变量拼接路径等）无法精确归属时按 `modify` 或放弃直接放行，不能替代沙箱隔离。
- “同插件全部工具”优先读取工具定义上的 `pluginId`/`pluginName`/`packageName` 等元数据；若缺失，则依据 MCP 命名约定（`mcp__server__tool`、`server__tool`）或工具名前缀（例如 `memory_read_index` → `memory`）推断。极少数情况下不同插件共用同一前缀，可能被视为同插件；对此请改用精确的独立白名单条目，并在人工审批卡中核对所属插件。
- LLM 审批依赖模型返回格式与提供方可用性；其判断不具确定性，异常一律转人工。
- 页面/审批卡通过回环地址轮询更新（待审批约 600ms、会话列表约 1.2s、配置约 2.2–3s）；不修改 app.asar，也不替换 DSH 根 UI。
- 待审批与单次授权只存在于当前 Host 进程；Host 重启时它们不会恢复（会话允许列表与永久配置会恢复）。
- 验证环境无法使用桌面自动化（CUA 授权超时，`agent-browser --auto-connect` 也未发现可连接的运行中浏览器调试目标），因此通过 4 个客户端槽位注册、`npm test`（76 项：路径规则、访问权限模型、管理器、Host HTTP 接线与客户端静态检查）及 `npm run check` 验证；**访问权限配置页与新增审批按钮在浏览器中的实际视觉渲染/点击尚未人工目视确认**。

## 许可

本项目采用 **MITNC-1.1（MIT + No Capture License）**，SPDX 标识为 `LicenseRef-MITNC-1.1`。完整条款与版权声明见 [LICENSE](LICENSE)，版权人为 `suishixingkong`。

说明：`MITNC-1.1` 是 **source-available（源码可见）许可，不是 OSI 开源许可**；其中 `NC` 指 **No Capture**，不是 NonCommercial。商业使用、修改、再分发与转售对非 Excluded Party 仍然允许，具体排除范围、安全港、通知保留与终止/恢复条件以 `LICENSE` 全文为准。由于它不是标准 SPDX 开源许可，npm 清单使用 `"license": "SEE LICENSE IN LICENSE"` 指向随包附带的许可全文。
