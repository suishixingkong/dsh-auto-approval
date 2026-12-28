import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('client bundle registers dictionaries, styles and all four slots', async () => {
  let loaded
  globalThis.window = {
    __ModuleLoader__: {
      load(spec) { loaded = spec },
    },
  }
  await import('../src/client.js')
  assert.equal(loaded.id, 'dsh-auto-approval')
  const fakeReact = {
    createElement(type, props, ...children) { return { type, props, children } },
    useState() { return [undefined, () => {}] },
    useEffect() {},
    useRef() { return { current: null } },
    useMemo(fn) { return fn() },
  }
  const moduleExports = loaded.factory((id) => {
    if (id === 'react') return fakeReact
    throw new Error('unexpected module ' + id)
  })
  assert.equal(typeof moduleExports.apply, 'function')
  assert.deepEqual(moduleExports.inject, ['slots', 'locale'])

  const registered = []
  const dicts = []
  const styleNodes = []
  const context = {
    effect(fn) { return fn() },
    locale: {
      register(ns, locale, dict) { dicts.push({ ns, locale, dict }); return () => {} },
      bind() { return (key) => key },
    },
    slots: {
      inject(name, cb) { assert.equal(typeof name, 'string'); cb() },
      register(options, component) { registered.push({ options, component }); return () => {} },
    },
  }
  const fakeDocument = {
    createElement(tag) { return { tag, attrs: {}, setAttribute(k, v) { this.attrs[k] = v }, remove() { this.removed = true } } },
    head: { appendChild(node) { styleNodes.push(node) } },
  }
  const previousDocument = globalThis.document
  globalThis.document = fakeDocument
  try {
    moduleExports.apply(context)
  } finally {
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }

  assert.equal(dicts.length, 2)
  assert.deepEqual(dicts.map(d => d.locale).sort(), ['en', 'zh'])
  const zh = dicts.find(d => d.locale === 'zh').dict
  const en = dicts.find(d => d.locale === 'en').dict
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  for (const key of ['approval.allowOnce', 'approval.allowSession', 'approval.allowPermanent', 'approval.reject', 'approval.script.normal', 'approval.script.full', 'session.title', 'session.expand', 'session.collapse', 'session.expandList', 'session.collapseList', 'config.whitelist.title', 'config.blacklist.title', 'config.wildcardHint', 'config.wildcardExample', 'config.collapseList', 'config.expandList', 'config.unsaved']) {
    assert.equal(typeof zh[key], 'string')
    assert.equal(typeof en[key], 'string')
  }
  assert.equal(zh['session.expandList'], '展开列表')
  assert.equal(zh['session.collapseList'], '折叠列表')
  assert.equal(en['session.expandList'], 'Expand list')
  assert.equal(en['session.collapseList'], 'Collapse list')
  assert.match(zh['level.medium.desc'], /网络访问/)
  assert.match(zh['level.medium.desc'], /插件工具/)
  assert.match(zh['level.medium.desc'], /常见工具/)
  assert.match(en['level.medium.desc'], /network access/)
  assert.match(en['level.medium.desc'], /plugin tools/)
  assert.match(en['level.medium.desc'], /common tools/)
  assert.equal(styleNodes.length, 1)
  assert.equal(styleNodes[0].tag, 'style')
  assert.match(styleNodes[0].textContent, /--dsw-alias-label-primary/)
  assert.match(styleNodes[0].textContent, /\.aa-approval-dock/)
  assert.match(styleNodes[0].textContent, /\.aa-entry-toggle/)
  assert.match(styleNodes[0].textContent, /\.aa-item-desc-expanded/)
  assert.match(styleNodes[0].textContent, /\.aa-panel-toggle/)
  const slots = registered.map(r => r.options)
  assert.deepEqual(slots.map(s => s.name).sort(), [
    'conversation.input.dock', 'conversation.session.panel.section', 'plugins.bundle.config', 'settings.section',
  ])
  assert.equal(slots.find(s => s.name === 'conversation.input.dock').id, 'auto-approval')
  const sessionSection = slots.find(s => s.name === 'conversation.session.panel.section')
  assert.equal(sessionSection.id, 'auto-approval-session')
  // Built-in background-jobs activity has order 300; keep the allowlist after it.
  assert.equal(sessionSection.order, 400)
  assert.equal(slots.find(s => s.name === 'plugins.bundle.config').key, 'dsh-auto-approval')
  assert.equal(slots.find(s => s.name === 'settings.section').id, 'auto-approval')
  for (const entry of registered) {
    assert.equal(typeof entry.component, 'function')
    assert.equal(entry.options.locale, 'dsh-auto-approval')
  }
  const clientSource = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
  assert.match(clientSource, /const \[listExpanded, setListExpanded\] = useState\(false\)/)
  assert.match(clientSource, /'data-session-list-toggle': 'true'/)
  assert.match(clientSource, /'data-session-allow-list': 'true'/)
  assert.match(clientSource, /hidden: !listExpanded/)
  assert.match(clientSource, /setListExpanded\(expanded => !expanded\)/)
  assert.match(clientSource, /order: SESSION_PANEL_ORDER/)

  // Long session allowlist entries collapse to a compact preview by default.
  assert.equal(typeof moduleExports.getSessionEntryView, 'function')
  const shortText = 'write ［C:\\work\\a.txt］'
  assert.deepEqual(moduleExports.getSessionEntryView(shortText, false), { long: false, text: shortText, truncated: false })
  const longCommand = 'pwsh ［-Command；Get-ChildItem -Recurse | ForEach-Object { if ($_.Length -gt 1024) { Remove-Item -Recurse -Force $_.FullName } }］'
  assert.ok(longCommand.length > 64)
  const collapsed = moduleExports.getSessionEntryView(longCommand, false)
  assert.equal(collapsed.long, true)
  assert.equal(collapsed.truncated, true)
  assert.equal(collapsed.text.endsWith('…'), true)
  assert.ok(collapsed.text.length <= 65)
  assert.notEqual(collapsed.text, longCommand)
  const expanded = moduleExports.getSessionEntryView(longCommand, true)
  assert.deepEqual(expanded, { long: true, text: longCommand, truncated: false })
  assert.equal(moduleExports.getSessionEntryView('a\n'.repeat(40), false).long, true)
  assert.equal(moduleExports.getSessionEntryView('a\nb', false).long, false)

  // The session panel shows the newest grant first without mutating host order.
  assert.equal(typeof moduleExports.getNewestSessionEntries, 'function')
  const hostOrderedEntries = [
    { id: 'grant-oldest', program: 'read' },
    { id: 'grant-middle', program: 'write' },
    { id: 'grant-newest', program: 'pwsh' },
  ]
  const hostOrderSnapshot = hostOrderedEntries.map(entry => entry.id)
  const displayedEntries = moduleExports.getNewestSessionEntries(hostOrderedEntries)
  assert.deepEqual(displayedEntries.map(entry => entry.id), ['grant-newest', 'grant-middle', 'grant-oldest'])
  assert.deepEqual(hostOrderedEntries.map(entry => entry.id), hostOrderSnapshot)
  assert.notEqual(displayedEntries, hostOrderedEntries)
  assert.deepEqual(moduleExports.getNewestSessionEntries([]), [])
  assert.deepEqual(moduleExports.getNewestSessionEntries(undefined), [])

  // Whitelist/blacklist rule descriptions use the same collapse rules as session entries:
  // long rule text is truncated by default and expands back to the complete string on demand.
  assert.equal(typeof moduleExports.getRuleEntryView, 'function')
  const longRule = 'node ［install；--registry；https://registry.example.com/very/long/path/ | --verbose | --filter=**/*.js | --timeout=120000］'
  assert.ok(longRule.length > 64)
  const ruleCollapsed = moduleExports.getRuleEntryView(longRule, false)
  assert.equal(ruleCollapsed.long, true)
  assert.equal(ruleCollapsed.truncated, true)
  assert.equal(ruleCollapsed.text.endsWith('…'), true)
  assert.ok(ruleCollapsed.text.length <= 65)
  assert.notEqual(ruleCollapsed.text, longRule)
  assert.deepEqual(moduleExports.getRuleEntryView(longRule, true), { long: true, text: longRule, truncated: false })
  const shortRule = 'node ［*］ · * 匹配任意多个参数'
  assert.deepEqual(moduleExports.getRuleEntryView(shortRule, false), { long: false, text: shortRule, truncated: false })
  assert.equal(moduleExports.getRuleEntryView('x'.repeat(65), false).long, true)
  assert.equal(moduleExports.getRuleEntryView('x'.repeat(64), false).long, false)

  // Multi-argument wildcard token survives the client-side params splitter unfiltered.
  assert.equal(typeof moduleExports.splitParamInput, 'function')
  assert.deepEqual(moduleExports.splitParamInput('install；*'), ['install', '*'])
  assert.deepEqual(moduleExports.splitParamInput('*'), ['*'])
  assert.deepEqual(moduleExports.splitParamInput('install;*;--flag'), ['install', '*', '--flag'])
})
