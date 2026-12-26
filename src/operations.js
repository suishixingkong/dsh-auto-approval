/** Turn tool executions and approval requests into uniform approval operations. */
import path from 'node:path'
import { commonDirectory, resolveUserPath } from './paths.js'
import { parseScript, shellForTool } from './script.js'

export const CATEGORY_LABELS = {
  file: '文件操作',
  network: '网络',
  script: '脚本',
  plugin: 'Agent 插件工具',
  other: '其它',
}

const FILE_TOOL_SPECS = {
  read: { kind: 'read', field: 'file_path' },
  read_image: { kind: 'read', field: 'file_path' },
  write: { kind: 'write', field: 'file_path' },
  edit: { kind: 'write', field: 'file_path' },
  write_file: { kind: 'write', field: 'file_path' },
  create_file: { kind: 'write', field: 'file_path' },
  modify_file: { kind: 'write', field: 'file_path' },
  delete_file: { kind: 'delete', field: 'file_path' },
  remove_file: { kind: 'delete', field: 'file_path' },
  delete_path: { kind: 'delete', field: 'path' },
  mkdir: { kind: 'write', field: 'path' },
  make_directory: { kind: 'write', field: 'path' },
  create_directory: { kind: 'write', field: 'path' },
  move_file: { kind: 'write', fields: ['source', 'destination'] },
  rename_file: { kind: 'write', fields: ['source', 'destination'] },
  copy_file: { kind: 'write', fields: ['source', 'destination'] },
  glob: { kind: 'read', search: 'glob' },
  grep: { kind: 'read', search: 'grep' },
  search_files: { kind: 'read', search: 'grep' },
  ls: { kind: 'read', list: true, field: 'path' },
  list: { kind: 'read', list: true, field: 'path' },
  list_directory: { kind: 'read', list: true, field: 'path' },
  tree: { kind: 'read', list: true, field: 'path' },
}

export const FILE_TOOLS = new Set([...Object.keys(FILE_TOOL_SPECS), 'apply_patch'])
export const NETWORK_TOOLS = new Set(['web_fetch', 'web_search'])
export const SCRIPT_TOOLS = new Set(['pwsh', 'powershell', 'bash', 'sh', 'zsh', 'cmd', 'shell', 'terminal_send', 'terminal'])

/** Core Harness tools. Anything outside this set is treated as an agent-plugin tool. */
export const CORE_TOOLS = new Set([
  ...FILE_TOOLS,
  ...NETWORK_TOOLS,
  ...SCRIPT_TOOLS,
  'terminal_open', 'terminal_read', 'terminal_signal', 'terminal_close', 'terminal_list',
  'job_output', 'job_list', 'job_kill', 'plugin_manager', 'plugin_market', 'skill', 'cordis_inspect',
  'present', 'ask_user_question', 'ask_user', 'todo_write', 'todo_read', 'todo_list',
  'get_goal', 'create_goal', 'update_goal', 'schedule_create', 'schedule_list', 'schedule_view', 'schedule_edit',
  'workflow', 'run_code', 'subagent', 'subagent_fork', 'list_agents', 'wait_agent', 'send_message',
  'list_subagent_models', 'load_workspace_dependencies', 'enter_worktree', 'exit_worktree',
  'task_create', 'task_list', 'task_get', 'task_update',
])

const TRANSPORT_ARG_KEYS = new Set(['sandbox_permissions', 'justification'])

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function scalarText(value) {
  if (value === null) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return String(value)
}

/** Flatten an argument value into a deterministic positional string list. */
export function flattenArgs(value, depth = 0) {
  if (depth > 6 || value === undefined) return []
  if (Array.isArray(value)) return value.flatMap(item => flattenArgs(item, depth + 1))
  if (isObject(value)) {
    const out = []
    for (const [key, entry] of Object.entries(value)) {
      if (TRANSPORT_ARG_KEYS.has(key)) continue
      out.push(...flattenArgs(entry, depth + 1))
    }
    return out
  }
  return [scalarText(value)]
}

function patchTargets(input) {
  const text = String(input ?? '')
  const out = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^\*\*\* (Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/.exec(line)
    if (m) out.push({ action: m[1], path: m[2] })
  }
  return out
}

function patchActionKind(action) {
  return /Delete/i.test(String(action ?? '')) ? 'delete' : 'write'
}

export function resolvePluginId(toolName, definition) {
  const name = String(toolName ?? '')
  let current = definition
  const seen = new Set()
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    for (const key of ['pluginId', 'pluginName', 'plugin', 'packageName', 'package', 'registrant', 'owner']) {
      const value = current[key]
      if (typeof value === 'string' && value.trim() !== '') return value.trim()
    }
    current = current.origin
  }
  if (name.startsWith('mcp__')) {
    const parts = name.split('__')
    return parts[1] ? `mcp:${parts[1]}` : 'mcp'
  }
  const sep = name.indexOf('__')
  if (sep > 0) return name.slice(0, sep)
  const underscore = /^([A-Za-z][A-Za-z0-9-]+)_/.exec(name)
  if (underscore) return underscore[1]
  return name || 'unknown'
}

function baseFileOp(program, kind, paths, extra = {}) {
  return {
    category: 'file',
    kind,
    program,
    args: paths,
    paths,
    urls: [],
    domains: [],
    commands: [],
    ...extra,
  }
}

function extractSinglePath(args, field) {
  const value = args[field]
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/**
 * Build the canonical operation for one tool execution.
 * @param {string} name tool name.
 * @param {unknown} rawArgs parsed tool arguments.
 * @param {{cwd?: string, workspace?: string, definition?: object}} options
 */
export function buildToolOperation(name, rawArgs, options = {}) {
  const toolName = String(name ?? '')
  const lower = toolName.toLowerCase()
  const args = isObject(rawArgs) ? rawArgs : {}
  const workspace = resolveUserPath(options.workspace ?? options.cwd ?? process.cwd())
  const cwd = resolveUserPath(options.cwd ?? workspace)
  const base = { toolName, cwd, workspace }

  if (lower === 'apply_patch') {
    const targets = patchTargets(args.input ?? args.patch ?? '')
    const paths = [...new Set(targets.map(item => resolveUserPath(item.path, cwd)))]
    const patchActions = targets.map(item => ({
      action: item.action,
      kind: patchActionKind(item.action),
      path: resolveUserPath(item.path, cwd),
    }))
    const hasDelete = patchActions.some(item => item.kind === 'delete')
    const hasWrite = patchActions.some(item => item.kind === 'write')
    // A patch that both writes and deletes is not a pure "write" operation:
    // treating it as write would let a directory write-scope silently cover deletes.
    const kind = hasDelete && hasWrite ? 'mixed' : hasDelete ? 'delete' : 'write'
    const op = baseFileOp(lower, kind, paths, {
      ...base,
      detail: typeof args.input === 'string' ? args.input.slice(0, 4000) : '',
      patchActions,
    })
    op.scopeDir = paths.length > 0 ? commonDirectory(paths.map(item => path.dirname(item))) : workspace
    op.args = paths.length > 0 ? paths : flattenArgs({ input: args.input ?? '' })
    op.allPaths = [...paths]
    return op
  }

  const fileSpec = FILE_TOOL_SPECS[lower]
  if (fileSpec) {
    if (fileSpec.search) {
      const basePath = resolveUserPath(extractSinglePath(args, 'path') ?? cwd, cwd)
      const pattern = typeof args.pattern === 'string' ? args.pattern : scalarText(args.query ?? args.regex ?? '')
      const op = baseFileOp(lower, 'read', [basePath], {
        ...base,
        search: fileSpec.search,
        scopeDir: basePath,
        args: [basePath, pattern],
        pattern,
        allPaths: [basePath],
        display: `${lower} ${pattern || ''} @ ${basePath}`.trim(),
      })
      return op
    }
    if (fileSpec.list) {
      const basePath = resolveUserPath(extractSinglePath(args, fileSpec.field ?? 'path') ?? cwd, cwd)
      return baseFileOp(lower, 'read', [basePath], {
        ...base, list: true, scopeDir: basePath, args: [basePath], allPaths: [basePath],
        display: `${lower} ${basePath}`,
      })
    }
    const fields = fileSpec.fields ?? [fileSpec.field]
    const rawPaths = fields.map(field => extractSinglePath(args, field)).filter(Boolean)
    const paths = [...new Set(rawPaths.map(item => resolveUserPath(item, cwd)))]
    const op = baseFileOp(lower, fileSpec.kind, paths, {
      ...base,
      scopeDir: paths[0] !== undefined ? path.dirname(paths[0]) : workspace,
      allPaths: [...paths],
      detail: typeof args.content === 'string' ? args.content.slice(0, 3000)
        : typeof args.new_string === 'string' ? args.new_string.slice(0, 3000) : undefined,
    })
    return op
  }

  if (lower === 'web_fetch') {
    const url = typeof args.url === 'string' ? args.url : ''
    let domains = []
    try { domains = url ? [new URL(url).hostname.toLowerCase()] : [] } catch {}
    return {
      category: 'network', kind: 'network', program: 'web_fetch', args: [url], paths: [],
      urls: url ? [url] : [], domains, commands: [], ...base,
    }
  }
  if (lower === 'web_search') {
    const queries = Array.isArray(args.queries) ? args.queries.map(String)
      : typeof args.query === 'string' ? [args.query] : flattenArgs(args)
    return {
      category: 'network', kind: 'network', program: 'web_search', args: queries, paths: [],
      urls: [], domains: [], commands: [], ...base,
    }
  }

  const shell = shellForTool(lower)
  if (shell) {
    const scriptText = typeof args.command === 'string' ? args.command
      : typeof args.script === 'string' ? args.script
        : typeof args.text === 'string' ? args.text
          : typeof args.input === 'string' ? args.input : ''
    const workdir = typeof args.workdir === 'string' && args.workdir.trim() !== ''
      ? resolveUserPath(args.workdir, workspace) : workspace
    const program = lower === 'powershell' ? 'pwsh' : lower === 'shell' ? 'bash' : lower === 'terminal_send' || lower === 'terminal' ? 'terminal' : lower
    const flag = program === 'pwsh' ? '-Command' : program === 'cmd' ? '/c' : program === 'terminal' ? '' : '-c'
    const opArgs = flag === '' ? [scriptText] : [flag, scriptText]
    const commands = parseScript(scriptText, { shell: shell === 'posix' && program === 'terminal' ? 'posix' : shell, cwd: workdir, workspace })
    return {
      category: 'script', kind: 'script', program, args: opArgs, paths: [], urls: [], domains: [],
      commands, cwd: workdir, toolName, workspace, scriptText, raw: scriptText,
      allPaths: commands.flatMap(command => command.allPaths ?? []),
    }
  }

  if (CORE_TOOLS.has(lower)) {
    return {
      category: 'other', kind: 'other', program: lower, args: flattenArgs(args), paths: [],
      urls: [], domains: [], commands: [], ...base,
    }
  }

  return {
    category: 'plugin', kind: 'other', program: toolName, args: flattenArgs(args), paths: [],
    urls: [], domains: [], commands: [], pluginId: resolvePluginId(toolName, options.definition), ...base,
  }
}

/** Build a last-resort operation for an approval request that has no cached execution. */
export function buildRequestOperation(toolName, reason, options = {}) {
  const name = String(toolName ?? '')
  const lower = name.toLowerCase()
  if (FILE_TOOLS.has(lower) || SCRIPT_TOOLS.has(lower) || NETWORK_TOOLS.has(lower) || CORE_TOOLS.has(lower)) {
    return { category: 'other', kind: 'other', program: lower, args: [String(reason ?? '')], paths: [], urls: [], domains: [], commands: [], toolName: name, ...options }
  }
  return { category: 'plugin', kind: 'other', program: name, args: [String(reason ?? '')], paths: [], urls: [], domains: [], commands: [], pluginId: resolvePluginId(name), toolName: name, ...options }
}

/** Short localized description for notifications and UI headers. */
export function describeOperation(op) {
  if (!op) return ''
  const cat = CATEGORY_LABELS[op.category] ?? op.category
  if (op.category === 'script') {
    const sub = (op.commands ?? []).length
    return `${cat} · ${op.program} · ${sub} 条子命令`
  }
  if (op.category === 'file') {
    const kindLabel = { read: '读取', write: '写入/修改', delete: '删除', mixed: '混合写入/删除' }[op.kind] ?? op.kind
    return `${cat}（${kindLabel}）· ${op.paths?.[0] ?? op.program}`
  }
  if (op.category === 'plugin') return `${cat} · ${op.pluginId ?? ''}/${op.program}`
  if (op.category === 'network') return `${cat} · ${op.urls?.[0] ?? op.domains?.[0] ?? op.program}`
  return `${cat} · ${op.program}`
}

/** Make a JSON-safe, size-bounded copy of an operation for the client. */
export function publicOperation(op, depth = 0) {
  if (!op || typeof op !== 'object' || depth > 2) return null
  const out = {
    category: op.category,
    kind: op.kind,
    program: op.program,
    args: Array.isArray(op.args) ? op.args.map(item => String(item).slice(0, 6000)) : [],
    paths: Array.isArray(op.paths) ? op.paths.map(String) : [],
    urls: Array.isArray(op.urls) ? op.urls.map(String) : [],
    domains: Array.isArray(op.domains) ? op.domains.map(String) : [],
    scopeDir: op.scopeDir,
    pluginId: op.pluginId,
    toolName: op.toolName,
    cwd: op.cwd,
    display: describeOperation(op),
  }
  if (op.detail) out.detail = String(op.detail).slice(0, 5000)
  if (op.scriptText) out.scriptText = String(op.scriptText).slice(0, 16000)
  if (Array.isArray(op.patchActions) && op.patchActions.length > 0) {
    out.patchActions = op.patchActions.slice(0, 200).map(action => ({
      action: String(action.action ?? ''),
      kind: action.kind === 'delete' ? 'delete' : 'write',
      path: String(action.path ?? ''),
    }))
  }
  if (Array.isArray(op.commands)) out.commands = op.commands.slice(0, 200).map(command => publicOperation(command, depth + 1))
  return out
}
