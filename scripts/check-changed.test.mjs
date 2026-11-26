// Tests for scripts/check-changed.mjs (the wrapper): `node --test scripts/`.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { ROOT, SCRIPT, buildCommand } from './check-changed.mjs'

test('forwards every argument to tooling/ci/check_changed.py through uv', () => {
  assert.deepEqual(buildCommand(['--base', 'origin/main', '--dry-run']), [
    'uv',
    ['run', 'python', 'tooling/ci/check_changed.py', '--base', 'origin/main', '--dry-run'],
  ])
  assert.deepEqual(buildCommand([]), ['uv', ['run', 'python', 'tooling/ci/check_changed.py']])
})

test('points at the Python entry point that exists in the repo', () => {
  assert.ok(existsSync(join(ROOT, SCRIPT)))
})
