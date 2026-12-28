import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('client level descriptions: medium and high keep original wording', async () => {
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
  assert.equal(zh['level.medium.desc'], '在低级基础上，自动允许工作空间外普通文件、非高危网络访问、插件工具和常见工具（含脚本内对应的非高危命令）；仍排除系统目录/文件、个人隐私文件和高危操作。')
  assert.equal(zh['level.high.desc'], '除删除所有文件、修改系统文件/程序、读写个人隐私文件等高危操作外自动允许。')
  assert.equal(en['level.medium.desc'], 'Low plus ordinary files outside the workspace, non-high-risk network access, plugin tools and common tools (including non-high-risk commands inside scripts); system locations, private files and high-risk actions remain excluded.')
  assert.equal(en['level.high.desc'], 'Allow almost everything except high-risk actions: wiping all files, modifying system files/programs, or accessing private files.')
  assert.doesNotMatch(readFileSync(new URL('../src/client.js', import.meta.url), 'utf8'), /\.dsh|DeepSeek Harness 程序目录/)
})
