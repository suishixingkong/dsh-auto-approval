import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { buildToolOperation } from '../src/operations.js'
import { allScriptCommandsAutoAllowed, autoAllowed, evaluateAtomic } from '../src/engine.js'
import { privacyPathReason, systemPathReason, isDshProgramPath } from '../src/paths.js'
import {
  accessIntents, accessRuleApplies, accessRuleKey, dedupeAccessRules, describeAccessRule,
  evaluateAccess, normalizeAccessRule, validateAccessRule,
} from '../src/access.js'
import { ApprovalManager } from '../src/manager.js'
import { Config } from '../src/index.js'

const WIN = process.platform === 'win32'
const WS = path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'custom')
const ACCESS_ROOT = WIN ? 'D:\\A' : '/d/A'
const ACCESS_B = path.join(ACCESS_ROOT, 'B')
const ACCESS_OTHER = path.join(ACCESS_ROOT, 'sub', 'C.txt')
const OUTSIDE = WIN ? 'D:\\data\\notes.txt' : '/data/notes.txt'
const SYSTEM_FILE = WIN ? 'C:\\Windows\\System32\\drivers\\etc\\hosts' : '/etc/hosts'

function makeState(overrides = {}) {
  return {
    workspace: WS, level: 'medium', whitelist: [], blacklist: [], accessRules: [],
    sessionWhitelist: [], onceScopes: [], fullAccess: false, ...overrides,
  }
}

function op(name, args) {
  return buildToolOperation(name, args, { cwd: WS, workspace: WS })
}

function rule(filePath, target, permission, effect) {
  const permissions = Array.isArray(permission) ? permission : [permission]
  return { path: filePath, target, permissions, effect }
}

const tick = () => new Promise(resolve => setImmediate(resolve))

function createHarness(overrides = {}, depOverrides = {}) {
  const store = {
    level: 'low', llmEnabled: false, llmUseSessionModel: true, llmProvider: '', llmModel: '',
    llmTimeoutMs: 20000, whitelist: [], blacklist: [], accessRules: [], ...overrides,
  }
  const fullAccess = { value: false }
  const judgeCalls = []
  let counter = 0
  const { judge: judgeOverride, ...restDeps } = depOverrides
  const manager = new ApprovalManager({
    readConfig: () => store,
    persistPatch: async (patch) => { Object.assign(store, patch) },
    workspaceOf: () => WS,
    cwdOf: () => WS,
    isFullAccess: () => fullAccess.value,
    canManual: () => true,
    canPersist: () => true,
    hasLlm: () => true,
    judge: async (input) => {
      judgeCalls.push(input)
      return judgeOverride ? judgeOverride(input) : { decision: 'uncertain', reason: 'no mock' }
    },
    id: () => `id${++counter}`,
    now: () => 1000 + counter,
    ...restDeps,
  })
  const agent = {
    session: { id: 'session-1', header: { cwd: WS }, snapshotEvents: () => [] },
    model: { current: () => ({ provider: 'p', model: 'm' }) },
  }
  return { manager, store, agent, fullAccess, judgeCalls }
}

function reqFor(harness, operation, callId = 'call-1') {
  harness.manager.rememberExecution(harness.agent, callId, operation)
  return {
    agent: harness.agent, toolName: operation.toolName ?? operation.program, callId,
    reason: 'test reason', signal: new AbortController().signal,
  }
}

async function pendingAfter(manager, sessionId = 'session-1') {
  await tick()
  return manager.pendingForSession(sessionId)
}

test('access rules: validation, normalization, deduplication and descriptions', () => {
  const valid = validateAccessRule(rule(path.join(ACCESS_ROOT, 'folder') + path.sep, 'folder', 'delete', 'deny'))
  assert.equal(valid.ok, true)
  assert.deepEqual(valid.entry, rule(path.resolve(ACCESS_ROOT, 'folder'), 'folder', 'delete', 'deny'))
  assert.equal(validateAccessRule(rule('', 'folder', 'read', 'allow')).ok, false)
  assert.match(validateAccessRule(rule('relative\\file.txt', 'file', 'read', 'allow')).error, /绝对路径/)
  assert.match(validateAccessRule(rule(ACCESS_ROOT, 'directory', 'read', 'allow')).error, /目标类型/)
  assert.match(validateAccessRule(rule(ACCESS_ROOT, 'folder', 'execute', 'allow')).error, /访问权限只能是/)
  assert.match(validateAccessRule(rule(ACCESS_ROOT, 'folder', 'read', 'maybe')).error, /效果只能是/)
  assert.match(validateAccessRule(rule(ACCESS_ROOT, 'file', 'create', 'allow')).error, /仅适用于文件夹/)
  assert.match(validateAccessRule(rule(ACCESS_ROOT, 'file', 'delete', 'allow')).error, /仅适用于文件夹/)
  assert.match(validateAccessRule({ path: ACCESS_ROOT, target: 'folder', permissions: [], effect: 'allow' }).error, /至少选择一项访问权限/)
  assert.match(validateAccessRule({ path: ACCESS_ROOT, target: 'folder', permissions: ['read', 'execute'], effect: 'allow' }).error, /访问权限只能是/)
  assert.match(validateAccessRule({ path: ACCESS_ROOT, target: 'folder', permissions: 'read', effect: 'allow' }).error, /必须是非空数组/)
  assert.match(validateAccessRule(rule(ACCESS_ROOT, 'file', ['read', 'create'], 'allow')).error, /仅适用于文件夹/)
  for (const permission of ['read', 'modify', 'create', 'delete']) {
    assert.equal(validateAccessRule(rule(ACCESS_ROOT, 'folder', permission, 'allow')).ok, true, permission)
    assert.equal(validateAccessRule(rule(ACCESS_ROOT, 'folder', permission, 'deny')).ok, true, permission)
  }
  for (const permission of ['read', 'modify']) {
    assert.equal(validateAccessRule(rule(path.join(ACCESS_ROOT, 'f.txt'), 'file', permission, 'deny')).ok, true, permission)
  }
  // One rule can select several operations; stored permissions are deduplicated and canonically ordered.
  const multi = validateAccessRule({ path: ACCESS_ROOT, target: 'folder', permissions: ['delete', 'modify', 'read', 'modify'], effect: 'allow' })
  assert.equal(multi.ok, true)
  assert.deepEqual(multi.entry.permissions, ['read', 'modify', 'delete'])
  assert.deepEqual(normalizeAccessRule({ path: ACCESS_ROOT, target: 'folder', permissions: ['create', 'read'], effect: 'deny' }).permissions, ['read', 'create'])
  assert.match(describeAccessRule(multi.entry), /允许.*读取、修改、删除.*文件夹/)
  // Legacy single-permission records normalize to a one-item permissions array.
  const normalized = normalizeAccessRule({ path: `"${path.join(ACCESS_ROOT, 'F.txt')}"`, target: 'file', permission: 'read', effect: 'allow' })
  assert.equal(normalized.path, path.resolve(ACCESS_ROOT, 'F.txt'))
  assert.deepEqual(normalized.permissions, ['read'])
  // Schemastery projects a missing optional permissions array to [] on old
  // records while keeping the legacy `permission`; normalization must still use it.
  assert.deepEqual(normalizeAccessRule({ path: ACCESS_ROOT, target: 'folder', permissions: [], permission: 'read', effect: 'allow' }).permissions, ['read'])
  const parsedNew = Config({ accessRules: [{ path: ACCESS_ROOT, target: 'folder', permissions: ['read', 'modify'], effect: 'allow' }] }).accessRules.get()
  assert.deepEqual(parsedNew, [{ path: ACCESS_ROOT, target: 'folder', permissions: ['read', 'modify'], effect: 'allow' }])
  const parsedLegacy = Config({ accessRules: [{ path: ACCESS_ROOT, target: 'folder', permission: 'read', effect: 'allow' }] }).accessRules.get()
  assert.deepEqual(dedupeAccessRules(parsedLegacy), [{ path: ACCESS_ROOT, target: 'folder', permissions: ['read'], effect: 'allow' }])
  assert.equal(normalizeAccessRule({ path: 'bad', target: 'file', permission: 'read', effect: 'allow' }), undefined)
  const allowRead = rule(ACCESS_ROOT, 'folder', 'read', 'allow')
  const denyRead = rule(ACCESS_ROOT, 'folder', 'read', 'deny')
  const allowModify = rule(ACCESS_ROOT, 'folder', 'modify', 'allow')
  assert.notEqual(accessRuleKey(allowRead), accessRuleKey(denyRead))
  assert.notEqual(accessRuleKey(allowRead), accessRuleKey(allowModify))
  assert.equal(accessRuleKey(rule(ACCESS_ROOT, 'folder', ['modify', 'read'], 'allow')), accessRuleKey(rule(ACCESS_ROOT, 'folder', ['read', 'modify'], 'allow')))
  assert.notEqual(accessRuleKey(rule(ACCESS_ROOT, 'folder', ['read', 'modify'], 'allow')), accessRuleKey(rule(ACCESS_ROOT, 'folder', ['modify'], 'allow')))
  if (WIN) assert.equal(accessRuleKey(allowRead), accessRuleKey(rule(ACCESS_ROOT.toLowerCase(), 'folder', 'read', 'allow')))
  const deduped = dedupeAccessRules([allowRead, allowRead, denyRead, allowModify, { path: '' }])
  assert.equal(deduped.length, 3)
  assert.match(describeAccessRule(allowRead), /允许.*读取.*文件夹/)
  assert.match(describeAccessRule(denyRead), /拒绝.*读取.*文件夹/)
  assert.match(describeAccessRule(rule(path.join(ACCESS_ROOT, 'f.txt'), 'file', 'modify', 'allow')), /修改.*文件/)
})

test('access rules: folder inheritance, specificity, union and deny-first per operation', () => {
  const allowReadA = rule(ACCESS_ROOT, 'folder', 'read', 'allow')
  const denyReadB = rule(ACCESS_B, 'file', 'read', 'deny')
  const scoped = [allowReadA, denyReadB]
  // The user's example: D:\A allows read, D:\A\B file denies read.
  const readB = evaluateAccess(op('read', { file_path: ACCESS_B }), scoped)
  assert.equal(readB.decision, 'deny')
  assert.match(readB.reason, /访问权限规则拒绝/)
  const readOther = evaluateAccess(op('read', { file_path: ACCESS_OTHER }), scoped)
  assert.equal(readOther.decision, 'allow')
  assert.equal(evaluateAccess(op('read', { file_path: OUTSIDE }), scoped).decision, 'abstain')
  // A deny on a folder covers files inside its subtree; a file rule does not cover children.
  assert.equal(evaluateAccess(op('read', { file_path: ACCESS_B }), [allowReadA, rule(ACCESS_B, 'file', 'read', 'deny')]).decision, 'deny')
  const folderDeny = [allowReadA, rule(ACCESS_B, 'folder', 'read', 'deny')]
  assert.equal(evaluateAccess(op('read', { file_path: path.join(ACCESS_B, 'inner.txt') }), folderDeny).decision, 'deny')
  assert.equal(evaluateAccess(op('read', { file_path: ACCESS_B }), folderDeny).decision, 'deny')
  // Any allow + deny for the same permission: deny wins even on the same path.
  assert.equal(evaluateAccess(op('read', { file_path: ACCESS_B }), [allowReadA, rule(ACCESS_ROOT, 'folder', 'read', 'deny')]).decision, 'deny')
  // Different permissions on the same folder combine as a union.
  const combined = [allowReadA, rule(ACCESS_ROOT, 'folder', 'modify', 'allow')]
  assert.equal(evaluateAccess(op('read', { file_path: ACCESS_OTHER }), combined).decision, 'allow')
  const edit = op('edit', { file_path: path.join(ACCESS_ROOT, 'sub', 'existing.txt'), old_string: 'a', new_string: 'b' })
  assert.deepEqual(accessIntents(edit), [{ path: path.join(ACCESS_ROOT, 'sub', 'existing.txt'), permission: 'modify' }])
  assert.equal(evaluateAccess(edit, combined).decision, 'allow')
  assert.equal(evaluateAccess(op('delete_file', { file_path: path.join(ACCESS_ROOT, 'old.txt') }), combined).decision, 'abstain')
  // Missing permissions fall back to normal rules instead of being implicitly granted.
  assert.equal(evaluateAccess(edit, [allowReadA]).decision, 'abstain')
  // A single rule with multiple selected operations contributes each permission independently.
  const readModifyRule = [rule(ACCESS_ROOT, 'folder', ['read', 'modify'], 'allow')]
  assert.equal(evaluateAccess(op('read', { file_path: ACCESS_OTHER }), readModifyRule).decision, 'allow')
  assert.equal(evaluateAccess(edit, readModifyRule).decision, 'allow')
  assert.equal(evaluateAccess(op('delete_file', { file_path: path.join(ACCESS_ROOT, 'old.txt') }), readModifyRule).decision, 'abstain')
  const multiConflict = [rule(ACCESS_ROOT, 'folder', ['read', 'modify'], 'allow'), rule(ACCESS_B, 'file', ['read', 'modify'], 'deny')]
  assert.equal(evaluateAccess(op('read', { file_path: ACCESS_B }), multiConflict).decision, 'deny')
  assert.equal(evaluateAccess(op('edit', { file_path: ACCESS_B, old_string: 'a', new_string: 'b' }), multiConflict).decision, 'deny')
  assert.equal(evaluateAccess(op('read', { file_path: ACCESS_OTHER }), multiConflict).decision, 'allow')
  assert.equal(evaluateAccess(edit, multiConflict).decision, 'allow')
  const createDeleteRule = [rule(ACCESS_ROOT, 'folder', ['create', 'delete'], 'allow')]
  assert.equal(evaluateAccess(op('create_file', { file_path: path.join(ACCESS_ROOT, 'new.txt'), content: 'x' }), createDeleteRule).decision, 'allow')
  assert.equal(evaluateAccess(op('delete_file', { file_path: path.join(ACCESS_ROOT, 'old.txt') }), createDeleteRule).decision, 'allow')
  assert.equal(evaluateAccess(op('read', { file_path: ACCESS_OTHER }), createDeleteRule).decision, 'abstain')
  // Create/delete apply only to items strictly inside the folder.
  const newFile = op('create_file', { file_path: path.join(ACCESS_ROOT, 'new.txt'), content: 'x' })
  const newDir = op('mkdir', { path: path.join(ACCESS_ROOT, 'newdir') })
  for (const mutation of [newFile, newDir]) {
    assert.equal(accessIntents(mutation)[0].permission, 'create')
    assert.equal(evaluateAccess(mutation, [rule(ACCESS_ROOT, 'folder', 'create', 'allow')]).decision, 'allow')
    assert.equal(evaluateAccess(mutation, [rule(ACCESS_ROOT, 'folder', 'read', 'allow')]).decision, 'abstain')
    assert.equal(accessRuleApplies(rule(ACCESS_ROOT, 'folder', 'create', 'allow'), ACCESS_ROOT, 'create'), false)
  }
  const del = op('delete_file', { file_path: path.join(ACCESS_ROOT, 'old.txt') })
  assert.equal(evaluateAccess(del, [rule(ACCESS_ROOT, 'folder', 'delete', 'allow')]).decision, 'allow')
  assert.equal(evaluateAccess(op('delete_file', { file_path: ACCESS_ROOT }), [rule(ACCESS_ROOT, 'folder', 'delete', 'allow')]).decision, 'abstain')
  // File entries match only the exact file, for read/modify/delete.
  const fileRead = rule(path.join(ACCESS_ROOT, 'only.txt'), 'file', 'read', 'allow')
  assert.equal(evaluateAccess(op('read', { file_path: path.join(ACCESS_ROOT, 'only.txt') }), [fileRead]).decision, 'allow')
  assert.equal(evaluateAccess(op('read', { file_path: path.join(ACCESS_ROOT, 'other.txt') }), [fileRead]).decision, 'abstain')
  assert.equal(evaluateAccess(op('read', { file_path: path.join(ACCESS_ROOT, 'only.txt', 'child') }), [fileRead]).decision, 'abstain')
  assert.equal(evaluateAccess(op('read', { file_path: path.join(ACCESS_ROOT, 'only.txt') }), [fileRead, rule(path.join(ACCESS_ROOT, 'only.txt'), 'file', 'read', 'deny')]).decision, 'deny')
})

test('access rules: write vs create uses concrete target existence; apply_patch actions are separated', () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'dsh-aa-access-'))
  try {
    const existing = path.join(temp, 'existing.txt')
    writeFileSync(existing, 'old')
    const missing = path.join(temp, 'missing.txt')
    const sub = path.join(temp, 'sub')
    mkdirSync(sub)
    const modifyOnly = [rule(temp, 'folder', 'modify', 'allow')]
    const createOnly = [rule(temp, 'folder', 'create', 'allow')]
    assert.deepEqual(accessIntents(op('write', { file_path: existing, content: 'new' }))[0].permission, 'modify')
    assert.equal(evaluateAccess(op('write', { file_path: existing, content: 'new' }), modifyOnly).decision, 'allow')
    assert.deepEqual(accessIntents(op('write', { file_path: missing, content: 'new' }))[0].permission, 'create')
    assert.equal(evaluateAccess(op('write', { file_path: missing, content: 'new' }), modifyOnly).decision, 'abstain')
    assert.equal(evaluateAccess(op('write', { file_path: missing, content: 'new' }), createOnly).decision, 'allow')
    // A child deny overrides the broader parent allow only in its own subtree.
    assert.equal(evaluateAccess(
      op('write', { file_path: missing, content: 'new' }),
      [...createOnly, rule(sub, 'folder', 'create', 'deny')],
    ).decision, 'allow')
    assert.equal(evaluateAccess(
      op('write', { file_path: path.join(sub, 'inside.txt'), content: 'new' }),
      [...createOnly, rule(sub, 'folder', 'create', 'deny')],
    ).decision, 'deny')
    const patch = op('apply_patch', {
      input: '*** Begin Patch\n*** Add File: added.txt\n+x\n*** Update File: existing.txt\n@@\n-old\n+new\n*** Delete File: old.txt\n*** End Patch',
    })
    assert.deepEqual(accessIntents(patch), [
      { path: path.join(WS, 'added.txt'), permission: 'create' },
      { path: path.join(WS, 'existing.txt'), permission: 'modify' },
      { path: path.join(WS, 'old.txt'), permission: 'delete' },
    ])
    assert.equal(evaluateAccess(patch, [rule(WS, 'folder', 'create', 'allow'), rule(WS, 'folder', 'modify', 'allow'), rule(WS, 'folder', 'delete', 'allow')]).decision, 'allow')
    // One denied target (a folder-level delete deny covers the whole patch) denies the patch.
    assert.equal(evaluateAccess(patch, [
      rule(WS, 'folder', 'create', 'allow'), rule(WS, 'folder', 'modify', 'allow'), rule(WS, 'folder', 'delete', 'allow'),
      rule(WS, 'folder', 'delete', 'deny'),
    ]).decision, 'deny')
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('access rules integrate with levels, blacklist priority, scripts and full access', () => {
  const denyOutside = rule(OUTSIDE, 'file', 'read', 'deny')
  const medium = makeState({ level: 'medium', accessRules: [denyOutside] })
  const readOutside = op('read', { file_path: OUTSIDE })
  // Medium normally allows this ordinary outside read; the explicit deny blocks it.
  assert.equal(autoAllowed(readOutside, makeState({ level: 'medium' })).allowed, true)
  assert.equal(autoAllowed(readOutside, medium).allowed, false)
  const atomicDeny = evaluateAtomic(readOutside, medium)
  assert.equal(atomicDeny.decision, 'deny')
  assert.equal(atomicDeny.source, 'access-rules')
  // Explicit deny beats whitelist, full access and never reaches LLM.
  const protectedState = makeState({
    level: 'medium', accessRules: [denyOutside], fullAccess: true,
    whitelist: [{ program: 'read', params: '*' }],
  })
  assert.equal(evaluateAtomic(readOutside, protectedState).decision, 'deny')
  // Blacklist still outranks an allow rule.
  const allowSystem = rule(SYSTEM_FILE, 'file', 'read', 'allow')
  assert.equal(autoAllowed(op('read', { file_path: SYSTEM_FILE }), makeState({ level: 'medium', accessRules: [allowSystem] })).allowed, true)
  assert.equal(evaluateAtomic(op('read', { file_path: SYSTEM_FILE }), makeState({
    level: 'medium', accessRules: [allowSystem],
    blacklist: [{ program: 'read', params: '.*' }],
  })).decision, 'deny')
  const allowedState = makeState({ level: 'medium', accessRules: [allowSystem, rule(ACCESS_ROOT, 'folder', 'read', 'allow')] })
  const mixedScript = op('pwsh', { command: `Get-Content '${SYSTEM_FILE}'; Get-ChildItem '${ACCESS_ROOT}'` })
  const mixed = allScriptCommandsAutoAllowed(mixedScript, allowedState)
  assert.equal(mixed.allowed, true, mixed.reason)
  assert.equal(allScriptCommandsAutoAllowed(mixedScript, makeState({ level: 'medium' })).allowed, false)
  const deniedScript = op('pwsh', { command: `Get-Content '${ACCESS_B}'` })
  const denyVerdict = allScriptCommandsAutoAllowed(deniedScript, makeState({
    level: 'medium', accessRules: [rule(ACCESS_ROOT, 'folder', 'read', 'allow'), rule(ACCESS_B, 'file', 'read', 'deny')],
  }))
  assert.equal(denyVerdict.allowed, false)
  assert.match(denyVerdict.reason, /访问权限规则拒绝/)
})

test('manager: access rules auto-allow protected reads, deny immediately and re-evaluate pending cards', async () => {
  const h = createHarness({ level: 'medium', llmEnabled: true })
  await h.manager.addAccessRule(rule(SYSTEM_FILE, 'file', 'read', 'allow'))
  assert.equal(h.store.accessRules.length, 1)
  const protectedRead = op('read', { file_path: SYSTEM_FILE })
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, protectedRead, 'a1')), 'allowed-once')
  assert.equal(h.judgeCalls.length, 0)
  assert.equal((await pendingAfter(h.manager)).length, 0)

  // Same path, same permission, opposite effects can coexist; deny now wins.
  await h.manager.addAccessRule(rule(SYSTEM_FILE, 'file', 'read', 'deny'))
  assert.equal(h.store.accessRules.length, 2)
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, protectedRead, 'a2')), 'rejected')
  assert.equal((await pendingAfter(h.manager)).length, 0)
  assert.equal(h.judgeCalls.length, 0, 'deny must not call the model')
  await assert.rejects(() => h.manager.addAccessRule(rule(SYSTEM_FILE, 'file', 'read', 'allow')), /已存在/)
  const key = accessRuleKey(h.store.accessRules[1])
  await h.manager.removeAccessRule(key)
  assert.equal(h.store.accessRules.length, 1)
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, protectedRead, 'a3')), 'allowed-once')
  await assert.rejects(() => h.manager.removeAccessRule(key), /未找到/)

  // A visible manual card settles as rejected when a matching deny rule is added.
  const pendingHarness = createHarness({ level: 'low' })
  const promise = pendingHarness.manager.handleApprovalRequest(reqFor(pendingHarness, op('read', { file_path: OUTSIDE }), 'p1'))
  assert.equal((await pendingAfter(pendingHarness.manager)).length, 1)
  await pendingHarness.manager.addAccessRule(rule(OUTSIDE, 'file', 'read', 'deny'))
  await tick()
  assert.equal(await promise, 'rejected')
  assert.equal((await pendingAfter(pendingHarness.manager)).length, 0)

  // Adding an allow rule also settles a pending protected/system read without LLM.
  const allowHarness = createHarness({ level: 'medium', llmEnabled: true })
  const p2 = allowHarness.manager.handleApprovalRequest(reqFor(allowHarness, op('read', { file_path: SYSTEM_FILE }), 'p2'))
  assert.equal((await pendingAfter(allowHarness.manager)).length, 1)
  await allowHarness.manager.addAccessRule(rule(SYSTEM_FILE, 'file', 'read', 'allow'))
  await tick()
  assert.equal(await p2, 'allowed-once')
  assert.equal((await pendingAfter(allowHarness.manager)).length, 0)
  assert.equal(allowHarness.judgeCalls.length, 1, 'only the initial manual attempt consulted the model')
})

test('manager: access deny outranks script full grants and full access; allow covers scripts without LLM', async () => {
  const scopedRules = [rule(ACCESS_ROOT, 'folder', 'read', 'allow'), rule(ACCESS_B, 'file', 'read', 'deny')]
  const script = op('pwsh', { command: `Get-Content '${ACCESS_B}'` })
  const h = createHarness({
    level: 'medium', llmEnabled: true, accessRules: scopedRules,
    whitelist: [{ program: 'pwsh', params: '*', scriptMode: 'full' }],
  })
  h.fullAccess.value = true
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, script, 'sd1')), 'rejected')
  assert.equal((await pendingAfter(h.manager)).length, 0)
  assert.equal(h.judgeCalls.length, 0)

  const allowAll = createHarness({
    level: 'medium', llmEnabled: true,
    accessRules: [rule(SYSTEM_FILE, 'file', 'read', 'allow'), rule(ACCESS_ROOT, 'folder', 'read', 'allow')],
  })
  const readScript = op('pwsh', { command: `Get-Content '${SYSTEM_FILE}'; Get-ChildItem '${ACCESS_ROOT}'` })
  assert.equal(await allowAll.manager.handleApprovalRequest(reqFor(allowAll, readScript, 'sa1')), 'allowed-once')
  assert.equal(allowAll.judgeCalls.length, 0)
  assert.equal((await pendingAfter(allowAll.manager)).length, 0)

  // A pending ordinary-mode script can be settled by adding a covering allow rule.
  const pendingScript = createHarness({ level: 'low' })
  const p = pendingScript.manager.handleApprovalRequest(reqFor(pendingScript, op('pwsh', { command: `Get-Content '${ACCESS_OTHER}'` }), 'sp1'))
  assert.equal((await pendingAfter(pendingScript.manager)).length, 1)
  await pendingScript.manager.addAccessRule(rule(ACCESS_ROOT, 'folder', 'read', 'allow'))
  await tick()
  await tick()
  assert.equal(await p, 'allowed-once')
  assert.equal((await pendingAfter(pendingScript.manager)).length, 0)
})

