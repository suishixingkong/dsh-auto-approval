/**
 * Rule parsing and matching for permanent/session allowlists and the blacklist.
 *
 * A rule is `{ program, params, scriptMode?, scope? }`:
 * - `program` is an exact program/tool name (case-insensitive), or `*`;
 * - `params` is a user-facing list of regular expressions separated by `;` or `；`;
 *   every expression is matched against one positional argument using full-string,
 *   case-insensitive matching. Write `\;` for a literal semicolon.
 * - scope rules carry a semantic `scope` object and match the operation they describe.
 */
import { isInside } from './paths.js'

export const LEVELS = ['low', 'medium', 'high']
export const LEVEL_LABELS = {
  low: '低级',
  medium: '中级',
  high: '高级',
}

const SCOPE_TYPES = new Set(['file-dir', 'network-domain', 'plugin-all'])
const FILE_SCOPE_KINDS = new Set(['read', 'write', 'delete'])
/** Top-level script programs whose whitelist rules honor `scriptMode`. */
export const SCRIPT_PROGRAM_NAMES = new Set(['pwsh', 'bash', 'sh', 'zsh', 'cmd', 'terminal'])
/**
 * Canonical positional argument counts for operations with a fixed shape.
 * Rules with a different number of regexes can never match and are rejected.
 * Variable-arity programs (apply_patch, web_search, plugin tools, script
 * subcommands) and `*` are intentionally absent.
 */
export const KNOWN_ARG_COUNTS = new Map([
  ['read', 1], ['read_image', 1], ['write', 1], ['edit', 1],
  ['write_file', 1], ['create_file', 1], ['modify_file', 1],
  ['delete_file', 1], ['remove_file', 1], ['delete_path', 1],
  ['mkdir', 1], ['make_directory', 1], ['create_directory', 1],
  ['glob', 2], ['grep', 2], ['search_files', 2],
  ['ls', 1], ['list', 1], ['list_directory', 1], ['tree', 1],
  ['web_fetch', 1],
  ['pwsh', 2], ['bash', 2], ['sh', 2], ['zsh', 2], ['cmd', 2], ['terminal', 1],
])

export function expectedArgCount(program) {
  return KNOWN_ARG_COUNTS.get(String(program ?? '').trim().toLowerCase())
}

/** Escape a literal argument into a regular expression matching exactly that argument. */
export function escapeRegexLiteral(value) {
  return String(value ?? '')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/;/g, '\\;')
    .replace(/；/g, '\\；')
}

/** Build the canonical `params` string for a literal argument list. */
export function paramsFromArgs(args) {
  if (!Array.isArray(args) || args.length === 0) return ''
  return args.map(escapeRegexLiteral).join('；')
}

/**
 * Split a params string on unescaped ASCII/Chinese semicolons.
 * A backslash keeps the following character as part of the current pattern.
 */
export function splitParams(params) {
  const text = typeof params === 'string' ? params : ''
  const out = []
  let buf = ''
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '\\') {
      buf += ch
      if (i + 1 < text.length) {
        i += 1
        buf += text[i]
      }
      continue
    }
    if (ch === ';' || ch === '；') {
      out.push(buf.trim())
      buf = ''
      continue
    }
    buf += ch
  }
  out.push(buf.trim())
  if (out.length === 1 && out[0] === '') return []
  return out
}

/** Compile one positional pattern list. Returns `{ patterns, regexps, error? }`. */
export function compileParams(params) {
  const patterns = splitParams(params)
  const regexps = []
  for (const pattern of patterns) {
    try {
      regexps.push(new RegExp(`^(?:${pattern})$`, 'i'))
    } catch (error) {
      return { patterns, regexps, error: String(error?.message ?? error) }
    }
  }
  return { patterns, regexps }
}

/** Whether a params string matches the positional argument list. */
export function paramsMatch(params, args) {
  const actual = Array.isArray(args) ? args.map(String) : []
  const compiled = compileParams(params)
  if (compiled.error) return false
  if (compiled.regexps.length !== actual.length) return false
  return compiled.regexps.every((re, index) => re.test(actual[index]))
}

function normalizeScope(scope) {
  if (!scope || typeof scope !== 'object' || !SCOPE_TYPES.has(scope.type)) return undefined
  if (scope.type === 'file-dir') {
    if (typeof scope.path !== 'string' || scope.path.trim() === '') return undefined
    if (!FILE_SCOPE_KINDS.has(scope.kind)) return undefined
    return { type: 'file-dir', path: scope.path, kind: scope.kind }
  }
  if (scope.type === 'network-domain') {
    if (typeof scope.domain !== 'string' || scope.domain.trim() === '') return undefined
    return { type: 'network-domain', domain: scope.domain.trim().toLowerCase() }
  }
  if (scope.type === 'plugin-all') {
    if (typeof scope.pluginId !== 'string' || scope.pluginId.trim() === '') return undefined
    return { type: 'plugin-all', pluginId: scope.pluginId.trim() }
  }
  return undefined
}

/** Strip unknown fields and normalize a stored rule. */
export function normalizeRule(rule) {
  if (!rule || typeof rule !== 'object') return undefined
  const scope = normalizeScope(rule.scope)
  const program = String(rule.program ?? '').trim()
  const params = typeof rule.params === 'string' ? rule.params : ''
  const out = {
    program: scope ? (program || '*') : program,
    params: scope ? (scope.type === 'file-dir' || scope.type === 'network-domain' || scope.type === 'plugin-all' ? '' : params) : params,
  }
  if (rule.scriptMode === 'full' || rule.scriptMode === 'normal') out.scriptMode = rule.scriptMode
  if (scope) out.scope = scope
  return out
}

/** Stable identity for de-duplicating allow/deny entries. */
export function ruleKey(rule) {
  const normalized = normalizeRule(rule)
  if (!normalized) return ''
  return JSON.stringify([
    normalized.program.toLowerCase(),
    normalized.params,
    normalized.scriptMode ?? '',
    normalized.scope ? JSON.stringify(normalized.scope) : '',
  ])
}

/** Validate an entry submitted from the configuration UI. */
export function validateRule(kind, raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '条目必须是对象' }
  const scope = raw.scope === undefined || raw.scope === null ? undefined : normalizeScope(raw.scope)
  if (raw.scope !== undefined && raw.scope !== null && !scope) return { ok: false, error: '范围授权格式无效' }
  if (scope && kind === 'blacklist') return { ok: false, error: '黑名单不支持范围授权' }
  const program = String(raw.program ?? '').trim()
  if (!scope && program === '') return { ok: false, error: '程序名不能为空' }
  if (program.length > 200) return { ok: false, error: '程序名不能超过 200 个字符' }
  if (!scope && program.includes('\0')) return { ok: false, error: '程序名包含非法字符' }
  const params = typeof raw.params === 'string' ? raw.params : ''
  if (params.length > 4000) return { ok: false, error: '参数正则过长（最多 4000 字符）' }
  let compiled
  if (!scope) {
    compiled = compileParams(params)
    if (compiled.error) return { ok: false, error: `参数正则无效：${compiled.error}` }
  }
  if (kind === 'blacklist' && (raw.scriptMode === 'full' || raw.scriptMode === 'normal')) {
    return { ok: false, error: '黑名单不支持脚本允许模式' }
  }
  if (raw.scriptMode !== undefined && raw.scriptMode !== null && raw.scriptMode !== 'normal' && raw.scriptMode !== 'full') {
    return { ok: false, error: '脚本模式只能是 normal 或 full' }
  }
  if (raw.scriptMode !== undefined && raw.scriptMode !== null && !SCRIPT_PROGRAM_NAMES.has(program.toLowerCase())) {
    return { ok: false, error: `脚本允许模式只适用于脚本程序（${[...SCRIPT_PROGRAM_NAMES].join('、')}）` }
  }
  if (!scope) {
    const expected = expectedArgCount(program)
    if (expected !== undefined && compiled.patterns.length !== expected) {
      return {
        ok: false,
        error: `程序 ${program} 的规范参数数量为 ${expected} 个，当前参数正则有 ${compiled.patterns.length} 个，规则将无法匹配`,
      }
    }
  }
  const normalized = normalizeRule({ program: scope ? (program || '*') : program, params, scriptMode: raw.scriptMode, scope })
  return { ok: true, entry: normalized }
}

/** Deduplicate a rule list while preserving order. */
export function dedupeRules(rules) {
  const seen = new Set()
  const out = []
  for (const item of Array.isArray(rules) ? rules : []) {
    const rule = normalizeRule(item)
    if (!rule || (!rule.scope && !rule.program)) continue
    const key = ruleKey(rule)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(rule)
  }
  return out
}

function sameProgram(a, b) {
  return a === '*' || String(a).toLowerCase() === String(b).toLowerCase()
}

function hostMatchesDomain(host, domain) {
  const h = String(host ?? '').toLowerCase().replace(/\.$/, '')
  const d = String(domain ?? '').toLowerCase().replace(/\.$/, '')
  if (!h || !d) return false
  return h === d || h.endsWith(`.${d}`)
}

function opHosts(op) {
  const hosts = []
  for (const raw of Array.isArray(op?.urls) ? op.urls : []) {
    try {
      hosts.push(new URL(raw).hostname.toLowerCase())
    } catch {}
  }
  for (const raw of Array.isArray(op?.domains) ? op.domains : []) hosts.push(String(raw).toLowerCase())
  return hosts
}

/** Whether a scope rule semantically covers an operation. */
export function matchScope(scopeInput, op, pathApi) {
  const scope = normalizeScope(scopeInput)
  if (!scope || !op) return false
  if (scope.type === 'plugin-all') {
    return op.category === 'plugin' && op.pluginId === scope.pluginId
  }
  if (scope.type === 'network-domain') {
    if (op.category !== 'network') return false
    return opHosts(op).some(host => hostMatchesDomain(host, scope.domain))
  }
  if (scope.type === 'file-dir') {
    if (op.category !== 'file') return false
    if (op.kind !== scope.kind) return false
    if (!Array.isArray(op.paths) || op.paths.length === 0) return false
    const api = pathApi ?? { isInside }
    const root = scope.path
    return op.paths.every(target => api.isInside(root, target))
  }
  return false
}

/** Whether a single rule matches an operation. Scope rules ignore program/params. */
export function matchRule(ruleInput, op) {
  const rule = normalizeRule(ruleInput)
  if (!rule || !op) return false
  if (rule.scope) return matchScope(rule.scope, op)
  if (!sameProgram(rule.program, op.program)) return false
  return paramsMatch(rule.params, op.args)
}

/** First matching rule in a list, or undefined. */
export function findRule(rules, op) {
  for (const raw of Array.isArray(rules) ? rules : []) {
    const rule = normalizeRule(raw)
    if (rule && matchRule(rule, op)) return rule
  }
  return undefined
}

/** Human-readable summary for a normalized rule. */
export function describeRule(rule) {
  const normalized = normalizeRule(rule)
  if (!normalized) return ''
  if (normalized.scope?.type === 'file-dir') {
    const labels = { read: '读取', write: '写入/修改', delete: '删除' }
    return `文件目录（${labels[normalized.scope.kind] ?? normalized.scope.kind}）：${normalized.scope.path}（含子目录）`
  }
  if (normalized.scope?.type === 'network-domain') return `网络域名：${normalized.scope.domain}（含子域名）`
  if (normalized.scope?.type === 'plugin-all') return `同插件全部工具：${normalized.scope.pluginId}`
  const params = normalized.params === '' ? '（无参数）' : normalized.params
  return `${normalized.program} ［${params}］${normalized.scriptMode === 'full' ? ' · 脚本全量允许' : ''}`
}
