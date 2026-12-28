/**
 * Conservative shell-script command extraction.
 *
 * The harness sees a script as one tool call.  Before a script is auto-approved
 * (or while it runs under an ordinary allow), we split it into commands so each
 * command can pass through the same blacklist / whitelist / auto-level / LLM
 * gate.  The parser does not execute anything; it only extracts command names,
 * argument tokens, redirects and path-like targets.
 */
import path from 'node:path'
import { deletionRootReason, getHomeDir, isDshProgramPath, privacyPathReason, resolveUserPath, scopeDirectoryFor, systemPathReason } from './paths.js'

export const SHELL_PROGRAMS = new Set(['pwsh', 'powershell', 'bash', 'sh', 'zsh', 'cmd', 'shell'])

const READ_COMMANDS = new Set([
  'get-content', 'gc', 'cat', 'type', 'head', 'tail', 'less', 'more', 'bat',
  'get-childitem', 'gci', 'ls', 'dir', 'tree', 'find', 'fd',
  'select-string', 'sls', 'grep', 'rg', 'ag', 'ack', 'findstr',
  'get-item', 'gi', 'test-path', 'resolve-path', 'realpath', 'readlink', 'stat', 'get-filehash',
  'wc', 'sort', 'uniq', 'cut', 'tr', 'diff', 'cmp', 'comm', 'du', 'df',
  'get-acl', 'get-itemproperty', 'gp', 'get-itempropertyvalue', 'get-fileversion', 'jq', 'awk', 'sed',
])
const WRITE_COMMANDS = new Set([
  'set-content', 'sc', 'add-content', 'ac', 'clear-content', 'clc', 'out-file',
  'new-item', 'ni', 'mkdir', 'md', 'touch', 'tee', 'truncate', 'ln', 'mklink',
  'copy-item', 'cpi', 'cp', 'copy', 'xcopy', 'robocopy',
  'move-item', 'mi', 'mv', 'move', 'rename-item', 'rni', 'rename', 'ren',
  'expand-archive', 'compress-archive', 'tar', 'unzip', 'zip', 'patch',
  'chmod', 'chown', 'attrib', 'set-itemproperty', 'sp', 'new-itemproperty', 'set-acl',
  'ln', 'install', 'make', 'dd',
])
const DELETE_COMMANDS = new Set([
  'remove-item', 'ri', 'rm', 'del', 'erase', 'rmdir', 'rd', 'unlink', 'shred',
  'clear-recyclebin', 'remove-itemproperty', 'rpp', 'rp',
])
const NETWORK_COMMANDS = new Set([
  'curl', 'wget', 'invoke-webrequest', 'iwr', 'invoke-restmethod', 'irm',
  'start-bitstransfer', 'bitsadmin', 'aria2c', 'ssh', 'scp', 'sftp', 'ftp', 'telnet', 'nc', 'ncat', 'netcat',
  'ping', 'ping.exe', 'nslookup', 'resolve-dnsname', 'dig', 'host', 'tracert', 'traceroute',
])
const SAFE_INFO_COMMANDS = new Set([
  'pwd', 'echo', 'write-output', 'write-host', 'printf', 'get-location', 'gl', 'whoami', 'hostname',
  'get-date', 'date', 'get-process', 'ps', 'tasklist', 'get-service', 'get-command', 'where', 'which',
  'systeminfo', 'ipconfig', 'netstat', 'ss', 'uname', 'id', 'groups', 'env', 'printenv', 'set', 'ver',
  'who', 'whoami.exe', 'get-host', 'get-history', 'man', 'help', 'sleep', 'start-sleep',
])
const CD_COMMANDS = new Set(['cd', 'set-location', 'sl', 'chdir', 'pushd'])
const GIT_NETWORK_SUBCOMMANDS = new Set(['push', 'pull', 'fetch', 'clone', 'ls-remote', 'submodule'])
const PACKAGE_NETWORK = /^(npm|pnpm|yarn|bun|pip|pip3|uv|poetry|conda|winget|choco|scoop)$/i
const PACKAGE_NETWORK_SUBCOMMANDS = new Set(['install', 'add', 'i', 'ci', 'publish', 'unpublish', 'update', 'upgrade', 'login', 'logout', 'sync', 'lock', 'download', 'fetch'])
const SHELL_WRAPPERS = new Set(['pwsh', 'powershell', 'bash', 'sh', 'zsh', 'cmd'])
const VALUE_FLAGS = new Set([
  '-path', '-literalpath', '-filepath', '-destination', '--path', '-encoding', '-value', '-delimiter',
  '-totalcount', '-head', '-tail', '-first', '-last', '-readcount', '-filter', '-include', '-exclude',
  '-name', '-itemtype', '-type', '-recurse', '-depth', '-stream', '-algorithm', '-credential',
])
const SKIP_VALUE_FLAGS = new Set([
  '-totalcount', '-head', '-tail', '-first', '-last', '-readcount', '-encoding', '-value', '-delimiter',
  '-include', '-exclude', '-filter', '-credential', '-depth', '-stream', '-algorithm', '-erroraction',
  '-warningaction', '-outvariable', '-maxcount', '-context', '-after', '-before', '-pattern',
])
const UPDATE_FLAGS = new Set(['-recurse', '-force', '-r', '-rf', '-fr', '--recursive', '--force', '-f', '/s', '/f', '/q'])

export function shellForTool(toolName) {
  const name = String(toolName ?? '').toLowerCase()
  if (name === 'pwsh' || name === 'powershell') return 'pwsh'
  if (name === 'bash' || name === 'sh' || name === 'zsh' || name === 'shell') return 'posix'
  if (name === 'cmd') return 'cmd'
  if (name === 'terminal_send' || name === 'terminal') return 'posix'
  return undefined
}

function flushSegment(list, buf) {
  const text = buf.trim()
  if (text !== '') list.push(text)
}

function consumeBalanced(src, start, open = '(', close = ')') {
  let depth = 0
  let quote = null
  for (let i = start; i < src.length; i += 1) {
    const ch = src[i]
    if (quote !== null) {
      if (ch === '\\' && quote === '"') { i += 1; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"') { quote = ch; continue }
    if (ch === open) depth += 1
    else if (ch === close) {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/** Split a script into top-level statement strings. */
export function splitSegments(src, shell) {
  const segments = []
  let buf = ''
  let quote = null
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]
    const next = src[i + 1]
    if (quote !== null) {
      buf += ch
      if (shell === 'pwsh' && quote === "'" && ch === "'" && next === "'") {
        buf += next
        i += 1
        continue
      }
      if (shell === 'pwsh' && quote === '"' && ch === '`' && next !== undefined) {
        buf += next
        i += 1
        continue
      }
      if (quote === '"' && shell === 'posix' && ch === '\\' && next !== undefined) {
        buf += next
        i += 1
        continue
      }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      buf += ch
      continue
    }
    if (shell === 'posix' && ch === '\\' && next !== undefined) {
      buf += ch + next
      i += 1
      continue
    }
    if (shell === 'pwsh' && ch === '`' && next !== undefined) {
      buf += ch + next
      i += 1
      continue
    }
    if (ch === '$' && next === '(') {
      const end = consumeBalanced(src, i + 1)
      if (end > i) {
        buf += src.slice(i, end + 1)
        i = end
        continue
      }
    }
    if (ch === '#' && (i === 0 || /\s/.test(src[i - 1])) && (shell === 'posix' || shell === 'pwsh')) {
      while (i + 1 < src.length && src[i + 1] !== '\n') i += 1
      continue
    }
    if (ch === '\n' || ch === '\r' || ch === ';') {
      flushSegment(segments, buf)
      buf = ''
      if (ch === '\r' && next === '\n') i += 1
      continue
    }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      flushSegment(segments, buf)
      buf = ''
      i += 1
      continue
    }
    if (ch === '|') {
      flushSegment(segments, buf)
      buf = ''
      if (next === '&') i += 1
      continue
    }
    if (ch === '&') {
      if (buf.trim() === '' && (shell === 'pwsh' || shell === 'cmd')) {
        buf += ch
        continue
      }
      if (i > 0 && (src[i - 1] === '>' || src[i - 1] === '<')) {
        buf += ch
        continue
      }
      flushSegment(segments, buf)
      buf = ''
      continue
    }
    buf += ch
  }
  flushSegment(segments, buf)
  return segments
}

/** Tokenize one statement, removing quotes and separating redirections. */
export function tokenizeSegment(segment, shell) {
  const words = []
  const redirects = []
  let token = ''
  let tokenStarted = false
  let quote = null
  let pendingRedirect = null

  const pushWord = () => {
    if (!tokenStarted) return
    const value = token
    token = ''
    tokenStarted = false
    if (pendingRedirect !== null) {
      redirects.push({ ...pendingRedirect, target: value })
      pendingRedirect = null
    } else {
      words.push(value)
    }
  }

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]
    const next = segment[i + 1]
    if (quote !== null) {
      if (shell === 'pwsh' && quote === "'" && ch === "'" && next === "'") {
        token += "'"
        tokenStarted = true
        i += 1
        continue
      }
      if (shell === 'pwsh' && quote === '"' && ch === '`' && next !== undefined) {
        token += next
        tokenStarted = true
        i += 1
        continue
      }
      if (quote === '"' && shell === 'posix' && ch === '\\' && next !== undefined) {
        token += (next === '"' || next === '\\' || next === '$' || next === '`') ? next : ch + next
        tokenStarted = true
        i += 1
        continue
      }
      if (ch === quote) {
        quote = null
        continue
      }
      token += ch
      tokenStarted = true
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      tokenStarted = true
      continue
    }
    if (shell === 'posix' && ch === '\\' && next !== undefined) {
      token += next
      tokenStarted = true
      i += 1
      continue
    }
    if (shell === 'pwsh' && ch === '`' && next !== undefined) {
      token += next
      tokenStarted = true
      i += 1
      continue
    }
    if (ch === '$' && next === '(') {
      const end = consumeBalanced(segment, i + 1)
      if (end > i) {
        token += segment.slice(i, end + 1)
        tokenStarted = true
        i = end
        continue
      }
    }
    if (/\s/.test(ch)) {
      if (pendingRedirect !== null && !tokenStarted) {
        // A redirect operator followed by no target (for example `2>&1`): drop it.
        pendingRedirect = null
      } else {
        pushWord()
      }
      continue
    }
    // Redirection operators at the start of a token: >, >>, <, 2>, 2>>, *>, &>, 2>&1.
    if (!tokenStarted) {
      const rest = segment.slice(i)
      const dup = /^(?:[0-9*]|&)?>&[0-9-]+/.exec(rest)
      if (dup) {
        i += dup[0].length - 1
        continue
      }
      const m = /^((?:[0-9*]|&)?)(>>?|<<?|<>)(.*)$/s.exec(rest)
      if (m) {
        const op = m[2].startsWith('<') ? '<' : (m[2].length >= 2 && m[2].startsWith('>>') ? '>>' : '>')
        if (op === '<' && m[3] === '&') {
          // Here-string / fd duplication; skip the operator and let the next token be normal.
          i += m[1].length + m[2].length - 1
          continue
        }
        pendingRedirect = { op, fd: m[1] || '1' }
        i += m[1].length + m[2].length - 1
        if (m[3] !== '') {
          // The target is attached to the operator (e.g. `>out.txt`).
          token = m[3]
          tokenStarted = true
        }
        continue
      }
    }
    token += ch
    tokenStarted = true
  }
  pushWord()
  return { words, redirects }
}

function stripQuotesOutside(value) {
  return String(value ?? '').replace(/^['"]|['"]$/g, '')
}

function looksLikePath(value) {
  if (typeof value !== 'string' || value === '') return false
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return false
  if (/^[a-z]:[\\/]/i.test(value) || /^[\\/]{1,2}/.test(value) || /^~[\\/]?/.test(value)) return true
  if (/^\.{1,2}([\\/]|$)/.test(value)) return true
  if (/[\\/]/.test(value)) return true
  if (/^(?:[A-Za-z0-9_.-]+)$/.test(value) && /\.[A-Za-z0-9]{1,8}$/.test(value)) return true
  return false
}

function pathArgsFromWords(words, { cwd, skipFirstPositional = false, maxPositional = Infinity, valueFlags = VALUE_FLAGS, skipValueFlags = SKIP_VALUE_FLAGS } = {}) {
  const out = []
  let seenPositional = 0
  let stop = false
  for (let i = 0; i < words.length; i += 1) {
    const token = String(words[i])
    if (!stop && token === '--') { stop = true; continue }
    if (!stop && token.startsWith('-') && token.length > 1 && !/^-\d/.test(token)) {
      const eq = token.indexOf('=')
      if (eq > 0) {
        const flag = token.slice(0, eq).toLowerCase()
        const value = token.slice(eq + 1)
        if (valueFlags.has(flag) && value !== '') out.push(value)
        continue
      }
      const colon = token.indexOf(':')
      if (colon > 1 && /^-[A-Za-z]/.test(token)) {
        const flag = token.slice(0, colon).toLowerCase()
        const value = token.slice(colon + 1)
        if (valueFlags.has(flag) && value !== '') out.push(value)
        continue
      }
      const flag = token.toLowerCase()
      if (flag === '-path' || flag === '-literalpath' || flag === '-filepath' || flag === '--path' || flag === '-destination') {
        if (i + 1 < words.length) out.push(String(words[++i]))
        continue
      }
      if (skipValueFlags.has(flag) || valueFlags.has(flag)) {
        if (i + 1 < words.length) i += 1
        continue
      }
      continue
    }
    if (!stop && /^\/[A-Za-z?](?:\s|$)/.test(token) && token.length <= 3) continue
    const positional = seenPositional
    seenPositional += 1
    if (skipFirstPositional && positional === 0) continue
    if (positional >= maxPositional) continue
    out.push(token)
  }
  return out.map(item => resolveUserPath(stripQuotesOutside(item), cwd))
}

function urlsIn(args, raw) {
  const found = new Set()
  const re = /https?:\/\/[^\s"'<>`]+/gi
  for (const source of [...args, raw]) {
    if (typeof source !== 'string') continue
    for (const match of source.matchAll(re)) {
      let url = match[0].replace(/[),.;\]]+$/, '')
      try {
        new URL(url)
        found.add(url)
      } catch {}
    }
  }
  return [...found]
}

function domainsFromNetwork(program, args, urls) {
  const out = new Set()
  for (const raw of urls) {
    try { out.add(new URL(raw).hostname.toLowerCase()) } catch {}
  }
  if (['ssh', 'scp', 'sftp', 'ftp', 'telnet', 'ping', 'tracert', 'traceroute', 'nslookup', 'dig', 'host'].includes(program)) {
    for (const arg of args) {
      if (arg.startsWith('-')) continue
      const m = /^(?:[^@\s]+@)?([A-Za-z0-9.-]+\.[A-Za-z]{2,})(?::|$)/.exec(arg)
      if (m && !looksLikePath(arg)) out.add(m[1].toLowerCase())
    }
  }
  return [...out]
}

function baseProgram(word) {
  let text = stripQuotesOutside(String(word ?? '').trim())
  text = text.replace(/^&/, '')
  if (text === '') return ''
  const parts = text.split(/[\\/]/)
  let base = parts[parts.length - 1].toLowerCase()
  base = base.replace(/\.(exe|cmd|bat|com)$/i, '')
  return base
}

function extractNestedBlocks(raw) {
  const blocks = []
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (ch === '{' || (ch === '$' && raw[i + 1] === '(')) {
      const open = ch === '{' ? '{' : '('
      const close = ch === '{' ? '}' : ')'
      const start = ch === '{' ? i : i + 1
      const end = consumeBalanced(raw, start, open, close)
      if (end > start) {
        blocks.push(raw.slice(start + 1, end))
        i = end
      }
    }
  }
  return blocks
}

function redirectionArgs(redirects) {
  const out = []
  for (const redirect of redirects) {
    if (redirect.target !== undefined) out.push(`${redirect.op}${redirect.target}`)
  }
  return out
}

function outputRedirectPaths(redirects, cwd) {
  return redirects.filter(r => r.op === '>' || r.op === '>>').map(r => resolveUserPath(r.target, cwd))
}

function inputRedirectPaths(redirects, cwd) {
  return redirects.filter(r => r.op === '<').map(r => resolveUserPath(r.target, cwd))
}

function buildRegularCommand(words, redirects, raw, cwd) {
  let wordsCopy = [...words]
  while (wordsCopy.length > 1 && (wordsCopy[0] === '&' || wordsCopy[0] === '.')) wordsCopy.shift()
  while (wordsCopy.length > 1 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(wordsCopy[0])) wordsCopy.shift()
  if (wordsCopy.length === 0) return undefined
  const program = baseProgram(wordsCopy[0])
  const args = wordsCopy.slice(1)
  const rawArgs = args
  const extraArgs = redirectionArgs(redirects)
  const fullArgs = [...rawArgs, ...extraArgs]
  const outPaths = outputRedirectPaths(redirects, cwd)
  const inPaths = inputRedirectPaths(redirects, cwd)

  // Shell wrappers: flatten the inner script instead of asking for the wrapper.
  if (SHELL_WRAPPERS.has(program)) {
    let inner
    let innerShell = program === 'cmd' ? 'cmd' : (program === 'bash' || program === 'sh' || program === 'zsh' ? 'posix' : 'pwsh')
    const lower = args.map(a => a.toLowerCase())
    const idxCmd = lower.findIndex(a => a === '-command' || a === '-c' || a === '--command')
    const idxEnc = lower.findIndex(a => a === '-encodedcommand' || a === '-enc' || a === '-e' && innerShell === 'pwsh')
    const idxCmdFlag = program === 'cmd' ? lower.findIndex(a => a === '/c' || a === '/k') : -1
    if (idxEnc >= 0 && args[idxEnc + 1] !== undefined) {
      try {
        inner = Buffer.from(args[idxEnc + 1], 'base64').toString('utf16le')
      } catch { inner = undefined }
    } else if (idxCmd >= 0 && args[idxCmd + 1] !== undefined) {
      inner = args.slice(idxCmd + 1).join(' ')
    } else if (idxCmdFlag >= 0 && args[idxCmdFlag + 1] !== undefined) {
      inner = args.slice(idxCmdFlag + 1).join(' ')
    }
    if (typeof inner === 'string' && inner.trim() !== '') {
      return { nested: inner, innerShell, redirects }
    }
  }

  // Informational commands that only print to stdout and optionally redirect.
  if (SAFE_INFO_COMMANDS.has(program)) {
    if (outPaths.length > 0) {
      return {
        category: 'file', kind: 'write', program, args: fullArgs, paths: [...new Set(outPaths)],
        allPaths: [...new Set([...outPaths, ...inPaths])], urls: [], domains: [], raw, cwd,
        scopeDir: scopeDirectoryFor({ paths: outPaths, kind: 'write' }), safe: true, redirects,
      }
    }
    return {
      category: 'other', kind: 'safe', program, args: fullArgs, paths: [], allPaths: inPaths,
      inPaths, outPaths: [], urls: [], domains: [], raw, cwd, safe: true, redirects,
    }
  }

  if (CD_COMMANDS.has(program)) {
    const operand = args.find(a => !a.startsWith('-') && !/^\/[A-Za-z?]$/.test(a))
    const target = operand === undefined ? getHomeDir() : resolveUserPath(operand, cwd)
    return {
      category: 'other', kind: 'cd', program, args: fullArgs, paths: [target], allPaths: [target],
      urls: [], domains: [], raw, cwd, cdTo: target, redirects,
      display: `cd ${operand ?? '~'}`,
    }
  }

  if (READ_COMMANDS.has(program)) {
    const isList = ['get-childitem', 'gci', 'ls', 'dir', 'tree', 'find', 'fd'].includes(program)
    const isSearch = ['select-string', 'sls', 'grep', 'rg', 'ag', 'ack', 'findstr'].includes(program)
    let paths = pathArgsFromWords(args, { cwd, skipFirstPositional: isSearch && !args.some(a => /^-(e|pattern)$/i.test(a)) })
    if (paths.length === 0) paths = [cwd]
    if (isList) paths = paths.map(item => item) // directories as provided
    // sed without -i is a read; with -i its file operands are writes.
    if (program === 'sed' && args.some(a => /^-[a-z]*i/.test(a))) {
      return finishFileCommand(program, fullArgs, paths, 'write', raw, cwd, redirects, { forceScopeDir: false })
    }
    return finishFileCommand(program, fullArgs, paths, isList ? 'list' : 'read', raw, cwd, redirects)
  }

  if (DELETE_COMMANDS.has(program)) {
    let paths = pathArgsFromWords(args, { cwd })
    if (paths.length === 0) paths = args.filter(a => looksLikePath(a) || /\$|%/.test(a)).map(a => resolveUserPath(a, cwd))
    const op = finishFileCommand(program, fullArgs, paths, 'delete', raw, cwd, redirects)
    op.update = args.some(a => UPDATE_FLAGS.has(a.toLowerCase()))
    op.recursive = args.some(a => /^(-r|-rf|-fr|-recurse|--recursive|\/s)$/i.test(a))
    op.wildcardTargets = args.filter(a => /[*?]|\$|%/.test(a) && !a.startsWith('-'))
    return op
  }

  if (WRITE_COMMANDS.has(program)) {
    const contentWriters = new Set(['set-content', 'sc', 'add-content', 'ac', 'clear-content', 'clc', 'out-file', 'tee', 'new-item', 'ni'])
    let paths = pathArgsFromWords(args, {
      cwd,
      maxPositional: contentWriters.has(program) ? 1 : Infinity,
      skipFirstPositional: ['chmod', 'chown', 'attrib', 'icacls'].includes(program),
    })
    if (program === 'dd') {
      paths = args.filter(a => a.startsWith('of=')).map(a => resolveUserPath(a.slice(3), cwd))
    }
    if (program === 'sed' && args.some(a => /^-[a-z]*i/.test(a))) {
      paths = pathArgsFromWords(args.filter(a => !a.startsWith('-')), { cwd, skipFirstPositional: true })
    }
    if (program === 'ln' || program === 'mklink') {
      paths = args.filter(a => !a.startsWith('-') && !/^\/[A-Za-z?]$/.test(a)).map(a => resolveUserPath(a, cwd))
    }
    if (paths.length === 0 && outPaths.length === 0 && !['set-content', 'sc', 'add-content', 'ac', 'out-file', 'tee', 'mkdir', 'md', 'touch', 'new-item', 'ni'].includes(program)) {
      // A pipeline destination may have no literal path; keep it as a write with no target so low/medium do not auto-allow.
    }
    return finishFileCommand(program, fullArgs, [...new Set([...paths, ...outPaths])], 'write', raw, cwd, redirects)
  }

  if (NETWORK_COMMANDS.has(program)) {
    const urls = urlsIn([...args, ...redirects.map(r => r.target ?? '')], raw)
    const domains = domainsFromNetwork(program, args, urls)
    return {
      category: 'network', kind: 'network', program, args: fullArgs, paths: [], allPaths: [...inPaths, ...outPaths],
      urls, domains, raw, cwd, redirects,
    }
  }
  if (program === 'git' && GIT_NETWORK_SUBCOMMANDS.has(String(args[0] ?? '').toLowerCase())) {
    const urls = urlsIn(args, raw)
    return {
      category: 'network', kind: 'network', program, args: fullArgs, paths: [], allPaths: [...inPaths, ...outPaths],
      urls, domains: domainsFromNetwork('git', args, urls), raw, cwd, redirects,
    }
  }
  if (PACKAGE_NETWORK.test(program) && PACKAGE_NETWORK_SUBCOMMANDS.has(String(args[0] ?? '').toLowerCase())) {
    const urls = urlsIn(args, raw)
    return {
      category: 'network', kind: 'network', program, args: fullArgs, paths: [], allPaths: [...inPaths, ...outPaths],
      urls, domains: domainsFromNetwork(program, args, urls), raw, cwd, redirects,
    }
  }

  // Unknown command: collect path-like operands so risk checks still see system/privacy targets.
  const allPaths = new Set([...inPaths, ...outPaths])
  for (const arg of args) {
    if (arg.startsWith('-') || /^https?:\/\//i.test(arg)) continue
    if (looksLikePath(arg)) allPaths.add(resolveUserPath(arg, cwd))
  }
  if (outPaths.length > 0 && SAFE_INFO_COMMANDS.has(program)) {
    return finishFileCommand(program, fullArgs, [...outPaths], 'write', raw, cwd, redirects)
  }
  return {
    category: 'other', kind: 'other', program, args: fullArgs, paths: [], allPaths: [...allPaths],
    inPaths, outPaths, urls: [], domains: [], raw, cwd, redirects,
  }
}

function finishFileCommand(program, args, paths, kind, raw, cwd, redirects, extra = {}) {
  const uniquePaths = [...new Set(paths.map(item => resolveUserPath(item, cwd)))]
  const inPaths = inputRedirectPaths(redirects, cwd)
  const outPaths = outputRedirectPaths(redirects, cwd)
  const allPaths = new Set([...uniquePaths, ...inPaths, ...outPaths])
  const op = {
    category: 'file', kind, program, args, paths: uniquePaths, allPaths: [...allPaths],
    inPaths, outPaths, urls: [], domains: [], raw, cwd, redirects, ...extra,
  }
  if (kind === 'list') op.scopeDir = uniquePaths[0] ?? cwd
  else op.scopeDir = uniquePaths.length > 0 ? scopeDirectoryFor({ paths: uniquePaths, kind }) : undefined
  return op
}

/**
 * Parse a script into atomic command operations.
 * @param {string} text script source.
 * @param {{shell?: 'pwsh'|'posix'|'cmd', cwd?: string, workspace?: string}} options
 */
export function parseScript(text, options = {}) {
  const initialShell = options.shell === 'posix' || options.shell === 'cmd' ? options.shell : 'pwsh'
  const initialCwd = path.resolve(options.cwd || options.workspace || process.cwd())
  const commands = []

  const parseLevel = (src, cwd, depth, shell = initialShell) => {
    if (depth > 5 || typeof src !== 'string' || src.trim() === '') return cwd
    let currentCwd = cwd
    const segments = splitSegments(src, shell)
    for (const segment of segments) {
      const { words, redirects } = tokenizeSegment(segment, shell)
      if (words.length === 0) continue

      // First handle nested shell wrappers; they return the raw inner string.
      let wrapper = null
      try { wrapper = buildRegularCommand(words, redirects, segment, currentCwd) } catch { wrapper = null }
      if (wrapper && wrapper.nested) {
        currentCwd = parseLevel(wrapper.nested, currentCwd, depth + 1, wrapper.innerShell ?? shell)
        continue
      }

      const rawCwd = currentCwd
      const built = wrapper
      if (!built) continue

      // PowerShell/brace script blocks and command substitutions contain extra commands.
      const blocks = extractNestedBlocks(segment)
      // A brace block that starts a command (e.g. `& { ... }`) is not a normal command.
      let isBraceOnly = false
      if (/^\s*(?:&\s*)?\{[\s\S]*\}\s*$/.test(segment)) isBraceOnly = true
      if (isBraceOnly && blocks.length > 0) {
        parseLevel(blocks.join('\n'), currentCwd, depth + 1, shell)
        continue
      }
      if (built.program && !(blocks.length > 0 && built.kind === 'other' && ['foreach', 'for', 'if', 'while', 'try', 'do', 'switch', 'function'].includes(built.program))) {
        commands.push(built)
      }
      if (blocks.length > 0) {
        for (const block of blocks) parseLevel(block, currentCwd, depth + 1, shell)
      }
      if (built.cdTo) currentCwd = built.cdTo
      void rawCwd
    }
    return currentCwd
  }

  parseLevel(text, initialCwd, 0)
  return commands
}

const DANGEROUS_TEXT_PATTERNS = [
  [/\bformat(?:\.com)?\s+[a-z]:/i, '格式化磁盘'],
  [/\bformat-volume\b/i, '格式化卷'],
  [/\b(clear-disk|initialize-disk|remove-partition|set-disk)\b/i, '修改磁盘/分区'],
  [/\bmkfs(?:\.\w+)?\b/i, '格式化文件系统'],
  [/\bdd\s+[^\n]*\bof=\s*\/dev\//i, 'dd 直接写设备'],
  [/\b(shutdown|reboot|halt|poweroff|stop-computer|restart-computer)\b/i, '关机/重启系统'],
  [/\breg(?:\.exe)?\s+(?:delete|add|import|load|unload)\b/i, '修改注册表'],
  [/\b(remove|set|new)-itemproperty\b[^\n]*\b(?:hklm:|hkcr:|hku:|registry::)/i, '修改系统注册表'],
  [/\b(bcdedit|cipher\s+\/w|vssadmin\s+delete|wbadmin\s+delete)\b/i, '修改启动/恢复/卷影副本'],
  [/\b(set|stop|start|restart|new|remove|disable|enable)-service\b/i, '修改系统服务'],
  [/\bsc(?:\.exe)?\s+(?:config|create|delete|stop|start|failure)\b/i, '修改系统服务'],
  [/\b(set-executionpolicy|set-mppreference|add-mppreference|disable-netfirewallrule|set-netfirewallprofile|new-netfirewallrule)\b/i, '修改系统安全策略'],
  [/\b(unregister-scheduledtask|register-scheduledtask|schtasks(?:\.exe)?\s+\/(?:create|delete|change))\b/i, '修改系统计划任务'],
  [/\b(net\s+user|net\s+localgroup|net1\s+user|set-localuser|new-localuser|remove-localuser|add-localgroupmember)\b/i, '修改系统账户/用户组'],
  [/\b(git\s+clean\s+-[a-z]*f|git\s+reset\s+--hard|git\s+push\s+[^\n]*(?:--force|-f\b))\b/i, '破坏性 Git 操作'],
  [/\b(chmod|chown)\s+(?:-[a-z]+\s+)*(?:777|000|-r\s+777)\b/i, '危险权限修改'],
  [/\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^\n|]*\|\s*(?:iex|invoke-expression|sh|bash|zsh|pwsh|powershell|cmd|node|python)\b/i, '下载即执行'],
  [/\b(?:iex|invoke-expression)\b[^\n]*(?:iwr|irm|invoke-webrequest|invoke-restmethod|downloadstring|http:\/\/|https:\/\/)/i, '远程内容直接执行'],
  [/\b(?:powershell|pwsh)(?:\.exe)?\b[^\n]*(?:-enc|-encodedcommand)\b/i, '编码/混淆脚本执行'],
  [/\b(sudo|doas)\b/i, '提权执行'],
  [/\b(taskkill|stop-process)\b[^\n]*\b(?:-name|-im|-f)\b/i, '强制结束关键进程'],
  [/\b(remove-item|rm|del|erase|rmdir|rd)\b[^\n]*(?:-recurse|\/s)\b[^\n]*(?:-force|\/q)?/i, '递归删除（需结合目标判断）'],
]

/** Reasons a parsed command is high-risk under the high auto-approval level. */
export function commandRiskReasons(cmd, options = {}) {
  const workspace = options.workspace
  const reasons = []
  if (!cmd) return reasons
  const raw = String(cmd.raw ?? '')
  const full = `${cmd.program ?? ''} ${(cmd.args ?? []).join(' ')} ${raw}`
  for (const [pattern, reason] of DANGEROUS_TEXT_PATTERNS) {
    if (pattern.test(full)) {
      // Recursive-delete patterns are only high-risk when the target is a root / wildcard.
      if (reason.startsWith('递归删除')) continue
      reasons.push(reason)
    }
  }
  // Whole-script preflight only asks for dangerous command text. Location
  // policies are checked on each parsed subcommand so path permission rules
  // can be applied deterministically there.
  if (options.patternsOnly === true) return [...new Set(reasons)]
  if (cmd.category === 'file') {
    const modifying = cmd.kind === 'write' || cmd.kind === 'delete'
    const targets = new Set([...(cmd.paths ?? []), ...(cmd.allPaths ?? [])])
    if (cmd.kind === 'delete') {
      const rawOperands = (cmd.args ?? []).filter(a => !a.startsWith('-') && !/^\/[A-Za-z?]$/.test(a))
      const wildcard = (cmd.wildcardTargets ?? []).length > 0
        || rawOperands.some(a => a === '*' || a === '*.*' || a === '.*' || /\$|%/.test(a) && /(?:^|[\\/])\*?$/.test(a))
      if (wildcard) reasons.push('通配符/动态目标删除（可能删除所有文件）')
      for (const target of targets) {
        const rootReason = deletionRootReason(target, workspace)
        if (rootReason) reasons.push(`删除 ${rootReason}`)
        if (cmd.recursive && /[\\/]\*?$/.test(String(target)) && (target === path.dirname(target))) reasons.push('递归删除根目录')
      }
      if (cmd.recursive && (cmd.args ?? []).includes('.')) reasons.push('递归删除当前目录全部内容')
      if (cmd.recursive && (cmd.args ?? []).some(a => a === '..')) reasons.push('递归删除上级目录')
    }
    if (modifying) {
      for (const target of targets) {
        if (isDshProgramPath(target)) {
          reasons.push(`修改/创建/删除 DeepSeek Harness 程序目录 ${target}（仅读取可自动放行，写操作需人工审核）`)
        }
        const sys = systemPathReason(target)
        if (sys) reasons.push(`修改${sys}`)
      }
    }
    for (const target of targets) {
      const priv = privacyPathReason(target, workspace)
      if (priv) reasons.push(`访问${priv}`)
    }
  } else {
    // Non-file commands can still redirect output into protected locations or carry explicit paths.
    const targets = new Set([...(cmd.allPaths ?? []), ...(cmd.paths ?? [])])
    const looksWrite = /(?:^|\s)(?:>>?|tee\b|out-file\b|set-content\b|add-content\b|new-item\b|remove-item\b|copy-item\b|move-item\b|mkdir\b)/i.test(raw)
    for (const target of targets) {
      if (isDshProgramPath(target) && looksWrite) {
        reasons.push(`修改/创建/删除 DeepSeek Harness 程序目录 ${target}（仅读取可自动放行，写操作需人工审核）`)
      }
      const sys = systemPathReason(target)
      if (sys && looksWrite) reasons.push(`修改${sys}`)
      const priv = privacyPathReason(target, workspace)
      if (priv) reasons.push(`访问${priv}`)
    }
  }
  return [...new Set(reasons)]
}

export function isSafeInfoCommand(cmd) {
  return cmd?.category === 'other' && cmd?.kind === 'safe' && cmd?.safe === true
}
