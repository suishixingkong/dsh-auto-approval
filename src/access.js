/**
 * File/folder access permissions configured by the user.
 *
 * Each entry grants or denies one or more permissions for one file or folder path.
 * Multiple entries may target the same path. For a concrete access request:
 * - every applicable `deny` for that permission wins over any `allow`;
 * - otherwise the permission is granted when at least one applicable `allow`
 *   exists;
 * - when no entry decides the request, the normal blacklist, full-access,
 *   allowlist, automatic-level, LLM and manual pipeline still applies.
 *
 * Folder entries cover descendants. `read` and `modify` cover the folder's
 * contents and files in subfolders; `create` and `delete` apply only to paths
 * strictly inside the folder (creating/removing an item under it).
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { expandHome, isInside, pathKey } from './paths.js'

export const ACCESS_TARGETS = ['file', 'folder']
export const ACCESS_PERMISSIONS = ['read', 'modify', 'create', 'delete']
export const ACCESS_EFFECTS = ['allow', 'deny']

const TARGET_LABELS = { file: '文件', folder: '文件夹' }
const PERMISSION_LABELS = { read: '读取', modify: '修改', create: '创建', delete: '删除' }
const EFFECT_LABELS = { allow: '允许', deny: '拒绝' }

// Programs whose operations unambiguously create a fresh item.
const CREATE_PROGRAMS = new Set([
  'create_file', 'mkdir', 'make_directory', 'create_directory',
  'new-item', 'ni', 'mkdir', 'md', 'touch', 'mklink', 'ln',
])
// Programs that update an existing item's contents or metadata.
const MODIFY_PROGRAMS = new Set([
  'edit', 'modify_file', 'clear-content', 'clc', 'truncate', 'chmod', 'chown', 'attrib',
  'set-itemproperty', 'sp', 'new-itemproperty', 'set-acl', 'move-item', 'mi', 'mv', 'move',
  'rename-item', 'rni', 'rename', 'ren', 'patch', 'install', 'make', 'dd',
])

function cleanPathInput(raw) {
  let text = String(raw ?? '').trim()
  if (text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
    text = text.slice(1, -1).trim()
  }
  return text
}

/** Validate one submitted access rule and return its normalized stored form. */
export function validateAccessRule(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '访问权限规则必须是对象' }
  }
  const target = String(raw.target ?? '').trim().toLowerCase()
  if (!ACCESS_TARGETS.includes(target)) {
    return { ok: false, error: '访问权限的目标类型只能是 file（文件）或 folder（文件夹）' }
  }
  // `permissions` is the canonical multi-select array. Accept the legacy
  // single `permission` field as well so older saved rules keep working.
  let requestedPermissions = []
  if (raw.permissions !== undefined && raw.permissions !== null) {
    if (!Array.isArray(raw.permissions)) return { ok: false, error: '访问权限配置必须是非空数组' }
    if (raw.permissions.length > 0) requestedPermissions = raw.permissions
  }
  // The Config schema projects a missing optional array to [] for old records;
  // fall back to their legacy singular field when the array is empty.
  if (requestedPermissions.length === 0 && raw.permission !== undefined && raw.permission !== null && String(raw.permission).trim() !== '') {
    requestedPermissions = [raw.permission]
  }
  if (requestedPermissions.length === 0) {
    return { ok: false, error: '请至少选择一项访问权限（read、modify、create、delete）' }
  }
  const selected = new Set()
  for (const item of requestedPermissions) {
    const permission = String(item ?? '').trim().toLowerCase()
    if (!ACCESS_PERMISSIONS.includes(permission)) {
      return { ok: false, error: '访问权限只能是 read、modify、create、delete' }
    }
    selected.add(permission)
  }
  const permissions = ACCESS_PERMISSIONS.filter(permission => selected.has(permission))
  const effect = String(raw.effect ?? '').trim().toLowerCase()
  if (!ACCESS_EFFECTS.includes(effect)) {
    return { ok: false, error: '访问权限效果只能是 allow（允许）或 deny（拒绝）' }
  }
  const input = cleanPathInput(raw.path)
  if (input === '') return { ok: false, error: '路径不能为空' }
  if (input.length > 2000) return { ok: false, error: '路径不能超过 2000 个字符' }
  if (/[\0\r\n]/.test(input)) return { ok: false, error: '路径包含非法字符' }
  const expanded = expandHome(input)
  if (!path.isAbsolute(expanded)) return { ok: false, error: '路径必须是绝对路径' }
  if (target === 'file' && permissions.some(permission => permission === 'create' || permission === 'delete')) {
    return { ok: false, error: '创建和删除权限仅适用于文件夹（create/delete only apply to folders）' }
  }
  return { ok: true, entry: { path: path.resolve(expanded), target, permissions, effect } }
}

/** Normalize a stored access rule, returning undefined for malformed entries. */
export function normalizeAccessRule(raw) {
  const checked = validateAccessRule(raw)
  return checked.ok ? checked.entry : undefined
}

/** Stable identity for de-duplicating access rules (path compares case-insensitively on Windows). */
export function accessRuleKey(raw) {
  const rule = normalizeAccessRule(raw)
  if (!rule) return ''
  return JSON.stringify([pathKey(rule.path), rule.target, rule.permissions, rule.effect])
}

/** Normalize and de-duplicate a rule list while preserving order. */
export function dedupeAccessRules(rules) {
  const seen = new Set()
  const out = []
  for (const item of Array.isArray(rules) ? rules : []) {
    const rule = normalizeAccessRule(item)
    if (!rule) continue
    const key = accessRuleKey(rule)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(rule)
  }
  return out
}

/** Human-readable summary for configuration cards and tests. */
export function describeAccessRule(raw) {
  const rule = normalizeAccessRule(raw)
  if (!rule) return ''
  const labels = rule.permissions.map(permission => PERMISSION_LABELS[permission]).join('、')
  return `${EFFECT_LABELS[rule.effect]} ${labels} · ${TARGET_LABELS[rule.target]} · ${rule.path}`
}

/** Whether a rule covers an access to `target` for `permission`. */
export function accessRuleApplies(raw, target, permission) {
  const rule = normalizeAccessRule(raw)
  if (!rule || !rule.permissions.includes(permission)) return false
  if (typeof target !== 'string' || target.trim() === '') return false
  const resolved = path.resolve(expandHome(target))
  const same = pathKey(rule.path) === pathKey(resolved)
  if (rule.target === 'file') return same
  if (permission === 'create' || permission === 'delete') {
    return !same && isInside(rule.path, resolved)
  }
  return same || isInside(rule.path, resolved)
}

function targetExists(target) {
  try { return existsSync(target) } catch { return false }
}

function writePermissionFor(program, target) {
  const name = String(program ?? '').toLowerCase()
  if (CREATE_PROGRAMS.has(name)) return 'create'
  if (MODIFY_PROGRAMS.has(name)) return 'modify'
  // Generic writers (write/write_file, Set-Content, Out-File, copy/archive, ...)
  // both create missing files and modify existing ones. Resolve the concrete
  // request by target existence so folder create/modify permissions stay precise.
  return targetExists(target) ? 'modify' : 'create'
}

function patchPermission(action) {
  const text = String(action?.action ?? action?.kind ?? '').toLowerCase()
  if (text.startsWith('add')) return 'create'
  if (text.startsWith('delete')) return 'delete'
  return 'modify'
}

/**
 * Turn one operation into concrete `{ path, permission }` access intents.
 * Non-file operations return [] (they are decided by normal rules).
 */
export function accessIntents(op) {
  if (!op || typeof op !== 'object') return []
  const intents = []
  const push = (target, permission) => {
    if (typeof target !== 'string' || target.trim() === '') return
    intents.push({ path: target, permission })
  }

  if (op.category === 'file') {
    if (op.program === 'apply_patch' && Array.isArray(op.patchActions) && op.patchActions.length > 0) {
      for (const action of op.patchActions) push(action.path, patchPermission(action))
      return intents
    }
    const readOnly = op.kind === 'read' || op.kind === 'list'
    const permissionFor = (target) => {
      if (readOnly) return 'read'
      if (op.kind === 'delete') return 'delete'
      return writePermissionFor(op.program, target)
    }
    for (const target of Array.isArray(op.paths) ? op.paths : []) push(target, permissionFor(target))
    // Output redirected from a read command still writes the redirect target.
    if (readOnly && Array.isArray(op.outPaths)) {
      for (const target of op.outPaths) push(target, writePermissionFor('out-file', target))
    }
  } else {
    // Network/other commands can still explicitly read/write redirected paths.
    if (Array.isArray(op.inPaths)) for (const target of op.inPaths) push(target, 'read')
    if (Array.isArray(op.outPaths)) {
      for (const target of op.outPaths) push(target, writePermissionFor('out-file', target))
    }
  }
  const seen = new Set()
  return intents.filter(intent => {
    const key = `${intent.permission}\u0000${pathKey(intent.path)}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function intentText(intent) {
  return `${PERMISSION_LABELS[intent.permission] ?? intent.permission} ${intent.path}`
}

/**
 * Evaluate an operation against the user's path permission rules.
 * Returns `{ decision: 'allow' | 'deny' | 'abstain', reason?, matches? }`.
 * A single denied intent denies the whole operation; an explicit allow is
 * returned only when every concrete intent is allowed by the configured rules.
 */
export function evaluateAccess(op, accessRules) {
  const rules = Array.isArray(accessRules) ? accessRules : []
  if (rules.length === 0) return { decision: 'abstain', reason: '' }
  const intents = accessIntents(op)
  if (intents.length === 0) return { decision: 'abstain', reason: '' }
  const denials = []
  const allowances = []
  let coveredByAllow = true
  for (const intent of intents) {
    let allowed = false
    let deniedBy
    for (const rawRule of rules) {
      if (!accessRuleApplies(rawRule, intent.path, intent.permission)) continue
      const rule = normalizeAccessRule(rawRule)
      if (!rule) continue
      if (rule.effect === 'deny') {
        if (!deniedBy) deniedBy = rule
      } else {
        allowed = true
        allowances.push({ rule, intent })
      }
    }
    if (deniedBy) denials.push({ rule: deniedBy, intent })
    else if (!allowed) coveredByAllow = false
  }
  if (denials.length > 0) {
    const details = denials.map(({ rule, intent }) => `${intentText(intent)}（拒绝规则：${rule.path}）`).join('；')
    return { decision: 'deny', source: 'access-rules', reason: `访问权限规则拒绝：${details}`, matches: denials }
  }
  if (coveredByAllow) {
    const details = [...new Set(intents.map(intentText))].join('；')
    return { decision: 'allow', source: 'access-rules', reason: `访问权限规则允许：${details}`, matches: allowances }
  }
  return { decision: 'abstain', reason: '' }
}
