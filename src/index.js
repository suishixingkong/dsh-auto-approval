/** dsh-auto-approval Host entry: approval interception, LLM review and HTTP API. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import z from '@deepseek-ai/schemastery'
import { ApprovalManager } from './manager.js'
import { judgeWithLlm } from './llm-judge.js'
import { blacklistDeep } from './engine.js'

export const name = 'dsh-auto-approval'
export const inject = ['tools', 'approval']

const ROUTE_PREFIX = '/dsh-auto-approval'
const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,253}$/
const MAX_BODY_BYTES = 2 * 1024 * 1024

const ScopeSchema = z.object({
  type: z.union(['file-dir', 'network-domain', 'plugin-all']).required(),
  path: z.string().default(''),
  kind: z.union(['read', 'write', 'delete']),
  domain: z.string().default(''),
  pluginId: z.string().default(''),
})

const RuleSchema = z.object({
  program: z.string().default(''),
  params: z.string().default(''),
  scriptMode: z.union(['normal', 'full']),
  // A nested schemastery object is required by default; rules usually have no scope.
  scope: ScopeSchema.default(undefined),
})

const AccessRuleSchema = z.object({
  path: z.string().default(''),
  target: z.union(['file', 'folder']).default('folder'),
  permissions: z.array(z.union(['read', 'modify', 'create', 'delete'])),
  permission: z.union(['read', 'modify', 'create', 'delete']),
  effect: z.union(['allow', 'deny']).default('allow'),
})

export const Config = z.object({
  level: z.union(['low', 'medium', 'high']).default('low').volatile(),
  llmEnabled: z.boolean().default(false).volatile(),
  llmUseSessionModel: z.boolean().default(true).volatile(),
  llmProvider: z.string().default('').volatile(),
  llmModel: z.string().default('').volatile(),
  llmTimeoutMs: z.number().default(20000).volatile(),
  whitelist: z.array(RuleSchema).default([]).volatile(),
  blacklist: z.array(RuleSchema).default([]).volatile(),
  accessRules: z.array(AccessRuleSchema).default([]).volatile(),
})

function fieldValue(config, key, fallback) {
  const value = config?.[key]
  if (value && typeof value.get === 'function') {
    try {
      const current = value.get()
      return current === undefined || current === null ? fallback : current
    } catch {
      return fallback
    }
  }
  return value === undefined || value === null ? fallback : value
}

function isLoopbackAddress(address) {
  if (typeof address !== 'string' || address.length === 0) return false
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1' || address.startsWith('127.')
}

function isLocalHostHeader(host) {
  if (typeof host !== 'string' || host.length === 0) return false
  try {
    const name = new URL(`http://${host}`).hostname.toLowerCase()
    return name === 'localhost' || name === '127.0.0.1' || name === '[::1]' || name === '::1'
  } catch {
    return false
  }
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  })
  res.end(payload)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (chunk) => {
      data += chunk
      if (Buffer.byteLength(data) > MAX_BODY_BYTES) {
        req.destroy()
        reject(new Error('request body too large'))
      }
    })
    req.on('end', () => resolve(data))
    req.on('error', reject)
    req.on('aborted', () => reject(new Error('aborted')))
  })
}

function guard(req, res) {
  if (!isLoopbackAddress(req.socket && req.socket.remoteAddress)) {
    sendJson(res, 403, { ok: false, code: 'forbidden', error: 'loopback only' })
    return false
  }
  const host = req.headers.host
  if (!isLocalHostHeader(host)) {
    sendJson(res, 403, { ok: false, code: 'forbidden', error: 'unexpected host' })
    return false
  }
  const origin = req.headers.origin
  if (typeof origin === 'string' && origin.length > 0) {
    let originHost = null
    try { originHost = new URL(origin).host } catch {}
    if (originHost !== host) {
      sendJson(res, 403, { ok: false, code: 'forbidden', error: 'cross-origin request' })
      return false
    }
  }
  return true
}

function requireSessionId(value, res) {
  const sessionId = typeof value === 'string' ? value.trim() : ''
  if (sessionId === '' || !SESSION_ID_RE.test(sessionId)) {
    sendJson(res, 400, { ok: false, code: 'invalid-session', error: 'sessionId 无效' })
    return undefined
  }
  return sessionId
}

function errorInfo(err) {
  const code = typeof err?.code === 'string' ? err.code : 'internal'
  const status = code === 'not-found' ? 404 : code === 'forbidden' ? 403 : code === 'persist-unavailable' ? 503 : code === 'persist-failed' ? 500 : 400
  return { status, body: { ok: false, code, error: String(err?.message ?? err) } }
}

function sessionIdFromQuery(url) {
  try {
    return new URL(url, 'http://localhost').searchParams.get('sessionId') ?? ''
  } catch {
    return ''
  }
}

function findToolCallInSession(agent, callId, toolName) {
  const session = agent?.session
  if (!session) return undefined
  let events = []
  try { events = session.snapshotEvents?.() ?? [] } catch { events = [] }
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i]
    if (event?.type !== 'tool/call') continue
    if (String(event.data?.callId) !== String(callId)) continue
    if (toolName && event.data?.name !== toolName) continue
    let args = {}
    try { args = JSON.parse(event.data.arguments ?? '{}') } catch { args = {} }
    return { name: event.data.name, arguments: args, event }
  }
  return undefined
}

function sessionStoreFile() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const profile = process.env.DSH_PROFILE || 'desktop'
  return path.join(home, 'storages', profile, 'dsh-auto-approval', 'session-allows.json')
}

function loadSessionStore() {
  try {
    const parsed = JSON.parse(readFileSync(sessionStoreFile(), 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function saveSessionStore(store) {
  const target = sessionStoreFile()
  mkdirSync(path.dirname(target), { recursive: true })
  const temp = `${target}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(store), 'utf8')
  renameSync(temp, target)
}

export function apply(ctx, config) {
  const readConfig = () => ({
    level: fieldValue(config, 'level', 'low'),
    llmEnabled: fieldValue(config, 'llmEnabled', false) === true,
    llmUseSessionModel: fieldValue(config, 'llmUseSessionModel', true) !== false,
    llmProvider: String(fieldValue(config, 'llmProvider', '')),
    llmModel: String(fieldValue(config, 'llmModel', '')),
    llmTimeoutMs: Number(fieldValue(config, 'llmTimeoutMs', 20000)),
    whitelist: fieldValue(config, 'whitelist', []),
    blacklist: fieldValue(config, 'blacklist', []),
    accessRules: fieldValue(config, 'accessRules', []),
  })

  const canPersist = () => {
    try { return Boolean(ctx.get('configEditor') && ctx.fiber?.entry) } catch { return false }
  }
  const hasLlm = () => {
    try { return typeof ctx.get('llm')?.prepareCall === 'function' } catch { return false }
  }
  const canManual = () => {
    try { return Boolean(ctx.get('webServer')) } catch { return false }
  }

  const persistPatch = async (patch) => {
    const editor = ctx.get('configEditor')
    const entry = ctx.fiber?.entry
    if (!editor || !entry) throw new Error('当前环境不支持保存插件配置（缺少 configEditor）')
    await editor.edit(entry, current => ({ ...(current ?? {}), ...patch }))
  }

  const workspaceOf = (agent) => {
    const session = agent?.session
    try {
      const wd = ctx.get('workingDirectory')
      const value = wd && typeof wd.get === 'function' ? wd.get(session) : undefined
      if (typeof value === 'string' && value.trim() !== '') return value
    } catch {}
    if (typeof session?.header?.cwd === 'string' && session.header.cwd.trim() !== '') return session.header.cwd
    try {
      const fallback = ctx.get('sandboxPolicy')?.workspaceRoot
      if (typeof fallback === 'string' && fallback !== '') return fallback
    } catch {}
    return process.cwd()
  }

  const latestEventData = (session, type) => {
    try {
      const events = session?.snapshotEvents?.() ?? []
      for (let i = events.length - 1; i >= 0; i -= 1) {
        if (events[i]?.type === type) return events[i].data
      }
    } catch {}
    return undefined
  }

  const effectiveApprovalPolicy = (session) => {
    const last = latestEventData(session, 'approval/policy')
    if (last && (last.policy === 'ask' || last.policy === 'never')) return last.policy
    try {
      const approval = ctx.get('approval')
      const policy = approval?.config?.policy
      if (policy === 'ask' || policy === 'never') return policy
    } catch {}
    return 'ask'
  }

  const isFullAccess = (agent) => {
    const session = agent?.session
    if (!session) return false
    try {
      const current = ctx.get('permissionPresets')?.current?.(session)
      if (current === 'danger-full-access') return true
    } catch {}
    let mode
    try { mode = ctx.get('sandboxPolicy')?.resolve({ session })?.mode } catch {}
    if (mode === undefined) {
      try { mode = ctx.get('sandboxPolicy')?.defaultMode } catch {}
    }
    if (mode !== 'danger-full-access') return false
    return effectiveApprovalPolicy(session) === 'never'
  }

  const manager = new ApprovalManager({
    readConfig,
    persistPatch,
    workspaceOf,
    cwdOf: workspaceOf,
    isFullAccess,
    canPersist,
    canManual,
    hasLlm,
    findToolCall: findToolCallInSession,
    getToolDefinition: (toolName, agent) => {
      try { return ctx.get('tools')?.get(toolName, agent) } catch { return undefined }
    },
    loadSessionStore,
    saveSessionStore,
    judge: ({ op, state, config: cfg, agent, workspace, reason, signal }) => judgeWithLlm({
      llm: ctx.get('llm'), agent, config: cfg, op, workspace, reason, signal,
    }),
    log: (...args) => console.error('[dsh-auto-approval]', ...args),
  })

  ctx.effect(() => () => manager.dispose(), 'dsh-auto-approval: manager')
  // Loader commits volatile config edits into the running references. Re-check
  // any manual approval cards that are already visible so newly saved rules
  // take effect immediately instead of waiting for the card to be answered.
  ctx.on('loader/volatile-update', () => { manager.schedulePendingReconcile() })
  // Custom settings UI replaces an auto-generated form for the volatile fields.
  ctx.inject(['settings'], (child) => {
    if (typeof child.settings?.configure !== 'function') return
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber))
  })

  // 1) Pre-execution guard: blacklist always wins; full access allows everything else.
  ctx.on('tools/pre-execute', async (exec, next) => {
    const agent = exec?.agent
    if (!agent?.session) return next()
    let op
    try { op = manager.operationForExecution(exec) } catch { op = undefined }
    if (op) {
      const blocked = blacklistDeep(op, manager.currentConfig().blacklist)
      if (blocked) {
        return {
          kind: 'deny',
          reason: `[自动审批] 操作命中黑名单：${blocked.rule.program}`,
          info: { name: 'AutoApprovalBlacklist', code: 'AUTO_APPROVAL_BLACKLIST' },
        }
      }
      const accessDenied = manager.accessDenialFor(op, { accessRules: manager.currentConfig().accessRules })
      if (accessDenied) {
        return {
          kind: 'deny',
          reason: `[自动审批] ${accessDenied.reason}`,
          info: { name: 'AutoApprovalAccessDenied', code: 'AUTO_APPROVAL_ACCESS_DENIED' },
        }
      }
    }
    try {
      if (isFullAccess(agent)) return { kind: 'allow' }
    } catch {}
    return next()
  }, { prepend: true })

  // 2) Approval waterfall: claim every request with an agent so the built-in
  //    one-shot composer card never bypasses the four-choice approval UI.
  ctx.on('approval/request', async (req, next) => {
    let outcome
    try { outcome = await manager.handleApprovalRequest(req) } catch { outcome = undefined }
    if (outcome === undefined) return next()
    return outcome
  }, { prepend: true })

  // 3) Full access (danger-full-access + approval: never) short-circuits inside
  //    ApprovalService before the waterfall. Wrap that service entry so direct
  //    approval.request() calls (e.g. sandbox escalation retries) still obey
  //    "everything except the blacklist" while full access is selected.
  ctx.effect(() => {
    const approval = ctx.get('approval')
    if (!approval || typeof approval.request !== 'function') return () => {}
    const original = approval.request
    if (original.__dshAutoApprovalWrapped === true) return () => {}
    const hadOwn = Object.prototype.hasOwnProperty.call(approval, 'request')
    const wrapped = async function wrappedApprovalRequest(request) {
      try {
        const agent = request?.agent
        if (agent?.session && isFullAccess(agent)) {
          const op = manager.operationForRequest(request)
          if (blacklistDeep(op, manager.currentConfig().blacklist)) return 'rejected'
          if (manager.accessDenialFor(op, { accessRules: manager.currentConfig().accessRules })) return 'rejected'
          return 'allowed-once'
        }
      } catch {}
      return original.call(this, request)
    }
    Object.defineProperty(wrapped, '__dshAutoApprovalWrapped', { value: true })
    try { approval.request = wrapped } catch { return () => {} }
    return () => {
      try {
        if (approval.request !== wrapped) return
        if (hadOwn) approval.request = original
        else delete approval.request
      } catch {}
    }
  }, 'dsh-auto-approval: full-access bypass')

  // 4) Loopback-only JSON routes used by the browser half.
  const registerRoutes = (webServer, fiber) => {
    fiber.effect(() => webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/state`,
      handler: async (req, res) => {
        if (!guard(req, res)) return
        if (req.method !== 'GET') { sendJson(res, 405, { ok: false, code: 'method', error: 'GET only' }); return }
        const raw = sessionIdFromQuery(req.url)
        let sessionId = ''
        if (raw !== '') {
          sessionId = requireSessionId(raw, res)
          if (sessionId === undefined) return
        }
        // Permission presets, sandbox modes and approval policies live on the
        // session, not in this plugin's Config. Re-check visible cards
        // deterministically before reporting them: switching an existing
        // session to Harness full access (or another level committed by the
        // loader) must dismiss a stale manual card instead of asking the user
        // to answer an operation that is already allowed.
        if (sessionId && manager.pendingForSession(sessionId).length > 0) {
          try {
            await manager.reconcilePending({ sessionId, allowLlm: false })
          } catch (err) {
            console.error('[dsh-auto-approval] state poll reconciliation failed', err)
          }
        }
        sendJson(res, 200, { ok: true, ...manager.stateFor(sessionId) })
      },
    }), 'dsh-auto-approval: state route')

    fiber.effect(() => webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/decide`,
      handler: async (req, res) => {
        if (!guard(req, res)) return
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, code: 'method', error: 'POST only' }); return }
        let body
        try { body = JSON.parse((await readBody(req)) || '{}') } catch { sendJson(res, 400, { ok: false, code: 'invalid', error: '请求 JSON 无效' }); return }
        const sessionId = requireSessionId(body?.sessionId, res)
        if (sessionId === undefined) return
        if (typeof body?.requestId !== 'string' || body.requestId === '') {
          sendJson(res, 400, { ok: false, code: 'invalid', error: 'requestId 必填' }); return
        }
        try {
          const result = await manager.resolvePending(sessionId, body.requestId, body.action, {
            expandScope: body.expandScope === true, scope: body.scope === true, scriptMode: body.scriptMode,
          })
          sendJson(res, 200, { ok: true, ...result, state: manager.stateFor(sessionId) })
        } catch (err) {
          const info = errorInfo(err)
          sendJson(res, info.status, info.body)
        }
      },
    }), 'dsh-auto-approval: decide route')

    fiber.effect(() => webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/session/remove`,
      handler: async (req, res) => {
        if (!guard(req, res)) return
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, code: 'method', error: 'POST only' }); return }
        let body
        try { body = JSON.parse((await readBody(req)) || '{}') } catch { sendJson(res, 400, { ok: false, code: 'invalid', error: '请求 JSON 无效' }); return }
        const sessionId = requireSessionId(body?.sessionId, res)
        if (sessionId === undefined) return
        if (typeof body?.id !== 'string' || body.id === '') {
          sendJson(res, 400, { ok: false, code: 'invalid', error: 'id 必填' }); return
        }
        try {
          const removed = manager.removeSessionEntry(sessionId, body.id)
          sendJson(res, 200, { ok: true, removed, sessionWhitelist: manager.listSession(sessionId) })
        } catch (err) {
          const info = errorInfo(err)
          sendJson(res, info.status, info.body)
        }
      },
    }), 'dsh-auto-approval: session-remove route')

    fiber.effect(() => webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/config`,
      handler: async (req, res) => {
        if (!guard(req, res)) return
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, code: 'method', error: 'POST only' }); return }
        let body
        try { body = JSON.parse((await readBody(req)) || '{}') } catch { sendJson(res, 400, { ok: false, code: 'invalid', error: '请求 JSON 无效' }); return }
        try {
          await manager.updateSettings(body?.settings ?? {})
          sendJson(res, 200, { ok: true, config: manager.configForClient() })
        } catch (err) {
          const info = errorInfo(err)
          sendJson(res, info.status, info.body)
        }
      },
    }), 'dsh-auto-approval: config route')

    fiber.effect(() => webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/rules`,
      handler: async (req, res) => {
        if (!guard(req, res)) return
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, code: 'method', error: 'POST only' }); return }
        let body
        try { body = JSON.parse((await readBody(req)) || '{}') } catch { sendJson(res, 400, { ok: false, code: 'invalid', error: '请求 JSON 无效' }); return }
        try {
          if (body?.list !== 'whitelist' && body?.list !== 'blacklist') throw new Error('名单类型无效')
          if (body?.action === 'add') {
            await manager.addRule(body.list, {
              program: body.rule?.program, params: body.rule?.params,
              scriptMode: body.rule?.scriptMode,
            })
          } else if (body?.action === 'remove') {
            await manager.removeRule(body.list, body.key)
          } else {
            throw new Error('未知的规则操作')
          }
          sendJson(res, 200, { ok: true, config: manager.configForClient() })
        } catch (err) {
          const info = errorInfo(err)
          sendJson(res, info.status, info.body)
        }
      },
    }), 'dsh-auto-approval: rules route')

    fiber.effect(() => webServer.register({
      kind: 'exact',
      path: `${ROUTE_PREFIX}/access`,
      handler: async (req, res) => {
        if (!guard(req, res)) return
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, code: 'method', error: 'POST only' }); return }
        let body
        try { body = JSON.parse((await readBody(req)) || '{}') } catch { sendJson(res, 400, { ok: false, code: 'invalid', error: '请求 JSON 无效' }); return }
        try {
          if (body?.action === 'add') {
            await manager.addAccessRule({
              path: body.rule?.path,
              target: body.rule?.target,
              permissions: body.rule?.permissions,
              permission: body.rule?.permission,
              effect: body.rule?.effect,
            })
          } else if (body?.action === 'remove') {
            await manager.removeAccessRule(body.key)
          } else {
            throw new Error('未知的访问权限规则操作')
          }
          sendJson(res, 200, { ok: true, config: manager.configForClient() })
        } catch (err) {
          const info = errorInfo(err)
          sendJson(res, info.status, info.body)
        }
      },
    }), 'dsh-auto-approval: access route')
  }

  try {
    const webServer = ctx.get('webServer')
    if (webServer) registerRoutes(webServer, ctx)
    else ctx.inject(['webServer'], (child) => registerRoutes(child.webServer, child))
  } catch {}
}
