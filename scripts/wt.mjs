// Worktrees for agents and parallel sessions, each with its own dev-server ports.
// Windows first, works on macOS/Linux too. Never prints the contents of copied env files.
//
//   node scripts/wt.mjs new <name> [--base <ref>] [--branch <type/name>] [--install]
//   node scripts/wt.mjs rm <name>
//   node scripts/wt.mjs list
//   node scripts/wt.mjs ports            inside a worktree: print its ports and serve commands
//
// From frontend/: pnpm wt:new <name>, pnpm wt:rm <name>. The repo is found through git, so the
// script works from any folder of the main checkout or of a worktree.
//
// new
//   1. `git fetch origin`, then `git worktree add .claude/worktrees/<name> -b <branch> <base>` (branch: --branch, else claude/<name>)`
//      in the main checkout. Base: --base, else origin/dev, else (origin/dev missing) the current
//      branch HEAD, which is printed. An existing local branch claude/<name> is checked out as is.
//   2. Copies the gitignored files listed in .worktreeinclude (plain paths, e.g. .env) from the
//      main checkout. `.secrets/` is never copied: secrets stay with the main checkout's stack.
//   3. Reserves a free slot k (1..90): aura-web on 4200 + k, observatory-web on 4300 + k,
//      recorded in <worktree>/.claude/worktree-ports.json, and prints the serve commands.
//      --install also runs `pnpm install --frozen-lockfile` in the worktree's frontend/.
//
// rm
//   Refuses when the worktree has uncommitted or untracked changes. Otherwise runs
//   `git worktree remove`, releases its slot, and deletes the local branch only when it is
//   merged into origin/dev (never main, master or dev, nor a branch checked out elsewhere).
import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const INTEGRATION = 'dev'
const BRANCH_PREFIX = 'claude/'
const MAX_SLOT = 90
const isWin = process.platform === 'win32'

/** Default dev-server ports of the main checkout (app project.json files and compose.yaml). */
export const BASE_PORTS = Object.freeze({ 'aura-web': 4200, 'observatory-web': 4300 })
export const PORTS_FILE = join('.claude', 'worktree-ports.json')
export const PROTECTED_BRANCHES = Object.freeze(['main', 'master', INTEGRATION])

// --- Pure helpers (scripts/wt.test.mjs) ----------------------------------------------------

const VALUE_FLAGS = new Set(['base', 'branch'])

/** `["new", "x", "--base", "origin/main"]` -> `{ command: "new", name: "x", rest: [], flags: { base: "origin/main" } }`. */
export function parseArgs(argv) {
  const [command, ...args] = argv
  const flags = {}
  const positional = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (!arg.startsWith('--')) {
      positional.push(arg)
      continue
    }
    const [rawKey, inline] = arg.slice(2).split(/=(.*)/s, 2)
    const key = rawKey.replace(/-(\w)/g, (_, c) => c.toUpperCase())
    if (VALUE_FLAGS.has(rawKey)) {
      const value = inline ?? args[++i]
      if (value === undefined || value === '' || value.startsWith('--'))
        throw new Error(`--${rawKey} needs a value.`)
      flags[key] = value
    } else flags[key] = inline ?? true
  }
  return { command, name: positional[0], rest: positional.slice(1), flags }
}

/** Worktree names: lowercase letters, digits and dashes, starting with a letter or digit. */
export const validName = (name) => typeof name === 'string' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(name)

/** The dev-server ports of slot k (0 is the main checkout). */
export function slotPorts(slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot > MAX_SLOT)
    throw new RangeError(`slot must be an integer from 0 to ${MAX_SLOT}.`)
  return Object.fromEntries(Object.entries(BASE_PORTS).map(([app, port]) => [app, port + slot]))
}

/** The lowest slot in 1..max that is not in `used`, or null when all are taken. */
export function allocateSlot(used, max = MAX_SLOT) {
  const taken = new Set(used)
  for (let slot = 1; slot <= max; slot++) if (!taken.has(slot)) return slot
  return null
}

/** The serve command lines for a set of ports, to run from the worktree's frontend/ folder. */
export const serveCommands = (ports) =>
  Object.entries(ports).map(([app, port]) => `pnpm nx serve ${app} --port ${port}`)

/** The plain paths of a .worktreeinclude file (comments, blank lines, negations and globs left out). */
export const includePaths = (text) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && !line.startsWith('!') && !/[*?[]/.test(line))
    .map((line) => line.replace(/^\/+/, '').replace(/\/+$/, ''))
    // Never copy secrets, and never anything outside the checkout.
    .filter((line) => line && !/^\.secrets(\/|$)/.test(line) && !line.split('/').includes('..'))

/** `git worktree list --porcelain` -> `[{ path, branch, head }]` (branch null when detached). */
export function parseWorktreeList(text) {
  const entries = []
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) entries.push({ path: line.slice(9), branch: null, head: null })
    else if (!entries.length) continue
    else if (line.startsWith('HEAD ')) entries.at(-1).head = line.slice(5)
    else if (line.startsWith('branch '))
      entries.at(-1).branch = line.slice(7).replace(/^refs\/heads\//, '')
  }
  return entries
}

/** Same folder? Ignores trailing slashes, slash direction and (on Windows) case. */
export const samePath = (a, b) => {
  const norm = (p) => resolve(p).replace(/[\\/]+$/, '')
  return isWin ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b)
}

// --- Git and process helpers ---------------------------------------------------------------

const git = (args, cwd) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
const tryGit = (args, cwd) => {
  try {
    return git(args, cwd)
  } catch {
    return null
  }
}
const errText = (error) => String(error.stderr || error.message).trim()
const fail = (message) => {
  console.error(`wt: ${message}`)
  process.exit(1)
}

/** The main checkout, also when run from a worktree or a subfolder such as frontend/. */
function mainRoot() {
  const common = tryGit(['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (!common) fail('not inside a git repository.')
  return dirname(common)
}
const worktreesDir = (root) => join(root, '.claude', 'worktrees')
const listWorktrees = (root) => parseWorktreeList(git(['worktree', 'list', '--porcelain'], root))
const branchExists = (root, branch) =>
  tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], root) !== null

function readPorts(worktree) {
  try {
    return JSON.parse(readFileSync(join(worktree, PORTS_FILE), 'utf8'))
  } catch {
    return null
  }
}

const portFree = (port) =>
  new Promise((done) => {
    const server = createServer()
    server.once('error', () => done(false))
    server.listen(port, '127.0.0.1', () => server.close(() => done(true)))
  })

// A slot is reserved by a file in <git-common-dir>/aura-wt-slots/<k> holding the worktree path,
// created with `wx`, so wt runs started side by side never pick the same slot. A reservation
// whose worktree folder is gone is stale and reused.
const slotsDir = (root) => join(root, '.git', 'aura-wt-slots')
async function reserveSlot(root, path) {
  const dir = slotsDir(root)
  mkdirSync(dir, { recursive: true })
  const used = new Set()
  for (const w of listWorktrees(root)) {
    const slot = readPorts(w.path)?.slot
    if (Number.isInteger(slot)) used.add(slot)
  }
  while (true) {
    const slot = allocateSlot(used)
    if (slot === null) return null
    used.add(slot)
    const file = join(dir, String(slot))
    if (existsSync(file)) {
      let owner = ''
      try {
        owner = readFileSync(file, 'utf8').trim()
      } catch {}
      if (owner && existsSync(owner)) continue
      rmSync(file, { force: true })
    }
    try {
      writeFileSync(file, path, { flag: 'wx' })
    } catch {
      continue
    }
    const ports = Object.values(slotPorts(slot))
    if ((await Promise.all(ports.map(portFree))).every(Boolean)) return slot
    rmSync(file, { force: true })
  }
}
function releaseSlots(root, path) {
  const dir = slotsDir(root)
  if (!existsSync(dir)) return
  for (const slot of readdirSync(dir)) {
    try {
      if (samePath(readFileSync(join(dir, slot), 'utf8').trim(), path))
        rmSync(join(dir, slot), { force: true })
    } catch {}
  }
}

/** Copies the .worktreeinclude files the worktree lacks; returns their names (never contents). */
function copyIncluded(root, path) {
  const list = [path, root].map((d) => join(d, '.worktreeinclude')).find((f) => existsSync(f))
  if (!list) return []
  const copied = []
  for (const file of includePaths(readFileSync(list, 'utf8'))) {
    const from = join(root, file)
    const to = join(path, file)
    if (existsSync(from) && !existsSync(to)) {
      mkdirSync(dirname(to), { recursive: true })
      copyFileSync(from, to)
      copied.push(file)
    }
  }
  return copied
}

// pnpm is a .cmd shim on Windows, which only runs through a shell.
const runShell = (cmd, cwd) => spawnSync(cmd, { cwd, stdio: 'inherit', shell: true }).status === 0

// --- Commands ------------------------------------------------------------------------------

async function newWorktree(name, flags) {
  if (!validName(name)) fail('give a name in lowercase letters, digits and dashes.')
  const root = mainRoot()
  const path = join(worktreesDir(root), name)
  const branch = flags.branch ?? `${BRANCH_PREFIX}${name}`
  if (PROTECTED_BRANCHES.includes(branch)) fail(`refusing to create a worktree on ${branch}.`)
  if (existsSync(path)) fail(`${path} already exists.`)

  if (tryGit(['fetch', 'origin', '--quiet'], root) === null)
    console.warn('wt: warning: git fetch origin failed; using the local refs as they are.')

  let base = flags.base
  if (!base) {
    if (tryGit(['rev-parse', '--verify', '--quiet', `origin/${INTEGRATION}^{commit}`], root)) {
      base = `origin/${INTEGRATION}`
    } else {
      base = 'HEAD'
      const current = tryGit(['rev-parse', '--abbrev-ref', 'HEAD']) ?? 'HEAD'
      console.log(`wt: origin/${INTEGRATION} not found; branching from the current HEAD (${current}).`)
    }
  }
  const exists = branchExists(root, branch)
  // Resolved where the command runs, so `--base HEAD` means this checkout's HEAD.
  const baseSha = tryGit(['rev-parse', '--verify', `${base}^{commit}`])
  if (!exists && !baseSha) fail(`unknown base "${base}".`)

  mkdirSync(worktreesDir(root), { recursive: true })
  try {
    git(['worktree', 'add', path, ...(exists ? [branch] : ['-b', branch, baseSha])], root)
  } catch (error) {
    fail(`git worktree add failed: ${errText(error)}`)
  }

  const slot = await reserveSlot(root, path)
  if (slot === null) fail(`all ${MAX_SLOT} port slots are in use: remove worktrees with wt rm.`)
  const ports = slotPorts(slot)
  mkdirSync(join(path, '.claude'), { recursive: true })
  writeFileSync(
    join(path, PORTS_FILE),
    `${JSON.stringify({ name, branch, base, slot, ports }, null, 2)}\n`,
  )
  if (tryGit(['check-ignore', '-q', PORTS_FILE.replaceAll('\\', '/')], path) === null)
    console.warn(`wt: warning: ${PORTS_FILE} is not gitignored on this branch; do not commit it.`)

  const copied = copyIncluded(root, path)

  const frontend = join(path, 'frontend')
  let modules = 'not installed: run `pnpm install` in frontend/ before serving or testing'
  if (flags.install && existsSync(frontend)) {
    console.log('wt: pnpm install --frozen-lockfile --prefer-offline in frontend/ ...')
    if (!runShell('pnpm install --frozen-lockfile --prefer-offline', frontend))
      fail('pnpm install failed in the worktree.')
    modules = 'installed'
  }

  console.log(`
Worktree ready
  path        ${path}
  branch      ${branch}${exists ? ' (existing branch)' : ` from ${base} (${baseSha.slice(0, 9)})`}
  env         ${copied.length ? `copied ${copied.join(', ')}` : 'nothing copied (no .worktreeinclude files in the main checkout)'}
  frontend    ${modules}
  ports       slot ${slot}: ${Object.entries(ports).map(([app, p]) => `${app} ${p}`).join(', ')} (${PORTS_FILE})
  serve       cd ${join(path, 'frontend')}
${serveCommands(ports).map((c) => `              ${c}`).join('\n')}
  checks      node scripts/check-changed.mjs
  remove      node scripts/wt.mjs rm ${name}`)
}

function removeWorktree(name) {
  if (!validName(name)) fail('give the worktree name: wt rm <name>.')
  const root = mainRoot()
  const path = join(worktreesDir(root), name)
  const entry = listWorktrees(root).find((w) => samePath(w.path, path))

  if (!entry) {
    if (existsSync(path))
      fail(`${path} exists but git does not list it as a worktree: inspect and remove it yourself.`)
    tryGit(['worktree', 'prune'], root)
    releaseSlots(root, path)
    console.log(`wt: no worktree ${name}.`)
    return
  }
  if (existsSync(path) && samePath(process.cwd(), path))
    fail('run wt rm from outside the worktree you remove.')

  if (existsSync(path)) {
    // The ports file is ours: drop it first so it never counts as an untracked change.
    rmSync(join(path, PORTS_FILE), { force: true })
    const dirty = tryGit(['status', '--porcelain', '--untracked-files=all'], path)
    if (dirty === null) fail(`could not read the status of ${path}.`)
    if (dirty) {
      fail(
        `refusing to remove ${path}: it has uncommitted or untracked changes:\n${dirty}\nCommit or discard them first.`,
      )
    }
    try {
      git(['worktree', 'remove', path], root)
    } catch (error) {
      fail(`git worktree remove failed (${errText(error)}). Stop dev servers running from it and retry.`)
    }
    console.log(`wt: removed ${path}.`)
  } else {
    tryGit(['worktree', 'prune'], root)
    console.log(`wt: pruned git's record of ${path} (the folder was gone).`)
  }
  releaseSlots(root, path)

  const branch = entry.branch
  if (!branch) return
  const busy = listWorktrees(root).find((w) => w.branch === branch)
  if (PROTECTED_BRANCHES.includes(branch) || busy) {
    console.log(`wt: kept branch ${branch}${busy ? ` (checked out in ${busy.path})` : ''}.`)
    return
  }
  if (tryGit(['fetch', 'origin', INTEGRATION, '--quiet'], root) === null)
    console.warn(`wt: warning: git fetch failed; the merge check uses the local origin/${INTEGRATION}.`)
  const into = `origin/${INTEGRATION}`
  const merged = tryGit(['merge-base', '--is-ancestor', branch, into], root) !== null
  if (!merged) {
    console.log(`wt: kept branch ${branch}: not merged into ${into}.`)
    return
  }
  try {
    git(['branch', '-D', branch], root)
    console.log(`wt: deleted branch ${branch} (merged into ${into}).`)
  } catch (error) {
    console.warn(`wt: warning: kept branch ${branch}: ${errText(error)}`)
  }
}

function list() {
  const root = mainRoot()
  const rows = listWorktrees(root).map((w) => {
    const ports = readPorts(w.path)?.ports
    const where = relative(root, w.path) || '.'
    return [
      where,
      w.branch ?? '(detached)',
      ports ? Object.entries(ports).map(([app, p]) => `${app}:${p}`).join(' ') : '-',
    ]
  })
  const width = (i) => Math.max(...rows.map((r) => r[i].length))
  for (const r of rows) console.log(`${r[0].padEnd(width(0))}  ${r[1].padEnd(width(1))}  ${r[2]}`)
}

function showPorts() {
  const top = tryGit(['rev-parse', '--show-toplevel'])
  const state = top && readPorts(top)
  if (!state) fail('no worktree ports here (only worktrees made by wt new have them).')
  console.log(`wt: ${state.name} (slot ${state.slot}); from frontend/:`)
  for (const c of serveCommands(state.ports)) console.log(`  ${c}`)
}

const usage = () => {
  const lines = readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/)
  const end = lines.findIndex((line) => !line.startsWith('//'))
  return lines
    .slice(0, end)
    .map((line) => line.replace(/^\/\/ ?/, ''))
    .join('\n')
}

if (process.argv[1] && samePath(process.argv[1], fileURLToPath(import.meta.url))) {
  let parsed
  try {
    parsed = parseArgs(process.argv.slice(2))
  } catch (error) {
    fail(error.message)
  }
  const { command, name, flags } = parsed
  if (flags.help) console.log(usage())
  else if (command === 'new' && name) await newWorktree(name, flags)
  else if (command === 'rm' && name) removeWorktree(name)
  else if (command === 'list') list()
  else if (command === 'ports') showPorts()
  else {
    console.log(usage())
    if (command) process.exit(1)
  }
}
