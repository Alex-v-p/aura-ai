// Local secret scan with gitleaks, so a leak is caught before it leaves the machine.
//
//   node scripts/gitleaks.mjs staged     the staged changes (before a commit)
//   node scripts/gitleaks.mjs unstaged   tracked changes not staged yet
//   node scripts/gitleaks.mjs branch     commits on HEAD that are not on origin/dev (or origin/main)
//   pnpm secrets:check                   (from frontend/) the branch scan
//
// Exit codes: 0 clean, 1 leaks found, 2 the scan could not run (no gitleaks binary, not a git
// repository, no base branch, unknown mode, gitleaks itself failed). The guard hook
// (.claude/hooks/guard.mjs) relies on these codes.
//
// Uses the `gitleaks` binary on PATH (v8.19 or later, for `gitleaks git`); it never downloads
// anything. Install it yourself: `winget install gitleaks` (Windows), `brew install gitleaks`
// (macOS), or a release binary from the gitleaks project. GITLEAKS_BIN points at another binary
// (or a .mjs stub in hook tests). GITLEAKS_BASE (space-separated refs) replaces the branch-scan
// bases. A config at scripts/gitleaks.toml is used when it exists.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const CLEAN = 0
const LEAKS = 1
const UNAVAILABLE = 2
// gitleaks exits 1 on its own errors too; a distinct code for "leaks found" keeps them apart.
const LEAKS_EXIT = 42
const INSTALL_HINT =
  'Install gitleaks and make sure it is on PATH: `winget install gitleaks` (Windows), `brew install gitleaks` (macOS), or a release binary on Linux.'

const fail = (message) => {
  process.stderr.write(`gitleaks: ${message}\n`)
  process.exit(UNAVAILABLE)
}
const git = (args, cwd) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

const mode = process.argv[2] ?? 'branch'
const MODES = ['staged', 'unstaged', 'branch']
if (!MODES.includes(mode)) fail(`unknown mode "${mode}" (use ${MODES.join(', ')}).`)

// The repo root through git, so the scan covers the whole checkout from any folder.
let root
try {
  root = git(['rev-parse', '--show-toplevel'])
} catch {
  fail('not inside a git repository (or git is not installed).')
}

let modeArgs
if (mode === 'staged') modeArgs = ['--pre-commit', '--staged']
else if (mode === 'unstaged') modeArgs = ['--pre-commit']
else {
  const bases = (process.env.GITLEAKS_BASE ?? 'origin/dev origin/main').split(/\s+/).filter(Boolean)
  const known = bases.filter((ref) => {
    try {
      git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root)
      return true
    } catch {
      return false
    }
  })
  if (!known.length) fail(`none of ${bases.join(', ')} is known here; run \`git fetch origin\` first.`)
  modeArgs = [`--log-opts=HEAD --not ${known.join(' ')}`]
}

const config = join(root, 'scripts', 'gitleaks.toml')
const args = [
  'git',
  ...modeArgs,
  ...(existsSync(config) ? ['--config', config] : []),
  '--redact',
  '--verbose',
  '--no-banner',
  `--exit-code=${LEAKS_EXIT}`,
  root,
]

const bin = process.env.GITLEAKS_BIN || 'gitleaks'
const [cmd, cmdArgs] = bin.endsWith('.mjs') ? [process.execPath, [bin, ...args]] : [bin, args]
// No shell: the binary is a real executable (gitleaks.exe on Windows), found through PATH.
const scan = spawnSync(cmd, cmdArgs, { cwd: root, stdio: 'inherit' })
if (scan.error) {
  if (scan.error.code === 'ENOENT') fail(`the gitleaks binary was not found. ${INSTALL_HINT}`)
  fail(`could not start gitleaks (${scan.error.message}).`)
}
if (scan.status === CLEAN) process.exit(CLEAN)
if (scan.status === LEAKS_EXIT) {
  process.stderr.write(`gitleaks: leaks found in the ${mode} scan (values redacted above).\n`)
  process.exit(LEAKS)
}
fail(
  `the scan itself failed (exit ${scan.status ?? scan.signal}). gitleaks v8.19 or later is needed for \`gitleaks git\`. ${INSTALL_HINT}`,
)
