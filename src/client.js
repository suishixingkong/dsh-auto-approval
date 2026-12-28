// dsh-auto-approval browser half.
// Loaded through the DSH client-module protocol: window.__ModuleLoader__.load.
window.__ModuleLoader__.load({
  id: 'dsh-auto-approval',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const react = require('react')
    const h = (type, props, ...children) => react.createElement(type, props, ...children)
    const { useState, useEffect, useRef, useMemo } = react

    const NS = 'dsh-auto-approval'
    const ROUTE = '/dsh-auto-approval'
    const SESSION_ENTRY_PREVIEW_LIMIT = 64
    const RULE_ENTRY_PREVIEW_LIMIT = 64
    // Session panel sorts static sections and activities ascending by order.
    // Built-in background-jobs uses 300; keep this allowlist after it.
    const SESSION_PANEL_ORDER = 400

    const zh = {
      'panel.title': '自动审批',
      'approval.title': '需要人工审批',
      'approval.waiting': '等待你的决定',
      'approval.reason': '审批原因',
      'approval.scope.title': '范围扩展',
      'approval.scope.once': '单次扩展',
      'approval.scope.session': '本会话扩展',
      'approval.scope.permanent': '永久扩展',
      'approval.script.title': '脚本允许方式',
      'approval.script.normal': '普通允许',
      'approval.script.normalHint': '脚本内的每条命令仍会逐条审批',
      'approval.script.full': '全量允许',
      'approval.script.fullHint': '本次临时放行脚本内全部命令（黑名单除外）',
      'approval.script.commands': '脚本内识别的命令',
      'approval.reject': '拒绝',
      'approval.allowOnce': '单次允许',
      'approval.allowSession': '本会话内允许',
      'approval.allowPermanent': '永久允许',
      'approval.allowSessionProgram': '本会话允许该程序',
      'approval.allowPermanentProgram': '永久允许该程序',
      'approval.programHint': '“本会话允许该程序”与“永久允许该程序”会以程序名＋参数 * 直接放行该程序的所有操作（脚本程序使用全量模式）；黑名单与访问权限拒绝仍然优先。',
      'approval.permanentHint': '“本会话内允许”会进入会话信息面板；“永久允许”会写入插件永久白名单。单次允许不会记录。',
      'approval.error': '提交失败',
      'approval.pollError': '无法获取待审批状态，请重试：',
      'approval.cannotPersist': '当前环境无法写入永久配置，永久允许暂不可用。',
      'approval.submitting': '提交中…',
      'approval.details': '程序名与参数列表',
      'approval.program': '程序名',
      'approval.args': '参数列表',
      'approval.paths': '目标路径',
      'approval.urls': '目标网址',
      'approval.scriptText': '脚本文本',
      'approval.plugin': '所属插件',
      'approval.tool': '工具',
      'approval.noArgs': '（无参数）',
      'approval.commandCount': '条子命令',
      'category.file': '文件操作',
      'category.network': '网络',
      'category.script': '脚本',
      'category.plugin': 'Agent 插件工具',
      'category.other': '其它',
      'fileKind.read': '读取',
      'fileKind.write': '写入/修改',
      'fileKind.delete': '删除',
      'fileKind.mixed': '混合写入/删除',
      'patch.write': '写入/修改',
      'patch.delete': '删除',
      'patch.move': '移动',
      'session.title': '本会话已人工允许',
      'session.note': '仅列出在人工审批中选择“本会话内允许”的操作（含范围扩展）；单次允许与永久允许不在此列。',
      'session.empty': '暂无本会话允许的操作。',
      'session.remove': '删除',
      'session.removing': '删除中…',
      'session.removeError': '删除失败',
      'session.expand': '展开',
      'session.collapse': '收起',
      'session.expandList': '展开列表',
      'session.collapseList': '折叠列表',
      'session.scope': '范围授权',
      'session.scriptFull': '脚本全量',
      'session.scriptNormal': '脚本普通',
      'session.autoApproved': '自动审批',
      'session.times': '次',
      'config.title': '自动审批',
      'config.nav': '自动审批规则',
      'config.subtitle': '控制自动允许的强度、模型审批和永久白名单 / 黑名单。配置保存后立即生效。',
      'config.level.title': '自动审批级别',
      'config.level.desc': '按强度自动允许操作；未命中自动规则、名单或模型审批时再转为人工审批。',
      'config.default': '默认',
      'level.low': '低级',
      'level.medium': '中级',
      'level.high': '高级',
      'level.low.desc': '默认。自动允许工作空间内的常规文件读取、创建、修改和删除；其余默认人工或模型审批。',
      'level.medium.desc': '在低级基础上，自动允许工作空间外普通文件、非高危网络访问、插件工具和常见工具（含脚本内对应的非高危命令）；仍排除系统目录/文件、个人隐私文件和高危操作。',
      'level.high.desc': '除删除所有文件、修改系统文件/程序、读写个人隐私文件等高危操作外自动允许。',
      'config.llm.title': '模型审批（LLM）',
      'config.llm.enable': '启用模型审批',
      'config.llm.useSession': '使用会话当前模型',
      'config.llm.provider': '提供方（provider）',
      'config.llm.model': '模型（model）',
      'config.llm.timeout': '审批超时（秒）',
      'config.llm.hint': '仅当操作未命中黑名单、自动规则或白名单时调用模型。模型返回允许 / 拒绝 / 不确定；不确定、调用失败或超时都会转人工审批。',
      'config.save': '保存设置',
      'config.saving': '保存中…',
      'config.saved': '设置已保存',
      'config.unsaved': '有未保存的修改，保存后立即生效',
      'config.invalidTimeout': '超时需为 3–120 秒',
      'config.invalidModel': '不使用会话模型时，请填写提供方和模型',
      'config.invalidProvider': '提供方和模型不能超过 200 个字符',
      'config.whitelist.title': '永久白名单',
      'config.whitelist.desc': '命中即自动允许。可手动添加程序名与参数正则列表；黑名单优先级更高。',
      'config.access.title': '文件 / 文件夹访问权限',
      'config.access.desc': '为文件或文件夹添加一条或多条规则；每条规则可多选读、修改、创建、删除权限，并指定允许或拒绝。多条规则按操作合并、拒绝优先；未命中规则时仍按黑名单、自动级别、名单与模型审批处理。',
      'config.access.path': '文件或文件夹路径',
      'config.access.pathPlaceholder': '例如 D:\\A 或 D:\\A\\B.txt（需绝对路径）',
      'config.access.target': '目标类型',
      'config.access.target.file': '文件',
      'config.access.target.folder': '文件夹（含子文件夹）',
      'config.access.permission': '权限（可多选）',
      'config.access.read': '读',
      'config.access.modify': '修改',
      'config.access.create': '创建',
      'config.access.delete': '删除',
      'config.access.effect': '规则效果',
      'config.access.allow': '允许',
      'config.access.deny': '拒绝',
      'config.access.hint': '读 / 修改：对文件夹表示读取或修改文件夹自身及子文件夹内的文件。创建 / 删除：仅适用于文件夹，表示允许或拒绝在文件夹下创建新文件 / 子文件夹，以及删除其下的文件 / 子文件夹。拒绝优先于允许；例如 D:\\A 文件夹允许读、D:\\A\\B 文件拒绝读时，读取 B 被拒绝，读取 D:\\A 下其它文件允许。',
      'config.access.invalidPath': '请填写绝对路径（例如 D:\\A）',
      'config.access.fileNoCreateDelete': '创建和删除权限仅适用于文件夹规则',
      'config.access.noPermission': '请至少选择一项权限（读、修改、创建、删除）',
      'config.blacklist.title': '黑名单',
      'config.blacklist.desc': '最高优先级：命中后直接拒绝，无论自动规则、白名单、模型审批或 Harness 完全权限。',
      'config.program': '程序名',
      'config.programPlaceholder': '例如 write、pwsh、web_fetch、memory_read_index',
      'config.params': '参数列表（正则或 *，用；分隔）',
      'config.paramsPlaceholder': '例如 *（任意多参数）或 -Command；.*npm install.*',
      'config.paramsHint': '每个正则按顺序匹配一个参数（全串匹配，忽略大小写）；用中文或英文分号分隔，写 \\; 表示字面分号，写 \\* 匹配字面星号。单独一项 * 匹配 0 个或多个任意参数；程序名写 * 可匹配任意程序。',
      'config.patternCount': '已识别参数正则数量',
      'config.argCountMismatch': '参数正则数量与程序规范不符，添加将被拒绝',
      'config.argCountDetail': '期望',
      'config.argCountActual': '当前',
      'config.wildcardHint': '含多参数通配符 *（匹配 0 个或多个任意参数，数量校验按可变参数处理）',
      'config.wildcardExample': '通配符示例：node ［*］ 匹配任意 node 命令；node ［install；*］ 只匹配 node install …，不匹配 node update。',
      'config.scriptMode': '脚本允许模式（可选）',
      'config.scriptMode.none': '不指定（普通）',
      'config.scriptMode.normal': '普通允许（逐条审批子命令）',
      'config.scriptMode.full': '全量允许（临时放行子命令）',
      'config.add': '添加',
      'config.adding': '添加中…',
      'config.delete': '删除',
      'config.deleting': '删除中…',
      'config.empty': '暂无条目',
      'config.invalidProgram': '程序名不能为空',
      'config.invalidRegex': '参数正则无效：',
      'config.added': '已添加',
      'config.deleted': '已删除',
      'config.whitelistExample': '白名单示例：write ［C:\\work\\project\\.*］；pwsh ［-Command；.*npm test.*］',
      'config.blacklistExample': '黑名单示例：write ［.*\\.env$］；pwsh ［-Command；.*Format-Volume.*］',
      'config.cannotPersist': '当前环境不支持保存插件配置，只能添加会话级允许。',
      'config.llmUnavailable': '当前未检测到可用的 LLM 服务，启用后将把模型结果视为不确定并转人工。',
      'config.loading': '正在加载配置…',
      'config.loadError': '配置加载失败',
      'config.summaryWhitelist': '白名单',
      'config.summaryBlacklist': '黑名单',
      'config.summaryAccess': '访问权限',
      'config.summaryLlmOn': '模型审批：开启',
      'config.summaryLlmOff': '模型审批：关闭',
      'config.collapseList': '收起名单',
      'config.expandList': '展开名单',
      'common.retry': '重试',
    }
    const en = {
      'panel.title': 'Auto approval',
      'approval.title': 'Manual approval required',
      'approval.waiting': 'Waiting for your decision',
      'approval.reason': 'Reason',
      'approval.scope.title': 'Extend scope',
      'approval.scope.once': 'Allow once for scope',
      'approval.scope.session': 'Allow for session',
      'approval.scope.permanent': 'Allow permanently',
      'approval.script.title': 'Script allow mode',
      'approval.script.normal': 'Normal allow',
      'approval.script.normalHint': 'Every command inside the script still needs its own approval',
      'approval.script.full': 'Full allow',
      'approval.script.fullHint': 'Allow every command in this script for now, except blacklisted ones',
      'approval.script.commands': 'Commands detected in this script',
      'approval.reject': 'Reject',
      'approval.allowOnce': 'Allow once',
      'approval.allowSession': 'Allow in this session',
      'approval.allowPermanent': 'Allow permanently',
      'approval.allowSessionProgram': 'Allow this program for session',
      'approval.allowPermanentProgram': 'Allow this program permanently',
      'approval.programHint': '"Allow this program" grants the program name with argument * so every operation of that program is directly allowed (scripts use full mode); the blacklist and access-rule denials still take precedence.',
      'approval.permanentHint': 'Session allows appear in the session panel; permanent allows enter the permanent whitelist. Once allows are not recorded.',
      'approval.error': 'Could not submit',
      'approval.pollError': 'Could not fetch pending approvals. Retry? ',
      'approval.cannotPersist': 'Permanent configuration cannot be saved in this environment; permanent allow is unavailable.',
      'approval.submitting': 'Submitting…',
      'approval.details': 'Program name and argument list',
      'approval.program': 'Program',
      'approval.args': 'Arguments',
      'approval.paths': 'Target paths',
      'approval.urls': 'Target URLs',
      'approval.scriptText': 'Script text',
      'approval.plugin': 'Plugin',
      'approval.tool': 'Tool',
      'approval.noArgs': '(no arguments)',
      'approval.commandCount': 'subcommands',
      'category.file': 'File operation',
      'category.network': 'Network',
      'category.script': 'Script',
      'category.plugin': 'Agent plugin tool',
      'category.other': 'Other',
      'fileKind.read': 'Read',
      'fileKind.write': 'Write/edit',
      'fileKind.delete': 'Delete',
      'fileKind.mixed': 'Mixed write/delete',
      'patch.write': 'Write/edit',
      'patch.delete': 'Delete',
      'patch.move': 'Move',
      'session.title': 'Manually allowed in this session',
      'session.note': 'Only operations manually allowed for this session are listed (including scope extensions). Once and permanent allows are not shown here.',
      'session.empty': 'No session allows yet.',
      'session.remove': 'Remove',
      'session.removing': 'Removing…',
      'session.removeError': 'Remove failed',
      'session.expand': 'Show more',
      'session.collapse': 'Show less',
      'session.expandList': 'Expand list',
      'session.collapseList': 'Collapse list',
      'session.scope': 'Scope grant',
      'session.scriptFull': 'Script full',
      'session.scriptNormal': 'Script normal',
      'session.autoApproved': 'Auto-approved',
      'session.times': 'times',
      'config.title': 'Auto approval',
      'config.nav': 'Auto approval rules',
      'config.subtitle': 'Control automatic approval strength, LLM review and the permanent allow/deny lists. Settings take effect immediately after saving.',
      'config.level.title': 'Automatic approval level',
      'config.level.desc': 'Operations allowed by automatic rules are approved; anything else goes to LLM review (if enabled) or manual approval.',
      'config.default': 'Default',
      'level.low': 'Low',
      'level.medium': 'Medium',
      'level.high': 'High',
      'level.low.desc': 'Default. Automatically allow routine file reads, creates, edits and deletes inside the workspace; other operations go to LLM or manual approval.',
      'level.medium.desc': 'Low plus ordinary files outside the workspace, non-high-risk network access, plugin tools and common tools (including non-high-risk commands inside scripts); system locations, private files and high-risk actions remain excluded.',
      'level.high.desc': 'Allow almost everything except high-risk actions: wiping all files, modifying system files/programs, or accessing private files.',
      'config.llm.title': 'LLM approval',
      'config.llm.enable': 'Enable LLM approval',
      'config.llm.useSession': 'Use the current session model',
      'config.llm.provider': 'Provider',
      'config.llm.model': 'Model',
      'config.llm.timeout': 'Approval timeout (seconds)',
      'config.llm.hint': 'The model is called only after blacklist, automatic rules and allowlists miss. It returns allow, reject or uncertain; uncertain, errors and timeouts fall back to manual approval.',
      'config.save': 'Save settings',
      'config.saving': 'Saving…',
      'config.saved': 'Settings saved',
      'config.unsaved': 'Unsaved changes — save to apply immediately',
      'config.invalidTimeout': 'Timeout must be between 3 and 120 seconds',
      'config.invalidModel': 'Enter a provider and model when not using the session model',
      'config.invalidProvider': 'Provider and model must be at most 200 characters',
      'config.whitelist.title': 'Permanent whitelist',
      'config.whitelist.desc': 'A match is approved automatically. Add program names and semicolon-separated argument regexes manually; the blacklist still takes precedence.',
      'config.access.title': 'File / folder access permissions',
      'config.access.desc': 'Add one or more rules to files or folders; each rule can select multiple permissions among read, modify, create and delete and either allow or deny them. Rules combine per operation with deny taking precedence; uncovered operations continue through blacklist, auto level, allowlists and LLM review.',
      'config.access.path': 'File or folder path',
      'config.access.pathPlaceholder': 'e.g. D:\\A or D:\\A\\B.txt (absolute path required)',
      'config.access.target': 'Target type',
      'config.access.target.file': 'File',
      'config.access.target.folder': 'Folder (including subfolders)',
      'config.access.permission': 'Permissions (multi-select)',
      'config.access.read': 'Read',
      'config.access.modify': 'Modify',
      'config.access.create': 'Create',
      'config.access.delete': 'Delete',
      'config.access.effect': 'Effect',
      'config.access.allow': 'Allow',
      'config.access.deny': 'Deny',
      'config.access.hint': 'Read / modify on a folder cover the folder itself and files in its subfolders. Create / delete apply only to folders and cover creating new files or subfolders under it and deleting files or subfolders under it. Deny wins over allow: if folder D:\\A allows read while file D:\\A\\B denies read, reading B is denied and reading other files under D:\\A is allowed.',
      'config.access.invalidPath': 'Enter an absolute path (for example D:\\A)',
      'config.access.fileNoCreateDelete': 'Create and delete permissions are available for folder rules only',
      'config.access.noPermission': 'Select at least one permission (read, modify, create, delete)',
      'config.blacklist.title': 'Blacklist',
      'config.blacklist.desc': 'Highest priority: a match is always rejected, regardless of automatic rules, allowlists, LLM approval or Harness full access.',
      'config.program': 'Program name',
      'config.programPlaceholder': 'e.g. write, pwsh, web_fetch, memory_read_index',
      'config.params': 'Argument list (regex or *, separated by ;)',
      'config.paramsPlaceholder': 'e.g. * (any arguments) or -Command；.*npm install.*',
      'config.paramsHint': 'Each regex matches one positional argument (full string, case-insensitive). Separate with ; or ；; write \\; for a literal semicolon and \\* for a literal asterisk. A standalone * matches zero or more arbitrary arguments. Use * as the program to match any program.',
      'config.patternCount': 'Detected argument regexes',
      'config.argCountMismatch': 'Regex count does not match the canonical argument count; adding will be rejected',
      'config.argCountDetail': 'expected',
      'config.argCountActual': 'current',
      'config.wildcardHint': 'Contains multi-argument wildcard * (matches zero or more arbitrary arguments; count validation treats it as variable arity)',
      'config.wildcardExample': 'Wildcard examples: node [*] matches any node command; node [install；*] matches node install … but not node update.',
      'config.scriptMode': 'Script allow mode (optional)',
      'config.scriptMode.none': 'Unspecified (normal)',
      'config.scriptMode.normal': 'Normal (approve each subcommand)',
      'config.scriptMode.full': 'Full (temporarily allow subcommands)',
      'config.add': 'Add',
      'config.adding': 'Adding…',
      'config.delete': 'Delete',
      'config.deleting': 'Deleting…',
      'config.empty': 'No entries',
      'config.invalidProgram': 'Program name is required',
      'config.invalidRegex': 'Invalid argument regex: ',
      'config.added': 'Added',
      'config.deleted': 'Deleted',
      'config.whitelistExample': 'Whitelist example: write [C:\\work\\project\\.*]; pwsh [-Command；.*npm test.*]',
      'config.blacklistExample': 'Blacklist example: write [.*\\.env$]; pwsh [-Command；.*Format-Volume.*]',
      'config.cannotPersist': 'This environment cannot save plugin configuration; only session allows are available.',
      'config.llmUnavailable': 'No LLM service is currently available; an enabled review will treat results as uncertain and fall back to manual approval.',
      'config.loading': 'Loading configuration…',
      'config.loadError': 'Could not load configuration',
      'config.summaryWhitelist': 'Whitelist',
      'config.summaryBlacklist': 'Blacklist',
      'config.summaryAccess': 'Access rules',
      'config.summaryLlmOn': 'LLM review: on',
      'config.summaryLlmOff': 'LLM review: off',
      'config.collapseList': 'Collapse list',
      'config.expandList': 'Expand list',
      'common.retry': 'Retry',
    }

    const CSS = `
.aa-root{color:var(--dsw-alias-label-primary,#1f2329);font-size:13px;line-height:20px;font-family:var(--dsw-font-family,inherit);box-sizing:border-box}
.aa-root *{box-sizing:border-box}
.aa-approval-dock{width:100%;max-width:880px;margin:0 auto 8px;display:flex;flex-direction:column;gap:10px}
.aa-card{border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.32));background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base,#fff));border-radius:14px;box-shadow:0 6px 24px rgba(0,0,0,.12);padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.aa-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.aa-head-main{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}
.aa-title{font-size:15px;font-weight:600;color:var(--dsw-alias-label-primary,inherit)}
.aa-subtitle{color:var(--dsw-alias-label-secondary,#5c6270);font-size:12px}
.aa-badge{display:inline-flex;align-items:center;padding:2px 7px;border-radius:999px;font-size:11px;line-height:17px;font-weight:500;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));color:var(--dsw-alias-label-secondary,#5c6270);white-space:nowrap}
.aa-badge-primary{background:var(--dsw-alias-brand-primary,#4d6bfe);color:var(--dsw-alias-label-on-brand,#fff)}
.aa-badge-warn{color:var(--dsw-alias-state-warn-primary,#a15c00)}
.aa-badge-ok{color:var(--dsw-alias-state-success-primary,#1c8c50)}
.aa-badge-error{color:var(--dsw-alias-state-error-primary,#d54941)}
.aa-op{border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.2));border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-base,transparent)}
.aa-op-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.aa-op-title{font-weight:600;overflow-wrap:anywhere}
.aa-code{font-family:var(--dsw-font-family-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px;line-height:18px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));padding:1px 5px;border-radius:5px;overflow-wrap:anywhere;word-break:break-word}
.aa-pre{margin:0;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));font-family:var(--dsw-font-family-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px;line-height:18px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:110px;overflow:auto;color:var(--dsw-alias-label-primary,inherit)}
.aa-paths{display:flex;flex-direction:column;gap:4px}
.aa-path{font-family:var(--dsw-font-family-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px;line-height:18px;overflow-wrap:anywhere;word-break:break-word}
.aa-details{border-top:1px dashed var(--dsw-alias-border-l1,rgba(127,127,127,.22));padding-top:8px}
.aa-details summary{cursor:pointer;color:var(--dsw-alias-label-secondary,#5c6270);font-size:12px;outline:none}
.aa-details summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:2px;border-radius:4px}
.aa-details-body{display:flex;flex-direction:column;gap:6px;margin-top:8px}
.aa-arg-row{display:flex;gap:8px;align-items:flex-start}
.aa-arg-index{flex:0 0 auto;color:var(--dsw-alias-label-secondary,#5c6270);font-size:11px;line-height:18px;min-width:18px;text-align:right}
.aa-reason{padding:8px 10px;border-left:3px solid var(--dsw-alias-state-warn-primary,#a15c00);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.1));border-radius:6px;overflow-wrap:anywhere}
.aa-scope-box{border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.08))}
.aa-scope-title{font-weight:600;font-size:12px}
.aa-scope-text{color:var(--dsw-alias-label-secondary,#5c6270);font-size:12px;overflow-wrap:anywhere}
.aa-script-box{border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.2));border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:8px}
.aa-radios{display:flex;flex-wrap:wrap;gap:8px}
.aa-radio{display:flex;align-items:flex-start;gap:8px;flex:1 1 220px;min-width:0;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));border-radius:9px;padding:8px 10px;background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary,inherit);cursor:pointer;text-align:left;font-family:inherit;font-size:13px}
.aa-radio[aria-checked="true"]{border-color:var(--dsw-alias-brand-primary,#4d6bfe);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary,#4d6bfe) inset;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.08))}
.aa-radio:disabled{opacity:.6;cursor:wait}
.aa-radio:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:1px}
.aa-radio-dot{flex:0 0 auto;width:14px;height:14px;margin-top:3px;border-radius:50%;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.5));background:var(--dsw-alias-bg-base,#fff);position:relative}
.aa-radio[aria-checked="true"] .aa-radio-dot{border-color:var(--dsw-alias-brand-primary,#4d6bfe)}
.aa-radio[aria-checked="true"] .aa-radio-dot::after{content:"";position:absolute;inset:2px;border-radius:50%;background:var(--dsw-alias-brand-primary,#4d6bfe)}
.aa-radio-text{display:flex;flex-direction:column;gap:2px;min-width:0}
.aa-radio-title{font-weight:600}
.aa-radio-hint{color:var(--dsw-alias-label-secondary,#5c6270);font-size:12px;line-height:18px}
.aa-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:flex-end}
.aa-btn{border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary,inherit);border-radius:9px;padding:7px 12px;font-size:13px;line-height:18px;font-weight:500;cursor:pointer;font-family:inherit;white-space:nowrap}
.aa-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12))}
.aa-btn:disabled{opacity:.55;cursor:wait}
.aa-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:1px}
.aa-btn-primary{background:var(--dsw-alias-brand-primary,#4d6bfe);color:var(--dsw-alias-label-on-brand,#fff);border-color:transparent}
.aa-btn-primary:hover:not(:disabled){background:var(--dsw-alias-brand-primary,#4d6bfe);filter:brightness(1.06)}
.aa-btn-danger{color:var(--dsw-alias-state-error-primary,#d54941)}
.aa-btn-small{padding:4px 8px;font-size:12px;border-radius:7px}
.aa-btn-link{border-color:transparent;background:transparent;padding:3px 6px;color:var(--dsw-alias-state-error-primary,#d54941)}
.aa-entry-toggle{align-self:flex-start;margin-left:-4px;padding:2px 4px;border-color:transparent;background:transparent;color:var(--dsw-alias-brand-primary,#4d6bfe);font-size:12px;line-height:18px;border-radius:6px}
.aa-entry-toggle:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));text-decoration:underline}
.aa-note{color:var(--dsw-alias-label-secondary,#5c6270);font-size:12px;line-height:18px;margin:0;overflow-wrap:anywhere}
.aa-error{color:var(--dsw-alias-state-error-primary,#d54941);font-size:12px;line-height:18px;margin:0;overflow-wrap:anywhere}
.aa-poll-error{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));border-radius:10px;padding:7px 10px;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base,#fff));color:var(--dsw-alias-state-warn-primary,#a15c00);font-size:12px;line-height:18px;overflow-wrap:anywhere}
.aa-poll-error-text{flex:1 1 240px;min-width:0}
.aa-success{color:var(--dsw-alias-state-success-primary,#1c8c50);font-size:12px;line-height:18px;margin:0;overflow-wrap:anywhere}
.aa-panel{display:flex;flex-direction:column;gap:8px;padding:2px 4px 4px;min-width:0}
.aa-panel-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.aa-panel-toggle{width:100%;border:0;background:transparent;padding:0;color:inherit;cursor:pointer;font:inherit;text-align:left;border-radius:6px}
.aa-panel-toggle:hover:not(:disabled) .aa-panel-title{color:var(--dsw-alias-brand-primary,#4d6bfe)}
.aa-panel-toggle:disabled{cursor:default}
.aa-panel-toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:2px}
.aa-panel-heading{display:flex;align-items:center;gap:6px;min-width:0}
.aa-panel-caret{color:var(--dsw-alias-label-secondary,#5c6270);font-size:11px;line-height:16px;width:10px;flex:0 0 auto;text-align:center}
.aa-panel-title{font-weight:600;font-size:13px}
.aa-panel-toggle-label{font-size:12px;line-height:18px;color:var(--dsw-alias-brand-primary,#4d6bfe);white-space:nowrap}
.aa-list{display:flex;flex-direction:column;gap:6px}
.aa-list[hidden]{display:none}
.aa-item{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.22));border-radius:9px;padding:7px 9px;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base,transparent));min-width:0}
.aa-item-main{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}
.aa-item-desc{font-size:12px;line-height:18px;overflow-wrap:anywhere;word-break:break-word}
.aa-item-desc-expanded{white-space:pre-wrap;word-break:break-word}
.aa-item-tags{display:flex;flex-wrap:wrap;gap:4px}
.aa-config{display:flex;flex-direction:column;gap:16px;width:100%;max-width:920px;padding:2px 0 24px}
.aa-config-head{display:flex;flex-direction:column;gap:4px}
.aa-config-head-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;width:100%}
.aa-config-head-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.aa-config-title{font-size:16px;font-weight:600;margin:0}
.aa-config-subtitle{margin:0;color:var(--dsw-alias-label-secondary,#5c6270);font-size:13px;line-height:20px}
.aa-section{border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.22));border-radius:12px;padding:14px 16px;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base,transparent));display:flex;flex-direction:column;gap:10px}
.aa-section-head{display:flex;flex-direction:column;gap:3px}
.aa-section-head-row{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.aa-section-head-row .aa-btn{flex:0 0 auto}
.aa-section-title{font-size:14px;font-weight:600;margin:0}
.aa-section-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#5c6270);margin:0}
.aa-level-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:8px}
.aa-level-card{display:flex;flex-direction:column;gap:4px;text-align:left;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));border-radius:10px;padding:10px 12px;background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary,inherit);cursor:pointer;font-family:inherit;font-size:13px;line-height:19px}
.aa-level-card[aria-checked="true"]{border-color:var(--dsw-alias-brand-primary,#4d6bfe);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary,#4d6bfe) inset;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.08))}
.aa-level-card:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:1px}
.aa-level-card strong{font-weight:600}
.aa-level-card small{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#5c6270)}
.aa-check{display:flex;align-items:flex-start;gap:8px;cursor:pointer;font-size:13px;line-height:20px}
.aa-check input{width:16px;height:16px;margin:2px 0 0;flex:0 0 auto;accent-color:var(--dsw-alias-brand-primary,#4d6bfe)}
.aa-field-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:10px}
.aa-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.aa-field label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#5c6270)}
.aa-input,.aa-select{width:100%;min-width:0;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));border-radius:8px;background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary,inherit);font-family:inherit;font-size:13px;line-height:18px;padding:7px 9px;outline:none}
.aa-input:focus,.aa-select:focus{border-color:var(--dsw-alias-brand-primary,#4d6bfe);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 18%,transparent)}
.aa-input::placeholder{color:var(--dsw-alias-label-secondary,#5c6270);opacity:.75}
.aa-add-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr));gap:8px;align-items:end}
.aa-add-row.aa-add-row-black{grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))}
.aa-access-path-field{grid-column:span 2}
.aa-access-permissions-field{grid-column:span 2}
.aa-check-row{display:flex;flex-wrap:wrap;gap:6px 14px;min-height:34px;align-items:center}
.aa-add-actions{display:flex;align-items:center;gap:6px}
.aa-summary{display:inline-flex;flex-wrap:wrap;align-items:center;gap:6px}
.aa-loading{padding:10px 0;color:var(--dsw-alias-label-secondary,#5c6270);font-size:13px}
@media (max-width:700px){.aa-level-grid{grid-template-columns:1fr}.aa-field-grid{grid-template-columns:1fr}.aa-add-row,.aa-add-row.aa-add-row-black{grid-template-columns:1fr}.aa-access-path-field,.aa-access-permissions-field{grid-column:auto}}
`

    function messageOf(error) {
      if (error === null || error === undefined) return 'unknown error'
      if (typeof error === 'string') return error
      return String(error.message || error)
    }

    async function fetchState(sessionId) {
      const url = ROUTE + '/state' + (sessionId ? '?sessionId=' + encodeURIComponent(String(sessionId)) : '')
      const response = await fetch(url, { headers: { accept: 'application/json' }, cache: 'no-store' })
      let data
      try { data = await response.json() } catch { data = null }
      if (!response.ok || !data || data.ok !== true) {
        throw new Error((data && data.error) || ('HTTP ' + response.status))
      }
      return data
    }

    async function postJson(path, body) {
      const response = await fetch(ROUTE + path, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      let data
      try { data = await response.json() } catch { data = null }
      if (!response.ok || !data || data.ok !== true) {
        throw new Error((data && data.error) || ('HTTP ' + response.status))
      }
      return data
    }

    function useApprovalState(sessionId, intervalMs) {
      const [state, setState] = useState(null)
      const [error, setError] = useState(null)
      const [reloadKey, setReloadKey] = useState(0)
      useEffect(() => {
        let stopped = false
        let timer = null
        const delay = typeof intervalMs === 'number' && intervalMs >= 300 ? intervalMs : 700
        const tick = async () => {
          if (stopped) return
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            timer = setTimeout(tick, Math.max(delay, 3000))
            return
          }
          try {
            const data = await fetchState(sessionId)
            if (!stopped) { setState(data); setError(null) }
          } catch (err) {
            if (!stopped) setError(messageOf(err))
          }
          if (!stopped) timer = setTimeout(tick, delay)
        }
        tick()
        const onVisibility = () => {
          if (stopped || document.visibilityState === 'hidden') return
          if (timer !== null) clearTimeout(timer)
          tick()
        }
        document.addEventListener('visibilitychange', onVisibility)
        return () => {
          stopped = true
          if (timer !== null) clearTimeout(timer)
          document.removeEventListener('visibilitychange', onVisibility)
        }
      }, [sessionId, intervalMs, reloadKey])
      return { state, setState, error, retry: () => setReloadKey(x => x + 1) }
    }

    function fallbackT(key) { return zh[key] || key }

    // Keep these two small maps in sync with src/rules.js. They power instant
    // feedback in the rule editor; the server remains the final validator.
    const SCRIPT_PROGRAMS = new Set(['pwsh', 'bash', 'sh', 'zsh', 'cmd', 'terminal'])
    const ACCESS_PERMISSION_VALUES = ['read', 'modify', 'create', 'delete']
    const KNOWN_ARG_COUNTS = {
      read: 1, read_image: 1, write: 1, edit: 1,
      write_file: 1, create_file: 1, modify_file: 1,
      delete_file: 1, remove_file: 1, delete_path: 1,
      mkdir: 1, make_directory: 1, create_directory: 1,
      glob: 2, grep: 2, search_files: 2,
      ls: 1, list: 1, list_directory: 1, tree: 1,
      web_fetch: 1,
      pwsh: 2, bash: 2, sh: 2, zsh: 2, cmd: 2, terminal: 1,
    }

    function handleRadioKeys(event, index, onSelect) {
      const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End']
      if (!keys.includes(event.key)) return
      const buttons = Array.from(event.currentTarget.querySelectorAll('[role="radio"]'))
      if (buttons.length === 0) return
      event.preventDefault()
      let next = index
      if (event.key === 'Home') next = 0
      else if (event.key === 'End') next = buttons.length - 1
      else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % buttons.length
      else next = (index - 1 + buttons.length) % buttons.length
      onSelect(next)
      if (buttons[next] && typeof buttons[next].focus === 'function') buttons[next].focus()
    }

    function categoryLabel(t, category) {
      return t('category.' + category)
    }

    function fileKindLabel(t, kind) {
      if (kind === 'read' || kind === 'write' || kind === 'delete') return t('fileKind.' + kind)
      if (kind === 'mixed') return t('fileKind.mixed')
      return ''
    }

    function patchActionLabel(t, action) {
      const text = String(action || '').toLowerCase()
      if (text.startsWith('delete')) return t('patch.delete')
      if (text.startsWith('move')) return t('patch.move')
      return t('patch.write')
    }

    function OperationDetails(props) {
      const { item, t } = props
      const op = item.operation || {}
      const category = op.category || item.category || 'other'
      const args = Array.isArray(op.args) ? op.args : []
      const paths = Array.isArray(op.paths) ? op.paths : []
      const urls = Array.isArray(op.urls) ? op.urls : []
      const commands = Array.isArray(op.commands) ? op.commands : []
      const summaryParts = []
      summaryParts.push(h('span', { key: 'cat', className: 'aa-badge' }, categoryLabel(t, category)))
      if (op.kind && category === 'file') summaryParts.push(h('span', { key: 'kind', className: 'aa-badge' }, fileKindLabel(t, op.kind)))
      if (item.toolName && item.toolName !== op.program) {
        summaryParts.push(h('span', { key: 'tool', className: 'aa-badge' }, t('approval.tool') + ' · ' + item.toolName))
      }
      const blocks = []
      blocks.push(h('div', { key: 'op-head', className: 'aa-op-head' },
        h('span', { className: 'aa-op-title' }, op.program || item.toolName || ''),
        ...summaryParts,
      ))
      if (item.reason && item.reason.trim() !== '') {
        blocks.push(h('div', { key: 'reason', className: 'aa-reason' },
          h('div', { className: 'aa-subtitle' }, t('approval.reason')),
          h('div', { className: 'aa-item-desc' }, item.reason),
        ))
      }
      if (category === 'script') {
        if (op.scriptText) {
          blocks.push(h('div', { key: 'script-label', className: 'aa-subtitle' }, t('approval.scriptText')))
          blocks.push(h('pre', { key: 'script-text', className: 'aa-pre' }, op.scriptText))
        }
        if (commands.length > 0) {
          blocks.push(h('details', { key: 'script-commands', className: 'aa-details' },
            h('summary', null, t('approval.script.commands') + ' · ' + commands.length),
            h('div', { className: 'aa-details-body' },
              ...commands.slice(0, 30).map((command, index) => h('div', { key: 'cmd-' + index, className: 'aa-arg-row' },
                h('span', { className: 'aa-arg-index' }, String(index + 1)),
                h('div', { className: 'aa-item-main' },
                  h('div', null, h('span', { className: 'aa-badge' }, categoryLabel(t, command.category || 'other')), ' ', h('span', { className: 'aa-code' }, command.program || '')),
                  h('div', { className: 'aa-code', style: { background: 'transparent', padding: 0 } }, command.raw || (Array.isArray(command.args) ? command.args.join(' ') : '')),
                ),
              )),
              commands.length > 30 ? h('p', { key: 'cmd-more', className: 'aa-note' }, '+ ' + (commands.length - 30)) : null,
            ),
          ))
        }
      } else if (category === 'file') {
        const patchActions = Array.isArray(op.patchActions) ? op.patchActions : []
        if (patchActions.length > 0) {
          blocks.push(h('div', { key: 'patch-actions', className: 'aa-paths' },
            ...patchActions.slice(0, 10).map((action, i) => h('div', { key: 'pa-' + i, className: 'aa-arg-row' },
              h('span', { className: 'aa-badge ' + (action.kind === 'delete' ? 'aa-badge-error' : '') }, patchActionLabel(t, action.action)),
              h('span', { className: 'aa-path' }, action.path),
            )),
            patchActions.length > 10 ? h('p', { key: 'pa-more', className: 'aa-note' }, '+ ' + (patchActions.length - 10)) : null,
          ))
        } else {
          const shown = (paths.length > 0 ? paths : args).slice(0, 8)
          if (shown.length > 0) {
            blocks.push(h('div', { key: 'paths', className: 'aa-paths' },
              ...shown.map((p, i) => h('div', { key: 'p-' + i, className: 'aa-path' }, '📄 ' + p)),
              (paths.length > 8 ? h('p', { key: 'p-more', className: 'aa-note' }, '+ ' + (paths.length - 8)) : null),
            ))
          }
        }
      } else if (category === 'network') {
        const targets = urls.length > 0 ? urls : args
        if (targets.length > 0) {
          blocks.push(h('div', { key: 'urls', className: 'aa-paths' },
            ...targets.slice(0, 5).map((u, i) => h('div', { key: 'u-' + i, className: 'aa-path' }, '🌐 ' + u)),
          ))
        } else if (op.domains && op.domains.length > 0) {
          blocks.push(h('div', { key: 'domains', className: 'aa-paths' }, ...op.domains.map((d, i) => h('div', { key: 'd-' + i, className: 'aa-path' }, '🌐 ' + d))))
        }
      } else if (category === 'plugin') {
        if (op.pluginId) {
          blocks.push(h('div', { key: 'plugin', className: 'aa-item-desc' }, t('approval.plugin') + '：' + op.pluginId))
        }
      }
      // Canonical program + positional args are always available for inspection.
      blocks.push(h('details', { key: 'args', className: 'aa-details' },
        h('summary', null, t('approval.details') + ' · ' + t('approval.program') + '：' + (op.program || '') + ' · ' + args.length + ' ' + t('approval.args')),
        h('div', { className: 'aa-details-body' },
          h('div', null, t('approval.program') + '：', h('span', { className: 'aa-code' }, op.program || '')),
          args.length === 0
            ? h('div', { className: 'aa-note' }, t('approval.noArgs'))
            : args.slice(0, 20).map((arg, i) => h('div', { key: 'arg-' + i, className: 'aa-arg-row' },
              h('span', { className: 'aa-arg-index' }, String(i + 1)),
              h('code', { className: 'aa-code' }, String(arg)),
            )),
          args.length > 20 ? h('div', { key: 'arg-more', className: 'aa-note' }, '+ ' + (args.length - 20)) : null,
        ),
      ))
      return h('div', { className: 'aa-op' }, ...blocks)
    }

    function ScriptModeChooser(props) {
      const { mode, setMode, disabled, t, item } = props
      return h('div', { className: 'aa-script-box' },
        h('div', { className: 'aa-scope-title' }, t('approval.script.title')),
        h('div', {
          className: 'aa-radios', role: 'radiogroup', 'aria-label': t('approval.script.title'),
          onKeyDown: (event) => handleRadioKeys(event, mode === 'normal' ? 0 : 1, (index) => setMode(index === 0 ? 'normal' : 'full')),
        },
          h('button', {
            type: 'button', role: 'radio', 'aria-checked': mode === 'normal', disabled,
            tabIndex: mode === 'normal' ? 0 : -1,
            className: 'aa-radio', onClick: () => setMode('normal'),
          },
            h('span', { className: 'aa-radio-dot', 'aria-hidden': 'true' }),
            h('span', { className: 'aa-radio-text' },
              h('span', { className: 'aa-radio-title' }, t('approval.script.normal')),
              h('span', { className: 'aa-radio-hint' }, t('approval.script.normalHint') + (item.script ? ' · ' + item.script.commandCount + ' ' + t('approval.commandCount') : '')),
            ),
          ),
          h('button', {
            type: 'button', role: 'radio', 'aria-checked': mode === 'full', disabled,
            tabIndex: mode === 'full' ? 0 : -1,
            className: 'aa-radio', onClick: () => setMode('full'),
          },
            h('span', { className: 'aa-radio-dot', 'aria-hidden': 'true' }),
            h('span', { className: 'aa-radio-text' },
              h('span', { className: 'aa-radio-title' }, t('approval.script.full')),
              h('span', { className: 'aa-radio-hint' }, t('approval.script.fullHint')),
            ),
          ),
        ),
      )
    }

    function ApprovalCard(props) {
      const { item, sessionId, t, onState } = props
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const [scriptMode, setScriptMode] = useState('normal')
      const op = item.operation || {}
      const scope = item.scope || null
      const isScript = item.category === 'script'
      const canPersist = item.canPersist !== false

      const submit = async (action, extra) => {
        if (busy) return
        setBusy(true)
        setError(null)
        try {
          const data = await postJson('/decide', Object.assign({
            sessionId: String(sessionId), requestId: item.id, action,
          }, extra || {}))
          if (data && data.state) onState(data.state)
        } catch (err) {
          setError(messageOf(err))
        } finally {
          setBusy(false)
        }
      }

      const mainButtons = []
      mainButtons.push(h('button', { key: 'reject', type: 'button', className: 'aa-btn aa-btn-danger', disabled: busy, onClick: () => submit('reject') }, t('approval.reject')))
      mainButtons.push(h('button', { key: 'once', type: 'button', className: 'aa-btn aa-btn-primary', disabled: busy, onClick: () => submit('allow-once', isScript ? { scriptMode } : undefined) }, t('approval.allowOnce')))
      mainButtons.push(h('button', { key: 'session', type: 'button', className: 'aa-btn', disabled: busy, onClick: () => submit('allow-session', isScript ? { scriptMode } : undefined) }, t('approval.allowSession')))
      mainButtons.push(h('button', { key: 'permanent', type: 'button', className: 'aa-btn', disabled: busy || !canPersist, onClick: () => submit('allow-permanent', isScript ? { scriptMode } : undefined) }, t('approval.allowPermanent')))
      mainButtons.push(h('button', {
        key: 'session-program', type: 'button', className: 'aa-btn', 'data-approval-choice': 'allow-session-program',
        disabled: busy, onClick: () => submit('allow-session-program'),
      }, t('approval.allowSessionProgram')))
      mainButtons.push(h('button', {
        key: 'permanent-program', type: 'button', className: 'aa-btn', 'data-approval-choice': 'allow-permanent-program',
        disabled: busy || !canPersist, onClick: () => submit('allow-permanent-program'),
      }, t('approval.allowPermanentProgram')))

      return h('div', { className: 'aa-root aa-card', 'data-dsh-auto-approval': 'approval-card', 'data-request-id': item.id, role: 'region', 'aria-label': t('approval.title') },
        h('div', { className: 'aa-head' },
          h('div', { className: 'aa-head-main' },
            h('span', { className: 'aa-title' }, t('approval.title')),
            h('span', { className: 'aa-badge aa-badge-warn' }, t('approval.waiting')),
          ),
          h('span', { className: 'aa-subtitle' }, op.display || ''),
        ),
        h(OperationDetails, { item, t }),
        isScript ? h(ScriptModeChooser, { mode: scriptMode, setMode: setScriptMode, disabled: busy, t, item }) : null,
        scope ? h('div', { className: 'aa-scope-box', 'data-scope-type': scope.type },
          h('div', { className: 'aa-scope-title' }, t('approval.scope.title')),
          h('div', { className: 'aa-scope-text' }, scope.label || ''),
          h('div', { className: 'aa-actions', style: { justifyContent: 'flex-start' } },
            h('button', { type: 'button', className: 'aa-btn aa-btn-small', disabled: busy, onClick: () => submit('allow-once', { expandScope: true }) }, t('approval.scope.once')),
            h('button', { type: 'button', className: 'aa-btn aa-btn-small', disabled: busy, onClick: () => submit('allow-session', { expandScope: true }) }, t('approval.scope.session')),
            h('button', { type: 'button', className: 'aa-btn aa-btn-small', disabled: busy || !canPersist, onClick: () => submit('allow-permanent', { expandScope: true }) }, t('approval.scope.permanent')),
          ),
        ) : null,
        !canPersist ? h('p', { className: 'aa-error', role: 'status' }, t('approval.cannotPersist')) : null,
        h('p', { className: 'aa-note' }, t('approval.permanentHint')),
        busy ? h('p', { className: 'aa-note' }, t('approval.submitting')) : null,
        error ? h('p', { className: 'aa-error', role: 'alert' }, t('approval.error') + '：' + error) : null,
        h('p', { className: 'aa-note' }, t('approval.programHint')),
        h('div', { className: 'aa-actions' }, ...mainButtons),
      )
    }

    function ApprovalDock(props) {
      const sessionId = props.sessionId || (props.session && props.session.id)
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const { state, setState, error, retry } = useApprovalState(sessionId, 600)
      const pending = state && Array.isArray(state.pending) ? state.pending : []
      const cards = pending.map(item => h(ApprovalCard, {
        key: item.id, item, sessionId, t,
        onState: (next) => setState(next),
      }))
      const pollBanner = error ? h('div', { key: 'poll-error', className: 'aa-poll-error', role: 'alert' },
        h('span', { className: 'aa-poll-error-text' }, t('approval.pollError') + error),
        h('button', { type: 'button', className: 'aa-btn aa-btn-small', onClick: retry }, t('common.retry')),
      ) : null
      if (cards.length === 0 && pollBanner === null) return null
      return h('div', { className: 'aa-root aa-approval-dock', 'data-dsh-auto-approval': 'dock' },
        ...(pollBanner ? [pollBanner] : []),
        ...cards,
      )
    }

    function sessionEntryView(description, expanded, limit = SESSION_ENTRY_PREVIEW_LIMIT) {
      const full = String(description ?? '')
      const flat = full.replace(/\s+/g, ' ').trim()
      const isLong = flat.length > limit
      if (!isLong) return { long: false, text: full, truncated: false }
      if (expanded) return { long: true, text: full, truncated: false }
      return { long: true, text: flat.slice(0, limit).trimEnd() + '…', truncated: true }
    }

    function ruleEntryView(description, expanded, limit = RULE_ENTRY_PREVIEW_LIMIT) {
      return sessionEntryView(description, expanded, limit)
    }

    // The host appends each new session grant, so a reversed display copy puts
    // the newest grant first without changing grant matching or persistence.
    function newestSessionEntries(entries) {
      return Array.isArray(entries) ? entries.slice().reverse() : []
    }

    function SessionAllowlistSection(props) {
      const sessionId = props.sessionId || (props.session && props.session.id)
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const { state, setState, error } = useApprovalState(sessionId, 1200)
      const [removing, setRemoving] = useState(null)
      const [actionError, setActionError] = useState(null)
      const [expandedIds, setExpandedIds] = useState(() => new Set())
      const [listExpanded, setListExpanded] = useState(false)
      const entries = newestSessionEntries(state && state.sessionWhitelist)

      useEffect(() => {
        setExpandedIds(prev => (prev.size === 0 ? prev : new Set()))
        setListExpanded(false)
      }, [sessionId])

      const toggleExpanded = (id) => {
        setExpandedIds(prev => {
          const next = new Set(prev)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }

      const remove = async (entry) => {
        if (removing !== null) return
        setRemoving(entry.id)
        setActionError(null)
        try {
          const data = await postJson('/session/remove', { sessionId: String(sessionId), id: entry.id })
          setState(prev => Object.assign({}, prev || {}, { sessionWhitelist: data.sessionWhitelist || [] }))
        } catch (err) {
          setActionError(messageOf(err))
        } finally {
          setRemoving(null)
        }
      }

      const items = entries.map(entry => {
        const useCount = Number.isFinite(entry.useCount) && entry.useCount >= 0 ? Math.floor(entry.useCount) : 0
        const tags = [h('span', {
          key: 'usage-count', className: 'aa-badge aa-badge-ok', 'data-auto-approve-count': String(useCount),
        }, t('session.autoApproved') + ' ' + useCount + ' ' + t('session.times'))]
        if (entry.scope) tags.push(h('span', { key: 'scope', className: 'aa-badge aa-badge-primary' }, t('session.scope')))
        if (entry.scriptMode === 'full') tags.push(h('span', { key: 'sf', className: 'aa-badge aa-badge-warn' }, t('session.scriptFull')))
        else if (entry.scriptMode === 'normal') tags.push(h('span', { key: 'sn', className: 'aa-badge' }, t('session.scriptNormal')))
        const fullDescription = entry.description || entry.label || entry.program || ''
        const expanded = expandedIds.has(entry.id)
        const view = sessionEntryView(fullDescription, expanded)
        const descId = 'aa-session-entry-desc-' + String(entry.id).replace(/[^A-Za-z0-9_-]/g, '-')
        const collapsedLabel = sessionEntryView(fullDescription, false).text
        return h('div', { key: entry.id, className: 'aa-item', 'data-session-allow': entry.id },
          h('div', { className: 'aa-item-main' },
            h('div', {
              id: descId, className: 'aa-item-desc' + (view.long && expanded ? ' aa-item-desc-expanded' : ''),
              'data-entry-text': view.truncated ? 'collapsed' : 'full',
            }, view.text),
            view.long ? h('button', {
              type: 'button', className: 'aa-btn aa-btn-small aa-entry-toggle',
              'aria-expanded': expanded, 'aria-controls': descId,
              'aria-label': (expanded ? t('session.collapse') : t('session.expand')) + ' ' + (entry.program || ''),
              onClick: () => toggleExpanded(entry.id),
            }, expanded ? t('session.collapse') : t('session.expand')) : null,
            tags.length > 0 ? h('div', { className: 'aa-item-tags' }, ...tags) : null,
          ),
          h('button', {
            type: 'button', className: 'aa-btn aa-btn-small aa-btn-link', disabled: removing !== null,
            'aria-label': t('session.remove') + ' ' + collapsedLabel,
            onClick: () => remove(entry),
          }, removing === entry.id ? t('session.removing') : t('session.remove')),
        )
      })

      const listId = 'aa-session-allow-list'
      const hasEntries = entries.length > 0
      const listToggleLabel = listExpanded ? t('session.collapseList') : t('session.expandList')
      return h('div', { className: 'aa-root aa-panel', 'data-dsh-auto-approval': 'session-panel' },
        h('button', {
          type: 'button', className: 'aa-panel-head aa-panel-toggle',
          'data-session-list-toggle': 'true', 'aria-expanded': listExpanded,
          ...(hasEntries ? { 'aria-controls': listId } : {}),
          disabled: !hasEntries,
          onClick: () => setListExpanded(expanded => !expanded),
        },
          h('span', { className: 'aa-panel-heading' },
            h('span', { className: 'aa-panel-caret', 'aria-hidden': 'true' }, listExpanded ? '▾' : '▸'),
            h('span', { className: 'aa-panel-title' }, t('session.title')),
            h('span', { className: 'aa-badge' }, String(entries.length)),
          ),
          hasEntries ? h('span', { className: 'aa-panel-toggle-label' }, listToggleLabel) : null,
        ),
        items.length === 0
          ? h('p', { className: 'aa-note' }, t('session.empty'))
          : h('div', {
            id: listId, className: 'aa-list', 'data-session-allow-list': 'true',
            hidden: !listExpanded,
          }, ...items),
        actionError ? h('p', { className: 'aa-error', role: 'alert' }, t('session.removeError') + '：' + actionError) : null,
        error ? h('p', { className: 'aa-error', role: 'alert' }, error) : null,
        !hasEntries || listExpanded ? h('p', { className: 'aa-note' }, t('session.note')) : null,
      )
    }

    function splitParamInput(text) {
      const out = []
      let buf = ''
      for (let i = 0; i < text.length; i += 1) {
        const ch = text[i]
        if (ch === '\\') {
          buf += ch
          if (i + 1 < text.length) { i += 1; buf += text[i] }
          continue
        }
        if (ch === ';' || ch === '；') { out.push(buf.trim()); buf = ''; continue }
        buf += ch
      }
      out.push(buf.trim())
      if (out.length === 1 && out[0] === '') return []
      return out
    }

    function RuleEditor(props) {
      const { listName, entries, t, onConfig } = props
      const [program, setProgram] = useState('')
      const [params, setParams] = useState('')
      const [scriptMode, setScriptMode] = useState('')
      const [busy, setBusy] = useState(null)
      const [error, setError] = useState(null)
      const [success, setSuccess] = useState(null)
      const [expandedKeys, setExpandedKeys] = useState(() => new Set())
      const [listExpanded, setListExpanded] = useState(true)
      const isWhitelist = listName === 'whitelist'
      const programKey = program.trim().toLowerCase()
      const isScriptProgram = SCRIPT_PROGRAMS.has(programKey)
      const showScriptMode = isWhitelist && isScriptProgram
      const patterns = splitParamInput(params.trim())
      const patternCount = patterns.length
      const hasMultiWildcard = patterns.some(pattern => pattern === '*')
      const expectedCount = KNOWN_ARG_COUNTS[programKey]
      const countMismatch = programKey !== '' && expectedCount !== undefined && !hasMultiWildcard && patternCount !== expectedCount

      const clearMessages = () => { setError(null); setSuccess(null) }

      const toggleExpanded = (key) => {
        setExpandedKeys(prev => {
          const next = new Set(prev)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
      }

      const add = async () => {
        if (busy !== null) return
        clearMessages()
        const cleanProgram = program.trim()
        if (cleanProgram === '') { setError(t('config.invalidProgram')); return }
        const cleanParams = params.trim()
        for (const pattern of patterns) {
          if (pattern === '*') continue
          try { new RegExp('^(?:' + pattern + ')$', 'i') } catch (err) { setError(t('config.invalidRegex') + messageOf(err)); return }
        }
        if (countMismatch) {
          setError(t('config.argCountMismatch') + ' (' + t('config.argCountDetail') + ' ' + expectedCount + ', ' + t('config.argCountActual') + ' ' + patternCount + ')')
          return
        }
        setBusy('add')
        try {
          const rule = { program: cleanProgram, params: cleanParams }
          if (showScriptMode && scriptMode !== '') rule.scriptMode = scriptMode
          const data = await postJson('/rules', { list: listName, action: 'add', rule })
          onConfig(data.config)
          setProgram(''); setParams(''); setScriptMode('')
          setListExpanded(true)
          setSuccess(t('config.added'))
        } catch (err) {
          setError(messageOf(err))
        } finally {
          setBusy(null)
        }
      }

      const remove = async (entry) => {
        if (busy !== null) return
        clearMessages()
        setBusy(entry.key)
        try {
          const data = await postJson('/rules', { list: listName, action: 'remove', key: entry.key })
          onConfig(data.config)
          setSuccess(t('config.deleted'))
        } catch (err) {
          setError(messageOf(err))
        } finally {
          setBusy(null)
        }
      }

      const fields = []
      fields.push(h('div', { key: 'program', className: 'aa-field' },
        h('label', { htmlFor: 'aa-' + listName + '-program' }, t('config.program')),
        h('input', {
          id: 'aa-' + listName + '-program', className: 'aa-input', type: 'text', value: program,
          placeholder: t('config.programPlaceholder'), autoComplete: 'off', spellCheck: false,
          onChange: (e) => {
            const value = e.target.value
            setProgram(value)
            if (!SCRIPT_PROGRAMS.has(value.trim().toLowerCase())) setScriptMode('')
            clearMessages()
          },
          onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); void add() } },
        }),
      ))
      fields.push(h('div', { key: 'params', className: 'aa-field' },
        h('label', { htmlFor: 'aa-' + listName + '-params' }, t('config.params')),
        h('input', {
          id: 'aa-' + listName + '-params', className: 'aa-input', type: 'text', value: params,
          placeholder: t('config.paramsPlaceholder'), autoComplete: 'off', spellCheck: false,
          onChange: (e) => { setParams(e.target.value); clearMessages() },
          onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); void add() } },
        }),
      ))
      if (showScriptMode) {
        fields.push(h('div', { key: 'mode', className: 'aa-field' },
          h('label', { htmlFor: 'aa-whitelist-mode' }, t('config.scriptMode')),
          h('select', {
            id: 'aa-whitelist-mode', className: 'aa-select', value: scriptMode,
            onChange: (e) => { setScriptMode(e.target.value); clearMessages() },
          },
            h('option', { value: '' }, t('config.scriptMode.none')),
            h('option', { value: 'normal' }, t('config.scriptMode.normal')),
            h('option', { value: 'full' }, t('config.scriptMode.full')),
          ),
        ))
      }
      fields.push(h('div', { key: 'addbtn', className: 'aa-add-actions' },
        h('button', {
          type: 'button', className: 'aa-btn aa-btn-primary', disabled: busy !== null,
          onClick: () => void add(),
        }, busy === 'add' ? t('config.adding') : t('config.add')),
      ))

      const listId = 'aa-rule-list-' + listName
      const rows = (entries || []).map((entry, index) => {
        const entryKey = entry.key || ('idx-' + index)
        const fullDescription = entry.description || entry.program || ''
        const expanded = expandedKeys.has(entryKey)
        const view = ruleEntryView(fullDescription, expanded)
        const descId = 'aa-rule-desc-' + listName + '-' + String(entryKey).replace(/[^A-Za-z0-9_-]/g, '-')
        return h('div', { key: entryKey, className: 'aa-item', 'data-rule-key': entry.key },
          h('div', { className: 'aa-item-main' },
            h('div', {
              id: descId, className: 'aa-item-desc' + (view.long && expanded ? ' aa-item-desc-expanded' : ''),
              'data-entry-text': view.truncated ? 'collapsed' : 'full',
            }, view.text),
            view.long ? h('button', {
              type: 'button', className: 'aa-btn aa-btn-small aa-entry-toggle',
              'aria-expanded': expanded, 'aria-controls': descId,
              'aria-label': (expanded ? t('session.collapse') : t('session.expand')) + ' ' + (entry.program || ''),
              onClick: () => toggleExpanded(entryKey),
            }, expanded ? t('session.collapse') : t('session.expand')) : null,
            h('div', { className: 'aa-item-tags' },
              entry.scriptMode === 'full' ? h('span', { key: 'f', className: 'aa-badge aa-badge-warn' }, t('config.scriptMode.full')) : null,
              entry.scriptMode === 'normal' ? h('span', { key: 'n', className: 'aa-badge' }, t('config.scriptMode.normal')) : null,
            ),
          ),
          h('button', {
            type: 'button', className: 'aa-btn aa-btn-small aa-btn-link', disabled: busy !== null,
            'aria-label': t('config.delete') + ' ' + fullDescription,
            onClick: () => void remove(entry),
          }, busy === entry.key ? t('config.deleting') : t('config.delete')),
        )
      })

      return h('section', { className: 'aa-section', 'data-rule-list': listName },
        h('div', { className: 'aa-section-head' },
          h('div', { className: 'aa-section-head-row' },
            h('h3', { className: 'aa-section-title' }, t('config.' + listName + '.title') + ' · ' + (entries || []).length),
            rows.length > 0 ? h('button', {
              type: 'button', className: 'aa-btn aa-btn-small', 'data-rule-list-toggle': listName,
              'aria-expanded': listExpanded, 'aria-controls': listId,
              onClick: () => setListExpanded(expanded => !expanded),
            }, listExpanded ? t('config.collapseList') : t('config.expandList')) : null,
          ),
          h('p', { className: 'aa-section-desc' }, t('config.' + listName + '.desc')),
        ),
        rows.length === 0 ? h('p', { className: 'aa-note' }, t('config.empty')) : h('div', { id: listId, className: 'aa-list', hidden: !listExpanded }, ...rows),
        h('div', { className: showScriptMode ? 'aa-add-row' : 'aa-add-row aa-add-row-black' }, ...fields),
        h('p', { className: 'aa-note', 'data-pattern-count': patternCount },
          t('config.patternCount') + '：' + patternCount
          + (expectedCount !== undefined ? ' · ' + t('config.argCountDetail') + ' ' + expectedCount : '')),
        hasMultiWildcard ? h('p', { className: 'aa-note', 'data-multi-wildcard': 'true' }, t('config.wildcardHint')) : null,
        countMismatch ? h('p', { className: 'aa-error', role: 'status' },
          t('config.argCountMismatch') + ' (' + t('config.argCountDetail') + ' ' + expectedCount + ', ' + t('config.argCountActual') + ' ' + patternCount + ')') : null,
        h('p', { className: 'aa-note' }, t('config.paramsHint')),
        h('p', { className: 'aa-note' }, t(isWhitelist ? 'config.whitelistExample' : 'config.blacklistExample')),
        h('p', { className: 'aa-note' }, t('config.wildcardExample')),
        error ? h('p', { className: 'aa-error', role: 'alert' }, error) : null,
        success ? h('p', { className: 'aa-success', role: 'status' }, success) : null,
      )
    }

    function AccessRuleEditor(props) {
      const { entries, t, onConfig } = props
      const [rawPath, setRawPath] = useState('')
      const [target, setTarget] = useState('folder')
      const [permissions, setPermissions] = useState(['read'])
      const [effect, setEffect] = useState('allow')
      const [busy, setBusy] = useState(null)
      const [error, setError] = useState(null)
      const [success, setSuccess] = useState(null)
      const [expandedKeys, setExpandedKeys] = useState(() => new Set())
      const [listExpanded, setListExpanded] = useState(true)

      const clearMessages = () => { setError(null); setSuccess(null) }
      const togglePermission = (value, checked) => {
        setPermissions(prev => {
          const next = new Set(prev)
          if (checked) next.add(value)
          else next.delete(value)
          return ACCESS_PERMISSION_VALUES.filter(permission => next.has(permission))
        })
        clearMessages()
      }
      const toggleExpanded = (key) => {
        setExpandedKeys(prev => {
          const next = new Set(prev)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
      }

      const add = async () => {
        if (busy !== null) return
        clearMessages()
        const cleanPath = rawPath.trim().replace(/^['"]|['"]$/g, '').trim()
        if (cleanPath === '' || !( /^[A-Za-z]:[\\/]/.test(cleanPath) || /^\\\\/.test(cleanPath) || cleanPath.startsWith('/') || cleanPath.startsWith('~') )) {
          setError(t('config.access.invalidPath'))
          return
        }
        if (permissions.length === 0) {
          setError(t('config.access.noPermission'))
          return
        }
        if (target === 'file' && permissions.some(permission => permission === 'create' || permission === 'delete')) {
          setError(t('config.access.fileNoCreateDelete'))
          return
        }
        setBusy('add')
        try {
          const data = await postJson('/access', { action: 'add', rule: { path: cleanPath, target, permissions, effect } })
          onConfig(data.config)
          setRawPath('')
          setPermissions(['read'])
          setEffect('allow')
          setListExpanded(true)
          setSuccess(t('config.added'))
        } catch (err) {
          setError(messageOf(err))
        } finally {
          setBusy(null)
        }
      }

      const remove = async (entry) => {
        if (busy !== null) return
        clearMessages()
        setBusy(entry.key)
        try {
          const data = await postJson('/access', { action: 'remove', key: entry.key })
          onConfig(data.config)
          setSuccess(t('config.deleted'))
        } catch (err) {
          setError(messageOf(err))
        } finally {
          setBusy(null)
        }
      }

      const targetOptions = [['folder', t('config.access.target.folder')], ['file', t('config.access.target.file')]]
      const permissionOptions = [
        ['read', t('config.access.read')],
        ['modify', t('config.access.modify')],
        ['create', t('config.access.create')],
        ['delete', t('config.access.delete')],
      ]
      const effectOptions = [['allow', t('config.access.allow')], ['deny', t('config.access.deny')]]

      const fields = [
        h('div', { key: 'path', className: 'aa-field aa-access-path-field' },
          h('label', { htmlFor: 'aa-access-path' }, t('config.access.path')),
          h('input', {
            id: 'aa-access-path', className: 'aa-input', type: 'text', value: rawPath,
            placeholder: t('config.access.pathPlaceholder'), autoComplete: 'off', spellCheck: false,
            'data-access-field': 'path', disabled: busy !== null,
            onChange: (e) => { setRawPath(e.target.value); clearMessages() },
            onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); void add() } },
          }),
        ),
        h('div', { key: 'target', className: 'aa-field' },
          h('label', { htmlFor: 'aa-access-target' }, t('config.access.target')),
          h('select', {
            id: 'aa-access-target', className: 'aa-select', value: target, 'data-access-field': 'target', disabled: busy !== null,
            onChange: (e) => {
              const next = e.target.value
              setTarget(next)
              if (next === 'file') {
                setPermissions(prev => {
                  const kept = prev.filter(permission => permission === 'read' || permission === 'modify')
                  return kept.length > 0 ? kept : ['read']
                })
              }
              clearMessages()
            },
          }, ...targetOptions.map(([value, label]) => h('option', { key: value, value }, label))),
        ),
        h('div', { key: 'effect', className: 'aa-field' },
          h('label', { htmlFor: 'aa-access-effect' }, t('config.access.effect')),
          h('select', {
            id: 'aa-access-effect', className: 'aa-select', value: effect, 'data-access-field': 'effect', disabled: busy !== null,
            onChange: (e) => { setEffect(e.target.value); clearMessages() },
          }, ...effectOptions.map(([value, label]) => h('option', { key: value, value }, label))),
        ),
        h('div', {
          key: 'permissions', className: 'aa-field aa-access-permissions-field',
          role: 'group', 'aria-labelledby': 'aa-access-permissions-label',
        },
          h('label', { id: 'aa-access-permissions-label' }, t('config.access.permission')),
          h('div', { className: 'aa-check-row', 'data-access-field': 'permissions' },
            ...permissionOptions.map(([value, label]) => h('label', { key: value, className: 'aa-check' },
              h('input', {
                type: 'checkbox', value, checked: permissions.includes(value),
                'data-access-permission': value,
                disabled: busy !== null || (target === 'file' && (value === 'create' || value === 'delete')),
                onChange: (e) => togglePermission(value, e.target.checked),
              }),
              h('span', null, label),
            )),
          ),
        ),
        h('div', { key: 'addbtn', className: 'aa-add-actions' },
          h('button', {
            type: 'button', className: 'aa-btn aa-btn-primary', 'data-access-add': 'true', disabled: busy !== null,
            onClick: () => void add(),
          }, busy === 'add' ? t('config.adding') : t('config.add')),
        ),
      ]

      const listId = 'aa-access-list'
      const rows = (entries || []).map((entry, index) => {
        const entryKey = entry.key || ('idx-' + index)
        const fullDescription = entry.description || entry.path || ''
        const expanded = expandedKeys.has(entryKey)
        const view = ruleEntryView(fullDescription, expanded)
        const descId = 'aa-access-desc-' + String(entryKey).replace(/[^A-Za-z0-9_-]/g, '-')
        return h('div', { key: entryKey, className: 'aa-item', 'data-access-key': entry.key },
          h('div', { className: 'aa-item-main' },
            h('div', {
              id: descId, className: 'aa-item-desc' + (view.long && expanded ? ' aa-item-desc-expanded' : ''),
              'data-entry-text': view.truncated ? 'collapsed' : 'full',
            }, view.text),
            view.long ? h('button', {
              type: 'button', className: 'aa-btn aa-btn-small aa-entry-toggle',
              'aria-expanded': expanded, 'aria-controls': descId,
              'aria-label': (expanded ? t('session.collapse') : t('session.expand')) + ' ' + (entry.path || ''),
              onClick: () => toggleExpanded(entryKey),
            }, expanded ? t('session.collapse') : t('session.expand')) : null,
            h('div', { className: 'aa-item-tags' },
              h('span', { key: 'effect', className: 'aa-badge ' + (entry.effect === 'deny' ? 'aa-badge-error' : 'aa-badge-ok') },
                entry.effect === 'deny' ? t('config.access.deny') : t('config.access.allow')),
              ...(Array.isArray(entry.permissions) ? entry.permissions : []).map(permission =>
                h('span', { key: 'permission-' + permission, className: 'aa-badge' }, t('config.access.' + permission))),
              h('span', { key: 'target', className: 'aa-badge' }, entry.target === 'file' ? t('config.access.target.file') : t('config.access.target.folder')),
            ),
          ),
          h('button', {
            type: 'button', className: 'aa-btn aa-btn-small aa-btn-link', disabled: busy !== null,
            'aria-label': t('config.delete') + ' ' + fullDescription,
            onClick: () => void remove(entry),
          }, busy === entry.key ? t('config.deleting') : t('config.delete')),
        )
      })

      return h('section', { className: 'aa-section', 'data-access-editor': 'true' },
        h('div', { className: 'aa-section-head' },
          h('div', { className: 'aa-section-head-row' },
            h('h3', { className: 'aa-section-title' }, t('config.access.title') + ' · ' + (entries || []).length),
            rows.length > 0 ? h('button', {
              type: 'button', className: 'aa-btn aa-btn-small', 'data-access-list-toggle': 'true',
              'aria-expanded': listExpanded, 'aria-controls': listId,
              onClick: () => setListExpanded(expanded => !expanded),
            }, listExpanded ? t('config.collapseList') : t('config.expandList')) : null,
          ),
          h('p', { className: 'aa-section-desc' }, t('config.access.desc')),
        ),
        rows.length === 0 ? h('p', { className: 'aa-note' }, t('config.empty')) : h('div', { id: listId, className: 'aa-list', hidden: !listExpanded }, ...rows),
        h('div', { className: 'aa-add-row aa-add-row-access' }, ...fields),
        h('p', { className: 'aa-note' }, t('config.access.hint')),
        error ? h('p', { className: 'aa-error', role: 'alert' }, error) : null,
        success ? h('p', { className: 'aa-success', role: 'status' }, success) : null,
      )
    }

    function draftFromConfig(config) {
      return {
        level: config.level || 'low',
        llmEnabled: config.llmEnabled === true,
        llmUseSessionModel: config.llmUseSessionModel !== false,
        llmProvider: config.llmProvider || '',
        llmModel: config.llmModel || '',
        llmTimeoutSec: String(Math.max(3, Math.round((Number(config.llmTimeoutMs) || 20000) / 1000))),
      }
    }

    function ConfigPanel(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const { state, setState, error, retry } = useApprovalState(null, 2200)
      const config = state && state.config ? state.config : null
      const [draft, setDraft] = useState(null)
      const [dirty, setDirty] = useState(false)
      const dirtyRef = useRef(false)
      const [saving, setSaving] = useState(false)
      const [notice, setNotice] = useState(null)

      useEffect(() => {
        if (config && !dirtyRef.current) setDraft(draftFromConfig(config))
      }, [config])

      const updateDraft = (patch) => {
        dirtyRef.current = true
        setDirty(true)
        setNotice(null)
        setDraft(prev => Object.assign({}, prev || draftFromConfig(config || {}), patch))
      }

      const onConfigFromEditor = (nextConfig) => {
        setState(prev => Object.assign({}, prev || {}, { config: nextConfig }))
      }

      const saveSettings = async () => {
        if (saving || !draft) return
        setNotice(null)
        const timeout = Number(draft.llmTimeoutSec)
        if (!Number.isFinite(timeout) || timeout < 3 || timeout > 120) { setNotice({ kind: 'error', text: t('config.invalidTimeout') }); return }
        if (draft.llmEnabled && !draft.llmUseSessionModel && (draft.llmProvider.trim() === '' || draft.llmModel.trim() === '')) {
          setNotice({ kind: 'error', text: t('config.invalidModel') }); return
        }
        if (draft.llmProvider.length > 200 || draft.llmModel.length > 200) { setNotice({ kind: 'error', text: t('config.invalidProvider') }); return }
        setSaving(true)
        try {
          const data = await postJson('/config', { settings: {
            level: draft.level,
            llmEnabled: draft.llmEnabled,
            llmUseSessionModel: draft.llmUseSessionModel,
            llmProvider: draft.llmProvider.trim(),
            llmModel: draft.llmModel.trim(),
            llmTimeoutMs: Math.round(timeout * 1000),
          } })
          dirtyRef.current = false
          setDirty(false)
          setState(prev => Object.assign({}, prev || {}, { config: data.config }))
          setDraft(draftFromConfig(data.config))
          setNotice({ kind: 'success', text: t('config.saved') })
        } catch (err) {
          setNotice({ kind: 'error', text: messageOf(err) })
        } finally {
          setSaving(false)
        }
      }

      if (!state && !error) return h('div', { className: 'aa-root aa-loading' }, t('config.loading'))
      if (!config) {
        return h('div', { className: 'aa-root aa-config' },
          h('p', { className: 'aa-error', role: 'alert' }, t('config.loadError') + (error ? '：' + error : '')),
          h('button', { type: 'button', className: 'aa-btn', onClick: retry }, t('common.retry')),
        )
      }
      const shownDraft = draft || draftFromConfig(config)
      const levels = ['low', 'medium', 'high']

      const levelCards = levels.map(level => h('button', {
        key: level, type: 'button', role: 'radio', 'aria-checked': shownDraft.level === level,
        tabIndex: shownDraft.level === level ? 0 : -1,
        className: 'aa-level-card', disabled: saving,
        onClick: () => updateDraft({ level }),
      },
        h('strong', null, t('level.' + level) + (level === 'low' ? ' · ' + t('config.default') : '')),
        h('small', null, t('level.' + level + '.desc')),
      ))

      const llmFields = shownDraft.llmEnabled && !shownDraft.llmUseSessionModel ? h('div', { className: 'aa-field-grid' },
        h('div', { className: 'aa-field' },
          h('label', { htmlFor: 'aa-llm-provider' }, t('config.llm.provider')),
          h('input', {
            id: 'aa-llm-provider', className: 'aa-input', type: 'text', value: shownDraft.llmProvider,
            placeholder: 'tokenrouter', autoComplete: 'off', spellCheck: false, disabled: saving,
            onChange: (e) => updateDraft({ llmProvider: e.target.value }),
          }),
        ),
        h('div', { className: 'aa-field' },
          h('label', { htmlFor: 'aa-llm-model' }, t('config.llm.model')),
          h('input', {
            id: 'aa-llm-model', className: 'aa-input', type: 'text', value: shownDraft.llmModel,
            placeholder: 'deepseek/deepseek-v4.1-flash-1214-free', autoComplete: 'off', spellCheck: false, disabled: saving,
            onChange: (e) => updateDraft({ llmModel: e.target.value }),
          }),
        ),
      ) : null

      return h('div', { className: 'aa-root aa-config', 'data-dsh-auto-approval': 'config-page' },
        h('div', { className: 'aa-config-head' },
          h('div', { className: 'aa-config-head-row' },
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0, flex: '1 1 260px' } },
              h('h2', { className: 'aa-config-title' }, t('config.title')),
              h('p', { className: 'aa-config-subtitle' }, t('config.subtitle')),
            ),
            h('div', { className: 'aa-config-head-actions' },
              dirty ? h('span', { className: 'aa-note', 'data-unsaved': 'true' }, t('config.unsaved')) : null,
              h('button', {
                type: 'button', className: 'aa-btn aa-btn-primary', 'data-save-settings': 'top',
                disabled: saving || !dirty, onClick: () => void saveSettings(),
              }, saving ? t('config.saving') : t('config.save')),
              notice ? h('span', { className: notice.kind === 'error' ? 'aa-error' : 'aa-success', role: notice.kind === 'error' ? 'alert' : 'status' }, notice.text) : null,
            ),
          ),
        ),
        config.canPersist === false ? h('p', { className: 'aa-error' }, t('config.cannotPersist')) : null,
        h('section', { className: 'aa-section', 'data-config-section': 'level' },
          h('div', { className: 'aa-section-head' },
            h('h3', { className: 'aa-section-title' }, t('config.level.title')),
            h('p', { className: 'aa-section-desc' }, t('config.level.desc')),
          ),
          h('div', {
            className: 'aa-level-grid', role: 'radiogroup', 'aria-label': t('config.level.title'),
            onKeyDown: (event) => handleRadioKeys(event, Math.max(0, levels.indexOf(shownDraft.level)), (index) => updateDraft({ level: levels[index] })),
          }, ...levelCards),
        ),
        h('section', { className: 'aa-section', 'data-config-section': 'llm' },
          h('div', { className: 'aa-section-head' },
            h('h3', { className: 'aa-section-title' }, t('config.llm.title')),
            h('p', { className: 'aa-section-desc' }, t('config.llm.hint')),
          ),
          h('label', { className: 'aa-check' },
            h('input', {
              type: 'checkbox', checked: shownDraft.llmEnabled, disabled: saving,
              onChange: (e) => updateDraft({ llmEnabled: e.target.checked }),
            }),
            h('span', null, t('config.llm.enable')),
          ),
          shownDraft.llmEnabled ? h('label', { className: 'aa-check' },
            h('input', {
              type: 'checkbox', checked: shownDraft.llmUseSessionModel, disabled: saving,
              onChange: (e) => updateDraft({ llmUseSessionModel: e.target.checked }),
            }),
            h('span', null, t('config.llm.useSession')),
          ) : null,
          llmFields,
          shownDraft.llmEnabled ? h('div', { className: 'aa-field', style: { maxWidth: '260px' } },
            h('label', { htmlFor: 'aa-llm-timeout' }, t('config.llm.timeout')),
            h('input', {
              id: 'aa-llm-timeout', className: 'aa-input', type: 'number', min: 3, max: 120, step: 1,
              value: shownDraft.llmTimeoutSec, disabled: saving,
              onChange: (e) => updateDraft({ llmTimeoutSec: e.target.value }),
            }),
          ) : null,
          shownDraft.llmEnabled && config.llmAvailable === false ? h('p', { className: 'aa-error' }, t('config.llmUnavailable')) : null,
          h('div', { className: 'aa-actions', style: { justifyContent: 'flex-start', alignItems: 'center' } },
            h('button', { type: 'button', className: 'aa-btn aa-btn-primary', disabled: saving || !dirty, onClick: () => void saveSettings() },
              saving ? t('config.saving') : t('config.save')),
            notice ? h('span', { className: notice.kind === 'error' ? 'aa-error' : 'aa-success', role: notice.kind === 'error' ? 'alert' : 'status' }, notice.text) : null,
          ),
        ),
        h(AccessRuleEditor, { entries: config.accessRules || [], t, onConfig: onConfigFromEditor }),
        h(RuleEditor, { listName: 'whitelist', entries: config.whitelist || [], t, onConfig: onConfigFromEditor }),
        h(RuleEditor, { listName: 'blacklist', entries: config.blacklist || [], t, onConfig: onConfigFromEditor }),
        error ? h('p', { className: 'aa-error', role: 'alert' }, error) : null,
      )
    }

    function ConfigSummary(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const { state } = useApprovalState(null, 3000)
      const config = state && state.config ? state.config : null
      if (!config) return h('span', { className: 'aa-root aa-summary' }, t('config.loading'))
      return h('span', { className: 'aa-root aa-summary', 'data-dsh-auto-approval': 'config-summary' },
        h('span', { className: 'aa-badge aa-badge-primary' }, t('level.' + config.level)),
        h('span', { className: 'aa-badge' }, t('config.summaryWhitelist') + ' ' + (config.whitelist || []).length),
        h('span', { className: 'aa-badge' }, t('config.summaryBlacklist') + ' ' + (config.blacklist || []).length),
        h('span', { className: 'aa-badge' }, t('config.summaryAccess') + ' ' + (config.accessRules || []).length),
        h('span', { className: 'aa-badge' }, config.llmEnabled ? t('config.summaryLlmOn') : t('config.summaryLlmOff')),
      )
    }

    function ConfigPage(props) {
      if (props && props.view === 'summary') return h(ConfigSummary, props)
      return h(ConfigPanel, props)
    }

    function apply(ctx) {
      ctx.effect(() => {
        const offZh = ctx.locale.register(NS, 'zh', zh)
        const offEn = ctx.locale.register(NS, 'en', en)
        return () => {
          try { if (typeof offZh === 'function') offZh() } catch {}
          try { if (typeof offEn === 'function') offEn() } catch {}
        }
      }, 'dsh-auto-approval: locale dictionaries')

      ctx.effect(() => {
        const style = document.createElement('style')
        style.setAttribute('data-dsh-auto-approval', 'style')
        style.textContent = CSS
        document.head.appendChild(style)
        return () => { try { style.remove() } catch {} }
      }, 'dsh-auto-approval: styles')

      const boundT = ctx.locale.bind(NS)

      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'auto-approval',
        order: 15,
        locale: NS,
      }, ApprovalDock))

      ctx.slots.inject('conversation.session.panel.section', () => ctx.slots.register({
        name: 'conversation.session.panel.section',
        id: 'auto-approval-session',
        order: SESSION_PANEL_ORDER,
        label: () => boundT('panel.title'),
        locale: NS,
      }, SessionAllowlistSection))

      ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
        name: 'plugins.bundle.config',
        key: 'dsh-auto-approval',
        locale: NS,
      }, ConfigPage))

      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'auto-approval',
        order: 65,
        label: () => boundT('config.nav'),
        locale: NS,
      }, ConfigPage))
    }

    exports.apply = apply
    exports.inject = ['slots', 'locale']
    exports.getSessionEntryView = sessionEntryView
    exports.getRuleEntryView = ruleEntryView
    exports.getNewestSessionEntries = newestSessionEntries
    exports.splitParamInput = splitParamInput
    return module.exports
  },
})
