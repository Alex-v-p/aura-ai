// Blast-radius checks: runs only the cheap checks for what changed vs the merge-base with
// origin/dev (committed, uncommitted and untracked files). The full suites, verify and
// evaluations/ run in CI, never here.
//
//   node scripts/check-changed.mjs [--base <ref>] [--dry-run]
//   pnpm check:changed                    (from frontend/)
//
//   --base <ref>   compare against that ref instead of origin/dev (CHECK_BASE=<ref> works too)
//   --dry-run      print the commands without running them
//
// What runs, by changed path:
//   *.py                    uv run ruff check / ruff format --check on those files, and
//                           uv run pytest on the changed test files plus the tests in the
//                           nearest tests/ folder that import a changed module (one run per
//                           tests/ folder; nothing under evaluations/)
//   tooling/architecture/*  uv run python tooling/architecture/validate-repository-shape.py
//                           and uv run pytest tooling/architecture/tests
//   frontend/**             (NX_DAEMON=false, in frontend/) vitest on the changed specs and the
//                           specs beside changed files, nx lint on the owning projects
//   .claude/hooks/*         node --test .claude/hooks/guard.test.mjs
//   scripts/*               node --test scripts/*.test.mjs
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'

const isWin = process.platform === 'win32'

function parseArgs(argv) {
  const flags = { base: process.env.CHECK_BASE || 'origin/dev', dryRun: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry-run') flags.dryRun = true
    else if (arg === '--base') flags.base = argv[++i]
    else if (arg.startsWith('--base=')) flags.base = arg.slice(7)
    else if (arg === '--help' || arg === '-h') flags.help = true
    else {
      console.error(`check-changed: unknown argument "${arg}".`)
      process.exit(2)
    }
    if (!flags.base) {
      console.error('check-changed: --base needs a value.')
      process.exit(2)
    }
  }
  return flags
}

const flags = parseArgs(process.argv.slice(2))
if (flags.help) {
  const text = readFileSync(new URL(import.meta.url), 'utf8').split(/\r?\n/)
  console.log(text.slice(0, text.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'))
  process.exit(0)
}

const gitOut = (args, cwd) => {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return null
  }
}
const lines = (out) => (out ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)

// The repo root through git, so the script works from frontend/ and from any worktree.
const ROOT = lines(gitOut(['rev-parse', '--show-toplevel']))[0]
if (!ROOT) {
  console.error('check-changed: not inside a git repository.')
  process.exit(2)
}
const FRONTEND = join(ROOT, 'frontend')

const mergeBase = lines(gitOut(['merge-base', 'HEAD', flags.base], ROOT))[0]
if (!mergeBase) console.warn(`check-changed: ${flags.base} not found; comparing against HEAD only.`)
const changed = [
  ...new Set([
    ...lines(gitOut(['diff', '--name-only', '--diff-filter=ACMR', mergeBase || 'HEAD'], ROOT)),
    ...lines(gitOut(['ls-files', '--others', '--exclude-standard'], ROOT)),
  ]),
]
  .map((f) => f.replaceAll('\\', '/'))
  .filter((f) => existsSync(join(ROOT, f)))
  .sort()

if (!changed.length) {
  console.log(`No changed files vs ${flags.base}. Nothing to check.`)
  process.exit(0)
}
console.log(`Changed files vs ${flags.base} (${changed.length}):\n${changed.map((f) => `  ${f}`).join('\n')}`)

// --- Planning (pure, from the changed list) ------------------------------------------------

/** @type {{ label: string, cmd: string, args: string[], cwd: string, env?: object }[]} */
const plan = []
const notes = []
const add = (label, cmd, args, cwd = ROOT, env) => plan.push({ label, cmd, args, cwd, env })
// Chunks keep each command under Windows' command-line length limit.
const chunks = (list, size = 40) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

// Python ---------------------------------------------------------------------------------
const py = changed.filter((f) => f.endsWith('.py'))
for (const part of chunks(py)) add('ruff check', 'uv', ['run', 'ruff', 'check', ...part])
for (const part of chunks(py)) add('ruff format --check', 'uv', ['run', 'ruff', 'format', '--check', ...part])

const isTestFile = (f) => /(^|\/)tests\/(.+\/)?test_[^/]+\.py$/.test(f) || /(^|\/)tests\/(.+\/)?[^/]+_test\.py$/.test(f)
const inEvaluations = (f) => f.startsWith('evaluations/')

/** The nearest tests/ folder at or above the file (the file's own tests/ when it is in one). */
function testsDirOf(file) {
  const inTests = /^(.*?\/)?tests(\/|$)/.exec(file)
  if (inTests) return `${inTests[1] ?? ''}tests`
  let dir = posix.dirname(file)
  while (dir && dir !== '.') {
    const candidate = posix.join(dir, 'tests')
    if (existsSync(join(ROOT, candidate)) && statSync(join(ROOT, candidate)).isDirectory()) return candidate
    dir = posix.dirname(dir)
  }
  return null
}

/** Dotted module name of a source file under a src/ folder: services/x/src/a/b.py -> a.b. */
function moduleOf(file) {
  const m = /(?:^|\/)src\/(.+)\.py$/.exec(file)
  if (!m) return null
  return m[1].replace(/\/__init__$/, '').replaceAll('/', '.')
}

function walkTests(dir) {
  const out = []
  const abs = join(ROOT, dir)
  if (!existsSync(abs)) return out
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    const rel = posix.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!['__pycache__', 'fixtures', 'node_modules'].includes(entry.name)) out.push(...walkTests(rel))
    } else if (isTestFile(rel)) out.push(rel)
  }
  return out
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Does the test source import the module (`from a.b import`, `import a.b`, `from a import b`)? */
function importsModule(source, mod) {
  const parent = mod.includes('.') ? mod.slice(0, mod.lastIndexOf('.')) : null
  const leaf = mod.slice(mod.lastIndexOf('.') + 1)
  const patterns = [
    new RegExp(`^\\s*from\\s+${escapeRe(mod)}(\\.[\\w.]+)?\\s+import\\b`, 'm'),
    new RegExp(`^\\s*import\\s+${escapeRe(mod)}(\\.|\\s|$|,)`, 'm'),
  ]
  if (parent) patterns.push(new RegExp(`^\\s*from\\s+${escapeRe(parent)}\\s+import\\s+[^\\n]*\\b${escapeRe(leaf)}\\b`, 'm'))
  return patterns.some((re) => re.test(source))
}

const pytestByDir = new Map()
const addTest = (dir, file) => {
  if (!pytestByDir.has(dir)) pytestByDir.set(dir, new Set())
  pytestByDir.get(dir).add(file)
}
const MAX_IMPORTERS = 30
for (const file of py.filter((f) => !inEvaluations(f))) {
  const dir = testsDirOf(file)
  if (!dir || inEvaluations(dir)) continue
  if (isTestFile(file)) {
    addTest(dir, file)
    continue
  }
  if (file.startsWith(`${dir}/`)) {
    notes.push(`${file} is test support (conftest/fixture): its tests/ suite is not run here; CI runs it.`)
    continue
  }
  const mod = moduleOf(file)
  if (!mod) {
    if (!file.startsWith('tooling/architecture/')) notes.push(`${file}: no src/ module name, so no importing tests were looked up.`)
    continue
  }
  const importers = walkTests(dir).filter((t) => importsModule(readFileSync(join(ROOT, t), 'utf8'), mod))
  if (importers.length > MAX_IMPORTERS)
    notes.push(`${mod} is imported by ${importers.length} tests in ${dir}; running the first ${MAX_IMPORTERS}.`)
  for (const t of importers.slice(0, MAX_IMPORTERS)) addTest(dir, t)
}

// Tooling/architecture --------------------------------------------------------------------
const tooling = changed.some((f) => f.startsWith('tooling/architecture/'))
if (tooling) {
  add('repository shape', 'uv', ['run', 'python', 'tooling/architecture/validate-repository-shape.py'])
  pytestByDir.set('tooling/architecture/tests', new Set(['tooling/architecture/tests']))
}

// One pytest run per tests/ folder, so conftest files of different services never mix.
for (const [dir, files] of [...pytestByDir].sort()) {
  const list = [...files].sort()
  for (const part of chunks(list)) add(`pytest ${dir}`, 'uv', ['run', 'pytest', '-q', ...part])
}

// Frontend --------------------------------------------------------------------------------
const fe = changed.filter((f) => f.startsWith('frontend/')).map((f) => f.slice('frontend/'.length))
const FE_ENV = { NX_DAEMON: 'false' }
const projectCache = new Map()
/** The Nx project that owns a frontend-relative file: the "name" of the nearest project.json. */
function projectOf(rel) {
  let dir = posix.dirname(rel)
  while (dir && dir !== '.') {
    if (!projectCache.has(dir)) {
      let name = null
      try {
        name = JSON.parse(readFileSync(join(FRONTEND, dir, 'project.json'), 'utf8')).name ?? null
      } catch {}
      projectCache.set(dir, name)
    }
    if (projectCache.get(dir)) return projectCache.get(dir)
    dir = posix.dirname(dir)
  }
  return null
}
if (fe.length) {
  const isSpec = (f) => /\.spec\.[cm]?[jt]sx?$/.test(f) && !/(^|\/)apps\/[^/]+-e2e\//.test(f)
  const specs = new Set(fe.filter(isSpec))
  for (const f of fe) {
    if (isSpec(f) || !/\.[cm]?[jt]sx?$/.test(f)) continue
    const stem = f.replace(/\.[cm]?[jt]sx?$/, '')
    for (const ext of ['ts', 'tsx', 'mts']) {
      if (existsSync(join(FRONTEND, `${stem}.spec.${ext}`))) specs.add(`${stem}.spec.${ext}`)
    }
  }
  const specList = [...specs].sort()
  if (specList.length) {
    for (const part of chunks(specList))
      add('vitest (changed specs)', 'pnpm', ['exec', 'vitest', 'run', '--config', 'vitest.workspace.ts', '--maxWorkers=2', ...part], FRONTEND, FE_ENV)
  } else notes.push('vitest: no specs changed or beside the changed frontend files.')

  const lintable = fe.filter((f) => /\.([cm]?[jt]sx?|html)$/.test(f))
  const projects = [...new Set(lintable.map(projectOf).filter(Boolean))].sort()
  const orphans = lintable.filter((f) => !projectOf(f))
  if (orphans.length) notes.push(`no Nx project owns: ${orphans.join(', ')} (not linted here).`)
  if (projects.length)
    add('nx lint (owning projects)', 'pnpm', ['nx', 'run-many', '-t', 'lint', '-p', projects.join(','), '--parallel=2'], FRONTEND, FE_ENV)
  if (!existsSync(join(FRONTEND, 'node_modules')))
    notes.push('frontend/node_modules is missing: run `pnpm install` in frontend/ first.')
}

// Hooks and scripts ----------------------------------------------------------------------
if (changed.some((f) => f.startsWith('.claude/hooks/'))) {
  if (existsSync(join(ROOT, '.claude/hooks/guard.test.mjs')))
    add('hook tests', 'node', ['--test', '.claude/hooks/guard.test.mjs'])
  else notes.push('.claude/hooks changed but .claude/hooks/guard.test.mjs does not exist.')
}
if (changed.some((f) => f.startsWith('scripts/')))
  add('script tests', 'node', ['--test', 'scripts/*.test.mjs'])

// --- Running -------------------------------------------------------------------------------

// uv and pnpm are .cmd shims on Windows, which only run through a shell; quote every argument
// there (paths and globs), and pass plain arguments elsewhere.
const quote = (arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `"${arg.replaceAll('"', '\\"')}"`)
// cmd.exe also splits on , ; = and expands % ^ & | < > ( ), so quote those there.
const winQuote = (arg) => (/^[\w@+:./-]+$/.test(arg) ? arg : `"${arg.replaceAll('"', '\\"')}"`)
const display = (step) =>
  `${step.env ? `${Object.entries(step.env).map(([k, v]) => `${k}=${v}`).join(' ')} ` : ''}${[step.cmd, ...step.args].map(quote).join(' ')}${step.cwd !== ROOT ? `   (in ${step.cwd.slice(ROOT.length + 1).replaceAll('\\', '/')}/)` : ''}`

for (const note of notes) console.log(`note: ${note}`)
if (!plan.length) {
  console.log('\nNo checks apply to these changes.')
  process.exit(0)
}

if (flags.dryRun) {
  console.log(`\nWould run (${plan.length}):`)
  for (const step of plan) console.log(`  [${step.label}] ${display(step)}`)
  process.exit(0)
}

const failed = []
for (const step of plan) {
  console.log(`\n> [${step.label}] ${display(step)}`)
  const env = { ...process.env, ...step.env }
  const res = isWin
    ? spawnSync([step.cmd, ...step.args].map(winQuote).join(' '), { cwd: step.cwd, env, stdio: 'inherit', shell: true })
    : spawnSync(step.cmd, step.args, { cwd: step.cwd, env, stdio: 'inherit' })
  if (res.error) console.error(`could not start ${step.cmd}: ${res.error.message}`)
  if (res.status !== 0) {
    console.error(`FAILED: ${step.label}`)
    failed.push(step.label)
  }
}
if (failed.length) {
  console.error(`\n${failed.length} check(s) failed: ${failed.join(', ')}`)
  process.exit(1)
}
console.log('\nAll checks passed.')
