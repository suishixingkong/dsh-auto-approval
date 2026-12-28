import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { buildToolOperation } from '../src/operations.js'
import { ApprovalManager } from '../src/manager.js'

const WIN = process.platform === 'win32'
const WS = WIN ? 'C:\\work\\project' : '/work/project'
const ACCESS_ROOT = WIN ? 'D:\\A' : '/d/A'
const OUTSIDE = WIN ? 'D:\\data\\notes.txt' : '/data/notes.txt'

function op(name, args) {
  return buildToolOperation(name, args, { cwd: WS, workspace: WS })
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

test('manual approval: allow the whole program for the session stores program + * and covers other arguments', async () => {
  const h = createHarness()
  const first = op('read', { file_path: OUTSIDE })
  const promise = h.manager.handleApprovalRequest(reqFor(h, first, 'g1'))
  let pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  const resolved = await h.manager.resolvePending('session-1', pending[0].id, 'allow-session-program')
  assert.equal(resolved.wholeProgram, true)
  assert.equal(resolved.program, 'read')
  assert.equal(await promise, 'allowed-once')
  let list = h.manager.listSession('session-1')
  assert.equal(list.length, 1)
  assert.equal(list[0].program, 'read')
  assert.equal(list[0].params, '*')
  assert.equal(list[0].scriptMode, undefined)
  assert.equal(list[0].useCount, 0, 'manual grant itself is not counted')
  assert.match(list[0].description, /read/)
  assert.match(list[0].description, /\*/)

  const second = op('read', { file_path: path.join(ACCESS_ROOT, 'another.txt') })
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, second, 'g2')), 'allowed-once')
  assert.equal((await pendingAfter(h.manager)).length, 0)
  list = h.manager.listSession('session-1')
  assert.equal(list.length, 1)
  assert.equal(list[0].useCount, 1)
})

test('manual approval: allow the whole program permanently writes whitelist program + * and persists', async () => {
  const h = createHarness()
  const first = op('write', { file_path: OUTSIDE, content: 'x' })
  const promise = h.manager.handleApprovalRequest(reqFor(h, first, 'gp1'))
  const pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  const resolved = await h.manager.resolvePending('session-1', pending[0].id, 'allow-permanent-program')
  assert.equal(resolved.wholeProgram, true)
  assert.equal(await promise, 'allowed-once')
  assert.equal(h.store.whitelist.length, 1)
  assert.deepEqual(h.store.whitelist[0], { program: 'write', params: '*' })
  assert.equal(h.manager.listSession('session-1').length, 0)

  const h2 = createHarness({ whitelist: h.store.whitelist })
  const other = op('write', { file_path: path.join(ACCESS_ROOT, 'another.txt'), content: 'y' })
  assert.equal(await h2.manager.handleApprovalRequest(reqFor(h2, other, 'gp2')), 'allowed-once')
  assert.equal((await pendingAfter(h2.manager)).length, 0)
})

test('manual approval: whole-program script grants use full mode, cover any script, and still obey blacklist', async () => {
  const h = createHarness()
  const script = op('pwsh', { command: `Get-Content '${path.join(ACCESS_ROOT, 'a.txt')}'` })
  const promise = h.manager.handleApprovalRequest(reqFor(h, script, 'gs1'))
  let pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].category, 'script')
  const resolved = await h.manager.resolvePending('session-1', pending[0].id, 'allow-session-program')
  assert.equal(resolved.wholeProgram, true)
  assert.equal(resolved.scriptMode, 'full')
  assert.equal(await promise, 'allowed-once')
  let list = h.manager.listSession('session-1')
  assert.equal(list.length, 1)
  assert.equal(list[0].program, 'pwsh')
  assert.equal(list[0].params, '*')
  assert.equal(list[0].scriptMode, 'full')

  const different = op('pwsh', {
    command: `Set-Content '${path.join(ACCESS_ROOT, 'b.txt')}' 'x'; Remove-Item '${path.join(ACCESS_ROOT, 'c.txt')}' -Force`,
  })
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, different, 'gs2')), 'allowed-once')
  assert.equal((await pendingAfter(h.manager)).length, 0)
  list = h.manager.listSession('session-1')
  assert.equal(list[0].useCount, 1)

  // Permanent program-level script grant.
  const hp = createHarness()
  const pPerm = hp.manager.handleApprovalRequest(reqFor(hp, script, 'gps1'))
  pending = await pendingAfter(hp.manager)
  const perm = await hp.manager.resolvePending('session-1', pending[0].id, 'allow-permanent-program')
  assert.equal(perm.scriptMode, 'full')
  assert.equal(await pPerm, 'allowed-once')
  assert.deepEqual(hp.store.whitelist[0], { program: 'pwsh', params: '*', scriptMode: 'full' })
  const hp2 = createHarness({ whitelist: hp.store.whitelist })
  assert.equal(await hp2.manager.handleApprovalRequest(reqFor(hp2, different, 'gps2')), 'allowed-once')
  assert.equal((await pendingAfter(hp2.manager)).length, 0)

  // Blacklist still outranks a whole-program script grant.
  const blocked = createHarness({
    whitelist: [{ program: 'pwsh', params: '*', scriptMode: 'full' }],
    blacklist: [{ program: 'get-content', params: '*' }],
  })
  assert.equal(await blocked.manager.handleApprovalRequest(reqFor(blocked, script, 'gsb')), 'rejected')
  assert.equal((await pendingAfter(blocked.manager)).length, 0)
})

