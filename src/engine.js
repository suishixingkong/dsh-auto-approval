/** Deterministic decision helpers for the approval pipeline. */
import path from 'node:path'
import { deletionRootReason, isDshProgramPath, isFilesystemRoot, isInside, privacyPathReason, systemPathReason } from './paths.js'
import { findRule, matchRule, normalizeRule } from './rules.js'
import { commandRiskReasons } from './script.js'
import { evaluateAccess } from './access.js'

function unique(values) {
  return [...new Set((values ?? []).filter(Boolean))]
}

function isCommandOp(op) {
  return typeof op?.raw === 'string'
}

/** Synthetic single-file operations for a mixed write/delete patch. */
function patchSubOps(op) {
  if (op?.program !== 'apply_patch' || op.kind !== 'mixed' || !Array.isArray(op.patchActions)) return null
  return op.patchActions.map(action => ({
    ...op,
    kind: action.kind === 'delete' ? 'delete' : 'write',
    paths: [action.path],
    allPaths: [action.path],
    args: [action.path],
    patchActions: [action],
  }))
}

/** Blacklist candidates for multi-file patch operations: the whole operation and each touched file. */
export function blacklistCandidates(op) {
  const out = [op]
  if (op?.program === 'apply_patch' && Array.isArray(op.paths) && op.paths.length > 1) {
    for (const target of op.paths) {
      out.push({ ...op, args: [target], paths: [target], allPaths: [target] })
    }
  }
  return out
}

/**
 * Check the blacklist against an operation and, for scripts, every parsed subcommand.
 * The blacklist always takes precedence over every other rule.
 */
export function blacklistDeep(op, blacklist) {
  const rules = Array.isArray(blacklist) ? blacklist : []
  if (rules.length === 0) return null
  for (const candidate of blacklistCandidates(op)) {
    const rule = findRule(rules, candidate)
    if (rule) return { rule, target: candidate }
  }
  if (Array.isArray(op?.commands)) {
    for (const command of op.commands) {
      const nested = blacklistDeep(command, rules)
      if (nested) return nested
    }
  }
  return null
}

/** Reasons a file operation is high-risk under the high level. */
export function fileRiskReasons(op, { workspace } = {}) {
  const reasons = []
  if (!op || op.category !== 'file') return reasons
  const mixed = patchSubOps(op)
  if (mixed) return unique(mixed.flatMap(sub => fileRiskReasons(sub, { workspace })))
  const targets = unique([...(op.paths ?? []), ...(op.allPaths ?? [])])
  const modifying = op.kind === 'write' || op.kind === 'delete'
  const writtenTargets = unique([...(modifying ? op.paths : []), ...(op.outPaths ?? [])])
  if (op.kind === 'delete') {
    for (const target of targets) {
      const rootReason = deletionRootReason(target, workspace)
      if (rootReason) reasons.push(`删除${rootReason}`)
    }
    if (op.recursive) {
      const operands = (op.args ?? []).filter(arg => !String(arg).startsWith('-') && !/^\/[A-Za-z?]$/.test(String(arg)))
      if (operands.some(arg => arg === '*' || arg === '*.*' || arg === '.*' || arg === '.' || arg === '..')) {
        reasons.push('递归/通配删除全部文件')
      }
    }
  }
  if (modifying || writtenTargets.length > 0) {
    for (const target of writtenTargets) {
      if (isDshProgramPath(target)) {
        reasons.push(`修改/创建/删除 DeepSeek Harness 程序目录 ${target}（仅读取可自动放行，写操作需人工审核）`)
      }
      const reason = systemPathReason(target)
      if (reason) reasons.push(`修改${reason}`)
    }
  }
  for (const target of targets) {
    const reason = privacyPathReason(target, workspace)
    if (reason) reasons.push(`读写${reason}`)
  }
  if (isCommandOp(op)) reasons.push(...commandRiskReasons(op, { workspace }))
  return unique(reasons)
}

/** Whether an atomic operation is allowed by the selected automatic level. */
export function autoAllowed(op, state) {
  if (!op) return { allowed: false, reason: '未知操作' }
  // User-configured path permissions are explicit: deny always wins, while an
  // allow for every concrete target/action short-circuits the default level.
  const access = evaluateAccess(op, state?.accessRules)
  if (access.decision === 'deny') return { allowed: false, reason: access.reason }
  if (access.decision === 'allow') return { allowed: true, reason: access.reason }
  const level = state?.level === 'medium' || state?.level === 'high' ? state.level : 'low'
  const workspace = state?.workspace
  if (op.category === 'file') {
    const mixed = patchSubOps(op)
    if (mixed) {
      for (const sub of mixed) {
        const auto = autoAllowed(sub, state)
        if (!auto.allowed) {
          const label = sub.kind === 'delete' ? '删除' : '写入'
          return { allowed: false, reason: `${label} ${sub.paths[0]}：${auto.reason}` }
        }
      }
      return { allowed: true, reason: '补丁内所有文件操作均符合当前自动规则' }
    }
    const targets = unique([...(op.paths ?? []), ...(op.allPaths ?? [])])
    if (level === 'low') {
      if (!Array.isArray(op.paths) || op.paths.length === 0) return { allowed: false, reason: '文件操作没有可验证的工作空间路径' }
      if (targets.length === 0 || !targets.every(target => isInside(workspace, target))) return { allowed: false, reason: '文件位于工作空间之外' }
      if (op.kind === 'delete' && targets.some(target => deletionRootReason(target, workspace))) {
        return { allowed: false, reason: '删除整个工作空间或上级目录' }
      }
      const lowRisks = fileRiskReasons(op, { workspace })
      if (lowRisks.length > 0) return { allowed: false, reason: lowRisks.join('；') }
      return { allowed: true, reason: '工作空间内文件操作' }
    }
    if (level === 'medium') {
      if (!Array.isArray(op.paths) || op.paths.length === 0) return { allowed: false, reason: '文件操作没有可验证路径' }
      for (const target of targets) {
        const sys = systemPathReason(target)
        if (sys) return { allowed: false, reason: `涉及${sys}` }
        const priv = privacyPathReason(target, workspace)
        if (priv) return { allowed: false, reason: `涉及${priv}` }
        if (op.kind === 'delete') {
          const root = deletionRootReason(target, workspace)
          if (root) return { allowed: false, reason: `删除${root}` }
        }
      }
      const mediumRisks = fileRiskReasons(op, { workspace })
      if (mediumRisks.length > 0) return { allowed: false, reason: mediumRisks.join('；') }
      return { allowed: true, reason: '工作空间外普通文件操作' }
    }
    const risks = fileRiskReasons(op, { workspace })
    if (risks.length > 0) return { allowed: false, reason: risks.join('；') }
    return { allowed: true, reason: '非高危文件操作' }
  }
  if (op.category === 'network') {
    if (level === 'low') return { allowed: false, reason: '网络访问需要人工/模型审批' }
    if (isCommandOp(op)) {
      const risks = commandRiskReasons(op, { workspace })
      if (risks.length > 0) return { allowed: false, reason: risks.join('；') }
    }
    return { allowed: true, reason: '非高危网络操作' }
  }
  if (op.category === 'plugin') {
    if (level === 'low') return { allowed: false, reason: '插件工具需要人工/模型审批' }
    return { allowed: true, reason: '中/高级别允许非黑名单插件工具' }
  }
  if (op.category === 'other') {
    if (isCommandOp(op)) {
      const risks = commandRiskReasons(op, { workspace })
      if (risks.length > 0) return { allowed: false, reason: risks.join('；') }
    }
    if (op.kind === 'cd') {
      const target = op.paths?.[0]
      if (level === 'low') {
        return target && isInside(workspace, target)
          ? { allowed: true, reason: '工作空间内切换目录' }
          : { allowed: false, reason: '切换到工作空间之外' }
      }
      if (level === 'medium') {
        const priv = target ? privacyPathReason(target, workspace) : undefined
        return priv ? { allowed: false, reason: `进入${priv}` } : { allowed: true, reason: '切换目录' }
      }
      return { allowed: true, reason: '切换目录' }
    }
    if (op.kind === 'safe' || op.safe === true) {
      return level === 'high' || level === 'medium' || level === 'low'
        ? { allowed: true, reason: '只读/无副作用命令' }
        : { allowed: false, reason: '未知操作' }
    }
    if (level === 'medium' || level === 'high') {
      if (Array.isArray(op.highRiskReasons) && op.highRiskReasons.length > 0) {
        return { allowed: false, reason: op.highRiskReasons.join('；') }
      }
      return { allowed: true, reason: '中/高级别允许非高危常用工具' }
    }
    return { allowed: false, reason: '未知/其它类型操作需要人工或模型审批' }
  }
  return { allowed: false, reason: '未知操作类型' }
}

function findGrant(rules, op) {
  for (const rule of Array.isArray(rules) ? rules : []) {
    const normalized = normalizeRule(rule)
    if (normalized && matchRule(normalized, op)) return rule
  }
  return undefined
}

/** Find an exact (non-scope) whitelist match, in session-then-permanent order. */
export function exactGrant(op, state) {
  for (const [scope, rules] of [['session', state?.sessionWhitelist], ['permanent', state?.whitelist]]) {
    for (const rule of Array.isArray(rules) ? rules : []) {
      const normalized = normalizeRule(rule)
      if (!normalized || normalized.scope) continue
      if (matchRule(normalized, op)) return { scope, rule, entry: rule }
    }
  }
  return undefined
}

/** Find a semantic scope grant (once, session, permanent) covering the operation. */
export function scopeGrant(op, state) {
  const groups = [
    ['once', state?.onceScopes ?? []],
    ['session', state?.sessionWhitelist ?? []],
    ['permanent', state?.whitelist ?? []],
  ]
  for (const [scope, rules] of groups) {
    for (const rule of rules) {
      const normalized = normalizeRule(rule)
      if (!normalized?.scope) continue
      if (matchRule(normalized, op)) return { scope, rule: normalized, entry: rule }
    }
  }
  return undefined
}

/** Whether the operation is covered by a script full-allow rule (or a once full token). */
export function fullScriptGrant(op, state) {
  if (state?.fullScriptToken === true) return { scope: 'once', rule: { program: op.program, params: '', scriptMode: 'full' } }
  const grant = exactGrant(op, state)
  if (grant && grant.rule?.scriptMode === 'full') return grant
  return undefined
}

/** Whether a script operation is covered by an exact normal-mode whitelist entry. */
export function normalScriptGrant(op, state) {
  const grant = exactGrant(op, state)
  if (!grant) return undefined
  return grant.rule?.scriptMode === 'full' ? undefined : grant
}

/** Evaluate one atomic (non-script) operation. Manual/LLM are left to the caller when `decision === 'manual'`. */
export function evaluateAtomic(op, state) {
  const blocked = blacklistDeep(op, state?.blacklist)
  if (blocked) return { decision: 'deny', source: 'blacklist', rule: blocked.rule, reason: `命中黑名单：${blocked.rule.program}` }
  // Explicit path permissions rank above full access and all allowlists:
  // a configured deny must not be bypassed by a session/full-access preset,
  // and a fully covering explicit allow bypasses model review as well.
  const access = evaluateAccess(op, state?.accessRules)
  if (access.decision === 'deny') return { decision: 'deny', source: 'access-rules', reason: access.reason }
  if (access.decision === 'allow') return { decision: 'allow', source: 'access-rules', reason: access.reason }
  if (state?.fullAccess === true) return { decision: 'allow', source: 'full-access', reason: 'Harness 完全权限（黑名单除外）' }
  const grant = exactGrant(op, state) ?? scopeGrant(op, state)
  if (grant) {
    return {
      decision: 'allow',
      source: grant.scope === 'session' ? 'session-whitelist' : grant.scope === 'permanent' ? 'permanent-whitelist' : 'once-grant',
      rule: grant.rule,
      scriptMode: grant.rule?.scriptMode,
      reason: grant.scope === 'session' ? '会话允许列表' : grant.scope === 'permanent' ? '永久允许列表' : '本次允许',
    }
  }
  const auto = autoAllowed(op, state)
  if (auto.allowed) return { decision: 'allow', source: `auto-${state?.level ?? 'low'}`, reason: auto.reason }
  return { decision: 'manual', source: 'no-auto-rule', reason: auto.reason }
}

/** Whether every parsed subcommand of a script is auto-allowed at the selected level. */
export function allScriptCommandsAutoAllowed(op, state) {
  if (!Array.isArray(op?.commands) || op.commands.length === 0) return { allowed: false, reason: '未能拆解脚本内的命令' }
  // Whole-script checks cover dangerous command patterns. Path policies are
  // evaluated per subcommand below so explicit access rules can override the
  // default location policy (for example reading a user-allowed .dsh folder).
  // Whole-script checks cover dangerous command patterns. Path policies are
  // evaluated per subcommand below so explicit access rules can override the
  // default location policy (for example reading a user-allowed .dsh folder).
  const wholeRisks = commandRiskReasons(op, { workspace: state?.workspace, patternsOnly: true })
  if (wholeRisks.length > 0) return { allowed: false, reason: wholeRisks.join('；') }
  for (const command of op.commands) {
    const blocked = blacklistDeep(command, state?.blacklist)
    if (blocked) return { allowed: false, deniedByBlacklist: true, reason: `子命令命中黑名单：${blocked.rule.program}` }
    const auto = autoAllowed(command, state)
    if (!auto.allowed) return { allowed: false, reason: `子命令 ${command.program}：${auto.reason}`, command }
  }
  return { allowed: true, reason: '全部子命令符合自动审批规则' }
}

function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/\.$/, '') } catch { return '' }
}

/** Build the scope object offered as an extra option for an operation. */
export function scopeOptionFor(op) {
  if (!op) return null
  if (op.category === 'file') {
    if (op.kind === 'mixed') return null
    const dir = op.scopeDir || (op.paths?.[0] ? path.dirname(op.paths[0]) : undefined)
    if (!dir) return null
    const kind = op.kind === 'write' || op.kind === 'delete' ? op.kind : 'read'
    return { type: 'file-dir', path: dir, kind }
  }
  if (op.category === 'network') {
    const domain = op.domains?.[0] || op.urls?.map(hostOf).find(Boolean)
    if (!domain) return null
    return { type: 'network-domain', domain }
  }
  if (op.category === 'plugin' && op.pluginId) {
    return { type: 'plugin-all', pluginId: op.pluginId }
  }
  return null
}

/** Canonical exact whitelist entry for an operation (literal args, optional script mode). */
export function exactEntryFor(op, { scriptMode, paramsFromArgs } = {}) {
  const args = Array.isArray(op.args) ? op.args : []
  let params = ''
  if (typeof paramsFromArgs === 'function') params = paramsFromArgs(args)
  const entry = { program: op.program, params }
  if (op.category === 'script') entry.scriptMode = scriptMode === 'full' ? 'full' : 'normal'
  else if (scriptMode === 'full' || scriptMode === 'normal') entry.scriptMode = scriptMode
  return entry
}

/** Canonical scope whitelist entry. */
export function scopeEntryFor(op, scope) {
  return { program: '*', params: '', scope }
}

export { isFilesystemRoot, isInside }
