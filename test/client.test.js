import test from 'node:test'
import assert from 'node:assert/strict'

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
  for (const key of ['approval.allowOnce', 'approval.allowSession', 'approval.allowPermanent', 'approval.reject', 'approval.script.normal', 'approval.script.full', 'session.title', 'config.whitelist.title', 'config.blacklist.title']) {
    assert.equal(typeof zh[key], 'string')
    assert.equal(typeof en[key], 'string')
  }
  assert.equal(styleNodes.length, 1)
  assert.equal(styleNodes[0].tag, 'style')
  assert.match(styleNodes[0].textContent, /--dsw-alias-label-primary/)
  assert.match(styleNodes[0].textContent, /\.aa-approval-dock/)
  const slots = registered.map(r => r.options)
  assert.deepEqual(slots.map(s => s.name).sort(), [
    'conversation.input.dock', 'conversation.session.panel.section', 'plugins.bundle.config', 'settings.section',
  ])
  assert.equal(slots.find(s => s.name === 'conversation.input.dock').id, 'auto-approval')
  assert.equal(slots.find(s => s.name === 'conversation.session.panel.section').id, 'auto-approval-session')
  assert.equal(slots.find(s => s.name === 'plugins.bundle.config').key, 'dsh-auto-approval')
  assert.equal(slots.find(s => s.name === 'settings.section').id, 'auto-approval')
  for (const entry of registered) {
    assert.equal(typeof entry.component, 'function')
    assert.equal(entry.options.locale, 'dsh-auto-approval')
  }
})
