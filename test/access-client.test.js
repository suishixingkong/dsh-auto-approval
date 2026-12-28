import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('client access editor: dictionaries, multi-select checkboxes and registration', async () => {
  let loaded
  globalThis.window = {
    __ModuleLoader__: {
      load(spec) { loaded = spec },
    },
  }
  await import('../src/client.js')
  const fakeReact = {
    createElement(type, props, ...children) { return { type, props, children } },
    useState() { return [undefined, () => {}] },
    useEffect() {},
    useRef() { return { current: null } },
    useMemo(fn) { return fn() },
  }
  const dicts = []
  const context = {
    effect(fn) { return fn() },
    locale: {
      register(ns, locale, dict) { dicts.push({ ns, locale, dict }); return () => {} },
      bind() { return (key) => key },
    },
    slots: {
      inject(name, cb) { assert.equal(typeof name, 'string'); cb() },
      register(options, component) { return () => {} },
    },
  }
  const previousDocument = globalThis.document
  globalThis.document = {
    createElement(tag) { return { tag, attrs: {}, setAttribute(k, v) { this.attrs[k] = v }, remove() {} } },
    head: { appendChild() {} },
  }
  try {
    loaded.factory((id) => {
      if (id === 'react') return fakeReact
      throw new Error('unexpected module ' + id)
    }).apply(context)
  } finally {
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
  const zh = dicts.find(d => d.locale === 'zh').dict
  const en = dicts.find(d => d.locale === 'en').dict
  for (const key of ['config.access.title', 'config.access.desc', 'config.access.hint', 'config.access.permission', 'config.access.target.file', 'config.access.target.folder', 'config.access.read', 'config.access.modify', 'config.access.create', 'config.access.delete', 'config.access.allow', 'config.access.deny', 'config.access.noPermission', 'config.summaryAccess']) {
    assert.equal(typeof zh[key], 'string')
    assert.equal(typeof en[key], 'string')
  }
  assert.equal(zh['config.access.title'], '文件 / 文件夹访问权限')
  const clientSource = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
  assert.match(clientSource, /function AccessRuleEditor\(/)
  assert.match(clientSource, /postJson\('\/access', \{ action: 'add'/)
  assert.match(clientSource, /postJson\('\/access', \{ action: 'remove'/)
  assert.match(clientSource, /h\(AccessRuleEditor, \{ entries: config\.accessRules/)
  assert.match(clientSource, /type: 'checkbox', value, checked: permissions\.includes\(value\)/)
  assert.match(clientSource, /'data-access-field': 'permissions'/)
  assert.match(clientSource, /rule: \{ path: cleanPath, target, permissions, effect \}/)
})
