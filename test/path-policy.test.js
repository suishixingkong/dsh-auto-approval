import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { buildToolOperation } from '../src/operations.js'
import { allScriptCommandsAutoAllowed, autoAllowed, evaluateAtomic } from '../src/engine.js'
import { privacyPathReason, systemPathReason, isDshProgramPath } from '../src/paths.js'

const WIN = process.platform === 'win32'
const HOME = os.homedir()
const DSH_HOME = path.join(HOME, '.dsh')
const WS = path.join(DSH_HOME, 'profiles', 'desktop', 'custom')
const DSH_PROGRAM_DIR = WIN ? 'D:\\Program Files\\DeepSeek Harness' : '/opt/DeepSeek Harness'
const DSH_PACKAGE = path.join(DSH_PROGRAM_DIR, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json')

function makeState(overrides = {}) {
  return {
    workspace: WS, level: 'medium', whitelist: [], blacklist: [], accessRules: [],
    sessionWhitelist: [], onceScopes: [], fullAccess: false, ...overrides,
  }
}
function op(name, args) {
  return buildToolOperation(name, args, { cwd: WS, workspace: WS })
}
test('paths: ~/.dsh is ordinary data except sessions, cordis.patch.yml and .credentials.yaml', () => {
  const ordinary = [
    DSH_HOME,
    path.join(DSH_HOME, 'profiles', 'desktop', 'settings.json'),
    path.join(DSH_HOME, 'storages', 'desktop', 'cache.bin'),
    path.join(DSH_HOME, 'sessions-old', 'keep.json'),
  ]
  for (const target of ordinary) {
    assert.equal(privacyPathReason(target, WS), undefined, target)
  }
  const protectedPaths = [
    [path.join(DSH_HOME, 'sessions'), /sessions/],
    [path.join(DSH_HOME, 'sessions', 'session.jsonl'), /sessions/],
    [path.join(DSH_HOME, 'profiles', 'desktop', 'cordis.patch.yml'), /隐私.*cordis\.patch\.yml/],
    [path.join(DSH_HOME, 'profiles', 'desktop', 'custom', 'plugin', 'cordis.patch.yml'), /cordis\.patch\.yml/],
    [path.join(DSH_HOME, '.credentials.yaml'), /隐私.*\.credentials\.yaml/],
    [path.join(DSH_HOME, 'profiles', 'desktop', '.credentials.yaml'), /\.credentials\.yaml/],
  ]
  for (const [target, pattern] of protectedPaths) {
    const reason = privacyPathReason(target, WS)
    assert.equal(typeof reason, 'string', `${target} must remain private`)
    assert.match(reason, pattern)
  }
  assert.equal(privacyPathReason(path.join(DSH_HOME, 'sessions-old.json'), WS), undefined)
  assert.equal(privacyPathReason(path.join(DSH_HOME, 'cordis.patch.yml.bak'), WS), undefined)
})

test('auto levels: medium/high allow ordinary .dsh access but keep protected exceptions manual', () => {
  const ordinaryFile = path.join(DSH_HOME, 'storages', 'desktop', 'cache.json')
  for (const level of ['medium', 'high']) {
    const state = makeState({ level })
    assert.equal(autoAllowed(op('read', { file_path: ordinaryFile }), state).allowed, true, level)
    assert.equal(autoAllowed(op('write', { file_path: path.join(DSH_HOME, 'scratch', 'new.txt'), content: 'x' }), state).allowed, true, level)
    assert.equal(autoAllowed(op('delete_file', { file_path: path.join(DSH_HOME, 'scratch', 'old.txt') }), state).allowed, true, level)
    const listScript = op('pwsh', { command: `Get-ChildItem '${path.join(DSH_HOME, 'profiles')}' -Force` })
    const listVerdict = allScriptCommandsAutoAllowed(listScript, state)
    assert.equal(listVerdict.allowed, true, `${level}: ${listVerdict.reason}`)
    for (const protectedFile of [
      path.join(DSH_HOME, 'sessions', 'session.jsonl'),
      path.join(DSH_HOME, 'profiles', 'desktop', 'cordis.patch.yml'),
      path.join(DSH_HOME, 'profiles', 'desktop', '.credentials.yaml'),
    ]) {
      const r = autoAllowed(op('read', { file_path: protectedFile }), state)
      assert.equal(r.allowed, false, `${level} must keep ${protectedFile} manual`)
      assert.match(r.reason, /隐私/)
    }
    const sessionsScript = op('pwsh', { command: `Get-ChildItem '${path.join(DSH_HOME, 'sessions')}' -Force` })
    const sessionsVerdict = allScriptCommandsAutoAllowed(sessionsScript, state)
    assert.equal(sessionsVerdict.allowed, false)
    assert.match(sessionsVerdict.reason, /sessions/)
  }
  // Low stays workspace-bounded; the relaxation is specifically for medium/high.
  assert.equal(autoAllowed(op('read', { file_path: ordinaryFile }), makeState({ level: 'low' })).allowed, false)
})

test('paths: DeepSeek Harness program folder is not a system location; read only is auto-approved', () => {
  assert.equal(isDshProgramPath(DSH_PROGRAM_DIR), true)
  assert.equal(isDshProgramPath(DSH_PACKAGE), true)
  assert.equal(isDshProgramPath(path.join(DSH_PROGRAM_DIR, 'DeepSeek Harness.exe')), true)
  const sibling = WIN ? 'D:\\Program Files\\Other App\\tool.exe' : '/opt/OtherApp/tool'
  assert.equal(isDshProgramPath(sibling), false)
  assert.equal(systemPathReason(DSH_PACKAGE), undefined)
  assert.equal(privacyPathReason(DSH_PACKAGE, WS), undefined)
  assert.notEqual(systemPathReason(sibling), undefined)

  for (const level of ['medium', 'high']) {
    const state = makeState({ level })
    const read = op('read', { file_path: DSH_PACKAGE })
    assert.equal(autoAllowed(read, state).allowed, true, level)
    assert.equal(evaluateAtomic(read, state).decision, 'allow', level)
    const readScript = op('pwsh', { command: `Get-Content '${DSH_PACKAGE}' -TotalCount 40` })
    const readVerdict = allScriptCommandsAutoAllowed(readScript, state)
    assert.equal(readVerdict.allowed, true, `${level}: ${readVerdict.reason}`)

    for (const writeOp of [
      op('write', { file_path: path.join(DSH_PROGRAM_DIR, 'resources', 'injected.txt'), content: 'x' }),
      op('edit', { file_path: DSH_PACKAGE, old_string: 'a', new_string: 'b' }),
      op('delete_file', { file_path: DSH_PACKAGE }),
      op('apply_patch', { input: `*** Begin Patch\n*** Add File: ${path.join(DSH_PROGRAM_DIR, 'resources', 'added.txt')}\n+x\n*** End Patch` }),
    ]) {
      const verdict = autoAllowed(writeOp, state)
      assert.equal(verdict.allowed, false, `${level} must keep ${writeOp.program} manual`)
      assert.match(verdict.reason, /DeepSeek Harness 程序目录/)
    }
    for (const command of [
      `Set-Content '${DSH_PACKAGE}' 'x'`,
      `Remove-Item '${DSH_PACKAGE}' -Force`,
      `New-Item -ItemType File -Path '${path.join(DSH_PROGRAM_DIR, 'resources', 'new.txt')}' -Force`,
    ]) {
      const verdict = allScriptCommandsAutoAllowed(op('pwsh', { command }), state)
      assert.equal(verdict.allowed, false, `${level} must hold script mutation manual: ${command}`)
      assert.match(verdict.reason, /DeepSeek Harness 程序目录/)
    }
  }
  assert.equal(autoAllowed(op('read', { file_path: DSH_PACKAGE }), makeState({ level: 'low' })).allowed, false)
})

