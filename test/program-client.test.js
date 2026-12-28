import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('client program grants: dictionaries and approval buttons', async () => {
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
  assert.equal(zh['approval.allowSessionProgram'], '本会话允许该程序')
  assert.equal(zh['approval.allowPermanentProgram'], '永久允许该程序')
  for (const key of ['approval.allowSessionProgram', 'approval.allowPermanentProgram', 'approval.programHint']) {
    assert.equal(typeof en[key], 'string')
  }
  assert.equal(typeof zh['approval.programHint'], 'string')
  const clientSource = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
  assert.match(clientSource, /submit\('allow-session-program'\)/)
  assert.match(clientSource, /submit\('allow-permanent-program'\)/)
})
