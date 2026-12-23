// Tests for the pure parts of scripts/wt.mjs: `node --test scripts/`.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  BASE_PORTS,
  PROTECTED_BRANCHES,
  allocateSlot,
  includePaths,
  parseArgs,
  parseWorktreeList,
  serveCommands,
  slotPorts,
  validName,
} from './wt.mjs'

test('parses the command, the name and the flags', () => {
  assert.deepEqual(parseArgs(['new', 'my-slice', '--base', 'origin/main', '--install']), {
    command: 'new',
    name: 'my-slice',
    rest: [],
    flags: { base: 'origin/main', install: true },
  })
  assert.deepEqual(parseArgs(['new', 'x', '--base=feat/a=b']).flags, { base: 'feat/a=b' })
  assert.deepEqual(parseArgs(['rm', 'x', '--some-flag']).flags, { someFlag: true })
  assert.deepEqual(parseArgs(['list']), { command: 'list', name: undefined, rest: [], flags: {} })
  assert.deepEqual(parseArgs([]), { command: undefined, name: undefined, rest: [], flags: {} })
})

test('--base needs a value', () => {
  assert.throws(() => parseArgs(['new', 'x', '--base']), /--base needs a value/)
  assert.throws(() => parseArgs(['new', 'x', '--base', '--install']), /--base needs a value/)
  assert.throws(() => parseArgs(['new', 'x', '--base=']), /--base needs a value/)
})

test('worktree names are lowercase slugs', () => {
  for (const ok of ['a', 'phase0-claude-setup-90fcf1', '9-lives']) assert.ok(validName(ok), ok)
  for (const bad of ['', '-x', 'Upper', 'a/b', 'a b', '..', 'a_b', 'x'.repeat(49), undefined])
    assert.ok(!validName(bad), String(bad))
})

test('slot 0 is the main checkout; slot k offsets every app port by k', () => {
  assert.deepEqual(slotPorts(0), BASE_PORTS)
  assert.deepEqual(slotPorts(1), { 'aura-web': 4201, 'observatory-web': 4301 })
  assert.deepEqual(slotPorts(90), { 'aura-web': 4290, 'observatory-web': 4390 })
  assert.throws(() => slotPorts(91), RangeError)
  assert.throws(() => slotPorts(-1), RangeError)
  assert.throws(() => slotPorts(1.5), RangeError)
})

test('no two slots share a port across apps', () => {
  const seen = new Set()
  for (let k = 0; k <= 90; k++)
    for (const port of Object.values(slotPorts(k))) {
      assert.ok(!seen.has(port), `port ${port} reused at slot ${k}`)
      seen.add(port)
    }
})

test('allocates the lowest free slot and reports exhaustion', () => {
  assert.equal(allocateSlot([]), 1)
  assert.equal(allocateSlot([1, 2, 4]), 3)
  assert.equal(allocateSlot(new Set([2, 3])), 1)
  assert.equal(allocateSlot([0]), 1)
  assert.equal(allocateSlot([1, 2, 3], 3), null)
})

test('serve commands use each app port', () => {
  assert.deepEqual(serveCommands(slotPorts(2)), [
    'pnpm nx serve aura-web --port 4202',
    'pnpm nx serve observatory-web --port 4302',
  ])
})

test('.worktreeinclude: plain paths only, never secrets or paths outside the checkout', () => {
  assert.deepEqual(
    includePaths('# comment\n\n/.env\r\n*.pem\n!keep\n.secrets/\n.secrets/x\n../up\nfrontend/.env.local\n'),
    ['.env', 'frontend/.env.local'],
  )
})

test('parses git worktree list --porcelain', () => {
  const text = [
    'worktree C:/repo',
    'HEAD 1111111111111111111111111111111111111111',
    'branch refs/heads/main',
    '',
    'worktree C:/repo/.claude/worktrees/x',
    'HEAD 2222222222222222222222222222222222222222',
    'branch refs/heads/claude/x',
    '',
    'worktree C:/repo/.claude/worktrees/stack',
    'HEAD 3333333333333333333333333333333333333333',
    'detached',
    '',
  ].join('\n')
  assert.deepEqual(parseWorktreeList(text), [
    { path: 'C:/repo', branch: 'main', head: '1'.repeat(40) },
    { path: 'C:/repo/.claude/worktrees/x', branch: 'claude/x', head: '2'.repeat(40) },
    { path: 'C:/repo/.claude/worktrees/stack', branch: null, head: '3'.repeat(40) },
  ])
})

test('main, master and dev are protected', () => {
  assert.deepEqual([...PROTECTED_BRANCHES].sort(), ['dev', 'main', 'master'])
})
