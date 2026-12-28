/** Path normalization and safety classification shared by the approval engine. */
import os from 'node:os'
import path from 'node:path'

const IS_WIN = process.platform === 'win32'
const homeDir = () => process.env.HOME || process.env.USERPROFILE || os.homedir()

/** Expand a leading `~` using the current user's home directory. */
export function expandHome(raw) {
  const text = String(raw ?? '').trim()
  if (text === '~') return homeDir()
  if (text.startsWith('~/') || text.startsWith('~\\')) return path.join(homeDir(), text.slice(2))
  return text
}

/** Resolve a user/model supplied path against a base directory. */
export function resolveUserPath(raw, base = process.cwd()) {
  const text = expandHome(raw)
  if (text === '') return path.resolve(base)
  return path.resolve(base, text)
}

/** Comparable absolute path key (case-insensitive on Windows). */
export function pathKey(value) {
  let resolved = path.resolve(expandHome(value))
  const root = path.parse(resolved).root
  while (resolved.length > root.length && (resolved.endsWith(path.sep) || resolved.endsWith('/'))) {
    resolved = resolved.slice(0, -1)
  }
  return IS_WIN ? resolved.toLowerCase() : resolved
}

/** Whether target is root itself or lies below root. */
export function isInside(root, target) {
  if (typeof root !== 'string' || typeof target !== 'string') return false
  if (root.trim() === '' || target.trim() === '') return false
  const r = pathKey(resolveUserPath(root))
  const t = pathKey(resolveUserPath(target))
  if (r === t) return true
  const rel = IS_WIN ? path.win32.relative(r, t) : path.posix.relative(r, t)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !rel.startsWith('../') && !path.isAbsolute(rel)
}

/** Whether one path is an ancestor of (or equal to) the other. */
export function isAncestorOrSelf(ancestor, target) {
  return isInside(ancestor, target)
}

/** The directory that a file-scope grant should cover. */
export function scopeDirectoryFor(op) {
  if (op?.scopeDir) return path.resolve(expandHome(op.scopeDir))
  const first = Array.isArray(op?.paths) ? op.paths[0] : undefined
  if (!first) return undefined
  if (op.kind === 'list' || op.kind === 'delete-dir') return path.resolve(expandHome(first))
  return path.dirname(path.resolve(expandHome(first)))
}

/** Directory ancestor shared by all supplied paths, or their parent when one path is given. */
export function commonDirectory(paths, { directories = false } = {}) {
  const list = (Array.isArray(paths) ? paths : []).filter(Boolean).map(item => path.resolve(expandHome(item)))
  if (list.length === 0) return undefined
  if (list.length === 1) return directories ? list[0] : path.dirname(list[0])
  const dirs = directories ? list : list.map(item => path.dirname(item))
  const parsed = dirs.map(item => path.parse(item))
  const root = parsed[0].root
  if (!parsed.every(item => item.root.toLowerCase() === root.toLowerCase())) return root
  const split = dirs.map(item => item.slice(root.length).split(/[\\/]+/).filter(Boolean))
  const common = []
  for (let i = 0; ; i += 1) {
    const segment = split[0][i]
    if (segment === undefined || !split.every(parts => parts[i] !== undefined && (IS_WIN ? parts[i].toLowerCase() === segment.toLowerCase() : parts[i] === segment))) break
    common.push(segment)
  }
  return path.join(root, ...common)
}

function listFromEnv(name) {
  return String(process.env[name] ?? '').split(path.delimiter).map(item => item.trim()).filter(Boolean)
}

const WIN_SYSTEM_ROOTS = [
  process.env.SystemRoot,
  process.env.WINDIR,
  process.env.ProgramFiles,
  process.env['ProgramFiles(x86)'],
  process.env.ProgramW6432,
  process.env.ProgramData,
  'C:\\Windows',
  'C:\\Program Files',
  'C:\\Program Files (x86)',
  'C:\\ProgramData',
  'C:\\Boot',
  'C:\\Recovery',
  'C:\\System Volume Information',
  'C:\\$Recycle.Bin',
].filter(Boolean)

const POSIX_SYSTEM_ROOTS = [
  '/etc', '/usr', '/bin', '/sbin', '/lib', '/lib64', '/lib32', '/boot', '/dev', '/proc', '/sys',
  '/var/lib', '/var/log', '/var/run', '/opt', '/private/etc', '/System', '/Library', '/Applications',
]

const PROTECTED_HOME_DIRS = [
  '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.config/gcloud', '.config/gh',
  '.config/google-chrome', '.config/chromium', '.config/BraveSoftware', '.mozilla', '.password-store',
  '.local/share/keyrings', '.local/share/Trash', '.1password', '.bitwarden',
  'AppData/Local/Google/Chrome', 'AppData/Local/Microsoft/Edge', 'AppData/Local/BraveSoftware',
  'AppData/Roaming/Mozilla/Firefox', 'AppData/Roaming/Microsoft/Credentials',
  'AppData/Local/Microsoft/Credentials', 'AppData/Roaming/Thunderbird',
  // Desktop is intentionally not a blanket private directory: developers keep
  // projects there (often in sibling folders outside the current workspace).
  // Sensitive names such as .env, keys, credentials and browser profiles below
  // are still protected, as are Documents/Downloads/Pictures/Videos/Music and
  // other dedicated personal-data stores.
  'Documents', 'Downloads', 'Pictures', 'Videos', 'Music', 'OneDrive', 'Dropbox',
  'Library/Mail', 'Library/Messages', 'Library/Safari', 'Library/Keychains', 'Library/Cookies',
]

/** DSH data that stays private even though the rest of ~/.dsh is ordinary user data. */
const DSH_PROTECTED_CONFIG_FILES = new Set(['cordis.patch.yml', '.credentials.yaml'])

/** Whether target is inside the user's ~/.dsh directory. */
function isInsideDshHome(resolved) {
  return isInside(path.resolve(homeDir(), '.dsh'), resolved)
}

/**
 * Privacy exceptions under the user's ~/.dsh directory. The .dsh folder itself
 * is ordinary configuration data, but session history, profile patch files and
 * credentials remain private.
 */
export function dshPrivacyExceptionReason(target) {
  if (typeof target !== 'string' || target.trim() === '') return undefined
  const resolved = path.resolve(expandHome(target))
  if (!isInsideDshHome(resolved)) return undefined
  const sessions = path.resolve(homeDir(), '.dsh', 'sessions')
  if (isInside(sessions, resolved)) return '个人隐私目录 .dsh\\sessions'
  const base = path.basename(resolved).toLowerCase()
  if (DSH_PROTECTED_CONFIG_FILES.has(base)) {
    return base === 'cordis.patch.yml' ? '个人隐私配置文件 cordis.patch.yml' : '个人隐私凭据文件 .credentials.yaml'
  }
  return undefined
}

/**
 * Whether target lies in a DeepSeek Harness program directory. The desktop app
 * may be installed under any drive's Program Files or a per-user Programs dir;
 * unlike other program locations, its files are readable under medium/high
 * auto approval. Mutations are still held for manual approval by the engine.
 */
export function isDshProgramPath(target) {
  if (typeof target !== 'string' || target.trim() === '') return false
  const resolved = path.resolve(expandHome(target))
  if (IS_WIN) {
    if (/^[a-z]:\\(?:program files|program files \(x86\))\\deepseek harness(?:\\|$)/i.test(resolved)) return true
    const localPrograms = process.env.LOCALAPPDATA
      ? path.resolve(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness')
      : path.resolve(homeDir(), 'AppData', 'Local', 'Programs', 'DeepSeek Harness')
    return isInside(localPrograms, resolved)
  }
  return resolved === '/opt/DeepSeek Harness'
    || isInside('/opt/DeepSeek Harness', resolved)
    || isInside('/Applications/DeepSeek Harness.app', resolved)
}

const SENSITIVE_BASENAME_PATTERNS = [
  /^\.env(\..+)?$/i,
  /^\.netrc$/i,
  /^\.npmrc$/i,
  /^\.pypirc$/i,
  /^\.git-credentials$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^\.?credentials(\.(json|xml|txt))?$/i,
  /^secrets?(\.|$)/i,
  /^passwords?(\.|$)/i,
  /^tokens?(\.|$)/i,
  /\.(pem|key|pfx|p12|kdbx|keychain|keychain-db|jks)$/i,
  /^(login data|cookies|web data|local state|logins\.json|key4\.db|places\.sqlite|wallet\.dat)$/i,
]

/** A reason why writing/deleting a path touches an operating-system or program location. */
export function systemPathReason(target) {
  if (typeof target !== 'string' || target.trim() === '') return undefined
  const resolved = path.resolve(expandHome(target))
  if (isDshProgramPath(resolved)) return undefined
  if (IS_WIN) {
    const parsed = path.parse(resolved)
    if (pathKey(resolved) === pathKey(parsed.root)) return `系统盘根目录 ${resolved}`
    for (const root of WIN_SYSTEM_ROOTS) {
      if (isInside(root, resolved)) return `系统/程序目录 ${root}`
    }
    // Any drive's top-level system directories not covered by an env override.
    if (/^[a-z]:\\(windows|program files|program files \(x86\)|programdata)(\\|$)/i.test(resolved)) {
      return `系统/程序目录 ${resolved}`
    }
    return undefined
  }
  if (resolved === '/') return '文件系统根目录 /'
  for (const root of POSIX_SYSTEM_ROOTS) {
    if (isInside(root, resolved)) return `系统/程序目录 ${root}`
  }
  return undefined
}

/** A reason why a path is personal/private data (outside the session workspace). */
export function privacyPathReason(target, workspace) {
  if (typeof target !== 'string' || target.trim() === '') return undefined
  const resolved = path.resolve(expandHome(target))
  // Session data, cordis.patch.yml and .credentials.yaml remain private even
  // when they happen to sit inside the current workspace under ~/.dsh.
  const dshException = dshPrivacyExceptionReason(resolved)
  if (dshException) return dshException
  if (workspace && isInside(workspace, resolved)) return undefined
  const home = path.resolve(homeDir())
  const base = path.basename(resolved)
  if (SENSITIVE_BASENAME_PATTERNS.some(pattern => pattern.test(base))) return `敏感凭据/隐私文件 ${base}`
  if (isInside(resolved, home) || isInside(home, resolved)) {
    if (pathKey(resolved) === pathKey(home)) return '用户主目录'
    if (isInside(home, resolved)) {
      for (const rel of PROTECTED_HOME_DIRS) {
        const protectedRoot = path.resolve(home, rel)
        if (isInside(protectedRoot, resolved)) return `个人隐私目录 ${rel}`
      }
    }
  }
  for (const root of listFromEnv('OneDrive') || []) {
    if (isInside(root, resolved)) return 'OneDrive 个人云盘'
  }
  // A few standard personal roots even when they live outside the current profile's home.
  const segments = resolved.toLowerCase().split(/[\\/]+/).filter(Boolean)
  if (segments.some(seg => ['onedrive', '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.password-store'].includes(seg))) {
    return '个人隐私/凭据目录'
  }
  return undefined
}

/** Whether a path is a filesystem root or drive root. */
export function isFilesystemRoot(target) {
  const resolved = path.resolve(expandHome(target))
  return pathKey(resolved) === pathKey(path.parse(resolved).root)
}

/** Whether a path is a deletion root that could wipe the user's workspace, home or drive. */
export function deletionRootReason(target, workspace) {
  if (typeof target !== 'string' || target.trim() === '') return undefined
  const resolved = path.resolve(expandHome(target))
  const home = path.resolve(homeDir())
  if (isFilesystemRoot(resolved)) return `磁盘/文件系统根目录 ${resolved}`
  if (workspace && pathKey(resolved) === pathKey(workspace)) return '整个工作空间根目录'
  if (workspace && isInside(resolved, workspace)) return '工作空间的上级目录'
  if (pathKey(resolved) === pathKey(home)) return '用户主目录'
  if (isInside(resolved, home)) return '用户主目录的上级目录'
  return undefined
}

export function getHomeDir() {
  return homeDir()
}
