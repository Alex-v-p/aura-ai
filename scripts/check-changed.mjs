// Blast-radius checks. Thin wrapper: the one implementation is tooling/ci/check_changed.py.
//
//   node scripts/check-changed.mjs [--base <ref>] [--dry-run]
//   pnpm check:changed                    (from frontend/)
//
// Runs `uv run python tooling/ci/check_changed.py` from the repo root with the same arguments
// and exits with its code. `--help` prints what runs for which changed path.
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const SCRIPT = 'tooling/ci/check_changed.py'

/** The command the wrapper runs: [cmd, args]. */
export function buildCommand(argv) {
  return ['uv', ['run', 'python', SCRIPT, ...argv]]
}

// uv is a plain executable, but on Windows it may be a shim; quote for the shell there.
const winQuote = (arg) => (/^[\w@+:./=-]+$/.test(arg) ? arg : `"${arg.replaceAll('"', '\\"')}"`)

export function main(argv = process.argv.slice(2)) {
  const [cmd, args] = buildCommand(argv)
  const res =
    process.platform === 'win32'
      ? spawnSync([cmd, ...args].map(winQuote).join(' '), { cwd: ROOT, stdio: 'inherit', shell: true })
      : spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit' })
  if (res.error) {
    console.error(`check-changed: could not start uv: ${res.error.message}`)
    return 2
  }
  return res.status ?? 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main())
