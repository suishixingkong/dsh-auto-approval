import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { apply } from '../src/index.js'
import { paramsFromArgs } from '../src/rules.js'

const WIN = process.platform === 'win32'
const WS = WIN ? 'C:\\work\\project' : '/work/project'
const OUTSIDE = WIN ? 'C:\\data\\notes.txt' : '/data/notes.txt'
const SYS = WIN ? 'C:\\Windows\\System32\\drivers\\etc\\hosts' : '/etc/hosts'
const tick = () => new Promise(resolve => setImmediate(resolve))

function makeConfigProxy(store) {
  const fields = ['level', 'llmEnabled', 'llmUseSessionModel', 'llmProvider', 'llmModel', 'llmTimeoutMs', 'whitelist', 'blacklist', 'accessRules']
  const config = {}
  for (const key of fields) config[key] = { get: () => store[key] }
  return config
}

async function setup(options = {}) {
  const previousHome = process.env.DSH_HOME
  const previousProfile = process.env.DSH_PROFILE
  const tempHome = mkdtempSync(path.join(os.tmpdir(), 'dsh-auto-approval-test-'))
  process.env.DSH_HOME = tempHome
  process.env.DSH_PROFILE = 'test'
  const store = {
    level: 'low', llmEnabled: false, llmUseSessionModel: true, llmProvider: '', llmModel: '',
    llmTimeoutMs: 20000, whitelist: [], blacklist: [], accessRules: [], ...options,
  }
  const state = { fullAccess: false, nextResult: { kind: 'allow' } }
  const handlers = new Map()
  const routes = new Map()
  const disposers = []
  const agent = {
    session: { id: 'session-1', header: { cwd: WS }, snapshotEvents: () => [] },
    model: { current: () => ({ provider: 'tokenrouter', model: 'mock/model' }) },
  }
  const services = {}
  services.tools = {
    get(name) {
      return name === 'read' ? {
        name: 'read',
        parameters: { type: 'object', properties: { file_path: { type: 'string' } } },
        output: { schema: { type: 'object' }, render: () => [] },
      } : undefined
    },
  }
  services.webServer = {
    register(route) {
      assert.equal(route.kind, 'exact')
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
  }
  services.settings = { configure() { return () => {} } }
  const editor = {
    async edit(entry, change) {
      assert.equal(entry.id, 'entry-1')
      const next = change({ ...store }, {})
      for (const key of Object.keys(next)) store[key] = next[key]
    },
  }
  services.configEditor = editor
  services.llm = {
    async prepareCall({ provider, model }) {
      return {
        config: { provider, model, maxTokens: 600 },
        async *stream() {
          yield { type: 'text-delta', index: 0, text: '{"decision":"allow","reason":"mock safe"}' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  services.workingDirectory = { get: () => WS }
  services.sandboxPolicy = {
    defaultMode: 'workspace-write',
    workspaceRoot: WS,
    resolve: () => ({ mode: state.fullAccess ? 'danger-full-access' : 'workspace-write' }),
  }
  services.permissionPresets = { current: () => (state.fullAccess ? 'danger-full-access' : 'workspace-write') }
  const approval = {
    config: { policy: 'ask' },
    async request() { return 'original-answer' },
  }
  services.approval = approval

  const ctx = {
    fiber: { entry: { id: 'entry-1' } },
    ...services,
    get(name) { return services[name] },
    effect(fn) {
      const disposer = fn()
      if (typeof disposer === 'function') disposers.push(disposer)
      return disposer
    },
    on(event, listener, opts) {
      const list = handlers.get(event) || []
      if (opts && opts.prepend) list.unshift(listener)
      else list.push(listener)
      handlers.set(event, list)
      return () => {
        const index = list.indexOf(listener)
        if (index >= 0) list.splice(index, 1)
      }
    },
    inject(names, callback) {
      if (names.every(name => services[name] !== undefined)) callback(ctx)
      return () => {}
    },
  }
  const config = makeConfigProxy(store)
  apply(ctx, config)
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname
    const route = routes.get(pathname)
    if (!route) { res.writeHead(404); res.end('not found'); return }
    Promise.resolve(route.handler(req, res)).catch((error) => { res.writeHead(500); res.end(String(error)) })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}/dsh-auto-approval`
  // Use node:http rather than global fetch: ephemeral test ports can land on
  // ports that the WHATWG fetch bad-port list blocks even though hosting works.
  const call = (suffix, init = {}) => new Promise((resolve, reject) => {
    const method = init.method || 'GET'
    const headers = { ...(init.headers || {}) }
    let payload
    if (init.body !== undefined && init.body !== null) {
      payload = typeof init.body === 'string' ? init.body : JSON.stringify(init.body)
      if (!Object.keys(headers).some(name => name.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json'
      headers['content-length'] = Buffer.byteLength(payload)
    }
    const url = new URL(base + suffix)
    const req = http.request({
      hostname: url.hostname, port: url.port, path: url.pathname + url.search, method, headers,
    }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { text += chunk })
      res.on('end', () => {
        let body = null
        try { body = JSON.parse(text) } catch {}
        resolve({ status: res.statusCode, body, text })
      })
    })
    req.on('error', reject)
    if (payload !== undefined) req.write(payload)
    req.end()
  })
  const api = (suffix, init) => call(suffix, init)
  const preExecute = async (call) => {
    const next = async () => state.nextResult
    return handlers.get('tools/pre-execute')[0]({
      name: call.name, arguments: call.arguments, callId: call.callId, agent, signal: new AbortController().signal,
    }, next)
  }
  const requestApproval = (call, signal) => {
    const next = async () => 'fallback-answer'
    return handlers.get('approval/request')[0]({
      agent, toolName: call.name, callId: call.callId, reason: call.reason || 'integration test', signal: signal || new AbortController().signal,
    }, next)
  }
  const close = async () => {
    await new Promise(resolve => server.close(resolve))
    for (const dispose of disposers.reverse()) { try { dispose() } catch {} }
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousProfile === undefined) delete process.env.DSH_PROFILE
    else process.env.DSH_PROFILE = previousProfile
    try { rmSync(tempHome, { recursive: true, force: true }) } catch {}
  }
  return { store, state, handlers, routes, agent, services, approval, api, call, preExecute, requestApproval, close, base }
}

async function pendingOf(h, sessionId = 'session-1') {
  await tick()
  const r = await h.api('/state?sessionId=' + sessionId)
  assert.equal(r.status, 200)
  return r.body.pending
}

test('host wiring: low-level workspace auto, outside manual via HTTP, session allow/remove', async () => {
  const h = await setup()
  try {
    assert.equal(typeof h.approval.request, 'function')
    assert.equal(h.approval.request.__dshAutoApprovalWrapped, true)
    // Initial state exposes defaults and marks persistence/LLM available.
    const initial = await h.api('/state')
    assert.equal(initial.status, 200)
    assert.equal(initial.body.config.level, 'low')
    assert.equal(initial.body.config.whitelist.length, 0)
    assert.equal(initial.body.config.canPersist, true)
    assert.equal(initial.body.config.llmAvailable, true)
    // Guard: cross-origin POST is rejected before it reaches the handler.
    const bad = await h.call('/rules', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.example' },
      body: { list: 'whitelist', action: 'add', rule: { program: 'read', params: 'x' } },
    })
    assert.equal(bad.status, 403)

    // A blacklisted / outside request remembered by pre-execute.
    const pre = await h.preExecute({ name: 'write', arguments: { file_path: path.join(WS, 'a.txt'), content: 'x' }, callId: 'call-auto' })
    assert.deepEqual(pre, { kind: 'allow' })

    assert.deepEqual(await h.preExecute({ name: 'read', arguments: { file_path: OUTSIDE }, callId: 'call-read' }), h.state.nextResult)
    const requested = h.requestApproval({ name: 'read', callId: 'call-read', arguments: {}, reason: 'need outside file' })
    const pending = await pendingOf(h)
    assert.equal(pending.length, 1)
    const card = pending[0]
    assert.equal(card.operation.program, 'read')
    assert.equal(card.operation.category, 'file')
    assert.equal(card.scope.type, 'file-dir')
    assert.equal(card.canPersist, true)

    const decided = await h.api('/decide', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'session-1', requestId: card.id, action: 'allow-session' }),
    })
    assert.equal(decided.status, 200)
    assert.equal(decided.body.ok, true)
    assert.equal(await requested, 'allowed-once')
    const state = decided.body.state
    assert.equal(state.sessionWhitelist.length, 1)
    assert.equal(state.sessionWhitelist[0].program, 'read')
    assert.equal((await pendingOf(h)).length, 0)

    // A second identical request is approved without any pending card.
    await h.preExecute({ name: 'read', arguments: { file_path: OUTSIDE }, callId: 'call-read-2' })
    const second = h.requestApproval({ name: 'read', callId: 'call-read-2', arguments: {} })
    assert.equal(await second, 'allowed-once')
    const afterSecond = await h.api('/state?sessionId=session-1')
    assert.equal(afterSecond.body.pending.length, 0)
    assert.equal(afterSecond.body.sessionWhitelist.length, 1)
    assert.equal(afterSecond.body.sessionWhitelist[0].useCount, 1, 'the session entry reports how many times it auto-approved')

    // Remove the session allow from the info-panel endpoint.
    const removed = await h.api('/session/remove', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'session-1', id: state.sessionWhitelist[0].id }),
    })
    assert.equal(removed.status, 200)
    assert.equal(removed.body.removed, true)
    assert.equal(removed.body.sessionWhitelist.length, 0)
  } finally { await h.close() }
})

test('host wiring: blacklist is denied by pre-execute and full access bypasses approval for the rest', async () => {
  const h = await setup()
  try {
    const added = await h.api('/rules', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ list: 'blacklist', action: 'add', rule: { program: 'read', params: paramsFromArgs([OUTSIDE]) } }),
    })
    assert.equal(added.status, 200)
    assert.equal(added.body.config.blacklist.length, 1)
    assert.equal(h.store.blacklist.length, 1)

    const denied = await h.preExecute({ name: 'read', arguments: { file_path: OUTSIDE }, callId: 'call-black' })
    assert.equal(denied.kind, 'deny')
    assert.equal(denied.info.code, 'AUTO_APPROVAL_BLACKLIST')
    // The service wrapper also rejects even when called directly in full access mode.
    h.state.fullAccess = true
    h.approval.config.policy = 'never'
    const direct = await h.approval.request({ agent: h.agent, toolName: 'read', callId: 'call-black' })
    assert.equal(direct, 'rejected')

    // Non-blacklisted operations are allowed by pre-execute and by the direct approval.request wrapper.
    const systemWrite = await h.preExecute({ name: 'write', arguments: { file_path: SYS, content: 'x' }, callId: 'call-full' })
    assert.deepEqual(systemWrite, { kind: 'allow' })
    const directOk = await h.approval.request({ agent: h.agent, toolName: 'write', callId: 'call-full' })
    assert.equal(directOk, 'allowed-once')

    // Removing the blacklist restores allow.
    const key = added.body.config.blacklist[0].key
    const removed = await h.api('/rules', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ list: 'blacklist', action: 'remove', key }),
    })
    assert.equal(removed.status, 200)
    assert.equal(removed.body.config.blacklist.length, 0)
    const allowed = await h.preExecute({ name: 'read', arguments: { file_path: OUTSIDE }, callId: 'call-after-remove' })
    assert.deepEqual(allowed, { kind: 'allow' })
  } finally { await h.close() }
})

test('host wiring: configuration page endpoints add/delete whitelist and update settings', async () => {
  const h = await setup()
  try {
    const added = await h.api('/rules', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ list: 'whitelist', action: 'add', rule: { program: 'pwsh', params: '-Command；.*npm test.*', scriptMode: 'full' } }),
    })
    assert.equal(added.status, 200)
    assert.equal(added.body.config.whitelist.length, 1)
    assert.equal(added.body.config.whitelist[0].description.includes('pwsh'), true)
    assert.equal(added.body.config.whitelist[0].description.includes('全量'), true)
    assert.equal(h.store.whitelist[0].program, 'pwsh')
    assert.equal(h.store.whitelist[0].scriptMode, 'full')

    const invalid = await h.api('/rules', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ list: 'whitelist', action: 'add', rule: { program: 'x', params: '([' } }),
    })
    assert.equal(invalid.status, 400)
    assert.match(invalid.body.error, /正则无效/)

    const saved = await h.api('/config', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ settings: { level: 'high', llmEnabled: true, llmUseSessionModel: false, llmProvider: 'tokenrouter', llmModel: 'mock/model', llmTimeoutMs: 8000 } }),
    })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.config.level, 'high')
    assert.equal(saved.body.config.llmEnabled, true)
    assert.equal(saved.body.config.llmUseSessionModel, false)
    assert.equal(saved.body.config.llmTimeoutMs, 8000)
    const badSave = await h.api('/config', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ settings: { llmUseSessionModel: false, llmProvider: '', llmModel: '' } }),
    })
    assert.equal(badSave.status, 400)

    const key = added.body.config.whitelist[0].key
    const removed = await h.api('/rules', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ list: 'whitelist', action: 'remove', key }),
    })
    assert.equal(removed.status, 200)
    assert.equal(removed.body.config.whitelist.length, 0)
    assert.equal(h.store.whitelist.length, 0)
  } finally { await h.close() }
})

test('host wiring: LLM enabled auto-allows, uncertain goes manual, manual rejection returns rejected', async () => {
  const h = await setup({ llmEnabled: true })
  try {
    await h.preExecute({ name: 'read', arguments: { file_path: OUTSIDE }, callId: 'llm-1' })
    const llm = h.requestApproval({ name: 'read', callId: 'llm-1', arguments: {}, reason: 'outside ordinary file' })
    assert.equal(await llm, 'allowed-once')
    assert.equal((await pendingOf(h)).length, 0)

    // Force uncertain by making the LLM call throw.
    const original = h.services.llm.prepareCall
    h.services.llm.prepareCall = async () => { throw new Error('LLM offline') }
    await h.preExecute({ name: 'read', arguments: { file_path: OUTSIDE }, callId: 'llm-2' })
    const pendingRequest = h.requestApproval({ name: 'read', callId: 'llm-2', arguments: {}, reason: 'outside ordinary file' })
    const pending = await pendingOf(h)
    assert.equal(pending.length, 1)
    const decision = await h.api('/decide', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'session-1', requestId: pending[0].id, action: 'reject' }),
    })
    assert.equal(decision.status, 200)
    assert.equal(await pendingRequest, 'rejected')
    assert.equal((await pendingOf(h)).length, 0)
    h.services.llm.prepareCall = original
  } finally { await h.close() }
})

test('host wiring: permanent allow and scope expansion persist through the config editor', async () => {
  const h = await setup()
  try {
    await h.preExecute({ name: 'read', arguments: { file_path: OUTSIDE }, callId: 'perm-1' })
    const reqP = h.requestApproval({ name: 'read', callId: 'perm-1' })
    let pending = await pendingOf(h)
    const expanded = await h.api('/decide', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'session-1', requestId: pending[0].id, action: 'allow-permanent', expandScope: true }),
    })
    assert.equal(expanded.status, 200)
    assert.equal(await reqP, 'allowed-once')
    assert.equal(h.store.whitelist.length, 1)
    assert.equal(h.store.whitelist[0].scope.type, 'file-dir')
    assert.equal(expanded.body.state.sessionWhitelist.length, 0)
    assert.equal(expanded.body.state.config.whitelist.length, 1)

    // Another file in the same directory/scope is auto allowed via the persisted scope rule.
    await h.preExecute({ name: 'read', arguments: { file_path: path.join(path.dirname(OUTSIDE), 'sibling.txt') }, callId: 'perm-2' })
    const sibling = h.requestApproval({ name: 'read', callId: 'perm-2' })
    assert.equal(await sibling, 'allowed-once')
    assert.equal((await pendingOf(h)).length, 0)

    // Script full permanent allow stores scriptMode=full and auto-approves later executions.
    const pre = await h.preExecute({ name: 'pwsh', arguments: { command: 'Get-Content C:\\data\\notes.txt; Set-Content C:\\data\\out.txt hi' }, callId: 'script-1' })
    assert.deepEqual(pre, { kind: 'allow' })
    const script2 = h.requestApproval({ name: 'pwsh', callId: 'script-1', arguments: {}, reason: 'run script' })
    pending = await pendingOf(h)
    assert.equal(pending.length, 1)
    assert.equal(pending[0].category, 'script')
    assert.equal(pending[0].script.commandCount, 2)
    const full = await h.api('/decide', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'session-1', requestId: pending[0].id, action: 'allow-permanent', scriptMode: 'full' }),
    })
    assert.equal(full.status, 200)
    assert.equal(await script2, 'allowed-once')
    assert.equal(h.store.whitelist.some(rule => rule.scriptMode === 'full'), true)
    // No child pending cards for full allow.
    assert.equal((await pendingOf(h)).length, 0)
  } finally { await h.close() }
})

test('host wiring: loader/volatile-update immediately re-evaluates already-pending approvals', async () => {
  const h = await setup()
  try {
    await h.preExecute({ name: 'read', arguments: { file_path: OUTSIDE }, callId: 'vol-1' })
    const allowedP = h.requestApproval({ name: 'read', callId: 'vol-1', reason: 'outside file' })
    let pending = await pendingOf(h)
    assert.equal(pending.length, 1)

    // Simulate Loader committing an external volatile config edit into the running refs.
    h.store.whitelist = [{ program: 'read', params: paramsFromArgs([OUTSIDE]) }]
    const listeners = h.handlers.get('loader/volatile-update') || []
    assert.ok(listeners.length >= 1, 'host must subscribe to loader/volatile-update')
    for (const listener of listeners) listener(['whitelist'])
    await tick()
    await tick()
    assert.equal(await allowedP, 'allowed-once')
    assert.equal((await pendingOf(h)).length, 0)

    // A blacklist rule committed while another request is pending rejects it immediately.
    h.store.whitelist = []
    await h.preExecute({ name: 'read', arguments: { file_path: OUTSIDE }, callId: 'vol-2' })
    const rejectedP = h.requestApproval({ name: 'read', callId: 'vol-2', reason: 'outside file' })
    pending = await pendingOf(h)
    assert.equal(pending.length, 1)
    h.store.blacklist = [{ program: 'read', params: paramsFromArgs([OUTSIDE]) }]
    for (const listener of h.handlers.get('loader/volatile-update') || []) listener(['blacklist'])
    await tick()
    await tick()
    assert.equal(await rejectedP, 'rejected')
    assert.equal((await pendingOf(h)).length, 0)
  } finally { await h.close() }
})

test('host wiring: GET /state settles stale cards after full access or level changes bypass plugin config edits', async () => {
  const h = await setup()
  try {
    // A low-level outside read leaves a manual card visible.
    await h.preExecute({ name: 'read', arguments: { file_path: OUTSIDE }, callId: 'poll-1' })
    const first = h.requestApproval({ name: 'read', callId: 'poll-1', reason: 'outside file' })
    assert.equal((await pendingOf(h)).length, 1)

    // Switching the existing session to Harness full access must dismiss it automatically.
    h.state.fullAccess = true
    h.approval.config.policy = 'never'
    const afterFull = await h.api('/state?sessionId=session-1')
    assert.equal(afterFull.status, 200)
    assert.equal(afterFull.body.pending.length, 0)
    assert.equal(await first, 'allowed-once')

    // Return to ask + low, then switch only the plugin level via an external
    // loader-style write (no updateSettings call). The poll endpoint re-evaluates
    // the pending script with the new level and settles it without a click.
    h.state.fullAccess = false
    h.approval.config.policy = 'ask'
    const gitStatusScript = "Write-Output '---branch/status---'; git status --short --branch; Write-Output '---recent log---'; git log --oneline --decorate -8; Write-Output '---remotes---'; git remote -v; Write-Output '---diff stat---'; git diff --stat; Write-Output '---config user---'; git config user.name; git config user.email"
    const siblingProject = path.join(os.homedir(), 'Desktop', 'test', 'dsh-memory')
    const scriptCall = { name: 'pwsh', callId: 'poll-2', arguments: { command: gitStatusScript, workdir: siblingProject } }
    await h.preExecute(scriptCall)
    const second = h.requestApproval({ name: 'pwsh', callId: 'poll-2', reason: 'outside read script' })
    assert.equal((await pendingOf(h)).length, 1)
    h.store.level = 'high'
    const afterHigh = await h.api('/state?sessionId=session-1')
    assert.equal(afterHigh.status, 200)
    assert.equal(afterHigh.body.pending.length, 0)
    assert.equal(await second, 'allowed-once')
  } finally { await h.close() }
})

test('host wiring: access permission API persists rules, allows without LLM, and denies even in full access', async () => {
  const h = await setup({ level: 'medium', llmEnabled: true })
  try {
    const initial = await h.api('/state')
    assert.equal(initial.status, 200)
    assert.deepEqual(initial.body.config.accessRules, [])
    let llmCalls = 0
    const originalPrepareCall = h.services.llm.prepareCall
    h.services.llm.prepareCall = async (...args) => {
      llmCalls += 1
      return originalPrepareCall(...args)
    }
    const invalid = await h.api('/access', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'add', rule: { path: SYS, target: 'file', permissions: ['create'], effect: 'allow' } }),
    })
    assert.equal(invalid.status, 400)
    assert.match(invalid.body.error, /仅适用于文件夹/)

    const allowed = await h.api('/access', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'add', rule: { path: SYS, target: 'file', permissions: ['read', 'modify'], effect: 'allow' } }),
    })
    assert.equal(allowed.status, 200)
    assert.equal(allowed.body.config.accessRules.length, 1)
    assert.equal(allowed.body.config.accessRules[0].path, SYS)
    assert.deepEqual(allowed.body.config.accessRules[0].permissions, ['read', 'modify'])
    assert.match(allowed.body.config.accessRules[0].description, /允许.*读取、修改/)
    assert.equal(h.store.accessRules.length, 1)

    // The explicit allow replaces the normal medium-level system-file denial,
    // without consulting the model or asking for manual approval.
    await h.preExecute({ name: 'read', arguments: { file_path: SYS }, callId: 'access-allow' })
    const allowedResult = h.requestApproval({ name: 'read', callId: 'access-allow', reason: 'allowed by access rule' })
    assert.equal(await allowedResult, 'allowed-once')
    assert.equal((await pendingOf(h)).length, 0)
    assert.equal(llmCalls, 0)

    const deniedAdd = await h.api('/access', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'add', rule: { path: SYS, target: 'file', permissions: ['read'], effect: 'deny' } }),
    })
    assert.equal(deniedAdd.status, 200)
    assert.equal(deniedAdd.body.config.accessRules.length, 2)
    const duplicate = await h.api('/access', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'add', rule: { path: SYS, target: 'file', permissions: ['read', 'modify'], effect: 'allow' } }),
    })
    assert.equal(duplicate.status, 400)
    assert.match(duplicate.body.error, /已存在/)

    // With both allow and deny applicable, deny wins. Pre-execute rejects it
    // before the full-access shortcut, and the direct approval wrapper agrees.
    const preDenied = await h.preExecute({ name: 'read', arguments: { file_path: SYS }, callId: 'access-deny' })
    assert.equal(preDenied.kind, 'deny')
    assert.equal(preDenied.info.code, 'AUTO_APPROVAL_ACCESS_DENIED')
    h.state.fullAccess = true
    h.approval.config.policy = 'never'
    const directDenied = await h.approval.request({ agent: h.agent, toolName: 'read', callId: 'access-deny' })
    assert.equal(directDenied, 'rejected')

    const denyEntry = deniedAdd.body.config.accessRules.find(entry => entry.effect === 'deny')
    const removedDeny = await h.api('/access', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'remove', key: denyEntry.key }),
    })
    assert.equal(removedDeny.status, 200)
    assert.equal(removedDeny.body.config.accessRules.length, 1)
    assert.equal(removedDeny.body.config.accessRules[0].effect, 'allow')
    assert.equal(h.store.accessRules.length, 1)
  } finally { await h.close() }
})

test('host wiring: manual program-wide session and permanent allow persist program + *', async () => {
  const h = await setup()
  try {
    await h.preExecute({ name: 'read', arguments: { file_path: OUTSIDE }, callId: 'prog-1' })
    const firstP = h.requestApproval({ name: 'read', callId: 'prog-1', reason: 'program session test' })
    let pending = await pendingOf(h)
    assert.equal(pending.length, 1)
    const sessionDecision = await h.api('/decide', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'session-1', requestId: pending[0].id, action: 'allow-session-program' }),
    })
    assert.equal(sessionDecision.status, 200)
    assert.equal(sessionDecision.body.wholeProgram, true)
    assert.equal(sessionDecision.body.program, 'read')
    assert.equal(await firstP, 'allowed-once')
    const sessionEntry = sessionDecision.body.state.sessionWhitelist[0]
    assert.equal(sessionEntry.program, 'read')
    assert.equal(sessionEntry.params, '*')
    assert.equal(sessionEntry.scriptMode, undefined)

    const otherRead = path.join(path.dirname(OUTSIDE), 'other-notes.txt')
    await h.preExecute({ name: 'read', arguments: { file_path: otherRead }, callId: 'prog-2' })
    assert.equal(await h.requestApproval({ name: 'read', callId: 'prog-2', arguments: {} }), 'allowed-once')
    assert.equal((await pendingOf(h)).length, 0)
    const afterRead = await h.api('/state?sessionId=session-1')
    assert.equal(afterRead.body.sessionWhitelist[0].useCount, 1)

    await h.preExecute({ name: 'write', arguments: { file_path: OUTSIDE, content: 'x' }, callId: 'prog-3' })
    const writeP = h.requestApproval({ name: 'write', callId: 'prog-3', reason: 'program permanent test' })
    pending = await pendingOf(h)
    assert.equal(pending.length, 1)
    const permanentDecision = await h.api('/decide', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'session-1', requestId: pending[0].id, action: 'allow-permanent-program' }),
    })
    assert.equal(permanentDecision.status, 200)
    assert.equal(permanentDecision.body.wholeProgram, true)
    assert.equal(permanentDecision.body.program, 'write')
    assert.equal(await writeP, 'allowed-once')
    assert.equal(h.store.whitelist.length, 1)
    assert.equal(h.store.whitelist[0].program, 'write')
    assert.equal(h.store.whitelist[0].params, '*')
    assert.equal(permanentDecision.body.state.config.whitelist.length, 1)

    const otherWrite = path.join(path.dirname(OUTSIDE), 'other-write.txt')
    await h.preExecute({ name: 'write', arguments: { file_path: otherWrite, content: 'y' }, callId: 'prog-4' })
    assert.equal(await h.requestApproval({ name: 'write', callId: 'prog-4', arguments: {} }), 'allowed-once')
    assert.equal((await pendingOf(h)).length, 0)
  } finally { await h.close() }
})
