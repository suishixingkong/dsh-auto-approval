/** Stateful approval manager: pending manual requests, session grants, config writes. */
import { randomUUID } from 'node:crypto'
import {
  LEVELS, SCRIPT_PROGRAM_NAMES, dedupeRules, describeRule, normalizeRule, paramsFromArgs, ruleKey, validateRule,
} from './rules.js'
import {
  allScriptCommandsAutoAllowed, blacklistDeep, evaluateAtomic, exactEntryFor, exactGrant,
  fullScriptGrant, normalScriptGrant, scopeGrant, scopeOptionFor, scopeEntryFor,
} from './engine.js'
import { accessRuleKey, dedupeAccessRules, describeAccessRule, evaluateAccess, validateAccessRule } from './access.js'
import {
  buildRequestOperation, buildToolOperation, publicOperation,
} from './operations.js'

const ACTION_ALIASES = {
  'allow-once': 'once', once: 'once', 'allow-session': 'session', session: 'session',
  'allow-permanent': 'permanent', permanent: 'permanent', reject: 'reject', deny: 'reject',
  'allow-session-program': 'session-program', 'session-program': 'session-program',
  'allow-permanent-program': 'permanent-program', 'permanent-program': 'permanent-program',
}

const SCOPE_LABELS = { 'file-dir': '目录及子目录同类操作', 'network-domain': '所属域名', 'plugin-all': '同插件全部工具' }

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function error(message, code = 'invalid') {
  const err = new Error(message)
  err.code = code
  return err
}

function describeScope(scope) {
  if (!scope) return ''
  if (scope.type === 'file-dir') {
    const kind = { read: '读取', write: '写入/修改', delete: '删除' }[scope.kind] ?? scope.kind
    return `目录及子目录的${kind}操作：${scope.path}`
  }
  if (scope.type === 'network-domain') return `域名及子域名：${scope.domain}`
  if (scope.type === 'plugin-all') return `同插件全部工具：${scope.pluginId}`
  return ''
}

export class ApprovalManager {
  constructor(deps = {}) {
    this.deps = {
      readConfig: () => ({}),
      persistPatch: async () => { throw error('当前环境不支持保存插件配置', 'persist-unavailable') },
      workspaceOf: () => process.cwd(),
      cwdOf: () => process.cwd(),
      isFullAccess: () => false,
      canManual: () => true,
      canPersist: () => true,
      hasLlm: () => false,
      judge: async () => ({ decision: 'uncertain', reason: '未配置模型审批' }),
      findToolCall: () => undefined,
      loadSessionStore: () => ({}),
      saveSessionStore: () => {},
      now: () => Date.now(),
      id: () => randomUUID(),
      ...deps,
    }
    this.pending = new Map()
    this.contexts = new Map()
    this.sessionRules = new Map()
    try {
      const restored = this.deps.loadSessionStore()
      if (restored && typeof restored === 'object' && !Array.isArray(restored)) {
        for (const [sessionId, entries] of Object.entries(restored)) {
          if (!Array.isArray(entries)) continue
          const clean = entries
            .filter(entry => entry && typeof entry === 'object' && typeof entry.id === 'string' && typeof entry.program === 'string')
            .map(entry => ({
              ...entry,
              useCount: Number.isFinite(entry.useCount) && entry.useCount >= 0 ? Math.floor(entry.useCount) : 0,
            }))
          if (clean.length > 0) this.sessionRules.set(String(sessionId), clean)
        }
      }
    } catch {}
    this.writeChain = Promise.resolve()
    this.reconcileScheduled = false
    this.usageSaveScheduled = false
    this.disposed = false
  }

  persistSessionStore() {
    const plain = {}
    for (const [sessionId, entries] of this.sessionRules) {
      if (Array.isArray(entries) && entries.length > 0) plain[sessionId] = entries
    }
    // Let persistence errors reach the caller: a UI "removed" or "allowed for
    // session" result must never be shown when the new state was not saved.
    this.deps.saveSessionStore(plain)
  }

  /**
   * Increment the display counter of a session allowlist entry after it
   * actually auto-approved an operation. Usage-count writes are coalesced
   * into one microtask and never fail an approval (the grant already ran);
   * add/remove writes remain synchronous and fail loudly via persistSessionStore.
   */
  incrementSessionUsage(sessionId, entryOrRule) {
    if (entryOrRule === undefined || entryOrRule === null) return
    const list = this.sessionRules.get(String(sessionId))
    if (!Array.isArray(list)) return
    let entry = list.find(item => item === entryOrRule)
    if (!entry && typeof entryOrRule.id === 'string') entry = list.find(item => item.id === entryOrRule.id)
    if (!entry) {
      const key = ruleKey(entryOrRule)
      if (key !== '') entry = list.find(item => ruleKey(item) === key)
    }
    if (!entry) return
    entry.useCount = (Number.isFinite(entry.useCount) && entry.useCount >= 0 ? Math.floor(entry.useCount) : 0) + 1
    if (this.usageSaveScheduled) return
    this.usageSaveScheduled = true
    queueMicrotask(() => {
      this.usageSaveScheduled = false
      if (this.disposed) return
      try {
        this.persistSessionStore()
      } catch (err) {
        this.deps.log?.('warn', 'failed to persist session allowlist usage counts', err)
      }
    })
  }

  /** Count a session whitelist exact/scope grant returned by the engine. */
  noteGrantUsage(sessionId, grant) {
    if (grant && grant.scope === 'session') this.incrementSessionUsage(sessionId, grant.entry ?? grant.rule)
  }

  /** Count an atomic decision only when it was allowed by the session allowlist. */
  noteDecisionUsage(sessionId, decision) {
    if (decision && decision.source === 'session-whitelist') this.incrementSessionUsage(sessionId, decision.rule)
  }

  /** Read and normalize the current volatile config. */
  currentConfig() {
    const raw = this.deps.readConfig() ?? {}
    const whitelist = dedupeRules(asArray(raw.whitelist))
    const blacklist = dedupeRules(asArray(raw.blacklist)).map(rule => {
      const clean = { ...rule }
      delete clean.scriptMode
      return clean
    })
    const accessRules = dedupeAccessRules(asArray(raw.accessRules))
    const timeout = Number(raw.llmTimeoutMs)
    return {
      level: LEVELS.includes(String(raw.level)) ? String(raw.level) : 'low',
      llmEnabled: raw.llmEnabled === true,
      llmUseSessionModel: raw.llmUseSessionModel !== false,
      llmProvider: typeof raw.llmProvider === 'string' ? raw.llmProvider.trim() : '',
      llmModel: typeof raw.llmModel === 'string' ? raw.llmModel.trim() : '',
      llmTimeoutMs: Number.isFinite(timeout) && timeout >= 1000 ? Math.min(Math.floor(timeout), 120000) : 20000,
      whitelist,
      blacklist,
      accessRules,
    }
  }

  /** Config + derived fields for the configuration page and manual card. */
  configForClient() {
    const cfg = this.currentConfig()
    return {
      ...cfg,
      whitelist: cfg.whitelist.map(rule => ({ ...rule, key: ruleKey(rule), description: describeRule(rule) })),
      blacklist: cfg.blacklist.map(rule => ({ ...rule, key: ruleKey(rule), description: describeRule(rule) })),
      accessRules: cfg.accessRules.map(rule => ({ ...rule, key: accessRuleKey(rule), description: describeAccessRule(rule) })),
      canPersist: this.deps.canPersist() === true,
      llmAvailable: this.deps.hasLlm() === true,
    }
  }

  stateFor(sessionId) {
    return {
      config: this.configForClient(),
      ...(sessionId ? {
        sessionId,
        sessionWhitelist: this.listSession(sessionId),
        pending: this.pendingForSession(sessionId),
      } : { sessionWhitelist: [], pending: [] }),
    }
  }

  /** Serialize config writes through the config editor. */
  persist(patch) {
    const run = async () => {
      await this.deps.persistPatch(patch)
      // Config edits take effect for new requests immediately via the volatile
      // references; also re-evaluate already-pending manual requests so a newly
      // added allow/deny rule or a level change applies to them right away.
      this.schedulePendingReconcile()
    }
    const next = this.writeChain.then(run, run)
    this.writeChain = next.then(() => undefined, () => undefined)
    return next
  }

  async updateSettings(rawPatch) {
    if (!rawPatch || typeof rawPatch !== 'object') throw error('设置必须是对象')
    const current = this.currentConfig()
    const patch = {}
    if ('level' in rawPatch) {
      if (!LEVELS.includes(String(rawPatch.level))) throw error('自动审批级别无效')
      patch.level = String(rawPatch.level)
    }
    for (const key of ['llmEnabled', 'llmUseSessionModel']) {
      if (key in rawPatch) {
        if (typeof rawPatch[key] !== 'boolean') throw error(`${key} 必须是布尔值`)
        patch[key] = rawPatch[key]
      }
    }
    for (const key of ['llmProvider', 'llmModel']) {
      if (key in rawPatch) {
        if (typeof rawPatch[key] !== 'string') throw error(`${key} 必须是字符串`)
        const value = rawPatch[key].trim()
        if (value.length > 200) throw error(`${key} 不能超过 200 个字符`)
        patch[key] = value
      }
    }
    if ('llmTimeoutMs' in rawPatch) {
      const value = Number(rawPatch.llmTimeoutMs)
      if (!Number.isInteger(value) || value < 3000 || value > 120000) throw error('模型审批超时必须在 3000–120000 毫秒之间')
      patch.llmTimeoutMs = value
    }
    const merged = { ...current, ...patch }
    if (merged.llmEnabled && !merged.llmUseSessionModel && (merged.llmProvider === '' || merged.llmModel === '')) {
      throw error('启用模型审批且不使用会话模型时，必须填写提供方和模型')
    }
    if (Object.keys(patch).length > 0) await this.persist(patch)
    return this.currentConfig()
  }

  async addRule(listName, rawRule) {
    if (listName !== 'whitelist' && listName !== 'blacklist') throw error('名单类型无效')
    const validated = validateRule(listName, rawRule)
    if (!validated.ok) throw error(validated.error)
    const current = this.currentConfig()
    const list = current[listName]
    const key = ruleKey(validated.entry)
    if (list.some(item => ruleKey(item) === key)) throw error('该规则已存在')
    const next = [...list, validated.entry]
    await this.persist({ [listName]: next })
    return this.currentConfig()
  }

  async removeRule(listName, key) {
    if (listName !== 'whitelist' && listName !== 'blacklist') throw error('名单类型无效')
    const current = this.currentConfig()
    const list = current[listName]
    const index = list.findIndex(item => ruleKey(item) === String(key ?? ''))
    if (index < 0) throw error('未找到要删除的规则', 'not-found')
    const next = list.filter((_, i) => i !== index)
    await this.persist({ [listName]: next })
    return this.currentConfig()
  }

  async addAccessRule(raw) {
    const validated = validateAccessRule(raw)
    if (!validated.ok) throw error(validated.error)
    const current = this.currentConfig()
    const key = accessRuleKey(validated.entry)
    if (current.accessRules.some(item => accessRuleKey(item) === key)) throw error('该访问权限规则已存在')
    await this.persist({ accessRules: [...current.accessRules, validated.entry] })
    return this.currentConfig()
  }

  async removeAccessRule(key) {
    const current = this.currentConfig()
    const index = current.accessRules.findIndex(item => accessRuleKey(item) === String(key ?? ''))
    if (index < 0) throw error('未找到要删除的访问权限规则', 'not-found')
    const next = current.accessRules.filter((_, i) => i !== index)
    await this.persist({ accessRules: next })
    return this.currentConfig()
  }

  /** First explicit path-permission denial among a script's concrete subcommands. */
  scriptAccessDenial(op, state) {
    for (const command of Array.isArray(op?.commands) ? op.commands : []) {
      const access = evaluateAccess(command, state?.accessRules)
      if (access.decision === 'deny') return access
    }
    return undefined
  }

  /** Explicit access-rule denial for an atomic operation or any script subcommand. */
  accessDenialFor(op, state) {
    const effective = state?.accessRules !== undefined ? state : { accessRules: this.currentConfig().accessRules }
    if (op?.category === 'script') return this.scriptAccessDenial(op, effective)
    const access = evaluateAccess(op, effective.accessRules)
    return access.decision === 'deny' ? access : undefined
  }

  sessionIdOf(agent) {
    const id = agent?.session?.id
    return id === undefined || id === null ? '' : String(id)
  }

  rememberExecution(agent, callId, op) {
    if (callId === undefined || callId === null) return
    const sid = this.sessionIdOf(agent)
    if (sid === '') return
    this.prune()
    this.contexts.set(`${sid}|${String(callId)}`, {
      op, sessionId: sid, createdAt: this.deps.now(),
    })
  }

  /** Build and remember the operation for a tools/pre-execute call. */
  operationForExecution(exec) {
    const agent = exec?.agent
    if (!agent) return undefined
    const workspace = this.deps.workspaceOf(agent)
    const cwd = this.deps.cwdOf(agent) ?? workspace
    const definition = exec.definition ?? this.deps.getToolDefinition?.(exec.name, agent)
    const op = buildToolOperation(exec.name, exec.arguments, { cwd, workspace, definition })
    this.rememberExecution(agent, exec.callId, op)
    return op
  }

  operationForRequest(req) {
    const agent = req?.agent
    const sid = this.sessionIdOf(agent)
    const callId = req?.callId
    if (sid !== '' && callId !== undefined && callId !== null) {
      const key = `${sid}|${String(callId)}`
      const cached = this.contexts.get(key)
      if (cached) {
        this.contexts.delete(key)
        return cached.op
      }
      const found = this.deps.findToolCall(agent, callId, req.toolName)
      if (found && typeof found.name === 'string') {
        const workspace = this.deps.workspaceOf(agent)
        const cwd = this.deps.cwdOf(agent) ?? workspace
        const op = buildToolOperation(found.name, found.arguments, {
          cwd, workspace, definition: this.deps.getToolDefinition?.(found.name, agent),
        })
        this.rememberExecution(agent, callId, op)
        this.contexts.delete(key)
        return op
      }
    }
    const workspace = this.deps.workspaceOf(agent)
    return buildRequestOperation(req?.toolName, req?.reason, { workspace, cwd: workspace })
  }

  prune() {
    const cutoff = this.deps.now() - 15 * 60 * 1000
    for (const [key, value] of this.contexts) {
      if (value.createdAt < cutoff) this.contexts.delete(key)
    }
    if (this.contexts.size > 1000) {
      const oldest = [...this.contexts.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt).slice(0, this.contexts.size - 1000)
      for (const [key] of oldest) this.contexts.delete(key)
    }
  }

  disabled() {
    return this.disposed || this.deps.canManual() !== true
  }

  /**
   * Replace the decision-relevant snapshot with the latest live configuration.
   * Called before every atomic decision and again when a pending card is
   * re-evaluated after a config edit, so in-flight scripts and pending cards
   * never keep using stale levels, allowlists or blacklists.
   */
  refreshState(state, callCtx) {
    if (!state) return state
    const cfg = this.currentConfig()
    state.level = cfg.level
    state.whitelist = cfg.whitelist
    state.blacklist = cfg.blacklist
    state.accessRules = cfg.accessRules
    if (callCtx?.sid !== undefined) state.sessionWhitelist = this.sessionRulesFor(callCtx.sid)
    if (callCtx?.agent) {
      try { state.fullAccess = this.deps.isFullAccess(callCtx.agent) === true } catch {}
    }
    return state
  }

  /**
   * Re-check one already-pending manual request against the latest rules.
   * Settles it only when current config now gives a deterministic answer or
   * (when enabled) an LLM verdict of allow/reject. Uncertain LLM verdicts leave
   * the card pending. Returns true when the pending request was settled.
   */
  async settlePendingEntry(entry, { allowLlm = true } = {}) {
    if (!entry || entry.reconciling || this.pending.get(entry.id) !== entry) return false
    entry.reconciling = true
    try {
      const state = this.refreshState(entry.state, entry.callCtx)
      const op = entry.op
      if (entry.callCtx.req?.signal?.aborted) {
        entry.finish({ decision: 'cancelled', source: 'aborted', reason: '请求已取消' })
        return true
      }
      if (entry.script) {
        const blocked = blacklistDeep(op, state.blacklist)
        if (blocked) {
          entry.finish({ decision: 'deny', source: 'blacklist', reason: `规则更新后命中黑名单：${blocked.rule.program}` })
          return true
        }
        const accessDenial = this.scriptAccessDenial(op, state)
        if (accessDenial) {
          entry.finish({ decision: 'deny', source: 'access-rules', reason: accessDenial.reason })
          return true
        }
        if (state.fullAccess) {
          entry.finish({ decision: 'allow', source: 'full-access', reason: '规则更新后处于 Harness 完全权限（黑名单除外）' })
          return true
        }
        const full = fullScriptGrant(op, state)
        if (full) {
          this.noteGrantUsage(entry.sessionId, full)
          entry.finish({ decision: 'allow', source: 'config-refresh', scriptMode: 'full', reason: '规则更新后脚本获得全量允许（仍检查黑名单）' })
          return true
        }
        const auto = allScriptCommandsAutoAllowed(op, state)
        if (auto.allowed) {
          entry.finish({ decision: 'allow', source: 'config-refresh', reason: auto.reason })
          return true
        }
        const normal = normalScriptGrant(op, state)
        if (normal) {
          this.noteGrantUsage(entry.sessionId, normal)
          // Let decideScript continue with its per-command gating using the
          // refreshed state; the outer script no longer needs a manual card.
          entry.finish({ decision: 'allow', source: 'config-refresh', scriptMode: 'normal', reason: '规则更新后脚本获得普通允许，继续审批子命令' })
          return true
        }
        if (allowLlm && this.currentConfig().llmEnabled) {
          const verdict = await this.runJudge(op, state, entry.callCtx)
          if (this.pending.get(entry.id) !== entry) return true
          if (!this.currentConfig().llmEnabled) return false
          if (verdict.decision === 'allow') {
            entry.finish({ decision: 'allow', source: 'llm', scriptMode: 'normal', reason: verdict.reason || '规则更新后模型审批允许脚本' })
            return true
          }
          if (verdict.decision === 'reject') {
            entry.finish({ decision: 'deny', source: 'llm', reason: verdict.reason || '规则更新后模型审批拒绝脚本' })
            return true
          }
        }
        return false
      }
      const deterministic = evaluateAtomic(op, state)
      if (deterministic.decision === 'allow') {
        this.noteDecisionUsage(entry.sessionId, deterministic)
        entry.finish({ ...deterministic, reason: `${deterministic.reason || '规则符合'}（规则更新后自动允许）` })
        return true
      }
      if (deterministic.decision === 'deny') {
        entry.finish({ ...deterministic, reason: `${deterministic.reason || '命中规则'}（规则更新后自动拒绝）` })
        return true
      }
      if (allowLlm && this.currentConfig().llmEnabled) {
        const verdict = await this.runJudge(op, state, entry.callCtx)
        if (this.pending.get(entry.id) !== entry) return true
        if (!this.currentConfig().llmEnabled) return false
        if (verdict.decision === 'allow') {
          entry.finish({ decision: 'allow', source: 'llm', reason: verdict.reason || '规则更新后模型审批允许' })
          return true
        }
        if (verdict.decision === 'reject') {
          entry.finish({ decision: 'deny', source: 'llm', reason: verdict.reason || '规则更新后模型审批拒绝' })
          return true
        }
      }
      return false
    } finally {
      entry.reconciling = false
    }
  }

  /**
   * Re-evaluate every pending manual request against the latest configuration.
   * Called after config edits and available to tests/host listeners.
   * A `sessionId` restricts the pass to that session; `allowLlm: false` limits
   * it to deterministic checks (used by the UI polling endpoint, where an
   * unresolved uncertain verdict must not trigger a model call every 600ms).
   */
  async reconcilePending(options = {}) {
    if (this.disposed) return 0
    const sessionId = options.sessionId === undefined || options.sessionId === null
      ? undefined
      : String(options.sessionId)
    let settled = 0
    for (const entry of [...this.pending.values()]) {
      if (this.pending.get(entry.id) !== entry) continue
      if (sessionId !== undefined && entry.sessionId !== sessionId) continue
      try {
        if (await this.settlePendingEntry(entry, options)) settled += 1
      } catch (err) {
        this.deps.log?.('warn', 'failed to reconcile pending approval after config change', err)
      }
    }
    return settled
  }

  /** Coalesce config-change reconciliations into one microtask. */
  schedulePendingReconcile() {
    if (this.disposed || this.reconcileScheduled) return
    this.reconcileScheduled = true
    queueMicrotask(() => {
      this.reconcileScheduled = false
      if (this.disposed) return
      void this.reconcilePending().catch(err => {
        this.deps.log?.('warn', 'pending approval reconciliation failed', err)
      })
    })
  }

  /**
   * Handle one approval/request on behalf of the answerer waterfall.
   * Returns an ApprovalOutcome, or `undefined` to delegate to the next answerer.
   */
  async handleApprovalRequest(req) {
    if (this.disabled()) return undefined
    const agent = req?.agent
    const session = agent?.session
    if (!agent || !session) return undefined
    if (req.signal?.aborted) return 'cancelled'
    const sid = this.sessionIdOf(agent)
    const cfg = this.currentConfig()
    const op = this.operationForRequest(req)
    const workspace = this.deps.workspaceOf(agent)
    const state = {
      workspace,
      level: cfg.level,
      whitelist: cfg.whitelist,
      blacklist: cfg.blacklist,
      accessRules: cfg.accessRules,
      sessionWhitelist: this.sessionRulesFor(sid),
      onceScopes: [],
      fullAccess: this.deps.isFullAccess(agent) === true,
      fullScriptToken: false,
    }
    // Requirement 14/15: blacklist first, then Harness full access.
    if (blacklistDeep(op, state.blacklist)) return 'rejected'
    // Explicit path-permission denials are checked before the full-access
    // shortcut, including denials on any concrete subcommand of a script.
    if (this.accessDenialFor(op, state)) return 'rejected'
    if (state.fullAccess) return 'allowed-once'
    const callCtx = { agent, session, sid, req, state, workspace }
    try {
      const result = await this.decideTop(op, state, callCtx)
      if (result.decision === 'allow') return 'allowed-once'
      if (result.decision === 'cancelled') return 'cancelled'
      return 'rejected'
    } catch (err) {
      // Unexpected plugin errors fail closed; existing answerers are not asked
      // after a request has already been claimed by this manager.
      this.deps.log?.('error', 'approval decision failed', err)
      return 'unavailable'
    }
  }

  async decideTop(op, state, callCtx) {
    if (op.category === 'script') return this.decideScript(op, state, callCtx)
    return this.decideAtomic(op, state, callCtx)
  }

  async decideAtomic(op, state, callCtx) {
    this.refreshState(state, callCtx)
    const deterministic = evaluateAtomic(op, state)
    if (deterministic.decision !== 'manual') {
      this.noteDecisionUsage(callCtx.sid, deterministic)
      return deterministic
    }
    return this.reviewOrManual(op, state, callCtx)
  }

  async runJudge(op, state, callCtx) {
    const cfg = this.currentConfig()
    let verdict
    try {
      verdict = await this.deps.judge({
        op, state, config: cfg, agent: callCtx.agent,
        workspace: state.workspace, reason: callCtx.req?.reason, signal: callCtx.req?.signal,
      })
    } catch (err) {
      verdict = { decision: 'uncertain', reason: `模型审批异常：${String(err?.message ?? err)}` }
    }
    const decision = verdict?.decision
    if (decision === 'allow' || decision === 'reject' || decision === 'uncertain') {
      return { decision, reason: String(verdict.reason ?? '').slice(0, 1000) }
    }
    return { decision: 'uncertain', reason: '模型审批返回格式无效' }
  }

  async reviewOrManual(op, state, callCtx) {
    const cfg = this.currentConfig()
    if (cfg.llmEnabled) {
      const verdict = await this.runJudge(op, state, callCtx)
      if (verdict.decision === 'allow') return { decision: 'allow', source: 'llm', reason: verdict.reason || '模型审批允许' }
      if (verdict.decision === 'reject') return { decision: 'deny', source: 'llm', reason: verdict.reason || '模型审批拒绝' }
    }
    if (callCtx.req?.signal?.aborted) return { decision: 'cancelled', source: 'aborted', reason: '请求已取消' }
    return this.requestManual(op, state, callCtx, {})
  }

  async decideScript(op, state, callCtx) {
    this.refreshState(state, callCtx)
    const blocked = blacklistDeep(op, state.blacklist)
    if (blocked) return { decision: 'deny', source: 'blacklist', reason: `命中黑名单：${blocked.rule.program}` }
    // Explicit deny rules apply to every concrete subcommand and rank above
    // full access, script whitelist grants and LLM review.
    const accessDenial = this.scriptAccessDenial(op, state)
    if (accessDenial) return { decision: 'deny', source: 'access-rules', reason: accessDenial.reason }
    if (state.fullAccess) return { decision: 'allow', source: 'full-access', reason: 'Harness 完全权限（黑名单除外）' }
    const full = fullScriptGrant(op, state)
    if (full) {
      this.noteGrantUsage(callCtx.sid, full)
      return { decision: 'allow', source: full.scope === 'permanent' ? 'permanent-whitelist' : full.scope === 'session' ? 'session-whitelist' : 'once-grant', scriptMode: 'full', reason: '脚本全量允许（仍检查黑名单）' }
    }
    const auto = allScriptCommandsAutoAllowed(op, state)
    if (auto.allowed) return { decision: 'allow', source: `auto-${state.level}`, reason: auto.reason }
    let outerGrant = normalScriptGrant(op, state)
    if (outerGrant) this.noteGrantUsage(callCtx.sid, outerGrant)
    if (!outerGrant) {
      const cfg = this.currentConfig()
      if (cfg.llmEnabled) {
        const verdict = await this.runJudge(op, state, callCtx)
        if (verdict.decision === 'reject') return { decision: 'deny', source: 'llm', reason: verdict.reason || '模型审批拒绝脚本' }
        if (verdict.decision === 'allow') outerGrant = { source: 'llm' }
      }
      if (!outerGrant) {
        const manual = await this.requestManual(op, state, callCtx, { script: true })
        if (manual.decision !== 'allow') return manual
        if (manual.scriptMode === 'full') return { ...manual, source: 'manual-full', reason: '用户全量允许脚本（仍检查黑名单）' }
        outerGrant = { source: 'manual' }
      }
    }
    for (const command of op.commands ?? []) {
      if (callCtx.req?.signal?.aborted) return { decision: 'cancelled', source: 'aborted', reason: '请求已取消' }
      const child = await this.decideAtomic(command, state, callCtx)
      if (child.decision !== 'allow') {
        if (child.decision === 'cancelled') return child
        return { decision: 'deny', source: child.source ?? 'script-command', reason: `脚本子命令 ${command.program} 未获允许：${child.reason ?? ''}` }
      }
    }
    return { decision: 'allow', source: outerGrant?.source ?? 'script-normal', reason: '脚本及其中全部命令均已通过普通模式审批' }
  }

  async requestManual(op, state, callCtx, { script = false } = {}) {
    if (callCtx.req?.signal?.aborted) return { decision: 'cancelled', source: 'aborted', reason: '请求已取消' }
    const requestId = `aa-${this.deps.id()}`
    const createdAt = this.deps.now()
    const offeredScope = scopeOptionFor(op)
    const scope = offeredScope && !script ? {
      ...offeredScope,
      label: describeScope(offeredScope),
      kinds: offeredScope.type === 'file-dir' ? ['once', 'session', 'permanent'] : ['once', 'session', 'permanent'],
    } : null
    const item = {
      id: requestId,
      sessionId: callCtx.sid,
      createdAt,
      category: op.category,
      operation: publicOperation(op),
      scope,
      script: script ? {
        modes: ['normal', 'full'],
        defaultMode: 'normal',
        commandCount: op.commands?.length ?? 0,
        commands: (op.commands ?? []).slice(0, 40).map(command => ({
          category: command.category,
          kind: command.kind,
          program: command.program,
          args: (command.args ?? []).slice(0, 16).map(String),
          raw: String(command.raw ?? '').slice(0, 1000),
        })),
      } : null,
      reason: callCtx.req?.displayReason?.['zh-CN'] ?? callCtx.req?.displayReason?.zh ?? callCtx.req?.displayReason?.en ?? callCtx.req?.reason ?? '',
      toolName: callCtx.req?.toolName ?? op.toolName ?? op.program,
      canPersist: this.deps.canPersist() === true,
    }
    let resolvePromise
    const promise = new Promise(resolve => { resolvePromise = resolve })
    let done = false
    const onAbort = () => {
      finish({ decision: 'cancelled', source: 'aborted', reason: '请求已取消' })
    }
    const finish = (outcome) => {
      if (done) return false
      done = true
      this.pending.delete(requestId)
      callCtx.req?.signal?.removeEventListener('abort', onAbort)
      resolvePromise(outcome)
      return true
    }
    const entry = {
      id: requestId, sessionId: callCtx.sid, createdAt, item, op, state, callCtx, script,
      offeredScope, finish,
    }
    this.pending.set(requestId, entry)
    callCtx.req?.signal?.addEventListener('abort', onAbort, { once: true })
    if (this.disposed) finish({ decision: 'cancelled', source: 'disposed', reason: '插件已卸载' })
    return promise
  }

  pendingForSession(sessionId) {
    const sid = String(sessionId ?? '')
    return [...this.pending.values()]
      .filter(entry => entry.sessionId === sid)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(entry => entry.item)
  }

  sessionRulesFor(sessionId) {
    return this.sessionRules.get(String(sessionId)) ?? []
  }

  listSession(sessionId) {
    return this.sessionRulesFor(String(sessionId)).map(entry => ({
      id: entry.id,
      createdAt: entry.createdAt,
      program: entry.program,
      params: entry.params,
      ...(entry.scriptMode ? { scriptMode: entry.scriptMode } : {}),
      ...(entry.scope ? { scope: entry.scope } : {}),
      description: entry.label || describeRule(entry),
      key: ruleKey(entry),
      useCount: Number.isFinite(entry.useCount) && entry.useCount >= 0 ? Math.floor(entry.useCount) : 0,
    }))
  }

  removeSessionEntry(sessionId, id) {
    const sid = String(sessionId ?? '')
    const list = this.sessionRules.get(sid)
    if (!list) return false
    const index = list.findIndex(entry => entry.id === String(id))
    if (index < 0) return false
    const snapshot = [...list]
    list.splice(index, 1)
    if (list.length === 0) this.sessionRules.delete(sid)
    else this.sessionRules.set(sid, list)
    try {
      this.persistSessionStore()
    } catch (err) {
      this.sessionRules.set(sid, snapshot)
      throw error(`无法保存会话允许列表：${String(err?.message ?? err)}`, 'persist-failed')
    }
    return true
  }

  addSessionEntry(sid, entry) {
    const key = ruleKey(entry)
    const list = this.sessionRules.get(sid) ?? []
    const existing = list.find(item => ruleKey(item) === key)
    if (existing) return existing
    const created = {
      id: `as-${this.deps.id()}`,
      createdAt: this.deps.now(),
      ...entry,
      label: entry.label || describeRule(entry),
      useCount: 0,
    }
    const nextList = [...list, created]
    this.sessionRules.set(sid, nextList)
    try {
      this.persistSessionStore()
    } catch (err) {
      if (list.length === 0) this.sessionRules.delete(sid)
      else this.sessionRules.set(sid, list)
      throw error(`无法保存会话允许列表：${String(err?.message ?? err)}`, 'persist-failed')
    }
    return created
  }

  /**
   * Resolve one pending manual request from the UI.
   * Persistence failures leave the request pending and reject this call.
   */
  async resolvePending(sessionId, requestId, rawAction, extras = {}) {
    const sid = String(sessionId ?? '')
    const action = ACTION_ALIASES[String(rawAction ?? '').toLowerCase()]
    if (!action) throw error('无效的审批动作')
    const entry = this.pending.get(String(requestId ?? ''))
    if (!entry) throw error('该审批请求已结束或不存在', 'not-found')
    if (entry.sessionId !== sid) throw error('审批请求不属于当前会话', 'forbidden')
    if (action === 'reject') {
      entry.finish({ decision: 'deny', source: 'manual', reason: '用户拒绝' })
      return { ok: true, action, requestId: entry.id }
    }
    const wantsScope = extras?.expandScope === true || extras?.scope === true
    const isProgramGrant = action === 'session-program' || action === 'permanent-program'
    let cleanEntry
    let scriptMode
    let resultScope
    let label
    if (isProgramGrant) {
      const program = String(entry.op?.program ?? '').trim()
      if (program === '') throw error('当前操作缺少程序名，无法按程序允许')
      const candidate = { program, params: '*' }
      // A script program can only cover all its operations when its
      // subcommands are allowed too; scriptMode=full expresses that while
      // params:'*' covers arbitrary arguments. Blacklist/access denies remain.
      if (entry.op?.category === 'script' && SCRIPT_PROGRAM_NAMES.has(program.toLowerCase())) {
        candidate.scriptMode = 'full'
      }
      const validated = validateRule('whitelist', candidate)
      if (!validated.ok) throw error(validated.error)
      cleanEntry = validated.entry
      scriptMode = cleanEntry.scriptMode
      label = describeRule(cleanEntry)
    } else if (wantsScope) {
      if (!entry.offeredScope || entry.script) throw error('当前操作不提供此范围扩展')
      const offered = entry.offeredScope
      const scope = offered.type === 'file-dir'
        ? { type: 'file-dir', path: offered.path, kind: offered.kind }
        : offered.type === 'network-domain' ? { type: 'network-domain', domain: offered.domain }
          : { type: 'plugin-all', pluginId: offered.pluginId }
      cleanEntry = scopeEntryFor(entry.op, scope)
      resultScope = scope
      label = describeScope(scope)
    } else if (entry.op.category === 'script') {
      scriptMode = extras?.scriptMode === 'full' ? 'full' : 'normal'
      cleanEntry = exactEntryFor(entry.op, { scriptMode, paramsFromArgs })
      label = `${describeRule({ ...cleanEntry, scriptMode })}` + (scriptMode === 'full' ? '（全量允许）' : '（普通允许）')
    } else {
      cleanEntry = exactEntryFor(entry.op, { paramsFromArgs })
      label = describeRule(cleanEntry)
    }
    if (action === 'once') {
      if (wantsScope) {
        const onceEntry = { ...cleanEntry, label }
        entry.state.onceScopes.push(onceEntry)
      }
      if (scriptMode === 'full') entry.state.fullScriptToken = true
      entry.finish({ decision: 'allow', source: 'manual-once', reason: '用户单次允许', scriptMode, scope: resultScope?.type })
      return { ok: true, action, requestId: entry.id, scope: resultScope?.type, scriptMode }
    }
    if (action === 'session' || action === 'session-program') {
      const added = this.addSessionEntry(sid, { ...cleanEntry, label })
      entry.state.sessionWhitelist.push(added)
      entry.finish({
        decision: 'allow', source: isProgramGrant ? 'manual-session-program' : 'manual-session',
        reason: isProgramGrant ? '用户本会话允许该程序' : '用户本会话允许',
        scriptMode, scope: resultScope?.type,
      })
      return {
        ok: true, action, requestId: entry.id, scope: resultScope?.type, scriptMode,
        wholeProgram: isProgramGrant, program: cleanEntry.program,
      }
    }
    // permanent: persist first; only finish the pending request after the write succeeds
    const current = this.currentConfig()
    const key = ruleKey(cleanEntry)
    const next = dedupeRules([...current.whitelist, cleanEntry])
    if (!next.some(item => ruleKey(item) === key)) next.push(cleanEntry)
    await this.persist({ whitelist: next })
    entry.state.whitelist = dedupeRules([...entry.state.whitelist, cleanEntry])
    entry.finish({
      decision: 'allow', source: isProgramGrant ? 'manual-permanent-program' : 'manual-permanent',
      reason: isProgramGrant ? '用户永久允许该程序' : '用户永久允许',
      scriptMode, scope: resultScope?.type,
    })
    return {
      ok: true, action, requestId: entry.id, scope: resultScope?.type, scriptMode,
      wholeProgram: isProgramGrant, program: cleanEntry.program,
    }
  }

  dispose() {
    this.disposed = true
    for (const entry of [...this.pending.values()]) {
      entry.finish({ decision: 'cancelled', source: 'disposed', reason: '插件已卸载' })
    }
    this.pending.clear()
    this.contexts.clear()
  }
}

export { ACTION_ALIASES, describeScope }
