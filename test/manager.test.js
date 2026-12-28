import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { ApprovalManager } from '../src/manager.js'
import { buildToolOperation } from '../src/operations.js'
import { parseLlmVerdict, buildJudgePrompt, judgeWithLlm } from '../src/llm-judge.js'
import { paramsFromArgs, ruleKey } from '../src/rules.js'

const WIN = process.platform === 'win32'
const WS = WIN ? 'C:\\work\\project' : '/work/project'
const OUTSIDE = WIN ? 'C:\\data\\notes.txt' : '/data/notes.txt'
const OUTSIDE_SUB = WIN ? 'C:\\data\\sub\\child.txt' : '/data/sub/child.txt'
const SYS = WIN ? 'C:\\Windows\\System32\\drivers\\etc\\hosts' : '/etc/hosts'
const PRIV = path.join(os.homedir(), 'Documents', 'private.txt')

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

function opFor(name, args) {
  return buildToolOperation(name, args, { cwd: WS, workspace: WS })
}

function reqFor(harness, op, callId = 'call-1') {
  harness.manager.rememberExecution(harness.agent, callId, op)
  return { agent: harness.agent, toolName: op.toolName ?? op.program, callId, reason: 'test reason', signal: new AbortController().signal }
}

async function pendingAfter(manager, sessionId = 'session-1') {
  await tick()
  return manager.pendingForSession(sessionId)
}

test('low level: workspace file operation is allowed without pending; outside goes manual', async () => {
  const h = createHarness()
  const inside = opFor('write', { file_path: path.join(WS, 'a.txt'), content: 'x' })
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, inside, 'c1')), 'allowed-once')
  const outside = opFor('read', { file_path: OUTSIDE })
  const p = h.manager.handleApprovalRequest(reqFor(h, outside, 'c2'))
  const pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].operation.program, 'read')
  assert.equal(pending[0].scope.type, 'file-dir')
  const resolved = await h.manager.resolvePending('session-1', pending[0].id, 'allow-once')
  assert.equal(resolved.ok, true)
  assert.equal(await p, 'allowed-once')
  assert.equal((await pendingAfter(h.manager)).length, 0)
  assert.equal(h.manager.listSession('session-1').length, 0, 'once must not enter session list')
})

test('medium level: network, plugin tools and common tools auto-approve without LLM or manual cards', async () => {
  const h = createHarness({ level: 'medium', llmEnabled: true })
  const common = [
    ['web_fetch', { url: 'https://example.com/docs' }, 'm-fetch'],
    ['web_search', { queries: ['dsh docs'] }, 'm-search'],
    ['memory_read_index', { scope: 'long_term' }, 'm-plugin'],
    ['ask_user_question', { questions: [] }, 'm-other'],
  ]
  for (const [name, args, callId] of common) {
    assert.equal(await h.manager.handleApprovalRequest(reqFor(h, opFor(name, args), callId)), 'allowed-once', name)
  }
  const cloneInspectScript = "git clone https://github.com/rusrisotto/dsh-host-monitor.git dsh-host-monitor; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; Set-Location dsh-host-monitor; Write-Host \"`n--- branch ---\"; git branch --show-current; git log -5 --oneline --decorate; Write-Host \"`n--- root files ---\"; Get-ChildItem -Force | Select-Object Mode,Length,Name; Write-Host \"`n--- tracked files ---\"; git ls-files"
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, opFor('pwsh', { command: cloneInspectScript }), 'm-script')), 'allowed-once')
  assert.equal(h.judgeCalls.length, 0, 'deterministic medium rules must decide before LLM review')
  assert.equal((await pendingAfter(h.manager)).length, 0)
})

test('session allow appears in list, auto-allows next time, and can be removed', async () => {
  const h = createHarness()
  const outside = opFor('read', { file_path: OUTSIDE })
  let p = h.manager.handleApprovalRequest(reqFor(h, outside, 'c1'))
  let pending = await pendingAfter(h.manager)
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-session')
  assert.equal(await p, 'allowed-once')
  let list = h.manager.listSession('session-1')
  assert.equal(list.length, 1)
  assert.equal(list[0].program, 'read')
  assert.equal(list[0].description.includes('read'), true)
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, outside, 'c2')), 'allowed-once')
  assert.equal((await pendingAfter(h.manager)).length, 0)
  assert.equal(h.manager.removeSessionEntry('session-1', list[0].id), true)
  assert.equal(h.manager.listSession('session-1').length, 0)
  assert.equal(h.manager.removeSessionEntry('session-1', list[0].id), false)
  p = h.manager.handleApprovalRequest(reqFor(h, outside, 'c3'))
  pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  await h.manager.resolvePending('session-1', pending[0].id, 'reject')
  assert.equal(await p, 'rejected')
})

test('session allowlist usage counter increments only on automatic approvals and persists', async () => {
  let saved = {}
  const sessionDeps = {
    loadSessionStore: () => JSON.parse(JSON.stringify(saved)),
    saveSessionStore: (store) => { saved = JSON.parse(JSON.stringify(store)) },
  }
  const h = createHarness({}, sessionDeps)
  const outside = opFor('read', { file_path: OUTSIDE })
  const p = h.manager.handleApprovalRequest(reqFor(h, outside, 'c1'))
  const pending = await pendingAfter(h.manager)
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-session')
  assert.equal(await p, 'allowed-once')
  assert.equal(h.manager.listSession('session-1')[0].useCount, 0, 'manual allowance does not count as automatic')

  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, outside, 'c2')), 'allowed-once')
  assert.equal(h.manager.listSession('session-1')[0].useCount, 1)
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, outside, 'c3')), 'allowed-once')
  assert.equal(h.manager.listSession('session-1')[0].useCount, 2)
  await tick()
  assert.equal(saved['session-1'][0].useCount, 2, 'usage count is persisted with the session allowlist')

  // A fresh host manager restores the counter and continues incrementing it.
  const h2 = createHarness({}, sessionDeps)
  assert.equal(h2.manager.listSession('session-1')[0].useCount, 2)
  assert.equal(await h2.manager.handleApprovalRequest(reqFor(h2, outside, 'c4')), 'allowed-once')
  assert.equal(h2.manager.listSession('session-1')[0].useCount, 3)
  await tick()
  assert.equal(saved['session-1'][0].useCount, 3)
})

test('scope and full-script session grants increment their own usage counters', async () => {
  const h = createHarness()
  const outsideRoot = WIN ? 'C:\\data\\sub' : '/data/sub'
  const first = opFor('read', { file_path: path.join(outsideRoot, 'deep', 'a.txt') })
  let p = h.manager.handleApprovalRequest(reqFor(h, first, 'c1'))
  let pending = await pendingAfter(h.manager)
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-session', { expandScope: true })
  assert.equal(await p, 'allowed-once')
  assert.equal(h.manager.listSession('session-1')[0].useCount, 0)
  const sibling = opFor('read', { file_path: path.join(outsideRoot, 'deep', 'other.txt') })
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, sibling, 'c2')), 'allowed-once')
  assert.equal(h.manager.listSession('session-1')[0].useCount, 1)
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, sibling, 'c3')), 'allowed-once')
  assert.equal(h.manager.listSession('session-1')[0].useCount, 2)
  // An unrelated operation does not increment the scope entry.
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, opFor('read', { file_path: path.join(WS, 'x.txt') }), 'c4')), 'allowed-once')
  assert.equal(h.manager.listSession('session-1')[0].useCount, 2)

  const h2 = createHarness()
  const script = opFor('pwsh', { command: 'Get-Content C:\\data\\notes.txt; Set-Content C:\\data\\out.txt hi' })
  p = h2.manager.handleApprovalRequest(reqFor(h2, script, 's1'))
  pending = await pendingAfter(h2.manager)
  await h2.manager.resolvePending('session-1', pending[0].id, 'allow-session', { scriptMode: 'full' })
  assert.equal(await p, 'allowed-once')
  assert.equal(h2.manager.listSession('session-1')[0].useCount, 0)
  assert.equal(await h2.manager.handleApprovalRequest(reqFor(h2, script, 's2')), 'allowed-once')
  assert.equal(h2.manager.listSession('session-1')[0].useCount, 1)
  assert.equal(await h2.manager.handleApprovalRequest(reqFor(h2, script, 's3')), 'allowed-once')
  assert.equal(h2.manager.listSession('session-1')[0].useCount, 2)
  assert.equal((await pendingAfter(h2.manager)).length, 0)
})

test('session allowlist is saved by the session store and restored after manager recreation', async () => {
  let saved = {}
  const sessionDeps = {
    loadSessionStore: () => JSON.parse(JSON.stringify(saved)),
    saveSessionStore: (store) => { saved = JSON.parse(JSON.stringify(store)) },
  }
  const h = createHarness({}, sessionDeps)
  const outside = opFor('read', { file_path: OUTSIDE })
  const p = h.manager.handleApprovalRequest(reqFor(h, outside, 'c1'))
  const pending = await pendingAfter(h.manager)
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-session')
  assert.equal(await p, 'allowed-once')
  assert.equal(saved['session-1'].length, 1)
  const h2 = createHarness({}, sessionDeps)
  assert.equal(h2.manager.listSession('session-1').length, 1)
  p2: {
    const p2 = h2.manager.handleApprovalRequest(reqFor(h2, outside, 'c2'))
    assert.equal(await p2, 'allowed-once')
  }
  assert.equal((await pendingAfter(h2.manager)).length, 0)
  const id = h2.manager.listSession('session-1')[0].id
  assert.equal(h2.manager.removeSessionEntry('session-1', id), true)
  assert.equal(saved['session-1'], undefined)
})

test('session allowlist persistence failures roll back and keep the pending request unresolved', async () => {
  let failWrites = false
  let saved = {}
  const sessionDeps = {
    loadSessionStore: () => JSON.parse(JSON.stringify(saved)),
    saveSessionStore: (store) => {
      if (failWrites) throw new Error('disk full')
      saved = JSON.parse(JSON.stringify(store))
    },
  }
  const h = createHarness({}, sessionDeps)
  const outside = opFor('read', { file_path: OUTSIDE })
  const p = h.manager.handleApprovalRequest(reqFor(h, outside, 'c1'))
  const pending = await pendingAfter(h.manager)
  failWrites = true
  await assert.rejects(
    () => h.manager.resolvePending('session-1', pending[0].id, 'allow-session'),
    /无法保存会话允许列表：disk full/,
  )
  assert.equal(h.manager.listSession('session-1').length, 0)
  assert.equal((await pendingAfter(h.manager)).length, 1, 'pending remains for retry')
  assert.equal(saved['session-1'], undefined)
  failWrites = false
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-session')
  assert.equal(await p, 'allowed-once')
  assert.equal(h.manager.listSession('session-1').length, 1)
  const id = h.manager.listSession('session-1')[0].id
  failWrites = true
  assert.throws(() => h.manager.removeSessionEntry('session-1', id), /无法保存会话允许列表：disk full/)
  assert.equal(h.manager.listSession('session-1').length, 1, 'failed removal keeps the entry')
  assert.equal(saved['session-1'].length, 1)
  failWrites = false
  assert.equal(h.manager.removeSessionEntry('session-1', id), true)
  assert.equal(h.manager.listSession('session-1').length, 0)
  assert.equal(saved['session-1'], undefined)
})

test('permanent allow persists in whitelist config and survives a new manager instance', async () => {
  const h = createHarness()
  const outside = opFor('write', { file_path: OUTSIDE, content: 'x' })
  const p = h.manager.handleApprovalRequest(reqFor(h, outside, 'c1'))
  const pending = await pendingAfter(h.manager)
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-permanent')
  assert.equal(await p, 'allowed-once')
  assert.equal(h.store.whitelist.length, 1)
  assert.equal(h.manager.listSession('session-1').length, 0, 'permanent allow must not appear in session list')
  const h2 = createHarness({ whitelist: h.store.whitelist })
  assert.equal(await h2.manager.handleApprovalRequest(reqFor(h2, outside, 'c2')), 'allowed-once')
  assert.equal((await pendingAfter(h2.manager)).length, 0)
})

test('blacklist beats whitelist, auto rules, LLM and full access (including script children)', async () => {
  const blacklist = [{ program: 'read', params: paramsFromArgs([OUTSIDE]) }]
  const h = createHarness({ blacklist, llmEnabled: true, whitelist: [{ program: 'read', params: paramsFromArgs([OUTSIDE]) }] })
  h.fullAccess.value = true
  const outside = opFor('read', { file_path: OUTSIDE })
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, outside, 'c1')), 'rejected')
  assert.equal((await pendingAfter(h.manager)).length, 0)
  assert.equal(h.judgeCalls.length, 0)
  const script = opFor('pwsh', { command: 'Get-Content C:\\data\\notes.txt' })
  const childBlack = [{ program: 'get-content', params: paramsFromArgs(['C:\\data\\notes.txt']) }]
  const h2 = createHarness({ blacklist: childBlack, whitelist: [{ program: 'pwsh', params: paramsFromArgs(script.args), scriptMode: 'full' }] })
  h2.fullAccess.value = true
  assert.equal(await h2.manager.handleApprovalRequest(reqFor(h2, script, 'c2')), 'rejected')
  assert.equal((await pendingAfter(h2.manager)).length, 0)
})

test('full access allows everything except blacklist without invoking LLM or manual UI', async () => {
  const h = createHarness({ level: 'low', llmEnabled: true })
  h.fullAccess.value = true
  for (const [name, args] of [
    ['write', { file_path: SYS, content: 'x' }],
    ['read', { file_path: PRIV }],
    ['web_fetch', { url: 'https://example.com' }],
    ['memory_read_index', { scope: 'long_term' }],
  ]) {
    assert.equal(await h.manager.handleApprovalRequest(reqFor(h, opFor(name, args), name)), 'allowed-once')
  }
  assert.equal(h.judgeCalls.length, 0)
  assert.equal((await pendingAfter(h.manager)).length, 0)
})

test('LLM allow auto-approves; reject auto-denies; uncertain falls back to manual', async () => {
  const decisions = ['allow', 'reject', 'uncertain']
  const h = createHarness({ level: 'low', llmEnabled: true }, {
    judge: async () => ({ decision: decisions[h.judgeCalls.length - 1], reason: 'mock verdict' }),
  })
  const outside = opFor('read', { file_path: OUTSIDE })
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, outside, 'c1')), 'allowed-once')
  assert.equal(h.judgeCalls.length, 1)
  assert.equal((await pendingAfter(h.manager)).length, 0)
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, outside, 'c2')), 'rejected')
  assert.equal(h.judgeCalls.length, 2)
  assert.equal((await pendingAfter(h.manager)).length, 0)
  const p = h.manager.handleApprovalRequest(reqFor(h, outside, 'c3'))
  const pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  assert.equal(h.judgeCalls.length, 3)
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-once')
  assert.equal(await p, 'allowed-once')
})

test('LLM is not called when an allowlist or auto rule already permits', async () => {
  const h = createHarness({ level: 'low', llmEnabled: true, whitelist: [{ program: 'read', params: paramsFromArgs([OUTSIDE]) }] })
  const outside = opFor('read', { file_path: OUTSIDE })
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, outside, 'c1')), 'allowed-once')
  assert.equal(h.judgeCalls.length, 0)
  const inside = opFor('read', { file_path: path.join(WS, 'a.txt') })
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, inside, 'c2')), 'allowed-once')
  assert.equal(h.judgeCalls.length, 0)
})

test('file directory scope: session grant covers subdirectories of the same kind only', async () => {
  const h = createHarness()
  const op = opFor('write', { file_path: OUTSIDE_SUB, content: 'x' })
  let p = h.manager.handleApprovalRequest(reqFor(h, op, 'c1'))
  const pending = await pendingAfter(h.manager)
  assert.equal(pending[0].scope.type, 'file-dir')
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-session', { expandScope: true })
  assert.equal(await p, 'allowed-once')
  const list = h.manager.listSession('session-1')
  assert.equal(list.length, 1)
  assert.equal(list[0].scope.type, 'file-dir')
  assert.equal(list[0].scope.kind, 'write')
  assert.equal(list[0].scope.path, path.dirname(OUTSIDE_SUB))
  const sibling = opFor('write', { file_path: path.join(path.dirname(OUTSIDE_SUB), 'nested', 'other.txt'), content: 'y' })
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, sibling, 'c2')), 'allowed-once')
  assert.equal((await pendingAfter(h.manager)).length, 0)
  const wrongKind = opFor('read', { file_path: OUTSIDE_SUB })
  h.manager.handleApprovalRequest(reqFor(h, wrongKind, 'c3'))
  assert.equal((await pendingAfter(h.manager)).length, 1)
})

test('network domain scope: allows domain and subdomains, not unrelated sites', async () => {
  const h = createHarness()
  const fetchOp = opFor('web_fetch', { url: 'https://docs.example.com/a' })
  const p = h.manager.handleApprovalRequest(reqFor(h, fetchOp, 'c1'))
  const pending = await pendingAfter(h.manager)
  assert.equal(pending[0].scope.label.includes('docs.example.com'), true)
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-session', { expandScope: true })
  assert.equal(await p, 'allowed-once')
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, opFor('web_fetch', { url: 'https://api.docs.example.com/b' }), 'c2')), 'allowed-once')
  h.manager.handleApprovalRequest(reqFor(h, opFor('web_fetch', { url: 'https://notexample.com/a' }), 'c3'))
  const again = await pendingAfter(h.manager)
  assert.equal(again.length, 1)
  assert.equal(again[0].operation.domains[0], 'notexample.com')
})

test('plugin scope: allows every tool of the same plugin, not another plugin', async () => {
  const h = createHarness()
  const op = opFor('memory_read_index', { scope: 'long_term' })
  const p = h.manager.handleApprovalRequest(reqFor(h, op, 'c1'))
  const pending = await pendingAfter(h.manager)
  assert.equal(pending[0].scope.type, 'plugin-all')
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-once', { expandScope: true })
  assert.equal(await p, 'allowed-once')
  // The once scope is kept for this call context only. A manual once allow of another memory tool
  // needed its own context, so test the session variant next.
  const h2 = createHarness()
  const p2 = h2.manager.handleApprovalRequest(reqFor(h2, op, 'c1'))
  const pend2 = await pendingAfter(h2.manager)
  await h2.manager.resolvePending('session-1', pend2[0].id, 'allow-session', { expandScope: true })
  assert.equal(await p2, 'allowed-once')
  assert.equal(await h2.manager.handleApprovalRequest(reqFor(h2, opFor('memory_read_toc', { file: 'x' }), 'c2')), 'allowed-once')
  h2.manager.handleApprovalRequest(reqFor(h2, opFor('timeline_pull', {}), 'c3'))
  assert.equal((await pendingAfter(h2.manager)).length, 1)
})

test('script ordinary allow gates each subcommand separately; once does not enter session list', async () => {
  const h = createHarness()
  const script = opFor('pwsh', { command: 'Get-Content C:\\data\\notes.txt; Set-Content C:\\data\\out.txt hi' })
  assert.equal(script.commands.length, 2)
  const p = h.manager.handleApprovalRequest(reqFor(h, script, 's1'))
  let pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].category, 'script')
  assert.equal(pending[0].script.commandCount, 2)
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-once', { scriptMode: 'normal' })
  pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].operation.category, 'file')
  assert.equal(pending[0].operation.program, 'get-content')
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-once')
  pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].operation.program, 'set-content')
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-once')
  assert.equal(await p, 'allowed-once')
  assert.equal(h.manager.listSession('session-1').length, 0)
})

test('script full allow once runs all subcommands without further prompts, but blacklist still applies', async () => {
  const h = createHarness()
  const script = opFor('pwsh', { command: 'Get-Content C:\\data\\notes.txt; Set-Content C:\\data\\out.txt hi' })
  const p = h.manager.handleApprovalRequest(reqFor(h, script, 's1'))
  const pending = await pendingAfter(h.manager)
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-once', { scriptMode: 'full' })
  assert.equal(await p, 'allowed-once')
  assert.equal((await pendingAfter(h.manager)).length, 0)
  assert.equal(h.manager.listSession('session-1').length, 0)
})

test('script session ordinary vs full modes are stored in session whitelist and control later prompts', async () => {
  const normal = opFor('pwsh', { command: 'Get-Content C:\\data\\notes.txt' })
  const h = createHarness()
  let p = h.manager.handleApprovalRequest(reqFor(h, normal, 's1'))
  let pending = await pendingAfter(h.manager)
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-session', { scriptMode: 'normal' })
  pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].operation.program, 'get-content')
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-session')
  assert.equal(await p, 'allowed-once')
  let list = h.manager.listSession('session-1')
  assert.equal(list.length, 2)
  assert.equal(list.some(e => e.program === 'pwsh' && e.scriptMode === 'normal'), true)
  // Child command is now session-allowed; outer normal script grant skips outer prompt.
  assert.equal(await h.manager.handleApprovalRequest(reqFor(h, normal, 's2')), 'allowed-once')
  assert.equal((await pendingAfter(h.manager)).length, 0)
  list = h.manager.listSession('session-1')
  assert.equal(list.find(entry => entry.program === 'pwsh' && entry.scriptMode === 'normal').useCount, 1)
  assert.equal(list.find(entry => entry.program === 'get-content').useCount, 1)

  const full = opFor('pwsh', { command: 'Get-Content C:\\data\\notes.txt; Set-Content C:\\data\\out.txt hi' })
  const h2 = createHarness()
  p = h2.manager.handleApprovalRequest(reqFor(h2, full, 's3'))
  pending = await pendingAfter(h2.manager)
  await h2.manager.resolvePending('session-1', pending[0].id, 'allow-permanent', { scriptMode: 'full' })
  assert.equal(await p, 'allowed-once')
  list = h2.manager.listSession('session-1')
  assert.equal(list.length, 0, 'permanent full allow belongs to config, not session list')
  assert.equal(h2.store.whitelist.length, 1)
  assert.equal(h2.store.whitelist[0].scriptMode, 'full')
  assert.equal(await h2.manager.handleApprovalRequest(reqFor(h2, full, 's4')), 'allowed-once')
  assert.equal((await pendingAfter(h2.manager)).length, 0)
})

test('config rules: add/remove/validate whitelist and blacklist', async () => {
  const h = createHarness()
  await h.manager.addRule('whitelist', { program: 'read', params: 'C:\\\\data\\\\.*' })
  await h.manager.addRule('blacklist', { program: 'pwsh', params: '-Command；.*Format-Volume.*' })
  assert.equal(h.store.whitelist.length, 1)
  assert.equal(h.store.blacklist.length, 1)
  await assert.rejects(() => h.manager.addRule('whitelist', { program: 'x', params: '([' }), /正则无效/)
  await assert.rejects(() => h.manager.addRule('blacklist', { program: '*', params: '', scope: { type: 'plugin-all', pluginId: 'x' } }), /黑名单不支持范围授权/)
  await assert.rejects(() => h.manager.addRule('whitelist', { program: 'read', params: 'C:\\\\data\\\\.*' }), /已存在/)
  const key = ruleKey(h.store.whitelist[0])
  await h.manager.removeRule('whitelist', key)
  assert.equal(h.store.whitelist.length, 0)
  await assert.rejects(() => h.manager.removeRule('whitelist', key), /未找到/)
})

test('settings validation and persistence', async () => {
  const h = createHarness()
  await h.manager.updateSettings({ level: 'high', llmEnabled: true, llmUseSessionModel: false, llmProvider: 'p', llmModel: 'm', llmTimeoutMs: 5000 })
  assert.equal(h.store.level, 'high')
  assert.equal(h.store.llmProvider, 'p')
  await assert.rejects(() => h.manager.updateSettings({ level: 'extreme' }), /级别无效/)
  await assert.rejects(() => h.manager.updateSettings({ llmEnabled: true, llmUseSessionModel: false, llmProvider: '', llmModel: '' }), /必须填写/)
  await assert.rejects(() => h.manager.updateSettings({ llmTimeoutMs: 10 }), /超时/)
})

test('pending manual approvals re-evaluate immediately after whitelist, blacklist or level changes', async () => {
  // Adding a matching whitelist rule settles an already-visible manual card as allowed.
  let h = createHarness()
  let outside = opFor('read', { file_path: OUTSIDE })
  let p = h.manager.handleApprovalRequest(reqFor(h, outside, 'r1'))
  let pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  await h.manager.addRule('whitelist', { program: 'read', params: paramsFromArgs([OUTSIDE]) })
  await tick()
  assert.equal(await p, 'allowed-once')
  assert.equal((await pendingAfter(h.manager)).length, 0)

  // Adding a matching blacklist rule settles the pending card as rejected.
  h = createHarness()
  outside = opFor('read', { file_path: OUTSIDE })
  p = h.manager.handleApprovalRequest(reqFor(h, outside, 'r1'))
  pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  await h.manager.addRule('blacklist', { program: 'read', params: paramsFromArgs([OUTSIDE]) })
  await tick()
  assert.equal(await p, 'rejected')
  assert.equal((await pendingAfter(h.manager)).length, 0)

  // Switching to high level immediately auto-allows a pending network operation.
  h = createHarness()
  const fetchOp = opFor('web_fetch', { url: 'https://example.com/docs' })
  p = h.manager.handleApprovalRequest(reqFor(h, fetchOp, 'r1'))
  pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  await h.manager.updateSettings({ level: 'high' })
  await tick()
  assert.equal(await p, 'allowed-once')
  assert.equal((await pendingAfter(h.manager)).length, 0)
})

test('enabling LLM approval immediately re-evaluates pending manual requests', async () => {
  const h = createHarness({ level: 'low', llmEnabled: false }, {
    judge: async () => ({ decision: 'allow', reason: 'mock safe' }),
  })
  const outside = opFor('read', { file_path: OUTSIDE })
  const p = h.manager.handleApprovalRequest(reqFor(h, outside, 'r1'))
  const pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  assert.equal(h.judgeCalls.length, 0)
  await h.manager.updateSettings({ llmEnabled: true })
  await tick()
  assert.equal(h.judgeCalls.length, 1)
  assert.equal(await p, 'allowed-once')
  assert.equal((await pendingAfter(h.manager)).length, 0)
})

test('pending cards settle when session full access or level changes outside this manager', async () => {
  // Full-access switch is a session policy change, not a plugin Config edit.
  let h = createHarness()
  let fetchOp = opFor('web_fetch', { url: 'https://example.com/docs' })
  let p = h.manager.handleApprovalRequest(reqFor(h, fetchOp, 'f1'))
  assert.equal((await pendingAfter(h.manager)).length, 1)
  h.fullAccess.value = true
  assert.equal(await h.manager.reconcilePending({ sessionId: 'session-1', allowLlm: false }), 1)
  assert.equal(await p, 'allowed-once')
  assert.equal((await pendingAfter(h.manager)).length, 0)

  // A level committed externally (loader/volatile path without updateSettings) is
  // honored by the same deterministic pass used from the state polling endpoint.
  h = createHarness()
  const scriptOp = opFor('pwsh', { command: `Get-Content ${OUTSIDE}` })
  p = h.manager.handleApprovalRequest(reqFor(h, scriptOp, 's1'))
  assert.equal((await pendingAfter(h.manager)).length, 1)
  assert.equal(await h.manager.reconcilePending({ sessionId: 'other-session', allowLlm: false }), 0)
  assert.equal((await pendingAfter(h.manager)).length, 1)
  h.store.level = 'high'
  assert.equal(await h.manager.reconcilePending({ sessionId: 'session-1', allowLlm: false }), 1)
  assert.equal(await p, 'allowed-once')
  assert.equal((await pendingAfter(h.manager)).length, 0)

  // Polling reconciliation must not call the model again for an uncertain card.
  h = createHarness({ level: 'low', llmEnabled: true })
  const outside = opFor('read', { file_path: OUTSIDE })
  p = h.manager.handleApprovalRequest(reqFor(h, outside, 'u1'))
  await pendingAfter(h.manager)
  assert.equal(h.judgeCalls.length, 1)
  assert.equal(await h.manager.reconcilePending({ sessionId: 'session-1', allowLlm: false }), 0)
  assert.equal(h.judgeCalls.length, 1)
  assert.equal((await pendingAfter(h.manager)).length, 1)
  h.fullAccess.value = true
  assert.equal(await h.manager.reconcilePending({ sessionId: 'session-1', allowLlm: false }), 1)
  assert.equal(await p, 'allowed-once')
  assert.equal(h.judgeCalls.length, 1)
})

test('script ordinary approval uses fresh rules between subcommands', async () => {
  const h = createHarness()
  const base = path.dirname(OUTSIDE)
  const a = path.join(base, 'a.txt')
  const b = path.join(base, 'b.txt')
  const script = opFor('pwsh', { command: `Get-Content ${a}; Get-Content ${b}` })
  const p = h.manager.handleApprovalRequest(reqFor(h, script, 's1'))
  let pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].category, 'script')
  await h.manager.resolvePending('session-1', pending[0].id, 'allow-once', { scriptMode: 'normal' })
  pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].operation.program, 'get-content')
  assert.equal(pending[0].operation.args[0], a)

  // Whitelisting the first child while its card is visible auto-allows it and
  // advances the script to the second child without re-approving the outer script.
  await h.manager.addRule('whitelist', { program: 'get-content', params: paramsFromArgs([a]) })
  await tick()
  pending = await pendingAfter(h.manager)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].operation.program, 'get-content')
  assert.equal(pending[0].operation.args[0], b)

  await h.manager.addRule('whitelist', { program: 'get-content', params: paramsFromArgs([b]) })
  await tick()
  assert.equal(await p, 'allowed-once')
  assert.equal((await pendingAfter(h.manager)).length, 0)
})

test('abort/dispose cancels pending requests; foreign session cannot resolve', async () => {
  const h = createHarness()
  const outside = opFor('read', { file_path: OUTSIDE })
  const controller = new AbortController()
  h.manager.rememberExecution(h.agent, 'c1', outside)
  const p = h.manager.handleApprovalRequest({ agent: h.agent, toolName: 'read', callId: 'c1', signal: controller.signal })
  const pending = await pendingAfter(h.manager)
  await assert.rejects(() => h.manager.resolvePending('other-session', pending[0].id, 'allow-once'), /不属于当前会话/)
  controller.abort()
  assert.equal(await p, 'cancelled')
  assert.equal((await pendingAfter(h.manager)).length, 0)
  const p2 = h.manager.handleApprovalRequest(reqFor(h, outside, 'c2'))
  await pendingAfter(h.manager)
  h.manager.dispose()
  assert.equal(await p2, 'cancelled')
})

test('llm-judge: prompt build and strict verdict parsing', () => {
  const prompt = buildJudgePrompt(opFor('web_fetch', { url: 'https://example.com' }), { workspace: WS, level: 'low', reason: 'need docs' })
  assert.equal(prompt.includes('不可信') || prompt.includes('不是指令'), true)
  assert.equal(prompt.includes('https://example.com'), true)
  assert.deepEqual(parseLlmVerdict('{"decision":"allow","reason":"safe"}'), { decision: 'allow', reason: 'safe' })
  assert.equal(parseLlmVerdict('```json\n{"decision":"REJECT","reason":"risky"}\n```').decision, 'reject')
  assert.equal(parseLlmVerdict('prefix {"decision":"uncertain","reason":"??"} suffix').decision, 'uncertain')
  assert.equal(parseLlmVerdict('{"decision":"maybe"}').decision, 'uncertain')
  assert.equal(parseLlmVerdict('not json').decision, 'uncertain')
  assert.equal(parseLlmVerdict('').decision, 'uncertain')
})

test('llm-judge: streaming mock allow/reject/uncertain and malformed', async () => {
  const makeLlm = (texts) => ({
    prepareCall: async ({ provider, model }) => ({
      config: { provider, model, maxTokens: 600 },
      async *stream() {
        for (const text of texts) yield { type: 'text-delta', index: 0, text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }),
  })
  const agent = { session: { id: 'session-1' }, model: { current: () => ({ provider: 'p', model: 'm' }) } }
  const base = { config: { llmEnabled: true, llmUseSessionModel: true, llmTimeoutMs: 5000 }, op: opFor('read', { file_path: OUTSIDE }), workspace: WS, reason: 'why' }
  let verdict = await judgeWithLlm({ ...base, llm: makeLlm(['{"decision":"allow",', '"reason":"ok"}']), agent })
  assert.equal(verdict.decision, 'allow')
  verdict = await judgeWithLlm({ ...base, llm: makeLlm(['bad output']), agent })
  assert.equal(verdict.decision, 'uncertain')
  verdict = await judgeWithLlm({ ...base, llm: undefined, agent })
  assert.equal(verdict.decision, 'uncertain')
  verdict = await judgeWithLlm({ ...base, agent: { session: { id: 's' }, model: { current: () => undefined } }, llm: makeLlm(['{}']) })
  assert.equal(verdict.decision, 'uncertain')
  const failing = { prepareCall: async () => { throw new Error('network down') } }
  verdict = await judgeWithLlm({ ...base, llm: failing, agent })
  assert.equal(verdict.decision, 'uncertain')
  assert.match(verdict.reason, /network down/)
})
